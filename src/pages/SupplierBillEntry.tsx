import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileUp,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Department,
  GstPercent,
  InvoiceSourceType,
  ItemCategory,
  MasterItem,
  ParsedInvoiceCandidateLine,
  PurchaseInvoiceSummary,
  PurchaseUnit,
  Supplier,
  TrackingMode,
} from '@shared/types';
import { ItemModal } from '../components/ItemModal';
import { parseUploadedInvoiceFile } from '../services/invoiceParser';
import { formatINR, formatNumber, todayYmd } from '../utils/format';

interface DraftLine {
  uid: string;
  item_id: number | '';
  itemSearch: string;
  createAsNew: boolean;
  newItemName: string;
  newItemCategory: ItemCategory;
  newItemTrackingMode: TrackingMode;
  newItemUnit: PurchaseUnit;
  newItemTestsPerPack: number;
  department_id: number;
  qty_purchased: number;
  batch_no: string;
  expiry_mmyy: string;
  base_rate: number;
  gst_percent: GstPercent;
  parsedLabel?: string;
}

const GST_SLABS: GstPercent[] = [0, 5, 12, 18];

function inferNewItemDefaults(
  productName: string,
  packText: string,
  departments: Department[]
): {
  department_id: number;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  purchase_unit: PurchaseUnit;
  tests_per_pack: number;
} {
  const central = departments.find((d) => d.is_central_store === 1) || departments[0];
  const biochem = departments.find((d) => d.code === 'BIOCHEM') || central;
  const immuno = departments.find((d) => d.code === 'IMMUNO') || biochem;
  const upperPack = (packText || '').toUpperCase().trim();
  const upperName = productName.toUpperCase();

  const isImmunoKeyword = /\b(T4|T3|TSH|PROLACTIN|FSH|LH|TORCH|HIV|TRIDOT|TROP|FERRITIN|VITAMIN|HBSAG|HCV|SYPHILIS|TYPHUS|SCRUB|WIDAL|LEPTO|MALARIA)\b/.test(
    upperName
  );
  const isStationeryKeyword = /\b(MARKER|PEN|PENCIL|PAPER|A4|REGISTER|FILE|FOLDER|TAPE|STAPLER|ENVELOPE|STICKER|LABEL)\b/.test(
    upperName
  );

  // Reagents / Test Kits (e.g. 50T, 25T, 20 T, 10T, 5T, 1TEST) stay directly in Immuno / Biochemistry lab stock
  const testMatch = upperPack.match(/^(\d+)\s*(?:T|TESTS?)$/);
  if (testMatch) {
    const tests = Math.max(1, Number(testMatch[1]));
    return {
      department_id: (isImmunoKeyword ? immuno?.id : biochem?.id) ?? 1,
      category: 'Reagents',
      tracking_mode: 'TESTS',
      purchase_unit: 'KIT',
      tests_per_pack: tests,
    };
  }

  // Liquid / Gram consumables (e.g. 500ML, 25ML, 200GM, 4X5ML)
  if (/\d+\s*(?:ML|GM|L)\b/.test(upperPack) || upperName.includes('STAIN') || upperName.includes('OIL') || upperName.includes('AGAR') || upperName.includes('SANITISER') || upperName.includes('SANITIZER')) {
    const isReagentLiquid = upperName.includes('STAIN') || upperName.includes('WIDAL') || upperName.includes('AGAR');
    return {
      department_id: (isReagentLiquid ? (isImmunoKeyword ? immuno?.id : biochem?.id) : central?.id) ?? 1,
      category: isReagentLiquid ? 'Reagents' : 'Daily Use Materials',
      tracking_mode: 'PACK_UNIT',
      purchase_unit: 'BOTTLE',
      tests_per_pack: 1,
    };
  }

  // Pieces / Boxes / Packets (e.g. 100PC, 25 PC, PKT, 1PACK) -> Central Store (Stationery or Daily Use)
  const unit: PurchaseUnit = upperPack.includes('BOX')
    ? 'BOX'
    : upperPack.includes('1PC') || upperName.includes('SCALE')
      ? 'PCS'
      : 'PKT';

  return {
    department_id: central?.id ?? 1,
    category: isStationeryKeyword ? 'Stationery' : 'Daily Use Materials',
    tracking_mode: 'PACK_UNIT',
    purchase_unit: unit,
    tests_per_pack: 1,
  };
}

function makeEmptyLine(defaultDeptId: number): DraftLine {
  return {
    uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    item_id: '',
    itemSearch: '',
    createAsNew: false,
    newItemName: '',
    newItemCategory: 'Daily Use Materials',
    newItemTrackingMode: 'PACK_UNIT',
    newItemUnit: 'PKT',
    newItemTestsPerPack: 1,
    department_id: defaultDeptId,
    qty_purchased: 1,
    batch_no: '',
    expiry_mmyy: '',
    base_rate: 0,
    gst_percent: 12,
  };
}

export const SupplierBillEntry: React.FC = () => {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [items, setItems] = useState<MasterItem[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<PurchaseInvoiceSummary[]>([]);

  const [invoiceDate, setInvoiceDate] = useState(todayYmd());
  const [supplierId, setSupplierId] = useState<number>(0);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [sourceType, setSourceType] = useState<InvoiceSourceType>('MANUAL');
  const [lines, setLines] = useState<DraftLine[]>([]);

  const [duplicateInfo, setDuplicateInfo] = useState<{ isDuplicate: boolean; existingDate?: string }>({
    isDuplicate: false,
  });
  const [parsing, setParsing] = useState(false);
  const [parseProgressText, setParseProgressText] = useState<string>('');
  const [parseMessage, setParseMessage] = useState<string | null>(null);
  const [rawOcrPreview, setRawOcrPreview] = useState<string | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [forceOfflineOcr, setForceOfflineOcr] = useState(false);
  const [lastUploadedFile, setLastUploadedFile] = useState<File | null>(null);
  const [geminiErrorMsg, setGeminiErrorMsg] = useState<string | null>(null);

  // Side-by-Side Split Review & Grand Total Guardrail state
  const [billPreviewUrl, setBillPreviewUrl] = useState<string | null>(null);
  const [billPreviewIsPdf, setBillPreviewIsPdf] = useState(false);
  const [billPreviewName, setBillPreviewName] = useState('');
  const [showSplitPreview, setShowSplitPreview] = useState(true);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [printedGrandTotal, setPrintedGrandTotal] = useState<string>('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Quick "+ New Supplier"
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');

  // Quick "+ New Item" modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemModalInitialName, setItemModalInitialName] = useState('');
  const [itemModalTargetUid, setItemModalTargetUid] = useState<string | null>(null);

  // Selected invoice detail modal
  const [selectedInvoice, setSelectedInvoice] = useState<PurchaseInvoiceSummary | null>(null);
  const [selectedLines, setSelectedLines] = useState<Array<Record<string, unknown>>>([]);

  const loadReferenceData = async () => {
    const [depts, sups, itms, invs, settings] = await Promise.all([
      window.labApi.listDepartments(),
      window.labApi.listSuppliers(),
      window.labApi.listItems(false),
      window.labApi.listRecentInvoices(25),
      window.labApi.getSettingsInfo(),
    ]);
    setDepartments(depts);
    setSuppliers(sups);
    setItems(itms);
    setRecentInvoices(invs);
    setGeminiConfigured(settings.geminiConfigured);

    if (sups.length > 0 && !supplierId) {
      const chemex = sups.find((s) => s.name.toUpperCase() === 'CHEMEX') || sups[0];
      setSupplierId(chemex.id);
    }
    if (depts.length > 0 && lines.length === 0) {
      setLines([makeEmptyLine(depts[0].id)]);
    }
  };

  useEffect(() => {
    void loadReferenceData();
  }, []);

  useEffect(() => {
    return () => {
      if (billPreviewUrl) URL.revokeObjectURL(billPreviewUrl);
    };
  }, [billPreviewUrl]);

  // Duplicate invoice check
  useEffect(() => {
    if (!supplierId || !invoiceNumber.trim()) {
      setDuplicateInfo({ isDuplicate: false });
      return;
    }
    const timer = setTimeout(() => {
      window.labApi.checkDuplicateInvoice(supplierId, invoiceNumber).then(setDuplicateInfo);
    }, 250);
    return () => clearTimeout(timer);
  }, [supplierId, invoiceNumber]);

  const itemMap = useMemo(() => {
    const m = new Map<number, MasterItem>();
    for (const i of items) m.set(i.id, i);
    return m;
  }, [items]);

  const updateLine = (uid: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));
  };

  const handleSelectItem = (uid: string, itemId: number | '') => {
    if (itemId === '') {
      updateLine(uid, { item_id: '' });
      return;
    }
    const item = itemMap.get(itemId);
    updateLine(uid, {
      item_id: itemId,
      createAsNew: false,
      department_id: item?.department_id ?? departments[0]?.id ?? 1,
      base_rate: item && item.current_rate > 0 ? item.current_rate : 0,
    });
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });

  const loadExtractedLinesIntoTable = (
    extractedLines: ParsedInvoiceCandidateLine[],
    sourceLabel: string,
    nextSourceType: InvoiceSourceType,
    detectedSupplier?: string,
    detectedInvoiceNo?: string,
    detectedDate?: string,
    detectedGrandTotal?: number
  ) => {
    setSourceType(nextSourceType);
    if (detectedSupplier) {
      const matchedSupplier = suppliers.find(
        (s) => s.name.toLowerCase() === detectedSupplier.trim().toLowerCase()
      );
      if (matchedSupplier) setSupplierId(matchedSupplier.id);
    }
    if (detectedInvoiceNo && !invoiceNumber.trim()) {
      setInvoiceNumber(detectedInvoiceNo);
    }
    if (detectedDate) {
      setInvoiceDate(detectedDate);
    }
    if (detectedGrandTotal && detectedGrandTotal > 0) {
      setPrintedGrandTotal(String(detectedGrandTotal));
    }

    if (extractedLines.length === 0) {
      setParseMessage(
        'No structured product rows were automatically detected. Review the bill preview on the left or enter lines manually.'
      );
      return;
    }

    const drafted: DraftLine[] = extractedLines.map((c, idx) => {
      const matchedItem = c.matchedItemId ? itemMap.get(c.matchedItemId) : undefined;
      const inferred = inferNewItemDefaults(c.productName, c.packText, departments);
      return {
        uid: `ocr-${Date.now()}-${idx}`,
        item_id: matchedItem ? matchedItem.id : '',
        itemSearch: c.productName,
        createAsNew: !matchedItem,
        newItemName: c.productName,
        newItemCategory: inferred.category,
        newItemTrackingMode: inferred.tracking_mode,
        newItemUnit: inferred.purchase_unit,
        newItemTestsPerPack: inferred.tests_per_pack,
        department_id: matchedItem ? matchedItem.department_id : inferred.department_id,
        qty_purchased: c.qty || 1,
        batch_no: c.batchNo,
        expiry_mmyy: c.expiryMmyy,
        base_rate: c.baseRate,
        gst_percent: c.gstPercent,
        parsedLabel: `${c.productName}${c.packText ? ` (${c.packText})` : ''}`,
      };
    });
    setLines(drafted);
    const matchedCount = drafted.filter((d) => d.item_id !== '').length;
    const unmatchedCount = drafted.length - matchedCount;
    setParseMessage(
      `${sourceLabel}: Extracted ${drafted.length} line(s) (${matchedCount} existing stock matched, ${unmatchedCount} new inventory items ready to auto-register on save). Verify against the bill image on the left.`
    );
  };

  const runOfflineOcrOnFile = async (file: File) => {
    setParsing(true);
    setGeminiErrorMsg(null);
    setParseProgressText('Running Offline OCR...');
    try {
      const result = await parseUploadedInvoiceFile(file, items, (pct, status) => {
        setParseProgressText(`${status} (${pct}%)`);
      });
      setRawOcrPreview(result.rawTextPreview);
      loadExtractedLinesIntoTable(
        result.lines,
        `Offline Parser (${file.name})`,
        result.sourceType,
        undefined,
        result.detectedInvoiceNo,
        result.detectedDate,
        result.detectedGrandTotal
      );
    } catch (err) {
      setParseMessage(
        `Failed to parse invoice file: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setParsing(false);
      setParseProgressText('');
    }
  };

  const processInvoiceFile = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    setLastUploadedFile(file);
    if (billPreviewUrl) URL.revokeObjectURL(billPreviewUrl);
    setBillPreviewUrl(URL.createObjectURL(file));
    setBillPreviewIsPdf(isPdf);
    setBillPreviewName(file.name);
    setShowSplitPreview(true);
    setPreviewZoom(1);

    setParsing(true);
    setParseProgressText('Reading invoice...');
    setParseMessage(null);
    setGeminiErrorMsg(null);
    setRawOcrPreview(null);
    setFeedback(null);

    try {
      if (geminiConfigured && !forceOfflineOcr) {
        try {
          setParseProgressText('Extracting with Gemini Vision...');
          const base64Data = await readFileAsBase64(file);
          const mimeType = file.type || (isPdf ? 'application/pdf' : 'image/jpeg');
          const gemRes = await window.labApi.extractInvoiceWithGemini({ base64Data, mimeType });
          setRawOcrPreview(gemRes.lines.map((l) => l.rawText).join('\n'));
          loadExtractedLinesIntoTable(
            gemRes.lines,
            `Gemini Vision (${gemRes.modelUsed})`,
            isPdf ? 'PDF_OCR' : 'IMAGE_OCR',
            gemRes.supplierName,
            gemRes.invoiceNumber,
            gemRes.invoiceDate,
            gemRes.printedGrandTotal
          );
          return;
        } catch (gemErr) {
          const msg = gemErr instanceof Error ? gemErr.message : String(gemErr);
          setGeminiErrorMsg(`Gemini Vision error: ${msg}`);
          return;
        }
      }

      await runOfflineOcrOnFile(file);
    } finally {
      setParsing(false);
      setParseProgressText('');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processInvoiceFile(file);
    e.target.value = '';
  };

  const handleCreateSupplier = async () => {
    if (!newSupplierName.trim()) return;
    try {
      const created = await window.labApi.createSupplier({ name: newSupplierName });
      setSuppliers((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setSupplierId(created.id);
      setNewSupplierName('');
      setShowNewSupplier(false);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create supplier' });
    }
  };

  const billTotal = useMemo(() => {
    return lines.reduce((sum, l) => {
      const landed = l.base_rate * (1 + l.gst_percent / 100);
      return sum + landed * (l.qty_purchased || 0);
    }, 0);
  }, [lines]);

  const printedTotalNum = Number(printedGrandTotal);
  const hasPrintedTotal = printedGrandTotal.trim() !== '' && Number.isFinite(printedTotalNum) && printedTotalNum > 0;
  const totalDiff = hasPrintedTotal ? billTotal - printedTotalNum : 0;
  const isTotalMatched = hasPrintedTotal && Math.abs(totalDiff) <= 1.0;
  const unmatchedLineCount = useMemo(
    () => lines.filter((l) => l.item_id === '' && (l.parsedLabel || l.base_rate > 0)).length,
    [lines]
  );

  const handleSaveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (duplicateInfo.isDuplicate) {
      setFeedback({
        type: 'err',
        text: `Duplicate invoice #${invoiceNumber} already exists (${duplicateInfo.existingDate}).`,
      });
      return;
    }

    const validLines = lines.filter(
      (l) => l.qty_purchased > 0 && (l.item_id !== '' || (l.createAsNew && l.newItemName.trim() !== ''))
    );
    if (validLines.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Select an existing Master Item or enable "New Inventory" with an Item Name and Qty > 0.',
      });
      return;
    }

    setSaving(true);
    try {
      const saved = await window.labApi.createPurchaseInvoice({
        invoice_date: invoiceDate,
        supplier_id: supplierId,
        invoice_number: invoiceNumber,
        source_type: sourceType,
        notes,
        lines: validLines.map((l) => {
          const basePayload = {
            department_id: l.department_id,
            qty_purchased: Number(l.qty_purchased),
            batch_no: l.batch_no,
            expiry_mmyy: l.expiry_mmyy,
            base_rate: Number(l.base_rate),
            gst_percent: l.gst_percent,
          };
          if (l.item_id !== '') {
            return { ...basePayload, item_id: Number(l.item_id) };
          }
          const landedRate = Number(l.base_rate) * (1 + l.gst_percent / 100);
          return {
            ...basePayload,
            new_item: {
              name: l.newItemName.trim(),
              department_id: l.department_id,
              category: l.newItemCategory,
              tracking_mode: l.newItemTrackingMode,
              purchase_unit: l.newItemUnit,
              tests_per_pack: l.newItemTrackingMode === 'TESTS' ? Math.max(1, l.newItemTestsPerPack) : 1,
              current_rate: landedRate,
              low_stock_threshold: 0,
            },
          };
        }),
      });

      setFeedback({
        type: 'ok',
        text: `Saved Invoice ${saved.invoice_number} (${saved.line_count} items, Total ${formatINR(saved.total_amount)}) atomically.`,
      });
      setInvoiceNumber('');
      setNotes('');
      setSourceType('MANUAL');
      setParseMessage(null);
      setRawOcrPreview(null);
      setPrintedGrandTotal('');
      if (billPreviewUrl) {
        URL.revokeObjectURL(billPreviewUrl);
        setBillPreviewUrl(null);
      }
      setLines([makeEmptyLine(departments[0]?.id ?? 1)]);
      await loadReferenceData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save bill.' });
    } finally {
      setSaving(false);
    }
  };

  const openInvoiceDetails = async (inv: PurchaseInvoiceSummary) => {
    const invLines = (await window.labApi.getInvoiceLines(inv.id)) as Array<Record<string, unknown>>;
    setSelectedInvoice(inv);
    setSelectedLines(invLines);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Supplier Bill Entry</h2>
          <p className="text-xs text-slate-500">
            Enter supplier invoices manually or auto-fill offline from a Photo / PDF bill (GST applies per product)
          </p>
        </div>

        {/* Option A: Photo / PDF Invoice Parser */}
        <div className="flex flex-wrap items-center gap-3">
          {geminiConfigured ? (
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={forceOfflineOcr}
                onChange={(e) => setForceOfflineOcr(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Offline OCR only</span>
            </label>
          ) : (
            <span className="text-[11px] text-amber-700">
              Offline OCR mode (add Gemini API key in Settings for phone photos)
            </span>
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-teal-600 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100">
            <FileUp className="h-4 w-4" />
            <span>
              {parsing
                ? parseProgressText || 'Parsing Invoice...'
                : geminiConfigured && !forceOfflineOcr
                  ? 'Option A: Scan Bill with Gemini Vision'
                  : 'Option A: Upload Photo / PDF Bill'}
            </span>
            <input
              type="file"
              accept=".pdf,image/*"
              disabled={parsing}
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {geminiErrorMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{geminiErrorMsg}</span>
          </div>
          {lastUploadedFile && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={parsing}
                onClick={() => void processInvoiceFile(lastUploadedFile)}
                className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Retry Gemini Vision
              </button>
              <button
                type="button"
                disabled={parsing}
                onClick={() => void runOfflineOcrOnFile(lastUploadedFile)}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
              >
                Try Offline OCR Fallback
              </button>
            </div>
          )}
        </div>
      )}

      {parseMessage && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-xs text-teal-900">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2 font-medium">
              <Sparkles className="h-4 w-4 shrink-0 text-teal-700" />
              <span>{parseMessage}</span>
            </div>
            {rawOcrPreview && (
              <details className="text-right">
                <summary className="cursor-pointer font-semibold underline">View Extracted Text</summary>
                <pre className="mt-2 max-h-40 overflow-auto rounded bg-white p-2 text-left font-mono text-[11px] text-slate-700">
                  {rawOcrPreview}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Split Review Toolbar when an image/PDF is loaded */}
      {billPreviewUrl && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowSplitPreview((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            >
              {showSplitPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showSplitPreview ? 'Hide Bill Preview' : 'Show Bill Preview'}
            </button>
            <span className="font-medium text-slate-600">{billPreviewName}</span>
            {unmatchedLineCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" />
                {unmatchedLineCount} Unmatched Item(s) (highlighted yellow)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 font-medium text-slate-700">
              <span>Printed Grand Total (₹):</span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={printedGrandTotal}
                onChange={(e) => setPrintedGrandTotal(e.target.value)}
                placeholder="e.g. 57644.00"
                className="w-32 rounded border border-slate-300 px-2 py-1 text-right font-mono text-xs focus:border-teal-600 focus:outline-none"
              />
            </label>

            {hasPrintedTotal && (
              isTotalMatched ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  100% Matched
                  {Math.abs(totalDiff) >= 0.01 && (
                    <span className="font-mono text-[10px] opacity-80">
                      (Round-off {totalDiff > 0 ? '+' : ''}{formatINR(totalDiff)})
                    </span>
                  )}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 font-semibold text-red-800">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Mismatch: {totalDiff > 0 ? '+' : ''}
                  {formatINR(totalDiff)} vs Printed Total
                </span>
              )
            )}
          </div>
        </div>
      )}

      {/* Side-by-Side Split Review Screen (Left: Bill Image/PDF, Right: Editable Table) */}
      <div className={billPreviewUrl && showSplitPreview ? 'grid grid-cols-1 gap-5 xl:grid-cols-12' : ''}>
        {billPreviewUrl && showSplitPreview && (
          <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:col-span-5 xl:sticky xl:top-4 xl:max-h-[calc(100vh-140px)]">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <span className="font-semibold text-slate-800">Original Bill Preview</span>
              {!billPreviewIsPdf && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                    className="rounded border border-slate-300 bg-white p-1 hover:bg-slate-100"
                    title="Zoom Out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom(1)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] hover:bg-slate-100"
                  >
                    {Math.round(previewZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                    className="rounded border border-slate-300 bg-white p-1 hover:bg-slate-100"
                    title="Zoom In"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-3">
              {billPreviewIsPdf ? (
                <iframe
                  src={billPreviewUrl}
                  title="Uploaded Invoice PDF"
                  className="h-[680px] w-full rounded border border-slate-200 bg-white"
                />
              ) : (
                <div className="flex justify-center">
                  <img
                    src={billPreviewUrl}
                    alt="Uploaded Supplier Bill"
                    style={{ width: `${previewZoom * 100}%`, maxWidth: 'none' }}
                    className="rounded border border-slate-200 bg-white shadow-sm"
                  />
                </div>
              )}
            </div>
          </div>
        )}

      {/* Bill Header + Editable Table */}
      <form
        onSubmit={handleSaveBill}
        className={`space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${
          billPreviewUrl && showSplitPreview ? 'xl:col-span-7' : ''
        }`}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Invoice Date *</label>
            <input
              type="date"
              required
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Supplier *</label>
              <button
                type="button"
                onClick={() => setShowNewSupplier((v) => !v)}
                className="text-[11px] font-semibold text-teal-700 hover:underline"
              >
                + Add Supplier
              </button>
            </div>
            {showNewSupplier ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Supplier name"
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={handleCreateSupplier}
                  className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Add
                </button>
              </div>
            ) : (
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Invoice Number *</label>
            <input
              type="text"
              required
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="e.g., CMX-2026-1205"
              className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none ${
                duplicateInfo.isDuplicate
                  ? 'border-red-500 bg-red-50 text-red-900'
                  : 'border-slate-300 focus:border-teal-600'
              }`}
            />
            {duplicateInfo.isDuplicate && (
              <p className="mt-1 text-[11px] font-medium text-red-600">
                Duplicate invoice already recorded on {duplicateInfo.existingDate}!
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Challan / remarks"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Option B: Fast Keyboard-Friendly Entry Table */}
        <div className="overflow-x-auto pt-2">
          <table className="w-full min-w-[980px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-2 py-2.5 font-semibold">Item Name (NOP)</th>
                <th className="px-2 py-2.5 font-semibold">Dept</th>
                <th className="w-20 px-2 py-2.5 font-semibold">Qty</th>
                <th className="w-28 px-2 py-2.5 font-semibold">Batch No.</th>
                <th className="w-24 px-2 py-2.5 font-semibold">Expiry MM/YY</th>
                <th className="w-28 px-2 py-2.5 font-semibold">Base Rate (₹)</th>
                <th className="w-24 px-2 py-2.5 font-semibold">GST %</th>
                <th className="px-2 py-2.5 text-right font-semibold">Landed Rate</th>
                <th className="px-2 py-2.5 text-right font-semibold">Added</th>
                <th className="px-2 py-2.5 text-right font-semibold">New Rate/Unit</th>
                <th className="w-10 px-2 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((line) => {
                const item = line.item_id !== '' ? itemMap.get(Number(line.item_id)) : undefined;
                const isNewInventory = line.item_id === '' && line.createAsNew;
                const isUnmatched = line.item_id === '' && Boolean(line.parsedLabel || line.base_rate > 0 || line.createAsNew);
                const landedUnitCost = line.base_rate * (1 + line.gst_percent / 100);
                const activeMode = item ? item.tracking_mode : line.newItemTrackingMode;
                const activeTestsPerPack = item
                  ? item.tests_per_pack
                  : isNewInventory
                    ? Math.max(1, line.newItemTestsPerPack)
                    : 1;
                const multiplier = activeMode === 'TESTS' ? activeTestsPerPack : 1;
                const addedQty = (line.qty_purchased || 0) * multiplier;
                const ratePerTracking = landedUnitCost / multiplier;
                const unitLabel = item
                  ? item.tracking_mode === 'TESTS'
                    ? 'Tests'
                    : item.purchase_unit
                  : isNewInventory
                    ? line.newItemTrackingMode === 'TESTS'
                      ? 'Tests'
                      : line.newItemUnit
                    : 'Units';

                return (
                  <tr
                    key={line.uid}
                    className={`align-top ${
                      isUnmatched
                        ? 'bg-amber-50/90 hover:bg-amber-100/70'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className={`px-2 py-2 ${isUnmatched ? 'border-l-4 border-l-amber-400' : ''}`}>
                      <div className="flex items-center gap-1">
                        <select
                          value={line.item_id}
                          onChange={(e) => {
                            const val = e.target.value ? Number(e.target.value) : '';
                            if (val === '') {
                              updateLine(line.uid, {
                                item_id: '',
                                createAsNew: true,
                                newItemName: line.newItemName || line.itemSearch || '',
                              });
                            } else {
                              handleSelectItem(line.uid, val);
                            }
                          }}
                          className={`w-48 rounded border px-2 py-1.5 text-xs focus:border-teal-600 focus:outline-none ${
                            isUnmatched
                              ? 'border-amber-400 bg-amber-50 font-medium text-amber-950'
                              : 'border-slate-300'
                          }`}
                        >
                          <option value="">
                            {isNewInventory ? '★ New Inventory (Auto-Add)' : '-- Select Item --'}
                          </option>
                          {items.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.name} ({it.purchase_unit}
                              {it.tracking_mode === 'TESTS' ? ` · ${it.tests_per_pack}T` : ''})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          title="Quick + New Item Modal"
                          onClick={() => {
                            setItemModalTargetUid(line.uid);
                            setItemModalInitialName(line.newItemName || line.itemSearch || '');
                            setItemModalOpen(true);
                          }}
                          className="rounded border border-slate-300 bg-slate-50 px-1.5 py-1.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                        >
                          +New
                        </button>
                      </div>

                      {isNewInventory && (
                        <div className="mt-1.5 space-y-1 rounded border border-amber-300 bg-white/80 p-1.5 text-[10px]">
                          <input
                            type="text"
                            value={line.newItemName}
                            onChange={(e) => updateLine(line.uid, { newItemName: e.target.value })}
                            placeholder="New inventory name"
                            className="w-full rounded border border-amber-300 px-1.5 py-0.5 font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-1">
                            <select
                              value={line.newItemTrackingMode}
                              onChange={(e) => {
                                const mode = e.target.value as TrackingMode;
                                updateLine(line.uid, {
                                  newItemTrackingMode: mode,
                                  newItemCategory: mode === 'TESTS' ? 'Reagents' : 'Daily Use Materials',
                                  newItemUnit: mode === 'TESTS' ? 'KIT' : line.newItemUnit,
                                });
                              }}
                              className="rounded border border-slate-300 px-1 py-0.5"
                            >
                              <option value="PACK_UNIT">Pack/Unit</option>
                              <option value="TESTS">By Tests</option>
                            </select>
                            <select
                              value={line.newItemUnit}
                              onChange={(e) =>
                                updateLine(line.uid, { newItemUnit: e.target.value as PurchaseUnit })
                              }
                              className="rounded border border-slate-300 px-1 py-0.5"
                            >
                              <option value="PKT">PKT</option>
                              <option value="BOX">BOX</option>
                              <option value="PCS">PCS</option>
                              <option value="KIT">KIT</option>
                              <option value="BOTTLE">BOTTLE</option>
                            </select>
                            {line.newItemTrackingMode === 'TESTS' && (
                              <input
                                type="number"
                                min={1}
                                value={line.newItemTestsPerPack}
                                onChange={(e) =>
                                  updateLine(line.uid, { newItemTestsPerPack: Number(e.target.value) || 1 })
                                }
                                title="Tests per Pack"
                                className="w-12 rounded border border-slate-300 px-1 py-0.5 text-right font-mono"
                              />
                            )}
                          </div>
                        </div>
                      )}

                      {line.parsedLabel && (
                        <p className={`mt-1 text-[10px] ${isUnmatched ? 'font-semibold text-amber-800' : 'text-slate-500'}`}>
                          {isUnmatched ? `New Inventory: ${line.parsedLabel}` : `OCR: ${line.parsedLabel}`}
                        </p>
                      )}
                    </td>

                    <td className="px-2 py-2">
                      <select
                        value={line.department_id}
                        onChange={(e) => updateLine(line.uid, { department_id: Number(e.target.value) })}
                        className="w-32 rounded border border-slate-300 px-2 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="px-2 py-2">
                      <input
                        type="number"
                        min={0.01}
                        step="any"
                        value={line.qty_purchased}
                        onChange={(e) => updateLine(line.uid, { qty_purchased: Number(e.target.value) })}
                        className="w-20 rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs focus:border-teal-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2">
                      <input
                        type="text"
                        value={line.batch_no}
                        onChange={(e) => updateLine(line.uid, { batch_no: e.target.value })}
                        placeholder="Batch"
                        className="w-28 rounded border border-slate-300 px-2 py-1.5 font-mono text-xs focus:border-teal-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2">
                      <input
                        type="text"
                        value={line.expiry_mmyy}
                        onChange={(e) => updateLine(line.uid, { expiry_mmyy: e.target.value })}
                        placeholder="MM/YY"
                        className="w-24 rounded border border-slate-300 px-2 py-1.5 font-mono text-xs focus:border-teal-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.base_rate}
                        onChange={(e) => updateLine(line.uid, { base_rate: Number(e.target.value) })}
                        className="w-28 rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs focus:border-teal-600 focus:outline-none"
                      />
                    </td>

                    <td className="px-2 py-2">
                      <select
                        value={line.gst_percent}
                        onChange={(e) => updateLine(line.uid, { gst_percent: Number(e.target.value) as GstPercent })}
                        className="w-20 rounded border border-slate-300 px-2 py-1.5 font-mono text-xs focus:border-teal-600 focus:outline-none"
                      >
                        {GST_SLABS.map((g) => (
                          <option key={g} value={g}>
                            {g}%
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="px-2 py-2.5 text-right font-mono text-slate-800">
                      {formatINR(landedUnitCost)}
                    </td>

                    <td className="px-2 py-2.5 text-right font-mono font-semibold text-emerald-700">
                      +{formatNumber(addedQty)} {unitLabel}
                    </td>

                    <td className="px-2 py-2.5 text-right font-mono text-slate-900">
                      {formatINR(ratePerTracking)}
                    </td>

                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) =>
                            prev.length > 1 ? prev.filter((l) => l.uid !== line.uid) : prev
                          )
                        }
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={() => setLines((prev) => [...prev, makeEmptyLine(departments[0]?.id ?? 1)])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-4 w-4" />
            Add Row
          </button>

          <div className="flex flex-wrap items-center gap-4">
            {hasPrintedTotal && (
              <div className="text-right">
                <span className="text-[11px] text-slate-500">Printed Total</span>
                <p className="font-mono text-sm font-semibold text-slate-700">
                  {formatINR(printedTotalNum)}
                </p>
              </div>
            )}
            <div className="text-right">
              <span className="text-xs text-slate-500">Extracted Total (Incl. GST)</span>
              <p
                className={`text-lg font-bold ${
                  hasPrintedTotal
                    ? isTotalMatched
                      ? 'text-emerald-700'
                      : 'text-red-700'
                    : 'text-slate-900'
                }`}
              >
                {formatINR(billTotal)}
              </p>
            </div>
            <button
              type="submit"
              disabled={saving || duplicateInfo.isDuplicate}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-5 py-2.5 text-xs font-semibold text-white shadow hover:bg-teal-700 disabled:opacity-50"
            >
              <Receipt className="h-4 w-4" />
              {saving ? 'Saving Bill...' : 'Confirm & Save Bill'}
            </button>
          </div>
        </div>
      </form>
      </div>

      {/* Recent Invoices */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-900">Recent Supplier Bills</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2">Date</th>
                <th className="py-2">Supplier</th>
                <th className="py-2">Invoice #</th>
                <th className="py-2">Source</th>
                <th className="py-2 text-right">Items</th>
                <th className="py-2 text-right">Total (Incl. GST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentInvoices.map((inv) => (
                <tr
                  key={inv.id}
                  onClick={() => openInvoiceDetails(inv)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="py-2.5 font-mono text-slate-600">{inv.invoice_date}</td>
                  <td className="py-2.5 font-medium text-slate-800">{inv.supplier_name}</td>
                  <td className="py-2.5 font-mono text-teal-700 underline">{inv.invoice_number}</td>
                  <td className="py-2.5">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                      {inv.source_type}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">{inv.line_count}</td>
                  <td className="py-2.5 text-right font-mono font-semibold text-slate-900">
                    {formatINR(inv.total_amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice Details Modal */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-3xl rounded-xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {selectedInvoice.supplier_name} — Invoice #{selectedInvoice.invoice_number}
                </h3>
                <p className="text-xs text-slate-500">Date: {selectedInvoice.invoice_date}</p>
              </div>
              <button
                onClick={() => setSelectedInvoice(null)}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Item</th>
                    <th className="py-2">Dept</th>
                    <th className="py-2 text-right">Qty</th>
                    <th className="py-2">Batch / Exp</th>
                    <th className="py-2 text-right">Base Rate</th>
                    <th className="py-2 text-right">GST</th>
                    <th className="py-2 text-right">Added</th>
                    <th className="py-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedLines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2 font-medium">{String(l.item_name)}</td>
                      <td className="py-2">{String(l.department_name)}</td>
                      <td className="py-2 text-right font-mono">{Number(l.qty_purchased)}</td>
                      <td className="py-2 font-mono">
                        {String(l.batch_no || '—')} {l.expiry_mmyy ? `(${String(l.expiry_mmyy)})` : ''}
                      </td>
                      <td className="py-2 text-right font-mono">{formatINR(Number(l.base_rate))}</td>
                      <td className="py-2 text-right font-mono">{Number(l.gst_percent)}%</td>
                      <td className="py-2 text-right font-mono text-emerald-700">
                        +{formatNumber(Number(l.units_added))}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {formatINR(Number(l.line_total))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Quick + New Item Modal */}
      <ItemModal
        open={itemModalOpen}
        initialName={itemModalInitialName}
        departments={departments}
        onClose={() => setItemModalOpen(false)}
        onSaved={(newItem) => {
          setItems((prev) => [...prev, newItem].sort((a, b) => a.name.localeCompare(b.name)));
          if (itemModalTargetUid) {
            updateLine(itemModalTargetUid, {
              item_id: newItem.id,
              department_id: newItem.department_id,
              base_rate: newItem.current_rate,
            });
          }
        }}
      />
    </div>
  );
};
