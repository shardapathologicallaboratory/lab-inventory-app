import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker, PSM } from 'tesseract.js';
import type { GstPercent, MasterItem, ParsedInvoiceCandidateLine } from '@shared/types';
import { matchMasterItem, normalizeGstSlab } from '@shared/itemMatcher';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const OCR_TIMEOUT_MS = 35000;

export interface PositionedWord {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function normalizeExpiry(raw: string): string {
  const m = raw.match(/(\d{1,2})\s*[/\-]\s*(\d{2,4})/);
  if (!m) return '';
  const mm = m[1].padStart(2, '0');
  const yy = m[2].length === 4 ? m[2].slice(2) : m[2].padStart(2, '0');
  const mNum = Number(mm);
  if (mNum < 1 || mNum > 12) return '';
  return `${mm}/${yy}`;
}

function extractHeaderMetadata(fullText: string): {
  detectedInvoiceNo?: string;
  detectedDate?: string;
  detectedGrandTotal?: number;
} {
  let detectedInvoiceNo: string | undefined;
  let detectedDate: string | undefined;
  let detectedGrandTotal: number | undefined;

  // Match "Inv No. 1CC001438" specifically, never "TAX INVOICE" -> "OICE"
  const invMatch = fullText.match(
    /\bInv(?:oice)?\.?\s*(?:No|#|Number)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]{3,22})/i
  );
  if (invMatch) {
    const candidate = invMatch[1].trim();
    if (!/^(INVOICE|OICE|DATE|NO|CHEMEX)$/i.test(candidate)) {
      detectedInvoiceNo = candidate;
    }
  }

  // Prefer the invoice Date next to Inv No over "Due Date"
  const invDateMatch = fullText.match(
    /Inv(?:oice)?\.?\s*(?:No|#)?[^\n]*?\bDate\s*[:\-]?\s*(\d{2})[\/\-](\d{2})[\/\-](20\d{2}|\d{2})\b/i
  );
  const anyDateMatch =
    invDateMatch ||
    fullText.match(/\bDate\s*[:\-]?\s*(\d{2})[\/\-](\d{2})[\/\-](20\d{2}|\d{2})\b/i);
  if (anyDateMatch) {
    const yyyy = anyDateMatch[3].length === 2 ? `20${anyDateMatch[3]}` : anyDateMatch[3];
    const mm = Number(anyDateMatch[2]);
    const dd = Number(anyDateMatch[1]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      detectedDate = `${yyyy}-${anyDateMatch[2]}-${anyDateMatch[1]}`;
    }
  }

  const grandTotalMatch = fullText.match(
    /(?:grand\s*total|net\s*(?:amount|payable)|invoice\s*total)\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  if (grandTotalMatch) {
    const val = Number(grandTotalMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) detectedGrandTotal = val;
  }

  return { detectedInvoiceNo, detectedDate, detectedGrandTotal };
}

const SKIP_LINE_PATTERNS = [
  /^(sr\.?\s*no|s\.?\s*no|product|particulars|description|item\s*name|hsn|gstin|tax\s*invoice|invoice|due\s*date|total|sub\s*total|grand\s*total|cgst|sgst|igst|add\s*sgst|add\s*cgst|less\s*discount|other\s*adj|taxable|round\s*off|our\s*bank|bank|challan|terms|authorised|signature|rupees|interest|franchise|lightangel|chemex|dl\s*no|udma|pan\s*no|order\s*no|state\s*code|cases|transport|l\.?\s*r\.?\s*no)/i,
  /^[-=_*.\s]{4,}$/,
];

type ColName =
  | 'product'
  | 'hsn'
  | 'pack'
  | 'qty'
  | 'batch'
  | 'exp'
  | 'make'
  | 'mrp'
  | 'rate'
  | 'dis'
  | 'gst'
  | 'amount';

function groupWordsIntoRows(words: PositionedWord[], yTolerance = 10): PositionedWord[][] {
  if (words.length === 0) return [];
  const sorted = [...words].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: PositionedWord[][] = [];

  for (const w of sorted) {
    const centerY = w.y + w.height / 2;
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([w]);
      continue;
    }
    const avgY =
      lastRow.reduce((acc, item) => acc + item.y + item.height / 2, 0) / lastRow.length;
    if (Math.abs(centerY - avgY) <= yTolerance) {
      lastRow.push(w);
    } else {
      rows.push([w]);
    }
  }

  for (const r of rows) {
    r.sort((a, b) => a.x - b.x);
  }
  return rows;
}

function detectColumnHeaders(row: PositionedWord[]): Partial<Record<ColName, number>> | null {
  const rowText = row.map((w) => w.text).join(' ').toUpperCase();
  if (!rowText.includes('PRODUCT') && !rowText.includes('PARTICULAR') && !rowText.includes('RATE')) {
    return null;
  }

  const cols: Partial<Record<ColName, number>> = {};
  for (const w of row) {
    const t = w.text.toUpperCase().replace(/[^A-Z]/g, '');
    const cx = w.x + w.width / 2;
    if (t === 'PRODUCT' || t === 'PARTICULARS' || t === 'ITEM') cols.product = cx;
    else if (t === 'HSN') cols.hsn = cx;
    else if (t === 'PACK') cols.pack = cx;
    else if (t === 'QTY') cols.qty = cx;
    else if (t === 'BATCH') cols.batch = cx;
    else if (t === 'EXP') cols.exp = cx;
    else if (t === 'MAKE') cols.make = cx;
    else if (t === 'MRP') cols.mrp = cx;
    else if (t === 'RATE') cols.rate = cx;
    else if (t === 'DIS' || t === 'DISC') cols.dis = cx;
    else if (t === 'GST') cols.gst = cx;
    else if (t === 'AMOUNT' || t === 'AMT') cols.amount = cx;
  }

  if (cols.product !== undefined && (cols.rate !== undefined || cols.qty !== undefined)) {
    return cols;
  }
  return null;
}

function parseTableFromPositionedWords(
  words: PositionedWord[],
  masterItems: MasterItem[]
): {
  lines: ParsedInvoiceCandidateLine[];
  rawLines: string[];
} {
  const rows = groupWordsIntoRows(words, 12);
  const rawLines = rows.map((r) => r.map((w) => w.text).join(' '));

  let headerIdx = -1;
  let colMap: Partial<Record<ColName, number>> | null = null;
  for (let i = 0; i < rows.length; i++) {
    const detected = detectColumnHeaders(rows[i]);
    if (detected) {
      headerIdx = i;
      colMap = detected;
      break;
    }
  }

  if (headerIdx === -1 || !colMap) {
    return { lines: [], rawLines };
  }

  const colEntries = Object.entries(colMap) as Array<[ColName, number]>;
  const parsed: ParsedInvoiceCandidateLine[] = [];

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const rowText = row.map((w) => w.text).join(' ').trim();
    if (!rowText) continue;

    // Stop cleanly at invoice footer
    if (
      /\b(challan\s*no|sub\s*total|taxable|grand\s*total|our\s*bank|rupees|authorised\s*signatory)\b/i.test(
        rowText
      )
    ) {
      break;
    }
    if (SKIP_LINE_PATTERNS.some((p) => p.test(rowText))) continue;

    // Bucket words into nearest detected column header X-center
    const buckets: Record<ColName, string[]> = {
      product: [],
      hsn: [],
      pack: [],
      qty: [],
      batch: [],
      exp: [],
      make: [],
      mrp: [],
      rate: [],
      dis: [],
      gst: [],
      amount: [],
    };

    for (const w of row) {
      const cx = w.x + w.width / 2;
      // Leftmost column (product) extends from left edge up to halfway to HSN/PACK
      let bestCol: ColName = 'product';
      let bestDist = Infinity;
      for (const [colName, colX] of colEntries) {
        const dist = colName === 'product' && cx < colX ? Math.abs(cx - colX) * 0.4 : Math.abs(cx - colX);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = colName;
        }
      }
      buckets[bestCol].push(w.text);
    }

    const productName = buckets.product.join(' ').replace(/^\d{1,2}[\.\)]\s*/, '').trim();
    if (!productName || productName.length < 2) continue;

    const packText = buckets.pack.join('').toUpperCase();
    const qtyRaw = Number(buckets.qty.join('').replace(/[^\d.]/g, ''));
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    const batchNo = buckets.batch.join('').trim();
    const expiryMmyy = normalizeExpiry(buckets.exp.join(' '));
    const rateRaw = Number(buckets.rate.join('').replace(/[^\d.]/g, ''));
    const baseRate = Number.isFinite(rateRaw) ? rateRaw : 0;
    const gstRaw = Number(buckets.gst.join('').replace(/[^\d.]/g, ''));
    const gstPercent: GstPercent = Number.isFinite(gstRaw) ? normalizeGstSlab(gstRaw) : 5;

    if (baseRate === 0 && !packText && !batchNo) continue;

    const matched = matchMasterItem(productName, masterItems);
    parsed.push({
      rawText: rowText,
      productName,
      packText,
      qty,
      batchNo,
      expiryMmyy,
      baseRate,
      gstPercent,
      matchedItemId: matched.item?.id ?? null,
      matchedItemName: matched.item?.name ?? null,
      matchConfidence: matched.confidence,
    });
  }

  return { lines: parsed, rawLines };
}

/**
 * Text-line fallback parser when coordinate columns cannot be detected.
 * Only parses lines strictly between PRODUCT header and CHALLAN/SUB TOTAL footer.
 */
export function parseInvoiceTextLines(
  rawLines: string[],
  masterItems: MasterItem[]
): {
  lines: ParsedInvoiceCandidateLine[];
  detectedInvoiceNo?: string;
  detectedDate?: string;
  detectedGrandTotal?: number;
} {
  const fullText = rawLines.join('\n');
  const meta = extractHeaderMetadata(fullText);

  let startIdx = 0;
  const headerIdx = rawLines.findIndex(
    (l) => /\bproduct\b/i.test(l) && /\b(rate|qty|gst|amount)\b/i.test(l)
  );
  if (headerIdx >= 0) startIdx = headerIdx + 1;

  const parsed: ParsedInvoiceCandidateLine[] = [];

  for (let i = startIdx; i < rawLines.length; i++) {
    const line = rawLines[i].replace(/\s+/g, ' ').trim();
    if (line.length < 10) continue;
    if (/\b(challan\s*no|sub\s*total|taxable|grand\s*total|our\s*bank|rupees)\b/i.test(line)) {
      break;
    }
    if (SKIP_LINE_PATTERNS.some((p) => p.test(line))) continue;

    const expMatch = line.match(/\b(0?[1-9]|1[0-2])\s*[/\-]\s*(20\d{2}|\d{2})\b/);
    const hsnMatch = line.match(/\b(\d{4}|\d{6,8})\b/);
    const lineWithoutHsn = line.replace(/\b(\d{4}|\d{6,8})\b/g, ' ');
    const tailNumbers = [...lineWithoutHsn.matchAll(/\b\d{1,6}(?:\.\d{1,2})?\b/g)].map((m) =>
      Number(m[0])
    );

    if (!expMatch && tailNumbers.length < 3) continue;

    const expiryMmyy = expMatch ? normalizeExpiry(expMatch[0]) : '';
    let gstPercent: GstPercent = 5;
    const gstPercentSign = line.match(/\b(0|5|12|18)(?:\.00?)?\s*%/);
    if (gstPercentSign) {
      gstPercent = normalizeGstSlab(Number(gstPercentSign[1]));
    } else if (tailNumbers.length >= 2) {
      const secondLast = tailNumbers[tailNumbers.length - 2];
      if ([0, 5, 12, 18].includes(Math.round(secondLast))) {
        gstPercent = normalizeGstSlab(secondLast);
      }
    }

    const packMatch = line.match(
      /\b(\d+\s*[xX*]\s*\d+\s*(?:ML|T)?|\d+\s*(?:PC|PCS|T|TESTS?|TEST|ML|GM|PACK|KIT|BOX|PKT)|PKT)\b/i
    );
    const packText = packMatch ? packMatch[1].toUpperCase() : '';

    const batchCandidates = [...line.matchAll(/\b([A-Z0-9]{2,6}[\-\/]?[A-Z0-9]{2,8})\b/gi)]
      .map((m) => m[1])
      .filter(
        (tok) =>
          /\d/.test(tok) &&
          !/^\d{4,8}$/.test(tok) &&
          !/^\d+\.\d+$/.test(tok) &&
          tok.toUpperCase() !== packText.replace(/\s+/g, '') &&
          (!expMatch || tok !== expMatch[0])
      );
    const batchNo = batchCandidates.find((t) => /[A-Za-z]/.test(t) || t.length >= 5) || '';

    let productName = line.replace(/^\s*\d{1,2}[\.\)]\s*/, '').trim();
    if (hsnMatch && hsnMatch.index !== undefined && hsnMatch.index > 2) {
      productName = line.slice(0, hsnMatch.index).trim();
    } else if (packMatch && packMatch.index !== undefined && packMatch.index > 2) {
      productName = line.slice(0, packMatch.index).trim();
    } else if (expMatch && productName.includes(expMatch[0])) {
      productName = productName.split(expMatch[0])[0].trim();
    }
    productName = productName.replace(/(?:\s+\d+(?:\.\d+)?)+$/, '').trim();
    if (!productName || productName.length < 2) continue;

    let baseRate = 0;
    let qty = 1;
    if (tailNumbers.length >= 5) {
      const amount = tailNumbers[tailNumbers.length - 1];
      const rateCandidate = tailNumbers[tailNumbers.length - 4];
      baseRate = rateCandidate > 0 ? rateCandidate : amount;
      const matchedQty = tailNumbers
        .slice(0, Math.max(1, tailNumbers.length - 4))
        .find(
          (q) =>
            q >= 1 &&
            q <= 500 &&
            Number.isInteger(q) &&
            (baseRate === 0 || Math.abs(q * baseRate - amount) <= Math.max(5, amount * 0.25))
        );
      if (matchedQty) {
        qty = matchedQty;
      } else if (baseRate > 0 && amount >= baseRate) {
        const inferred = Math.round(amount / baseRate);
        if (inferred >= 1 && inferred <= 500) qty = inferred;
      }
    } else {
      const priceCandidates = tailNumbers.filter((n) => n > 0 && n !== gstPercent);
      qty = priceCandidates.find((n) => Number.isInteger(n) && n >= 1 && n <= 500) ?? 1;
      const amounts = priceCandidates.filter((n) => n !== qty);
      if (amounts.length > 0) baseRate = amounts[0];
    }

    const matched = matchMasterItem(productName, masterItems);
    parsed.push({
      rawText: line,
      productName,
      packText,
      qty,
      batchNo,
      expiryMmyy,
      baseRate,
      gstPercent,
      matchedItemId: matched.item?.id ?? null,
      matchedItemName: matched.item?.name ?? null,
      matchConfidence: matched.confidence,
    });
  }

  return { lines: parsed, ...meta };
}

async function preprocessImageToBase64Png(file: File | Blob): Promise<{ base64: string; dataUrl: string }> {
  const bitmap = await createImageBitmap(file);
  try {
    const minTargetWidth = 1800;
    const maxTargetWidth = 2600;
    let scale = 1;
    if (bitmap.width < minTargetWidth) {
      scale = Math.min(4, minTargetWidth / bitmap.width);
    } else if (bitmap.width > maxTargetWidth) {
      scale = maxTargetWidth / bitmap.width;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = 'grayscale(100%) contrast(140%) brightness(104%)';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/png');
    return { base64: dataUrl.split(',')[1] || '', dataUrl };
  } finally {
    bitmap.close();
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)),
          ms
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createOfflineTesseractWorker(onProgress?: (pct: number, status: string) => void) {
  const baseUrl = window.location.href;
  let workerError: Error | null = null;

  const workerPromise = createWorker('eng', 1, {
    workerPath: new URL('./tesseract/worker.min.js', baseUrl).href,
    corePath: new URL('./tesseract', baseUrl).href,
    langPath: new URL('./tessdata', baseUrl).href,
    workerBlobURL: false,
    errorHandler: (err) => {
      workerError = err instanceof Error ? err : new Error(String(err));
    },
    logger: (m) => {
      if (onProgress && typeof m.progress === 'number') {
        onProgress(Math.round(m.progress * 100), m.status || 'Recognizing');
      }
    },
  });

  const worker = await withTimeout(workerPromise, 15000, 'OCR engine startup');
  if (workerError) {
    await worker.terminate().catch(() => {});
    throw workerError;
  }
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
  return worker;
}

async function runOfflineOcrOnDataUrl(
  base64Png: string,
  dataUrl: string,
  onProgress?: (pct: number, status: string) => void
): Promise<{ lines: string[]; words: PositionedWord[] }> {
  if (window.labApi?.windowsNativeOcr) {
    try {
      onProgress?.(40, 'Running Windows Native OCR');
      const winRes = await window.labApi.windowsNativeOcr(base64Png);
      if (winRes.words.length > 0 || winRes.lines.length > 0) {
        return winRes;
      }
    } catch {
      // Fall through to Tesseract if Windows OCR fails
    }
  }

  const worker = await createOfflineTesseractWorker(onProgress);
  try {
    const res = await withTimeout(worker.recognize(dataUrl), OCR_TIMEOUT_MS, 'Image OCR');
    return {
      lines: res.data.text.split('\n'),
      words: [],
    };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

async function extractFromPdf(
  file: File,
  masterItems: MasterItem[],
  onProgress?: (pct: number, status: string) => void
): Promise<{
  lines: ParsedInvoiceCandidateLine[];
  rawLines: string[];
  detectedInvoiceNo?: string;
  detectedDate?: string;
  detectedGrandTotal?: number;
}> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const pdfWords: PositionedWord[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();
    const items = textContent.items as Array<{
      str: string;
      transform: number[];
      width: number;
      height: number;
    }>;

    const pageOffsetY = (p - 1) * (viewport.height + 40);
    for (const it of items) {
      const text = it.str?.trim();
      if (!text) continue;
      // PDF coordinates have origin at bottom-left; flip Y to top-down
      const y = pageOffsetY + (viewport.height - it.transform[5]);
      pdfWords.push({
        text,
        x: it.transform[4],
        y,
        width: Math.max(4, it.width || text.length * 5),
        height: Math.max(8, it.height || 10),
      });
    }
  }

  // Try structured column-aware extraction from embedded PDF text first
  if (pdfWords.length >= 15) {
    const tableRes = parseTableFromPositionedWords(pdfWords, masterItems);
    const fullText = tableRes.rawLines.join('\n');
    const meta = extractHeaderMetadata(fullText);
    if (tableRes.lines.length >= 1) {
      return { lines: tableRes.lines, rawLines: tableRes.rawLines, ...meta };
    }
  }

  // Render pages at 2.5x scale and run Windows Native OCR (with exact word coordinates)
  const allWords: PositionedWord[] = [];
  const allRawLines: string[] = [];

  for (let p = 1; p <= Math.min(pdf.numPages, 4); p++) {
    onProgress?.(Math.round((p / Math.min(pdf.numPages, 4)) * 80), `Scanning PDF page ${p}`);
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    await page.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/png');
    const base64Png = dataUrl.split(',')[1] || '';
    const ocrRes = await runOfflineOcrOnDataUrl(base64Png, dataUrl, onProgress);

    const pageOffsetY = (p - 1) * (viewport.height + 50);
    for (const w of ocrRes.words) {
      allWords.push({ ...w, y: w.y + pageOffsetY });
    }
    allRawLines.push(...ocrRes.lines);
  }

  if (allWords.length > 0) {
    const tableRes = parseTableFromPositionedWords(allWords, masterItems);
    const fullText = tableRes.rawLines.join('\n');
    const meta = extractHeaderMetadata(fullText);
    if (tableRes.lines.length > 0) {
      return { lines: tableRes.lines, rawLines: tableRes.rawLines, ...meta };
    }
  }

  const fallback = parseInvoiceTextLines(allRawLines, masterItems);
  return {
    lines: fallback.lines,
    rawLines: allRawLines,
    detectedInvoiceNo: fallback.detectedInvoiceNo,
    detectedDate: fallback.detectedDate,
    detectedGrandTotal: fallback.detectedGrandTotal,
  };
}

export async function parseUploadedInvoiceFile(
  file: File,
  masterItems: MasterItem[],
  onProgress?: (pct: number, status: string) => void
): Promise<{
  sourceType: 'PDF_OCR' | 'IMAGE_OCR';
  lines: ParsedInvoiceCandidateLine[];
  rawTextPreview: string;
  detectedInvoiceNo?: string;
  detectedDate?: string;
  detectedGrandTotal?: number;
}> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    const pdfRes = await extractFromPdf(file, masterItems, onProgress);
    return {
      sourceType: 'PDF_OCR',
      lines: pdfRes.lines,
      rawTextPreview: pdfRes.rawLines.join('\n'),
      detectedInvoiceNo: pdfRes.detectedInvoiceNo,
      detectedDate: pdfRes.detectedDate,
      detectedGrandTotal: pdfRes.detectedGrandTotal,
    };
  }

  onProgress?.(10, 'Preprocessing image');
  const { base64, dataUrl } = await preprocessImageToBase64Png(file);
  const ocrRes = await runOfflineOcrOnDataUrl(base64, dataUrl, onProgress);

  if (ocrRes.words.length > 0) {
    const tableRes = parseTableFromPositionedWords(ocrRes.words, masterItems);
    const meta = extractHeaderMetadata(tableRes.rawLines.join('\n'));
    if (tableRes.lines.length > 0) {
      return {
        sourceType: 'IMAGE_OCR',
        lines: tableRes.lines,
        rawTextPreview: tableRes.rawLines.join('\n'),
        ...meta,
      };
    }
  }

  const parsed = parseInvoiceTextLines(ocrRes.lines, masterItems);
  return {
    sourceType: 'IMAGE_OCR',
    lines: parsed.lines,
    rawTextPreview: ocrRes.lines.join('\n'),
    detectedInvoiceNo: parsed.detectedInvoiceNo,
    detectedDate: parsed.detectedDate,
    detectedGrandTotal: parsed.detectedGrandTotal,
  };
}
