import Database from 'better-sqlite3';
import type {
  CreatePurchaseInvoiceInput,
  CreateStoreIssueInput,
  DashboardSummary,
  Day1ImportResult,
  Day1ImportRow,
  Department,
  ItemHistoryEvent,
  MasterItem,
  MonthCountRow,
  MonthlyConsumptionRow,
  PurchaseInvoiceSummary,
  SaveItemInput,
  SaveMonthCountsInput,
  StoreIssueRecord,
  Supplier,
  TelegramActivityRecord,
  YearlyTrendPoint,
} from '@shared/types';

function getPreviousYearMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function parseYmdYearMonth(ymd: string): { year: number; month: number } {
  const parts = ymd.split('-').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    throw new Error(`Invalid date format "${ymd}". Expected YYYY-MM-DD.`);
  }
  return { year: parts[0], month: parts[1] };
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function computeCurrentStockForItemDept(
  db: Database.Database,
  itemId: number,
  departmentId: number
): number {
  const latestCount = db
    .prepare(`
      SELECT year, month, total_remaining
      FROM monthly_stock_counts
      WHERE item_id = ? AND department_id = ?
      ORDER BY year DESC, month DESC
      LIMIT 1
    `)
    .get(itemId, departmentId) as { year: number; month: number; total_remaining: number } | undefined;

  if (latestCount) {
    const deltaRow = db
      .prepare(`
        SELECT COALESCE(SUM(qty_delta), 0) AS delta
        FROM stock_ledger
        WHERE item_id = ?
          AND department_id = ?
          AND event_type IN ('PURCHASE', 'ISSUE_IN', 'ISSUE_OUT')
          AND (year > ? OR (year = ? AND month > ?))
      `)
      .get(itemId, departmentId, latestCount.year, latestCount.year, latestCount.month) as { delta: number };

    return roundMoney(latestCount.total_remaining + (deltaRow?.delta ?? 0));
  }

  const totalRow = db
    .prepare(`
      SELECT COALESCE(SUM(qty_delta), 0) AS total
      FROM stock_ledger
      WHERE item_id = ?
        AND department_id = ?
        AND event_type IN ('OPENING', 'PURCHASE', 'ISSUE_IN', 'ISSUE_OUT')
    `)
    .get(itemId, departmentId) as { total: number };

  return roundMoney(totalRow?.total ?? 0);
}

export function listDepartments(db: Database.Database): Department[] {
  return db
    .prepare(`SELECT id, code, name, is_central_store, sort_order FROM departments ORDER BY sort_order ASC, id ASC`)
    .all() as Department[];
}

export function listSuppliers(db: Database.Database): Supplier[] {
  return db
    .prepare(`SELECT id, name, gstin, phone, notes, created_at FROM suppliers ORDER BY name ASC`)
    .all() as Supplier[];
}

export function createSupplier(
  db: Database.Database,
  input: { name: string; gstin?: string; phone?: string; notes?: string }
): Supplier {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Supplier name is required.');

  const info = db
    .prepare(`INSERT INTO suppliers (name, gstin, phone, notes) VALUES (?, ?, ?, ?)`)
    .run(cleanName, input.gstin?.trim() || null, input.phone?.trim() || null, input.notes?.trim() || null);

  return db
    .prepare(`SELECT id, name, gstin, phone, notes, created_at FROM suppliers WHERE id = ?`)
    .get(info.lastInsertRowid) as Supplier;
}

export function listItems(db: Database.Database, includeInactive = false): MasterItem[] {
  const where = includeInactive ? '' : 'WHERE i.is_active = 1';
  const rows = db
    .prepare(`
      SELECT
        i.*,
        d.name AS department_name
      FROM items i
      JOIN departments d ON d.id = i.department_id
      ${where}
      ORDER BY d.sort_order ASC, i.name ASC
    `)
    .all() as MasterItem[];

  return rows.map((item) => ({
    ...item,
    current_stock: computeCurrentStockForItemDept(db, item.id, item.department_id),
  }));
}

export function saveItem(db: Database.Database, input: SaveItemInput): MasterItem {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Item Name (NOP) is required.');

  const testsPerPack = input.tracking_mode === 'TESTS' ? Math.max(1, Number(input.tests_per_pack || 1)) : 1;
  const currentRate = Math.max(0, Number(input.current_rate || 0));
  const ratePerTrackingUnit = roundMoney(currentRate / testsPerPack);
  const lowStock = Math.max(0, Number(input.low_stock_threshold || 0));

  if (input.id) {
    db.prepare(`
      UPDATE items
      SET
        name = ?,
        department_id = ?,
        category = ?,
        tracking_mode = ?,
        purchase_unit = ?,
        tests_per_pack = ?,
        current_rate = ?,
        rate_per_tracking_unit = ?,
        low_stock_threshold = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      cleanName,
      input.department_id,
      input.category,
      input.tracking_mode,
      input.purchase_unit,
      testsPerPack,
      currentRate,
      ratePerTrackingUnit,
      lowStock,
      input.id
    );
    return db
      .prepare(`
        SELECT i.*, d.name AS department_name
        FROM items i
        JOIN departments d ON d.id = i.department_id
        WHERE i.id = ?
      `)
      .get(input.id) as MasterItem;
  }

  const info = db
    .prepare(`
      INSERT INTO items (
        name, department_id, category, tracking_mode, purchase_unit,
        tests_per_pack, current_rate, rate_per_tracking_unit, low_stock_threshold
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      cleanName,
      input.department_id,
      input.category,
      input.tracking_mode,
      input.purchase_unit,
      testsPerPack,
      currentRate,
      ratePerTrackingUnit,
      lowStock
    );

  return db
    .prepare(`
      SELECT i.*, d.name AS department_name
      FROM items i
      JOIN departments d ON d.id = i.department_id
      WHERE i.id = ?
    `)
    .get(info.lastInsertRowid) as MasterItem;
}

export function setItemActive(db: Database.Database, itemId: number, isActive: boolean): void {
  db.prepare(`UPDATE items SET is_active = ?, updated_at = datetime('now') WHERE id = ?`).run(
    isActive ? 1 : 0,
    itemId
  );
}

export function checkDuplicateInvoice(
  db: Database.Database,
  supplierId: number,
  invoiceNumber: string
): { isDuplicate: boolean; existingDate?: string } {
  const clean = invoiceNumber.trim();
  if (!clean || !supplierId) return { isDuplicate: false };

  const row = db
    .prepare(`
      SELECT invoice_date
      FROM purchase_invoices
      WHERE supplier_id = ? AND invoice_number = ?
      LIMIT 1
    `)
    .get(supplierId, clean) as { invoice_date: string } | undefined;

  return row ? { isDuplicate: true, existingDate: row.invoice_date } : { isDuplicate: false };
}

export function createPurchaseInvoice(db: Database.Database, input: CreatePurchaseInvoiceInput): PurchaseInvoiceSummary {
  const cleanInvNo = input.invoice_number.trim();
  if (!cleanInvNo) throw new Error('Invoice number is required.');
  if (!input.supplier_id) throw new Error('Supplier is required.');
  if (!input.lines || input.lines.length === 0) {
    throw new Error('Add at least one item line to save the supplier bill.');
  }

  const dup = checkDuplicateInvoice(db, input.supplier_id, cleanInvNo);
  if (dup.isDuplicate) {
    throw new Error(`Duplicate invoice detected: "${cleanInvNo}" already exists for this supplier (${dup.existingDate}).`);
  }

  const { year, month } = parseYmdYearMonth(input.invoice_date);

  const tx = db.transaction(() => {
    const invInfo = db
      .prepare(`
        INSERT INTO purchase_invoices (
          invoice_date, year, month, supplier_id, invoice_number, total_amount, source_type, notes
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
        input.invoice_date,
        year,
        month,
        input.supplier_id,
        cleanInvNo,
        input.source_type || 'MANUAL',
        input.notes?.trim() || null
      );

    const invoiceId = Number(invInfo.lastInsertRowid);
    const supplierRow = db.prepare(`SELECT name FROM suppliers WHERE id = ?`).get(input.supplier_id) as { name: string };
    const getItemStmt = db.prepare(`SELECT * FROM items WHERE id = ?`);
    const findItemByNameStmt = db.prepare(`SELECT * FROM items WHERE name = ?`);
    const insertLineStmt = db.prepare(`
      INSERT INTO purchase_invoice_items (
        invoice_id, item_id, department_id, qty_purchased, batch_no, expiry_mmyy,
        base_rate, gst_percent, landed_unit_cost, line_total, units_added, rate_per_tracking_unit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateItemRateStmt = db.prepare(`
      UPDATE items
      SET current_rate = ?, rate_per_tracking_unit = ?, updated_at = datetime('now')
      WHERE id = ?
    `);
    const insertLedgerStmt = db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, batch_no, expiry_mmyy, notes
      ) VALUES (?, ?, ?, ?, ?, 'PURCHASE', 'purchase_invoice_items', ?, ?, ?, ?, ?, ?)
    `);

    let totalAmount = 0;

    for (const line of input.lines) {
      let item: MasterItem | undefined = line.item_id
        ? (getItemStmt.get(line.item_id) as MasterItem | undefined)
        : undefined;

      if (!item && line.new_item) {
        const cleanNewName = line.new_item.name.trim();
        if (!cleanNewName) throw new Error('New inventory item name cannot be empty.');
        item = findItemByNameStmt.get(cleanNewName) as MasterItem | undefined;
        if (!item) {
          item = saveItem(db, {
            ...line.new_item,
            department_id: line.new_item.department_id || line.department_id,
          });
        }
      }

      if (!item) throw new Error(`Item ID ${line.item_id ?? 'N/A'} not found.`);

      const qty = Number(line.qty_purchased);
      if (Number.isNaN(qty) || qty <= 0) {
        throw new Error(`Invalid quantity for item "${item.name}".`);
      }

      const baseRate = Math.max(0, Number(line.base_rate));
      const gst = Number(line.gst_percent);
      if (![0, 5, 12, 18].includes(gst)) {
        throw new Error(`Invalid GST slab ${gst}% for "${item.name}". Allowed: 0, 5, 12, 18.`);
      }

      // GST applies strictly per product line item
      const landedUnitCost = roundMoney(baseRate * (1 + gst / 100));
      const lineTotal = roundMoney(landedUnitCost * qty);
      const multiplier = item.tracking_mode === 'TESTS' ? Math.max(1, item.tests_per_pack) : 1;
      const unitsAdded = roundMoney(qty * multiplier);
      const ratePerTrackingUnit = roundMoney(landedUnitCost / multiplier);

      totalAmount = roundMoney(totalAmount + lineTotal);

      const lineInfo = insertLineStmt.run(
        invoiceId,
        item.id,
        line.department_id || item.department_id,
        qty,
        line.batch_no.trim(),
        line.expiry_mmyy.trim(),
        baseRate,
        gst,
        landedUnitCost,
        lineTotal,
        unitsAdded,
        ratePerTrackingUnit
      );

      updateItemRateStmt.run(landedUnitCost, ratePerTrackingUnit, item.id);

      insertLedgerStmt.run(
        input.invoice_date,
        year,
        month,
        item.id,
        line.department_id || item.department_id,
        Number(lineInfo.lastInsertRowid),
        unitsAdded,
        ratePerTrackingUnit,
        line.batch_no.trim() || null,
        line.expiry_mmyy.trim() || null,
        `${supplierRow.name} Inv #${cleanInvNo}`
      );
    }

    db.prepare(`UPDATE purchase_invoices SET total_amount = ? WHERE id = ?`).run(totalAmount, invoiceId);

    return db
      .prepare(`
        SELECT
          pi.id, pi.invoice_date, pi.year, pi.month, pi.supplier_id,
          s.name AS supplier_name, pi.invoice_number, pi.total_amount, pi.source_type,
          COUNT(pii.id) AS line_count, pi.created_at
        FROM purchase_invoices pi
        JOIN suppliers s ON s.id = pi.supplier_id
        LEFT JOIN purchase_invoice_items pii ON pii.invoice_id = pi.id
        WHERE pi.id = ?
        GROUP BY pi.id
      `)
      .get(invoiceId) as PurchaseInvoiceSummary;
  });

  return tx();
}

export function listRecentInvoices(db: Database.Database, limit = 50): PurchaseInvoiceSummary[] {
  return db
    .prepare(`
      SELECT
        pi.id, pi.invoice_date, pi.year, pi.month, pi.supplier_id,
        s.name AS supplier_name, pi.invoice_number, pi.total_amount, pi.source_type,
        COUNT(pii.id) AS line_count, pi.created_at
      FROM purchase_invoices pi
      JOIN suppliers s ON s.id = pi.supplier_id
      LEFT JOIN purchase_invoice_items pii ON pii.invoice_id = pi.id
      GROUP BY pi.id
      ORDER BY pi.invoice_date DESC, pi.id DESC
      LIMIT ?
    `)
    .all(limit) as PurchaseInvoiceSummary[];
}

export function getInvoiceLines(db: Database.Database, invoiceId: number) {
  return db
    .prepare(`
      SELECT
        pii.*,
        i.name AS item_name,
        i.purchase_unit,
        i.tracking_mode,
        i.tests_per_pack,
        d.name AS department_name
      FROM purchase_invoice_items pii
      JOIN items i ON i.id = pii.item_id
      JOIN departments d ON d.id = pii.department_id
      WHERE pii.invoice_id = ?
      ORDER BY pii.id ASC
    `)
    .all(invoiceId);
}

export function createStoreIssue(db: Database.Database, input: CreateStoreIssueInput): StoreIssueRecord {
  const qty = Number(input.qty);
  if (Number.isNaN(qty) || qty <= 0) throw new Error('Issue quantity must be greater than zero.');

  const { year, month } = parseYmdYearMonth(input.issue_date);

  const tx = db.transaction(() => {
    const centralStore = db
      .prepare(`SELECT id, name FROM departments WHERE is_central_store = 1 LIMIT 1`)
      .get() as { id: number; name: string } | undefined;
    if (!centralStore) throw new Error('Central Store department is not configured.');
    if (input.to_department_id === centralStore.id) {
      throw new Error('Destination department cannot be Central Store.');
    }

    const destDept = db
      .prepare(`SELECT id, name FROM departments WHERE id = ?`)
      .get(input.to_department_id) as { id: number; name: string } | undefined;
    if (!destDept) throw new Error('Destination department not found.');

    const item = db.prepare(`SELECT * FROM items WHERE id = ?`).get(input.item_id) as MasterItem | undefined;
    if (!item) throw new Error('Item not found.');

    const unitRate = item.rate_per_tracking_unit;
    const totalValue = roundMoney(qty * unitRate);

    const issueInfo = db
      .prepare(`
        INSERT INTO store_issues (
          issue_date, year, month, item_id, from_department_id, to_department_id,
          qty, unit_rate_snapshot, total_value, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.issue_date,
        year,
        month,
        item.id,
        centralStore.id,
        destDept.id,
        qty,
        unitRate,
        totalValue,
        input.notes?.trim() || null
      );

    const issueId = Number(issueInfo.lastInsertRowid);

    const insertLedger = db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, notes
      ) VALUES (?, ?, ?, ?, ?, ?, 'store_issues', ?, ?, ?, ?)
    `);

    insertLedger.run(
      input.issue_date,
      year,
      month,
      item.id,
      centralStore.id,
      'ISSUE_OUT',
      issueId,
      -qty,
      unitRate,
      `Issued to ${destDept.name}${input.notes ? ` — ${input.notes.trim()}` : ''}`
    );

    insertLedger.run(
      input.issue_date,
      year,
      month,
      item.id,
      destDept.id,
      'ISSUE_IN',
      issueId,
      qty,
      unitRate,
      `Received from ${centralStore.name}${input.notes ? ` — ${input.notes.trim()}` : ''}`
    );

    return db
      .prepare(`
        SELECT
          si.*,
          i.name AS item_name,
          i.purchase_unit,
          fd.name AS from_department_name,
          td.name AS to_department_name
        FROM store_issues si
        JOIN items i ON i.id = si.item_id
        JOIN departments fd ON fd.id = si.from_department_id
        JOIN departments td ON td.id = si.to_department_id
        WHERE si.id = ?
      `)
      .get(issueId) as StoreIssueRecord;
  });

  return tx();
}

export function listStoreIssues(db: Database.Database, limit = 100): StoreIssueRecord[] {
  return db
    .prepare(`
      SELECT
        si.*,
        i.name AS item_name,
        i.purchase_unit,
        fd.name AS from_department_name,
        td.name AS to_department_name
      FROM store_issues si
      JOIN items i ON i.id = si.item_id
      JOIN departments fd ON fd.id = si.from_department_id
      JOIN departments td ON td.id = si.to_department_id
      ORDER BY si.issue_date DESC, si.id DESC
      LIMIT ?
    `)
    .all(limit) as StoreIssueRecord[];
}

export function deleteStoreIssue(db: Database.Database, issueId: number): void {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM stock_ledger WHERE reference_table = 'store_issues' AND reference_id = ?`).run(issueId);
    db.prepare(`DELETE FROM store_issues WHERE id = ?`).run(issueId);
  });
  tx();
}

function listRelevantItemsForDeptMonth(
  db: Database.Database,
  year: number,
  month: number,
  departmentId: number
): MasterItem[] {
  const prev = getPreviousYearMonth(year, month);
  return db
    .prepare(`
      SELECT DISTINCT i.*, d.name AS department_name
      FROM items i
      JOIN departments d ON d.id = i.department_id
      WHERE i.is_active = 1 AND (
        i.department_id = ?
        OR EXISTS (
          SELECT 1 FROM monthly_stock_counts m
          WHERE m.item_id = i.id AND m.department_id = ? AND ((m.year = ? AND m.month = ?) OR (m.year = ? AND m.month = ?))
        )
        OR EXISTS (
          SELECT 1 FROM purchase_invoice_items pii
          JOIN purchase_invoices pi ON pi.id = pii.invoice_id
          WHERE pii.item_id = i.id AND pii.department_id = ? AND pi.year = ? AND pi.month = ?
        )
        OR EXISTS (
          SELECT 1 FROM store_issues si
          WHERE si.item_id = i.id AND (si.to_department_id = ? OR si.from_department_id = ?) AND si.year = ? AND si.month = ?
        )
        OR EXISTS (
          SELECT 1 FROM petty_stock_entries pse
          WHERE pse.item_id = i.id AND pse.department_id = ? AND pse.year = ? AND pse.month = ?
        )
      )
      ORDER BY i.category ASC, i.name ASC
    `)
    .all(
      departmentId,
      departmentId,
      year,
      month,
      prev.year,
      prev.month,
      departmentId,
      year,
      month,
      departmentId,
      departmentId,
      year,
      month,
      departmentId,
      year,
      month
    ) as MasterItem[];
}

export function getMonthCountSheet(
  db: Database.Database,
  year: number,
  month: number,
  departmentId: number
): MonthCountRow[] {
  const prev = getPreviousYearMonth(year, month);
  const items = listRelevantItemsForDeptMonth(db, year, month, departmentId);

  const getCountStmt = db.prepare(`
    SELECT shelf_qty, in_machine_qty, total_remaining, notes, counted_at
    FROM monthly_stock_counts
    WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?
  `);

  const getPurchasedStmt = db.prepare(`
    SELECT COALESCE(SUM(pii.units_added), 0) AS total
    FROM purchase_invoice_items pii
    JOIN purchase_invoices pi ON pi.id = pii.invoice_id
    WHERE pi.year = ? AND pi.month = ? AND pii.department_id = ? AND pii.item_id = ?
  `);

  const getPettyInStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM petty_stock_entries
    WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?
  `);

  const getIssuedInStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM store_issues
    WHERE year = ? AND month = ? AND to_department_id = ? AND item_id = ?
  `);

  const getIssuedOutStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM store_issues
    WHERE year = ? AND month = ? AND from_department_id = ? AND item_id = ?
  `);

  return items.map((item) => {
    const prevCount = getCountStmt.get(prev.year, prev.month, departmentId, item.id) as
      | { total_remaining: number }
      | undefined;
    const currCount = getCountStmt.get(year, month, departmentId, item.id) as
      | { shelf_qty: number; in_machine_qty: number; total_remaining: number; notes: string | null; counted_at: string }
      | undefined;

    const purchasedIn =
      (getPurchasedStmt.get(year, month, departmentId, item.id) as { total: number }).total +
      (getPettyInStmt.get(year, month, departmentId, item.id) as { total: number }).total;
    const issuedIn = (getIssuedInStmt.get(year, month, departmentId, item.id) as { total: number }).total;
    const issuedOut = (getIssuedOutStmt.get(year, month, departmentId, item.id) as { total: number }).total;

    return {
      item_id: item.id,
      item_name: item.name,
      category: item.category,
      tracking_mode: item.tracking_mode,
      purchase_unit: item.purchase_unit,
      tests_per_pack: item.tests_per_pack,
      rate_per_tracking_unit: item.rate_per_tracking_unit,
      prev_closing: roundMoney(prevCount?.total_remaining ?? 0),
      purchased_in: roundMoney(purchasedIn),
      issued_in: roundMoney(issuedIn),
      issued_out: roundMoney(issuedOut),
      shelf_qty: currCount ? currCount.shelf_qty : null,
      in_machine_qty: currCount ? currCount.in_machine_qty : null,
      total_remaining: currCount ? currCount.total_remaining : null,
      notes: currCount?.notes ?? '',
      counted_at: currCount?.counted_at ?? null,
    };
  });
}

export function saveMonthCounts(db: Database.Database, input: SaveMonthCountsInput): { savedCount: number } {
  const lastDayOfMonth = new Date(input.year, input.month, 0).getDate();
  const countDate = `${input.year}-${String(input.month).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;

  const tx = db.transaction(() => {
    const upsertStmt = db.prepare(`
      INSERT INTO monthly_stock_counts (
        year, month, department_id, item_id, shelf_qty, in_machine_qty, total_remaining, is_opening_seed, counted_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'), ?)
      ON CONFLICT(year, month, department_id, item_id) DO UPDATE SET
        shelf_qty = excluded.shelf_qty,
        in_machine_qty = excluded.in_machine_qty,
        total_remaining = excluded.total_remaining,
        is_opening_seed = 0,
        counted_at = datetime('now'),
        notes = excluded.notes
    `);

    const deleteMonthLedgerStmt = db.prepare(`
      DELETE FROM stock_ledger
      WHERE year = ? AND month = ? AND department_id = ? AND item_id = ? AND event_type = 'MONTH_CLOSE'
    `);

    const insertLedgerStmt = db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, notes
      ) VALUES (?, ?, ?, ?, ?, 'MONTH_CLOSE', 'monthly_stock_counts', ?, ?, ?, ?)
    `);

    const getItemStmt = db.prepare(`SELECT tracking_mode, rate_per_tracking_unit FROM items WHERE id = ?`);

    let savedCount = 0;
    for (const line of input.lines) {
      const item = getItemStmt.get(line.item_id) as
        | { tracking_mode: 'TESTS' | 'PACK_UNIT'; rate_per_tracking_unit: number }
        | undefined;
      if (!item) continue;

      const shelf = Math.max(0, Number(line.shelf_qty || 0));
      const inMachine = item.tracking_mode === 'TESTS' ? Math.max(0, Number(line.in_machine_qty || 0)) : 0;
      const total = roundMoney(shelf + inMachine);

      const res = upsertStmt.run(
        input.year,
        input.month,
        input.department_id,
        line.item_id,
        shelf,
        inMachine,
        total,
        line.notes?.trim() || null
      );

      // Keep a single clean MONTH_CLOSE audit record in stock_ledger
      deleteMonthLedgerStmt.run(input.year, input.month, input.department_id, line.item_id);
      const countRow = db
        .prepare(`SELECT id FROM monthly_stock_counts WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?`)
        .get(input.year, input.month, input.department_id, line.item_id) as { id: number };

      insertLedgerStmt.run(
        countDate,
        input.year,
        input.month,
        line.item_id,
        input.department_id,
        countRow?.id ?? Number(res.lastInsertRowid),
        total,
        item.rate_per_tracking_unit,
        item.tracking_mode === 'TESTS'
          ? `Month-end count: Shelf ${shelf} + Machine ${inMachine} = ${total} Tests`
          : `Month-end count: ${total} remaining`
      );

      savedCount += 1;
    }

    return { savedCount };
  });

  return tx();
}

export function getMonthlyConsumptionReport(
  db: Database.Database,
  year: number,
  month: number,
  departmentId?: number
): MonthlyConsumptionRow[] {
  const depts = departmentId
    ? (db.prepare(`SELECT * FROM departments WHERE id = ?`).all(departmentId) as Department[])
    : listDepartments(db);

  const prev = getPreviousYearMonth(year, month);

  const getCountStmt = db.prepare(`
    SELECT total_remaining, is_opening_seed
    FROM monthly_stock_counts
    WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?
  `);

  const getPurchasedStmt = db.prepare(`
    SELECT COALESCE(SUM(pii.units_added), 0) AS total
    FROM purchase_invoice_items pii
    JOIN purchase_invoices pi ON pi.id = pii.invoice_id
    WHERE pi.year = ? AND pi.month = ? AND pii.department_id = ? AND pii.item_id = ?
  `);

  const getPettyInStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM petty_stock_entries
    WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?
  `);

  const getIssuedInStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM store_issues
    WHERE year = ? AND month = ? AND to_department_id = ? AND item_id = ?
  `);

  const getIssuedOutStmt = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS total
    FROM store_issues
    WHERE year = ? AND month = ? AND from_department_id = ? AND item_id = ?
  `);

  const getRateAsOfMonthStmt = db.prepare(`
    SELECT pii.rate_per_tracking_unit
    FROM purchase_invoice_items pii
    JOIN purchase_invoices pi ON pi.id = pii.invoice_id
    WHERE pii.item_id = ? AND (pi.year < ? OR (pi.year = ? AND pi.month <= ?))
    ORDER BY pi.invoice_date DESC, pii.id DESC
    LIMIT 1
  `);

  const rows: MonthlyConsumptionRow[] = [];

  for (const dept of depts) {
    const items = listRelevantItemsForDeptMonth(db, year, month, dept.id);
    for (const item of items) {
      const prevCount = getCountStmt.get(prev.year, prev.month, dept.id, item.id) as
        | { total_remaining: number; is_opening_seed: number }
        | undefined;
      const currCount = getCountStmt.get(year, month, dept.id, item.id) as
        | { total_remaining: number; is_opening_seed: number }
        | undefined;

      const purchased =
        (getPurchasedStmt.get(year, month, dept.id, item.id) as { total: number }).total +
        (getPettyInStmt.get(year, month, dept.id, item.id) as { total: number }).total;
      const issuedIn = (getIssuedInStmt.get(year, month, dept.id, item.id) as { total: number }).total;
      const issuedOut = (getIssuedOutStmt.get(year, month, dept.id, item.id) as { total: number }).total;

      const openingStock = roundMoney(prevCount?.total_remaining ?? 0);
      const purchasedOrIssuedIn = roundMoney(purchased + issuedIn);
      const hasClosing = Boolean(currCount && currCount.is_opening_seed === 0);
      const closingStock = hasClosing ? roundMoney(currCount!.total_remaining) : 0;

      const rateRow = getRateAsOfMonthStmt.get(item.id, year, year, month) as
        | { rate_per_tracking_unit: number }
        | undefined;
      const rate = roundMoney(rateRow?.rate_per_tracking_unit ?? item.rate_per_tracking_unit);

      const consumedQty = hasClosing
        ? roundMoney(openingStock + purchasedOrIssuedIn - issuedOut - closingStock)
        : 0;
      const isNegative = hasClosing && consumedQty < 0;

      rows.push({
        item_id: item.id,
        item_name: item.name,
        department_id: dept.id,
        department_name: dept.name,
        category: item.category,
        tracking_mode: item.tracking_mode,
        unit_label: item.tracking_mode === 'TESTS' ? 'Tests' : item.purchase_unit,
        opening_stock: openingStock,
        purchased_or_issued_in: purchasedOrIssuedIn,
        issued_out: roundMoney(issuedOut),
        closing_stock: closingStock,
        has_closing_count: hasClosing,
        consumed_qty: consumedQty,
        is_negative_consumption: isNegative,
        rate,
        consumption_cost: hasClosing ? roundMoney(consumedQty * rate) : 0,
        closing_value: hasClosing ? roundMoney(closingStock * rate) : 0,
      });
    }
  }

  return rows;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getYearlyTrends(db: Database.Database, year: number): YearlyTrendPoint[] {
  const depts = listDepartments(db);
  const points: YearlyTrendPoint[] = [];

  const getPurchaseSpendStmt = db.prepare(`
    SELECT COALESCE(SUM(pii.line_total), 0) AS spend
    FROM purchase_invoice_items pii
    JOIN purchase_invoices pi ON pi.id = pii.invoice_id
    WHERE pi.year = ? AND pi.month = ? AND pii.department_id = ?
  `);

  for (let m = 1; m <= 12; m++) {
    for (const dept of depts) {
      const reportRows = getMonthlyConsumptionReport(db, year, m, dept.id);
      const consumptionCost = roundMoney(reportRows.reduce((acc, r) => acc + r.consumption_cost, 0));
      const closingValue = roundMoney(reportRows.reduce((acc, r) => acc + r.closing_value, 0));
      const purchasedValue = roundMoney(
        (getPurchaseSpendStmt.get(year, m, dept.id) as { spend: number }).spend
      );

      points.push({
        month: m,
        month_label: MONTH_NAMES[m - 1],
        department_id: dept.id,
        department_name: dept.name,
        purchased_value: purchasedValue,
        consumption_cost: consumptionCost,
        closing_value: closingValue,
      });
    }
  }

  return points;
}

export function getItemHistory(db: Database.Database, itemId: number): ItemHistoryEvent[] {
  return db
    .prepare(`
      SELECT
        sl.id,
        sl.event_date,
        sl.year,
        sl.month,
        sl.department_id,
        d.name AS department_name,
        sl.event_type,
        sl.reference_table,
        sl.reference_id,
        sl.qty_delta,
        sl.unit_cost,
        sl.batch_no,
        sl.expiry_mmyy,
        sl.notes,
        sl.created_at
      FROM stock_ledger sl
      JOIN departments d ON d.id = sl.department_id
      WHERE sl.item_id = ?
      ORDER BY sl.event_date DESC, sl.id DESC
    `)
    .all(itemId) as ItemHistoryEvent[];
}

export function getDashboardSummary(db: Database.Database): DashboardSummary {
  const items = listItems(db, false);
  const lowStockItems = items
    .filter((i) => i.low_stock_threshold > 0 && (i.current_stock ?? 0) <= i.low_stock_threshold)
    .map((i) => ({
      item_id: i.id,
      name: i.name,
      department_name: i.department_name || '',
      tracking_mode: i.tracking_mode,
      unit_label: i.tracking_mode === 'TESTS' ? 'Tests' : i.purchase_unit,
      current_stock: i.current_stock ?? 0,
      low_stock_threshold: i.low_stock_threshold,
    }));

  // Batches expiring within ~90 days (MM/YY parsing in JS for accuracy)
  const rawBatches = db
    .prepare(`
      SELECT
        pii.item_id,
        i.name AS item_name,
        d.name AS department_name,
        pii.batch_no,
        pii.expiry_mmyy,
        pi.invoice_date
      FROM purchase_invoice_items pii
      JOIN purchase_invoices pi ON pi.id = pii.invoice_id
      JOIN items i ON i.id = pii.item_id
      JOIN departments d ON d.id = pii.department_id
      WHERE pii.expiry_mmyy != ''
      ORDER BY pi.invoice_date DESC
      LIMIT 200
    `)
    .all() as Array<{
      item_id: number;
      item_name: string;
      department_name: string;
      batch_no: string;
      expiry_mmyy: string;
      invoice_date: string;
    }>;

  const now = new Date();
  const horizon = new Date(now.getFullYear(), now.getMonth() + 3, 1);
  const seenBatches = new Set<string>();
  const expiringBatches = rawBatches.filter((b) => {
    const match = b.expiry_mmyy.match(/^(\d{1,2})\s*[/\-]\s*(\d{2,4})$/);
    if (!match) return false;
    const mm = Number(match[1]);
    let yy = Number(match[2]);
    if (yy < 100) yy += 2000;
    if (mm < 1 || mm > 12) return false;
    const expDate = new Date(yy, mm, 0);
    const key = `${b.item_id}:${b.batch_no}:${b.expiry_mmyy}`;
    if (seenBatches.has(key)) return false;
    seenBatches.add(key);
    return expDate <= horizon;
  });

  const currYear = now.getFullYear();
  const currMonth = now.getMonth() + 1;
  const monthlySpendByDept = db
    .prepare(`
      SELECT
        d.id AS department_id,
        d.name AS department_name,
        COALESCE(SUM(pii.line_total), 0) AS total_spend
      FROM departments d
      LEFT JOIN purchase_invoice_items pii ON pii.department_id = d.id
      LEFT JOIN purchase_invoices pi ON pi.id = pii.invoice_id AND pi.year = ? AND pi.month = ?
      GROUP BY d.id
      ORDER BY d.sort_order ASC
    `)
    .all(currYear, currMonth) as Array<{
      department_id: number;
      department_name: string;
      total_spend: number;
    }>;

  return {
    totalItems: items.length,
    lowStockItems,
    expiringBatches: expiringBatches.slice(0, 12),
    monthlySpendByDept: monthlySpendByDept.map((d) => ({
      ...d,
      total_spend: roundMoney(d.total_spend),
    })),
    recentInvoices: listRecentInvoices(db, 6),
    recentIssues: listStoreIssues(db, 6),
  };
}

export function importDay1Rows(
  db: Database.Database,
  rows: Day1ImportRow[],
  openingYear: number,
  openingMonth: number
): Day1ImportResult {
  if (!rows.length) throw new Error('No rows provided to import.');

  const lastDay = new Date(openingYear, openingMonth, 0).getDate();
  const eventDate = `${openingYear}-${String(openingMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  const tx = db.transaction(() => {
    const depts = listDepartments(db);
    const findDept = (rawName: string): number => {
      const lower = rawName.trim().toLowerCase();
      const found = depts.find(
        (d) =>
          d.name.toLowerCase() === lower ||
          d.code.toLowerCase() === lower ||
          (lower.includes('bio') && d.code === 'BIOCHEM') ||
          (lower.includes('imm') && d.code === 'IMMUNO') ||
          (lower.includes('central') && d.code === 'CENTRAL_STORE') ||
          (lower.includes('store') && d.code === 'CENTRAL_STORE')
      );
      return found ? found.id : depts[0].id;
    };

    let itemsCreated = 0;
    let itemsUpdated = 0;
    let countsRecorded = 0;

    const findItemStmt = db.prepare(`SELECT * FROM items WHERE name = ?`);
    const insertItemStmt = db.prepare(`
      INSERT INTO items (
        name, department_id, category, tracking_mode, purchase_unit,
        tests_per_pack, current_rate, rate_per_tracking_unit, low_stock_threshold
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateItemStmt = db.prepare(`
      UPDATE items
      SET department_id = ?, category = ?, tracking_mode = ?, purchase_unit = ?,
          tests_per_pack = ?, current_rate = ?, rate_per_tracking_unit = ?,
          low_stock_threshold = ?, updated_at = datetime('now')
      WHERE id = ?
    `);
    const upsertCountStmt = db.prepare(`
      INSERT INTO monthly_stock_counts (
        year, month, department_id, item_id, shelf_qty, in_machine_qty, total_remaining, is_opening_seed, counted_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), 'Day-1 Opening Import')
      ON CONFLICT(year, month, department_id, item_id) DO UPDATE SET
        shelf_qty = excluded.shelf_qty,
        in_machine_qty = excluded.in_machine_qty,
        total_remaining = excluded.total_remaining,
        is_opening_seed = 1,
        counted_at = datetime('now'),
        notes = 'Day-1 Opening Import'
    `);
    const deleteOpeningLedgerStmt = db.prepare(`
      DELETE FROM stock_ledger
      WHERE year = ? AND month = ? AND department_id = ? AND item_id = ? AND event_type = 'OPENING'
    `);
    const insertLedgerStmt = db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, notes
      ) VALUES (?, ?, ?, ?, ?, 'OPENING', 'monthly_stock_counts', ?, ?, ?, 'Day-1 Opening Import')
    `);

    for (const row of rows) {
      const cleanName = row.nop.trim();
      if (!cleanName) continue;

      const deptId = findDept(row.department);
      const testsPerPack = row.tracking_mode === 'TESTS' ? Math.max(1, Number(row.tests_per_pack || 1)) : 1;
      const rate = Math.max(0, Number(row.rate || 0));
      const ratePerTracking = roundMoney(rate / testsPerPack);

      const existing = findItemStmt.get(cleanName) as MasterItem | undefined;
      let itemId: number;

      if (existing) {
        itemId = existing.id;
        updateItemStmt.run(
          deptId,
          row.category,
          row.tracking_mode,
          row.purchase_unit,
          testsPerPack,
          rate,
          ratePerTracking,
          Math.max(0, Number(row.low_stock_threshold || 0)),
          itemId
        );
        itemsUpdated += 1;
      } else {
        const info = insertItemStmt.run(
          cleanName,
          deptId,
          row.category,
          row.tracking_mode,
          row.purchase_unit,
          testsPerPack,
          rate,
          ratePerTracking,
          Math.max(0, Number(row.low_stock_threshold || 0))
        );
        itemId = Number(info.lastInsertRowid);
        itemsCreated += 1;
      }

      const shelf = Math.max(0, Number(row.opening_stock || 0));
      const inMachine = row.tracking_mode === 'TESTS' ? Math.max(0, Number(row.in_machine || 0)) : 0;
      const total = roundMoney(shelf + inMachine);

      upsertCountStmt.run(openingYear, openingMonth, deptId, itemId, shelf, inMachine, total);
      const countRow = db
        .prepare(`SELECT id FROM monthly_stock_counts WHERE year = ? AND month = ? AND department_id = ? AND item_id = ?`)
        .get(openingYear, openingMonth, deptId, itemId) as { id: number };

      deleteOpeningLedgerStmt.run(openingYear, openingMonth, deptId, itemId);
      insertLedgerStmt.run(
        eventDate,
        openingYear,
        openingMonth,
        itemId,
        deptId,
        countRow.id,
        total,
        ratePerTracking
      );

      countsRecorded += 1;
    }

    return { itemsCreated, itemsUpdated, countsRecorded };
  });

  return tx();
}

export interface CreatePettyStockInput {
  entry_date: string;
  item_id?: number;
  new_item?: SaveItemInput;
  department_id?: number;
  qty: number;
  unit_rate?: number;
  source: 'DESKTOP' | 'TELEGRAM';
  staff_telegram_id?: string;
  notes?: string;
}

export function createPettyStockEntry(
  db: Database.Database,
  input: CreatePettyStockInput
): {
  id: number;
  item: MasterItem;
  department_name: string;
  units_added: number;
  current_stock: number;
} {
  const qty = Number(input.qty);
  if (Number.isNaN(qty) || qty <= 0) throw new Error('Quantity must be greater than zero.');
  const { year, month } = parseYmdYearMonth(input.entry_date);

  const tx = db.transaction(() => {
    let item: MasterItem | undefined = input.item_id
      ? (db.prepare(`SELECT * FROM items WHERE id = ?`).get(input.item_id) as MasterItem | undefined)
      : undefined;

    if (!item && input.new_item) {
      const cleanName = input.new_item.name.trim();
      if (!cleanName) throw new Error('New item name is required.');
      item = db.prepare(`SELECT * FROM items WHERE name = ?`).get(cleanName) as MasterItem | undefined;
      if (!item) {
        item = saveItem(db, input.new_item);
      }
    }

    if (!item) throw new Error('Target item not found.');

    const deptId = input.department_id || item.department_id;
    const deptRow = db.prepare(`SELECT name FROM departments WHERE id = ?`).get(deptId) as
      | { name: string }
      | undefined;
    if (!deptRow) throw new Error('Department not found.');

    const multiplier = item.tracking_mode === 'TESTS' ? Math.max(1, item.tests_per_pack) : 1;
    const unitsAdded = roundMoney(qty * multiplier);
    const rateSnapshot =
      input.unit_rate !== undefined && input.unit_rate >= 0
        ? roundMoney(input.unit_rate)
        : item.rate_per_tracking_unit;
    const totalValue = roundMoney(unitsAdded * rateSnapshot);

    if (input.unit_rate !== undefined && input.unit_rate > 0) {
      db.prepare(`UPDATE items SET current_rate = ?, rate_per_tracking_unit = ?, updated_at = datetime('now') WHERE id = ?`).run(
        roundMoney(input.unit_rate * multiplier),
        rateSnapshot,
        item.id
      );
    }

    const res = db
      .prepare(`
        INSERT INTO petty_stock_entries (
          entry_date, year, month, item_id, department_id, qty,
          unit_rate_snapshot, total_value, source, staff_telegram_id, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.entry_date,
        year,
        month,
        item.id,
        deptId,
        unitsAdded,
        rateSnapshot,
        totalValue,
        input.source,
        input.staff_telegram_id || null,
        input.notes?.trim() || null
      );

    const pettyId = Number(res.lastInsertRowid);

    db.prepare(`
      INSERT INTO stock_ledger (
        event_date, year, month, item_id, department_id, event_type,
        reference_table, reference_id, qty_delta, unit_cost, notes
      ) VALUES (?, ?, ?, ?, ?, 'PURCHASE', 'petty_stock_entries', ?, ?, ?, ?)
    `).run(
      input.entry_date,
      year,
      month,
      item.id,
      deptId,
      pettyId,
      unitsAdded,
      rateSnapshot,
      input.notes?.trim() || `Petty inward (${input.source})`
    );

    const updatedItem = db
      .prepare(`SELECT i.*, d.name AS department_name FROM items i JOIN departments d ON d.id = i.department_id WHERE i.id = ?`)
      .get(item.id) as MasterItem;

    return {
      id: pettyId,
      item: updatedItem,
      department_name: deptRow.name,
      units_added: unitsAdded,
      current_stock: computeCurrentStockForItemDept(db, item.id, deptId),
    };
  });

  return tx();
}

export function deletePettyStockEntry(db: Database.Database, pettyId: number): void {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM stock_ledger WHERE reference_table = 'petty_stock_entries' AND reference_id = ?`).run(
      pettyId
    );
    db.prepare(`DELETE FROM petty_stock_entries WHERE id = ?`).run(pettyId);
  });
  tx();
}

export function logTelegramActivity(
  db: Database.Database,
  input: {
    telegram_user_id: string;
    telegram_username?: string;
    raw_message: string;
    action_type: 'PETTY_IN' | 'ISSUE' | 'COUNT';
    summary: string;
    reference_table?: string;
    reference_id?: number;
  }
): TelegramActivityRecord {
  const res = db
    .prepare(`
      INSERT INTO telegram_activity_log (
        telegram_user_id, telegram_username, raw_message, action_type, summary, reference_table, reference_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      input.telegram_user_id,
      input.telegram_username || null,
      input.raw_message,
      input.action_type,
      input.summary,
      input.reference_table || null,
      input.reference_id ?? null
    );

  return db
    .prepare(`SELECT * FROM telegram_activity_log WHERE id = ?`)
    .get(Number(res.lastInsertRowid)) as TelegramActivityRecord;
}

export function listTelegramActivity(db: Database.Database, limit = 50): TelegramActivityRecord[] {
  return db
    .prepare(`SELECT * FROM telegram_activity_log ORDER BY id DESC LIMIT ?`)
    .all(limit) as TelegramActivityRecord[];
}

export function reverseTelegramEntry(db: Database.Database, logId: number): void {
  const tx = db.transaction(() => {
    const log = db
      .prepare(`SELECT * FROM telegram_activity_log WHERE id = ?`)
      .get(logId) as TelegramActivityRecord | undefined;
    if (!log) throw new Error('Telegram activity entry not found.');
    if (log.status === 'REVERSED') return;

    if (log.reference_table === 'petty_stock_entries' && log.reference_id) {
      deletePettyStockEntry(db, log.reference_id);
    } else if (log.reference_table === 'store_issues' && log.reference_id) {
      deleteStoreIssue(db, log.reference_id);
    } else if (log.action_type === 'COUNT') {
      throw new Error('Month-end counts can be updated directly on the Month-End Count screen.');
    }

    db.prepare(`UPDATE telegram_activity_log SET status = 'REVERSED' WHERE id = ?`).run(logId);
  });

  tx();
}
