import crypto from 'node:crypto';
import https from 'node:https';
import type { BrowserWindow } from 'electron';
import { Bot, InlineKeyboard } from 'grammy';
import type Database from 'better-sqlite3';
import type {
  ItemCategory,
  MasterItem,
  PurchaseUnit,
  TelegramBotStatus,
} from '@shared/types';
import { matchMasterItem } from '@shared/itemMatcher';
import {
  createPettyStockEntry,
  createStoreIssue,
  listDepartments,
  listItems,
  logTelegramActivity,
  saveMonthCounts,
} from '../db/repositories/inventoryRepo';
import { getGeminiConfig } from './geminiInvoiceService';

interface ParsedStaffCommand {
  actionType: 'PETTY_IN' | 'ISSUE' | 'COUNT';
  itemName: string;
  departmentName?: string;
  category?: ItemCategory;
  purchaseUnit?: PurchaseUnit;
  qty?: number;
  unitRate?: number;
  shelfQty?: number;
  inMachineQty?: number;
  notes?: string;
}

interface PendingTelegramAction {
  id: string;
  telegramUserId: string;
  telegramUsername: string;
  rawMessage: string;
  parsed: ParsedStaffCommand;
  matchedItem: MasterItem | null;
  targetDepartmentId: number;
  targetDepartmentName: string;
  expiresAt: number;
}

let activeBot: Bot | null = null;
let botStatus: TelegramBotStatus = {
  running: false,
  authorizedCount: 0,
};

const pendingActions = new Map<string, PendingTelegramAction>();

function pruneExpiredPending(): void {
  const now = Date.now();
  for (const [k, v] of pendingActions.entries()) {
    if (v.expiresAt <= now) pendingActions.delete(k);
  }
}

export function getTelegramConfig(db: Database.Database): {
  botToken: string;
  authorizedIds: string[];
  authorizedIdsRaw: string;
} {
  const tokenRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'telegram_bot_token'`)
    .get() as { value: string } | undefined;
  const idsRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'telegram_authorized_ids'`)
    .get() as { value: string } | undefined;

  const authorizedIdsRaw = (idsRow?.value || '').trim();
  const authorizedIds = authorizedIdsRaw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));

  return {
    botToken: (tokenRow?.value || '').trim(),
    authorizedIds,
    authorizedIdsRaw,
  };
}

export function saveTelegramConfig(
  db: Database.Database,
  input: { botToken?: string; authorizedIds?: string; clearToken?: boolean }
): { configured: boolean; authorizedIdsRaw: string } {
  if (input.clearToken) {
    db.prepare(`DELETE FROM app_settings WHERE key = 'telegram_bot_token'`).run();
  } else if (input.botToken !== undefined && input.botToken.trim() !== '') {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('telegram_bot_token', ?)`).run(
      input.botToken.trim()
    );
  }

  if (input.authorizedIds !== undefined) {
    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value) VALUES ('telegram_authorized_ids', ?)`
    ).run(input.authorizedIds.trim());
  }

  const cfg = getTelegramConfig(db);
  return { configured: cfg.botToken.length > 0, authorizedIdsRaw: cfg.authorizedIdsRaw };
}

export function getTelegramBotStatus(): TelegramBotStatus {
  return botStatus;
}

function normalizeUnit(raw?: string): PurchaseUnit {
  const u = (raw || '').toUpperCase().trim();
  if (u.startsWith('BOX')) return 'BOX';
  if (u.startsWith('KIT')) return 'KIT';
  if (u.startsWith('BOT')) return 'BOTTLE';
  if (u.startsWith('PC') || u.startsWith('PIECE') || u.startsWith('NO')) return 'PCS';
  return 'PKT';
}

function normalizeCategory(raw?: string): ItemCategory {
  const c = (raw || '').toLowerCase();
  if (c.includes('reag')) return 'Reagents';
  if (c.includes('daily') || c.includes('consum')) return 'Daily Use Materials';
  return 'Stationery';
}

function parseByKeywords(text: string): ParsedStaffCommand | null {
  const clean = text.replace(/\s+/g, ' ').trim();

  // 1. ISSUE: "Issue 2 box Plain Vial to Immuno" / "Issue 5 A4 Paper to Biochem"
  const issueMatch = clean.match(
    /^(?:issue|send|transfer|give)\s+(\d+(?:\.\d+)?)\s*(?:(boxes?|box|pkts?|packets?|pcs|pieces?|kits?|bottles?)\s+)?(.+?)\s+to\s+([a-zA-Z ]+)$/i
  );
  if (issueMatch) {
    return {
      actionType: 'ISSUE',
      qty: Number(issueMatch[1]),
      purchaseUnit: issueMatch[2] ? normalizeUnit(issueMatch[2]) : undefined,
      itemName: issueMatch[3].trim(),
      departmentName: issueMatch[4].trim(),
    };
  }

  // 2. COUNT: "Biochem T4 shelf 100 machine 48" or "Central Store Syringe 5 ml 18"
  const countShelfMachine = clean.match(
    /^(biochem(?:istry)?|immuno|central\s*store|store)\s+(.+?)\s+(?:shelf|fridge|refrigerator)\s+(\d+(?:\.\d+)?)\s+(?:machine|mac|analyzer)\s+(\d+(?:\.\d+)?)$/i
  );
  if (countShelfMachine) {
    return {
      actionType: 'COUNT',
      departmentName: countShelfMachine[1].trim(),
      itemName: countShelfMachine[2].trim(),
      shelfQty: Number(countShelfMachine[3]),
      inMachineQty: Number(countShelfMachine[4]),
    };
  }

  const countSimple = clean.match(
    /^(biochem(?:istry)?|immuno|central\s*store|store)\s+(.+?)\s+(?:count|remaining|stock)\s+(\d+(?:\.\d+)?)$/i
  );
  if (countSimple) {
    return {
      actionType: 'COUNT',
      departmentName: countSimple[1].trim(),
      itemName: countSimple[2].trim(),
      shelfQty: Number(countSimple[3]),
      inMachineQty: 0,
    };
  }

  // 3. PETTY_IN: "Add 4 pkt Marker Pen category Stationery at 120" / "Received 5 pcs Register Book"
  const pettyMatch = clean.match(
    /^(?:add|received|receive|inward|new\s*item|new|stock\s*in)\s+(\d+(?:\.\d+)?)\s*(?:(boxes?|box|pkts?|packets?|pcs|pieces?|kits?|bottles?)\s+)?(.+)$/i
  );
  if (pettyMatch) {
    let rest = pettyMatch[3].trim();
    let category: ItemCategory | undefined;
    let unitRate: number | undefined;
    let departmentName: string | undefined;

    const catMatch = rest.match(/\bcategory\s+(stationery|daily\s*use(?:\s*materials)?|reagents?)\b/i);
    if (catMatch) {
      category = normalizeCategory(catMatch[1]);
      rest = rest.replace(catMatch[0], '').trim();
    }

    const rateMatch = rest.match(/\b(?:at|rate|rs|₹)\s*(\d+(?:\.\d+)?)\b/i);
    if (rateMatch) {
      unitRate = Number(rateMatch[1]);
      rest = rest.replace(rateMatch[0], '').trim();
    }

    const deptMatch = rest.match(/\b(?:in|to|for)\s+(central\s*store|store|biochem(?:istry)?|immuno)\b/i);
    if (deptMatch) {
      departmentName = deptMatch[1].trim();
      rest = rest.replace(deptMatch[0], '').trim();
    }

    if (rest.length > 0) {
      return {
        actionType: 'PETTY_IN',
        qty: Number(pettyMatch[1]),
        purchaseUnit: pettyMatch[2] ? normalizeUnit(pettyMatch[2]) : 'PKT',
        itemName: rest,
        category: category ?? 'Stationery',
        unitRate,
        departmentName,
      };
    }
  }

  return null;
}

async function parseWithGeminiFallback(
  db: Database.Database,
  text: string
): Promise<ParsedStaffCommand | null> {
  const cfg = getGeminiConfig(db);
  if (!cfg.apiKey) return null;

  const items = listItems(db, false)
    .slice(0, 80)
    .map((i) => `${i.name} (${i.department_name}, ${i.purchase_unit})`)
    .join('; ');

  const prompt = [
    'Parse this lab staff Telegram message into a structured inventory command.',
    `Existing Master Items: ${items}`,
    `Message: "${text}"`,
    'Action types:',
    '- PETTY_IN: ad-hoc/stationery item arriving (e.g. "Add 4 pkt Marker Pen", "Received 5 registers"). Default category "Stationery" unless specified ("Daily Use Materials" or "Reagents").',
    '- ISSUE: transfer from Central Store to Biochemistry or Immuno (e.g. "Issue 2 box Plain Vial to Immuno").',
    '- COUNT: month-end/spot count (e.g. "Biochem T4 shelf 100 machine 48").',
  ].join('\n');

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          actionType: { type: 'STRING', enum: ['PETTY_IN', 'ISSUE', 'COUNT'] },
          itemName: { type: 'STRING' },
          departmentName: { type: 'STRING' },
          category: { type: 'STRING', enum: ['Stationery', 'Daily Use Materials', 'Reagents'] },
          purchaseUnit: { type: 'STRING', enum: ['PKT', 'BOX', 'PCS', 'KIT', 'BOTTLE'] },
          qty: { type: 'NUMBER' },
          unitRate: { type: 'NUMBER' },
          shelfQty: { type: 'NUMBER' },
          inMachineQty: { type: 'NUMBER' },
        },
        required: ['actionType', 'itemName'],
      },
    },
  });

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: 'generativelanguage.googleapis.com',
        port: 443,
        path: `/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
        method: 'POST',
        family: 4,
        timeout: 15000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'x-goog-api-key': cfg.apiKey,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const json = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
              candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            };
            const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
            if (!raw) return resolve(null);
            const parsed = JSON.parse(raw) as ParsedStaffCommand;
            resolve(parsed.itemName ? parsed : null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.write(body);
    req.end();
  });
}

function resolveDepartment(db: Database.Database, rawDept?: string) {
  const depts = listDepartments(db);
  const central = depts.find((d) => d.is_central_store === 1) || depts[0];
  if (!rawDept) return central;
  const lower = rawDept.toLowerCase();
  return (
    depts.find(
      (d) =>
        d.name.toLowerCase() === lower ||
        (lower.includes('bio') && d.code === 'BIOCHEM') ||
        (lower.includes('imm') && d.code === 'IMMUNO') ||
        ((lower.includes('central') || lower.includes('store')) && d.is_central_store === 1)
    ) || central
  );
}

function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function stopTelegramBot(): Promise<void> {
  if (activeBot) {
    try {
      await activeBot.stop();
    } catch {
      // Ignore stop error
    }
    activeBot = null;
  }
  botStatus = {
    ...botStatus,
    running: false,
  };
}

export async function startOrRestartTelegramBot(
  getDb: () => Database.Database,
  getMainWindow: () => BrowserWindow | null
): Promise<TelegramBotStatus> {
  await stopTelegramBot();

  const db = getDb();
  const cfg = getTelegramConfig(db);
  botStatus = {
    running: false,
    authorizedCount: cfg.authorizedIds.length,
  };

  if (!cfg.botToken) {
    return botStatus;
  }

  const bot = new Bot(cfg.botToken);

  bot.command('myid', async (ctx) => {
    const uid = String(ctx.from?.id ?? '');
    await ctx.reply(`Your Telegram User ID: \`${uid}\`\nShare this ID with the lab Admin to authorize mobile updates.`, {
      parse_mode: 'Markdown',
    });
  });

  bot.command(['start', 'help'], async (ctx) => {
    const uid = String(ctx.from?.id ?? '');
    await ctx.reply(
      [
        `Lab Inventory Bot (Your ID: ${uid})`,
        '',
        'Examples:',
        '1. Petty / Stationery Inward:',
        '   Add 4 pkt Marker Pen category Stationery',
        '   Received 5 pcs Register Book at 120',
        '2. Central Store Issue:',
        '   Issue 2 box Plain Vial to Immuno',
        '3. Month-End Count:',
        '   Biochem T4 shelf 100 machine 48',
      ].join('\n')
    );
  });

  bot.on('message:text', async (ctx) => {
    const uid = String(ctx.from?.id ?? '');
    const username = ctx.from?.username || ctx.from?.first_name || uid;
    const latestCfg = getTelegramConfig(getDb());

    if (!latestCfg.authorizedIds.includes(uid)) {
      await ctx.reply(
        `Access denied. Your Telegram ID (${uid}) is not in the Authorized Staff list.`
      );
      return;
    }

    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) return;

    const currentDb = getDb();
    let parsed = parseByKeywords(text);
    if (!parsed) {
      parsed = await parseWithGeminiFallback(currentDb, text);
    }

    if (!parsed) {
      await ctx.reply(
        'Could not understand that update. Examples:\n• Add 4 pkt Marker Pen category Stationery\n• Issue 2 box Plain Vial to Immuno\n• Biochem T4 shelf 100 machine 48'
      );
      return;
    }

    const masterItems = listItems(currentDb, false);
    const match = matchMasterItem(parsed.itemName, masterItems);

    if ((parsed.actionType === 'ISSUE' || parsed.actionType === 'COUNT') && !match.item) {
      await ctx.reply(
        `Item "${parsed.itemName}" was not found in the Master Item List. Use "Add <qty> <unit> ${parsed.itemName} category <Category>" first or add it on the desktop.`
      );
      return;
    }

    const targetDept =
      parsed.actionType === 'PETTY_IN'
        ? resolveDepartment(currentDb, parsed.departmentName || 'Central Store')
        : parsed.actionType === 'ISSUE'
          ? resolveDepartment(currentDb, parsed.departmentName || 'Biochemistry')
          : resolveDepartment(currentDb, parsed.departmentName || match.item?.department_name);

    pruneExpiredPending();
    const actionId = crypto.randomBytes(6).toString('hex');
    pendingActions.set(actionId, {
      id: actionId,
      telegramUserId: uid,
      telegramUsername: username,
      rawMessage: text,
      parsed,
      matchedItem: match.item,
      targetDepartmentId: targetDept.id,
      targetDepartmentName: targetDept.name,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });

    let summaryLines: string[] = [];
    if (parsed.actionType === 'PETTY_IN') {
      const unitLabel = match.item ? match.item.purchase_unit : parsed.purchaseUnit || 'PKT';
      const catLabel = match.item ? match.item.category : parsed.category || 'Stationery';
      summaryLines = [
        `Action: Petty Stock Inward (${match.item ? 'Existing Item' : 'NEW Item'})`,
        `Item: ${match.item ? match.item.name : parsed.itemName.toUpperCase()}`,
        `Category: ${catLabel}`,
        `Department: ${targetDept.name}`,
        `Qty: +${parsed.qty ?? 1} ${unitLabel}`,
        ...(parsed.unitRate ? [`Rate: ₹${parsed.unitRate}`] : []),
      ];
    } else if (parsed.actionType === 'ISSUE') {
      summaryLines = [
        `Action: Central Store Issue`,
        `Item: ${match.item!.name}`,
        `Issued To: ${targetDept.name}`,
        `Qty: ${parsed.qty ?? 1} ${match.item!.purchase_unit}`,
      ];
    } else {
      const shelf = parsed.shelfQty ?? 0;
      const machine = match.item!.tracking_mode === 'TESTS' ? parsed.inMachineQty ?? 0 : 0;
      const unitLabel = match.item!.tracking_mode === 'TESTS' ? 'Tests' : match.item!.purchase_unit;
      summaryLines = [
        `Action: Month-End Stock Count`,
        `Department: ${targetDept.name}`,
        `Item: ${match.item!.name}`,
        `Fridge/Shelf: ${shelf} + Machine: ${machine} = ${shelf + machine} ${unitLabel}`,
      ];
    }

    const kb = new InlineKeyboard()
      .text('✓ Confirm', `tg_confirm:${actionId}`)
      .text('✕ Cancel', `tg_cancel:${actionId}`);

    await ctx.reply(`Please confirm update:\n\n${summaryLines.join('\n')}`, {
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^tg_(confirm|cancel):([a-f0-9]+)$/, async (ctx) => {
    const mode = ctx.match[1];
    const actionId = ctx.match[2];
    const uid = String(ctx.from?.id ?? '');
    const pending = pendingActions.get(actionId);

    if (!pending) {
      await ctx.answerCallbackQuery({ text: 'This request expired or was already handled.' });
      return;
    }
    if (pending.telegramUserId !== uid) {
      await ctx.answerCallbackQuery({ text: 'Only the sender can confirm this action.' });
      return;
    }

    pendingActions.delete(actionId);

    if (mode === 'cancel') {
      await ctx.answerCallbackQuery({ text: 'Cancelled' });
      await ctx.editMessageText('✕ Cancelled — no changes were written to stock.');
      return;
    }

    const currentDb = getDb();
    const now = new Date();
    const ymd = todayYmd();

    try {
      let resultText = '';
      let refTable = '';
      let refId: number | undefined;

      if (pending.parsed.actionType === 'PETTY_IN') {
        const res = createPettyStockEntry(currentDb, {
          entry_date: ymd,
          item_id: pending.matchedItem?.id,
          new_item: pending.matchedItem
            ? undefined
            : {
                name: pending.parsed.itemName.trim().toUpperCase(),
                department_id: pending.targetDepartmentId,
                category: pending.parsed.category || 'Stationery',
                tracking_mode: pending.parsed.category === 'Reagents' ? 'TESTS' : 'PACK_UNIT',
                purchase_unit: pending.parsed.purchaseUnit || 'PKT',
                tests_per_pack: 1,
                current_rate: pending.parsed.unitRate || 0,
                low_stock_threshold: 0,
              },
          department_id: pending.targetDepartmentId,
          qty: pending.parsed.qty ?? 1,
          unit_rate: pending.parsed.unitRate,
          source: 'TELEGRAM',
          staff_telegram_id: uid,
          notes: `Telegram Petty Inward by @${pending.telegramUsername}`,
        });
        refTable = 'petty_stock_entries';
        refId = res.id;
        const unitLabel = res.item.tracking_mode === 'TESTS' ? 'Tests' : res.item.purchase_unit;
        resultText = `✓ Saved Petty Inward: +${res.units_added} ${unitLabel} ${res.item.name} (${res.department_name}).\nCurrent Stock: ${res.current_stock} ${unitLabel}`;
      } else if (pending.parsed.actionType === 'ISSUE') {
        const rec = createStoreIssue(currentDb, {
          issue_date: ymd,
          item_id: pending.matchedItem!.id,
          to_department_id: pending.targetDepartmentId,
          qty: pending.parsed.qty ?? 1,
          notes: `Issued via Telegram (@${pending.telegramUsername})`,
        });
        refTable = 'store_issues';
        refId = rec.id;
        resultText = `✓ Saved Store Issue: ${rec.qty} ${rec.purchase_unit} ${rec.item_name} → ${rec.to_department_name}.`;
      } else {
        const shelf = pending.parsed.shelfQty ?? 0;
        const machine =
          pending.matchedItem!.tracking_mode === 'TESTS' ? pending.parsed.inMachineQty ?? 0 : 0;
        saveMonthCounts(currentDb, {
          year: now.getFullYear(),
          month: now.getMonth() + 1,
          department_id: pending.targetDepartmentId,
          lines: [
            {
              item_id: pending.matchedItem!.id,
              shelf_qty: shelf,
              in_machine_qty: machine,
              notes: `Telegram count by @${pending.telegramUsername}`,
            },
          ],
        });
        refTable = 'monthly_stock_counts';
        const unitLabel =
          pending.matchedItem!.tracking_mode === 'TESTS'
            ? 'Tests'
            : pending.matchedItem!.purchase_unit;
        resultText = `✓ Saved Month-End Count: ${pending.matchedItem!.name} (${pending.targetDepartmentName}) = ${shelf + machine} ${unitLabel}.`;
      }

      logTelegramActivity(currentDb, {
        telegram_user_id: uid,
        telegram_username: pending.telegramUsername,
        raw_message: pending.rawMessage,
        action_type: pending.parsed.actionType,
        summary: resultText.replace(/^✓\s*/, ''),
        reference_table: refTable,
        reference_id: refId,
      });

      const win = getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('telegram:activityUpdated');
      }

      await ctx.answerCallbackQuery({ text: 'Saved!' });
      await ctx.editMessageText(resultText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save update.';
      await ctx.answerCallbackQuery({ text: 'Error saving' });
      await ctx.editMessageText(`✕ Error: ${msg}`);
    }
  });

  bot.catch((err) => {
    botStatus = {
      ...botStatus,
      lastError: err.message || 'Telegram polling error',
    };
  });

  try {
    const me = await bot.api.getMe();
    activeBot = bot;
    botStatus = {
      running: true,
      botUsername: me.username,
      authorizedCount: cfg.authorizedIds.length,
    };

    // Start non-blocking long polling
    void bot.start({ drop_pending_updates: false }).catch((err) => {
      botStatus = {
        running: false,
        authorizedCount: cfg.authorizedIds.length,
        lastError: err instanceof Error ? err.message : 'Telegram polling stopped',
      };
    });
  } catch (err) {
    botStatus = {
      running: false,
      authorizedCount: cfg.authorizedIds.length,
      lastError: err instanceof Error ? err.message : 'Offline or invalid Telegram token',
    };
  }

  return botStatus;
}
