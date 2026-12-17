import https from 'node:https';
import type Database from 'better-sqlite3';
import type {
  GeminiInvoiceExtractResult,
  ParsedInvoiceCandidateLine,
} from '@shared/types';
import { matchMasterItem, normalizeGstSlab } from '@shared/itemMatcher';
import { listItems } from '../db/repositories/inventoryRepo';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_HOST = 'generativelanguage.googleapis.com';

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

export function getGeminiConfig(db: Database.Database): GeminiConfig {
  const keyRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'gemini_api_key'`)
    .get() as { value: string } | undefined;
  const modelRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'gemini_model'`)
    .get() as { value: string } | undefined;

  let model = (modelRow?.value || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  if (model === 'gemini-2.5-flash') {
    model = DEFAULT_GEMINI_MODEL;
  }

  return {
    apiKey: (keyRow?.value || process.env.GEMINI_API_KEY || '').trim(),
    model,
  };
}

export function saveGeminiConfig(
  db: Database.Database,
  input: { apiKey?: string; model?: string; clearApiKey?: boolean }
): { configured: boolean; model: string } {
  if (input.clearApiKey) {
    db.prepare(`DELETE FROM app_settings WHERE key = 'gemini_api_key'`).run();
  } else if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('gemini_api_key', ?)`).run(
      input.apiKey.trim()
    );
  }

  if (input.model !== undefined && input.model.trim() !== '') {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('gemini_model', ?)`).run(
      input.model.trim()
    );
  }

  const cfg = getGeminiConfig(db);
  return { configured: cfg.apiKey.length > 0, model: cfg.model };
}

/**
 * Forces IPv4 via node:https to avoid Windows/Node undici IPv6 timeout stalls.
 */
function postGeminiJson<T = unknown>(
  model: string,
  apiKey: string,
  bodyObj: Record<string, unknown>,
  timeoutMs = 120000
): Promise<{ status: number; data: T; rawText: string }> {
  const payload = JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: GEMINI_HOST,
        port: 443,
        path: `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        method: 'POST',
        family: 4,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-goog-api-key': apiKey,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode ?? 0;
          try {
            const parsed = rawText ? (JSON.parse(rawText) as T) : ({} as T);
            resolve({ status, data: parsed, rawText });
          } catch {
            resolve({ status, data: {} as T, rawText });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Gemini API request timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });
    req.on('error', (err) => reject(err));

    req.write(payload);
    req.end();
  });
}

interface RawGeminiLine {
  productName?: string;
  packText?: string;
  qty?: number;
  batchNo?: string;
  expiryMmyy?: string;
  baseRate?: number;
  gstPercent?: number;
}

interface RawGeminiResponsePayload {
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  printedGrandTotal?: number;
  lines?: RawGeminiLine[];
}

function normalizeIsoDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = trimmed.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yyyy}-${dmy[2]}-${dmy[1]}`;
  }
  return undefined;
}

function cleanExpiry(raw?: string): string {
  if (!raw) return '';
  const m = raw.trim().match(/^(\d{1,2})\s*[/\-]\s*(\d{2,4})$/);
  if (!m) return '';
  const mm = m[1].padStart(2, '0');
  const yy = m[2].length === 4 ? m[2].slice(2) : m[2].padStart(2, '0');
  const mNum = Number(mm);
  if (mNum < 1 || mNum > 12) return '';
  return `${mm}/${yy}`;
}

export async function testGeminiConnection(db: Database.Database): Promise<{ ok: boolean; model: string; message: string }> {
  const cfg = getGeminiConfig(db);
  if (!cfg.apiKey) {
    throw new Error('Gemini API key is not configured. Save your API key in Settings first.');
  }

  const res = await postGeminiJson(
    cfg.model,
    cfg.apiKey,
    {
      contents: [{ parts: [{ text: 'Reply with OK' }] }],
      generationConfig: { maxOutputTokens: 64 },
    },
    20000
  );

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Gemini API error (${res.status}): ${res.rawText}`);
  }

  return { ok: true, model: cfg.model, message: `Connected to ${cfg.model} successfully.` };
}

export async function extractInvoiceWithGemini(
  db: Database.Database,
  input: { base64Data: string; mimeType: string }
): Promise<GeminiInvoiceExtractResult> {
  const cfg = getGeminiConfig(db);
  if (!cfg.apiKey) {
    throw new Error('Gemini API key is not set. Configure it in Backups & Settings.');
  }

  const prompt = [
    'You are extracting line items from an Indian diagnostic laboratory supplier tax invoice (such as CHEMEX).',
    'Read the header and EVERY product row in the table accurately.',
    'Rules:',
    '- supplierName: Vendor/issuer name at top (e.g. CHEMEX).',
    '- invoiceNumber: Invoice number (e.g. 1CC001438).',
    '- invoiceDate: Date normalized to YYYY-MM-DD (note Indian invoices use DD/MM/YY or DD/MM/YYYY, e.g. 09/11/26 -> 2026-11-09).',
    '- printedGrandTotal: Final printed Grand Total / Net Payable amount at the bottom of the invoice (e.g. 57644.00).',
    '- For each product row, extract ONLY: productName, packText (e.g. 100PC, 50T, 500ML, 1TEST), qty (numeric), batchNo, expiryMmyy (MM/YY or empty string if "/" or blank), baseRate (pre-GST unit RATE column), and gstPercent (0, 5, 12, or 18 from GST column).',
    '- IGNORE HSN, MRP, Make/Brand, Discount, and row Amount columns when populating baseRate and productName.',
    '- Do not skip any rows in the product table.',
  ].join('\n');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      supplierName: { type: 'STRING' },
      invoiceNumber: { type: 'STRING' },
      invoiceDate: { type: 'STRING' },
      printedGrandTotal: { type: 'NUMBER' },
      lines: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            productName: { type: 'STRING' },
            packText: { type: 'STRING' },
            qty: { type: 'NUMBER' },
            batchNo: { type: 'STRING' },
            expiryMmyy: { type: 'STRING' },
            baseRate: { type: 'NUMBER' },
            gstPercent: { type: 'NUMBER' },
          },
          required: ['productName', 'qty', 'baseRate', 'gstPercent'],
        },
      },
    },
    required: ['lines'],
  };

  const buildRequestBody = (includeMinimalThinking: boolean): Record<string, unknown> => ({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: input.mimeType || 'image/jpeg',
              data: input.base64Data,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema,
      ...(includeMinimalThinking ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : {}),
    },
  });

  const candidateModels = [...new Set([
    cfg.model,
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
  ])];

  let res: { status: number; data: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }; rawText: string } | null = null;
  let modelUsed = cfg.model;

  for (const candidateModel of candidateModels) {
    modelUsed = candidateModel;
    res = await postGeminiJson<{
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    }>(candidateModel, cfg.apiKey, buildRequestBody(true), 120000);

    if (res.status === 400 && res.rawText.toLowerCase().includes('thinking')) {
      res = await postGeminiJson<{
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }>(candidateModel, cfg.apiKey, buildRequestBody(false), 120000);
    }

    if (res.status >= 200 && res.status < 300) {
      break;
    }

    // Retry once after brief pause on transient 503/429 before cascading to next Flash model
    if (res.status === 503 || res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500));
      res = await postGeminiJson<{
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }>(candidateModel, cfg.apiKey, buildRequestBody(true), 120000);
      if (res.status >= 200 && res.status < 300) {
        break;
      }
      continue;
    }

    if (res.status === 404) {
      continue;
    }

    break;
  }

  if (!res || res.status < 200 || res.status >= 300) {
    throw new Error(`Gemini Vision request failed (${res?.status ?? 0}): ${res?.rawText ?? 'No response'}`);
  }

  const rawText = res.data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('Gemini returned an empty response for this invoice.');
  }

  const cleanedJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const payload = JSON.parse(cleanedJson) as RawGeminiResponsePayload;

  const masterItems = listItems(db, false);
  const candidateLines: ParsedInvoiceCandidateLine[] = (payload.lines || [])
    .filter((l) => l.productName && l.productName.trim().length > 0)
    .map((l) => {
      const productName = l.productName!.trim();
      const matched = matchMasterItem(productName, masterItems);
      return {
        rawText: `${productName} | ${l.packText || ''} | Qty ${l.qty ?? 1} | Rate ${l.baseRate ?? 0} | GST ${l.gstPercent ?? 5}%`,
        productName,
        packText: (l.packText || '').trim().toUpperCase(),
        qty: Math.max(0.01, Number(l.qty || 1)),
        batchNo: (l.batchNo || '').trim(),
        expiryMmyy: cleanExpiry(l.expiryMmyy),
        baseRate: Math.max(0, Number(l.baseRate || 0)),
        gstPercent: normalizeGstSlab(Number(l.gstPercent ?? 5)),
        matchedItemId: matched.item?.id ?? null,
        matchedItemName: matched.item?.name ?? null,
        matchConfidence: matched.confidence,
      };
    });

  const printedTotalNum = Number(payload.printedGrandTotal);
  return {
    supplierName: payload.supplierName?.trim() || undefined,
    invoiceNumber: payload.invoiceNumber?.trim() || undefined,
    invoiceDate: normalizeIsoDate(payload.invoiceDate),
    printedGrandTotal:
      Number.isFinite(printedTotalNum) && printedTotalNum > 0 ? printedTotalNum : undefined,
    lines: candidateLines,
    modelUsed,
  };
}
