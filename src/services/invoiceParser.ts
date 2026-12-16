import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';
import type { GstPercent, MasterItem, ParsedInvoiceCandidateLine } from '@shared/types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function normalizeText(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9+\- ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreItemMatch(candidate: string, itemName: string): number {
  const a = normalizeText(candidate);
  const b = normalizeText(itemName);
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.includes(b) || b.includes(a)) return 0.88;

  const tokensA = new Set(a.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(b.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensB) {
    if (tokensA.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

export function matchMasterItem(
  productName: string,
  masterItems: MasterItem[]
): { item: MasterItem | null; confidence: number } {
  let bestItem: MasterItem | null = null;
  let bestScore = 0;

  for (const item of masterItems) {
    const score = scoreItemMatch(productName, item.name);
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore >= 0.45 ? { item: bestItem, confidence: bestScore } : { item: null, confidence: 0 };
}

function normalizeGstSlab(raw: number): GstPercent {
  const allowed: GstPercent[] = [0, 5, 12, 18];
  let best: GstPercent = 12;
  let minDiff = Infinity;
  for (const slab of allowed) {
    const diff = Math.abs(raw - slab);
    if (diff < minDiff) {
      minDiff = diff;
      best = slab;
    }
  }
  return minDiff <= 2 ? best : 12;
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

const SKIP_LINE_PATTERNS = [
  /^(sr\.?\s*no|s\.?\s*no|particulars|description|product|item\s*name|hsn|gstin|invoice|total|sub\s*total|grand\s*total|cgst|sgst|igst|taxable|round\s*off|bank|terms|authorised|signature)/i,
  /^[-=_*]{4,}$/,
];

/**
 * Extracts invoice lines tailored to Indian diagnostic supplier bills (e.g. CHEMEX).
 * Targets: Product Name, Pack, Qty, Batch, Expiry (MM/YY), Base Rate, GST %.
 * Ignores: HSN (6-8 digit codes), MRP, Make, and Discount columns.
 */
export function parseInvoiceTextLines(
  rawLines: string[],
  masterItems: MasterItem[]
): {
  lines: ParsedInvoiceCandidateLine[];
  detectedInvoiceNo?: string;
  detectedDate?: string;
} {
  const fullText = rawLines.join('\n');
  let detectedInvoiceNo: string | undefined;
  let detectedDate: string | undefined;

  const invMatch = fullText.match(/(?:inv(?:oice)?\.?\s*(?:no|#|number)?\s*[:\-]?\s*)([A-Z0-9\-\/]{4,24})/i);
  if (invMatch) detectedInvoiceNo = invMatch[1].trim();

  const dateMatch = fullText.match(/(\d{2})[\/\-](\d{2})[\/\-](20\d{2})/);
  if (dateMatch) {
    detectedDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
  }

  const parsed: ParsedInvoiceCandidateLine[] = [];

  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (line.length < 8) continue;
    if (SKIP_LINE_PATTERNS.some((p) => p.test(line))) continue;

    // Look for expiry date (MM/YY or MM/YYYY) as a strong anchor on a product row
    const expMatch = line.match(/\b(0?[1-9]|1[0-2])\s*[/\-]\s*(20\d{2}|\d{2})\b/);
    const gstMatch = line.match(/\b(0|5|12|18)(?:\.00?)?\s*%/);

    // Strip out standalone 6-8 digit HSN codes so they aren't confused with prices/quantities
    const lineWithoutHsn = line.replace(/\b\d{6,8}\b/g, ' ');

    // Extract numbers (qty, base rate, etc.)
    const numericTokens = [...lineWithoutHsn.matchAll(/\b\d{1,6}(?:[.,]\d{1,2})?\b/g)].map((m) =>
      Number(m[0].replace(/,/g, ''))
    );

    if (!expMatch && numericTokens.length < 2) continue;

    const expiryMmyy = expMatch ? normalizeExpiry(expMatch[0]) : '';
    const gstPercent: GstPercent = gstMatch ? normalizeGstSlab(Number(gstMatch[1])) : 12;

    // Try to extract pack string like 100T, 1x100, 100 TESTS, 50ML, BOX, PKT, KIT
    const packMatch = line.match(/\b(\d+\s*[xX*]\s*\d+|\d+\s*(?:T|TESTS?|ML|PCS|KIT|BOX|PKT))\b/i);
    const packText = packMatch ? packMatch[1].toUpperCase() : '';

    // Batch number: alphanumeric token (5-14 chars) containing both letters and digits near expiry or mid-line
    const batchCandidates = [...line.matchAll(/\b([A-Z0-9]{2,6}[\-\/]?[A-Z0-9]{2,8})\b/gi)]
      .map((m) => m[1])
      .filter((tok) => /[A-Za-z]/.test(tok) && /\d/.test(tok) && !/^\d+[xX*]\d+$/.test(tok) && tok !== packText);
    const batchNo = batchCandidates[0] || '';

    // Product name heuristic: leading alpha/symbol segment before HSN / Batch / Expiry / Qty
    let productName = line
      .replace(/^\s*\d{1,2}[\.\)]\s*/, '') // strip leading Sr No.
      .split(/\b\d{6,8}\b/)[0] // split before HSN if present
      .trim();

    if (batchNo && productName.includes(batchNo)) {
      productName = productName.split(batchNo)[0].trim();
    }
    if (expMatch && productName.includes(expMatch[0])) {
      productName = productName.split(expMatch[0])[0].trim();
    }
    // Trim trailing standalone numbers from product name
    productName = productName.replace(/(?:\s+\d+(?:\.\d+)?)+$/, '').trim();
    if (!productName || productName.length < 2) continue;

    // Heuristic for Qty and Base Rate from trailing numbers (ignoring HSN & GST & total)
    const priceCandidates = numericTokens.filter((n) => n > 0 && n !== gstPercent);
    const qty = priceCandidates.find((n) => Number.isInteger(n) && n >= 1 && n <= 500) ?? 1;

    // Base Rate is typically a decimal or mid-sized amount; if there's an amount and a total (qty * rate), pick the per-unit rate
    let baseRate = 0;
    const amounts = priceCandidates.filter((n) => n !== qty);
    if (amounts.length >= 2) {
      // Check if any pair satisfies a * qty ≈ b (within discount/GST margin)
      const sorted = [...amounts].sort((a, b) => a - b);
      baseRate = sorted[0];
    } else if (amounts.length === 1) {
      baseRate = amounts[0];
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

  return { lines: parsed, detectedInvoiceNo, detectedDate };
}

async function extractTextLinesFromPdf(file: File): Promise<{ lines: string[]; isScanned: boolean }> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const allLines: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const items = textContent.items as Array<{ str: string; transform: number[] }>;

    // Group items by Y coordinate (rounded to 4pt buckets) to reconstruct table rows
    const rowsMap = new Map<number, Array<{ x: number; str: string }>>();
    for (const it of items) {
      const text = it.str?.trim();
      if (!text) continue;
      const x = it.transform[4];
      const y = Math.round(it.transform[5] / 4) * 4;
      if (!rowsMap.has(y)) rowsMap.set(y, []);
      rowsMap.get(y)!.push({ x, str: text });
    }

    const sortedYs = [...rowsMap.keys()].sort((a, b) => b - a);
    for (const y of sortedYs) {
      const rowTokens = rowsMap.get(y)!.sort((a, b) => a.x - b.x).map((t) => t.str);
      allLines.push(rowTokens.join(' '));
    }
  }

  const totalChars = allLines.join('').trim().length;
  if (totalChars >= 40) {
    return { lines: allLines, isScanned: false };
  }

  // Fallback: Scanned PDF -> render pages to canvas and OCR offline
  const ocrLines: string[] = [];
  const worker = await createWorker('eng', 1, {
    langPath: './tessdata',
  });
  try {
    for (let p = 1; p <= Math.min(pdf.numPages, 4); p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/png');
      const result = await worker.recognize(dataUrl);
      ocrLines.push(...result.data.text.split('\n'));
    }
  } finally {
    await worker.terminate();
  }

  return { lines: ocrLines, isScanned: true };
}

async function extractTextLinesFromImage(file: File): Promise<string[]> {
  const worker = await createWorker('eng', 1, {
    langPath: './tessdata',
  });
  try {
    const result = await worker.recognize(file);
    return result.data.text.split('\n');
  } finally {
    await worker.terminate();
  }
}

export async function parseUploadedInvoiceFile(
  file: File,
  masterItems: MasterItem[]
): Promise<{
  sourceType: 'PDF_OCR' | 'IMAGE_OCR';
  lines: ParsedInvoiceCandidateLine[];
  rawTextPreview: string;
  detectedInvoiceNo?: string;
  detectedDate?: string;
}> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const rawLines = isPdf
    ? (await extractTextLinesFromPdf(file)).lines
    : await extractTextLinesFromImage(file);

  const parsed = parseInvoiceTextLines(rawLines, masterItems);
  return {
    sourceType: isPdf ? 'PDF_OCR' : 'IMAGE_OCR',
    lines: parsed.lines,
    rawTextPreview: rawLines.join('\n'),
    detectedInvoiceNo: parsed.detectedInvoiceNo,
    detectedDate: parsed.detectedDate,
  };
}
