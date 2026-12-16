import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import type Database from 'better-sqlite3';
import type {
  Day1ImportRow,
  ItemCategory,
  MonthlyConsumptionRow,
  PurchaseUnit,
  TrackingMode,
} from '@shared/types';
import { getMonthlyConsumptionReport, listDepartments, listItems } from '../db/repositories/inventoryRepo';

export interface ParsedSheetPreview {
  headers: string[];
  rows: Record<string, unknown>[];
  suggestedRows: Day1ImportRow[];
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function detectUnit(raw: string): PurchaseUnit {
  const u = raw.trim().toUpperCase();
  if (u.includes('KIT')) return 'KIT';
  if (u.includes('BOX')) return 'BOX';
  if (u.includes('PKT') || u.includes('PACK')) return 'PKT';
  if (u.includes('BOT')) return 'BOTTLE';
  return 'PCS';
}

function detectCategory(rawDept: string, rawCat: string, unit: PurchaseUnit): ItemCategory {
  const c = rawCat.toLowerCase();
  if (c.includes('stat')) return 'Stationery';
  if (c.includes('reag')) return 'Reagents';
  if (c.includes('daily') || c.includes('consum')) return 'Daily Use Materials';
  if (rawDept.toLowerCase().includes('central') || unit === 'BOX' || unit === 'PCS') {
    return 'Daily Use Materials';
  }
  return 'Reagents';
}

function detectTrackingMode(category: ItemCategory, unit: PurchaseUnit, testsPerPack: number, inMachine: number): TrackingMode {
  if (inMachine > 0 || testsPerPack > 1 || category === 'Reagents' || unit === 'KIT') {
    return 'TESTS';
  }
  return 'PACK_UNIT';
}

export function parseOpeningStockFile(filePath: string): ParsedSheetPreview {
  const workbook = XLSX.readFile(filePath, { raw: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('The selected spreadsheet has no sheets.');

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];

  const findCol = (candidates: string[]): string | undefined => {
    for (const h of headers) {
      const nh = normalizeHeader(h);
      if (candidates.some((c) => nh === c || nh.includes(c))) return h;
    }
    return undefined;
  };

  const nopCol = findCol(['nop', 'itemname', 'name', 'product', 'reagent', 'particulars']) || headers[0];
  const deptCol = findCol(['department', 'dept', 'section']);
  const catCol = findCol(['category', 'cat', 'group']);
  const openingCol = findCol(['openingstock', 'opening', 'shelf', 'stock', 'qty']);
  const machineCol = findCol(['inmachine', 'machine', 'analyzer']);
  const unitCol = findCol(['unit', 'uom', 'packunit']);
  const testsCol = findCol(['testsperpack', 'testsperkit', 'packsize', 'tests']);
  const rateCol = findCol(['rate', 'price', 'unitrate', 'cost']);
  const threshCol = findCol(['threshold', 'lowstock', 'minstock', 'reorder']);

  const suggestedRows: Day1ImportRow[] = [];

  for (const row of rows) {
    const nop = String(row[nopCol] ?? '').trim();
    if (!nop) continue;

    const rawDept = deptCol ? String(row[deptCol] ?? '').trim() : 'Central Store';
    const rawCat = catCol ? String(row[catCol] ?? '').trim() : '';
    const unit = detectUnit(unitCol ? String(row[unitCol] ?? 'PCS') : 'PCS');
    const openingStock = Number(String(openingCol ? row[openingCol] ?? '0' : '0').replace(/,/g, '')) || 0;
    const inMachine = Number(String(machineCol ? row[machineCol] ?? '0' : '0').replace(/,/g, '')) || 0;
    const rawTests = Number(String(testsCol ? row[testsCol] ?? '1' : '1').replace(/,/g, '')) || 1;
    const rate = Number(String(rateCol ? row[rateCol] ?? '0' : '0').replace(/[₹,]/g, '')) || 0;
    const lowStock = Number(String(threshCol ? row[threshCol] ?? '0' : '0').replace(/,/g, '')) || 0;

    const category = detectCategory(rawDept, rawCat, unit);
    const trackingMode = detectTrackingMode(category, unit, rawTests, inMachine);
    const testsPerPack = trackingMode === 'TESTS' ? Math.max(1, rawTests) : 1;

    suggestedRows.push({
      nop,
      department: rawDept || 'Central Store',
      category,
      tracking_mode: trackingMode,
      purchase_unit: unit,
      tests_per_pack: testsPerPack,
      opening_stock: openingStock,
      in_machine: trackingMode === 'TESTS' ? inMachine : 0,
      rate,
      low_stock_threshold: lowStock,
    });
  }

  return { headers, rows, suggestedRows };
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F766E' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

function addMonthlyRowsToSheet(sheet: ExcelJS.Worksheet, rows: MonthlyConsumptionRow[]) {
  sheet.columns = [
    { header: 'Department', key: 'department_name', width: 16 },
    { header: 'Item Name (NOP)', key: 'item_name', width: 24 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Unit', key: 'unit_label', width: 10 },
    { header: 'Opening Stock', key: 'opening_stock', width: 15 },
    { header: 'Purchased / Issued In', key: 'purchased_or_issued_in', width: 20 },
    { header: 'Issued Out', key: 'issued_out', width: 13 },
    { header: 'Closing Stock', key: 'closing_stock', width: 15 },
    { header: 'Consumed Qty', key: 'consumed_qty', width: 15 },
    { header: 'Rate (₹)', key: 'rate', width: 13 },
    { header: 'Consumption Cost (₹)', key: 'consumption_cost', width: 21 },
    { header: 'Closing Stock Value (₹)', key: 'closing_value', width: 22 },
    { header: 'Status', key: 'status', width: 18 },
  ];

  styleHeaderRow(sheet.getRow(1));

  for (const r of rows) {
    const excelRow = sheet.addRow({
      department_name: r.department_name,
      item_name: r.item_name,
      category: r.category,
      unit_label: r.unit_label,
      opening_stock: r.opening_stock,
      purchased_or_issued_in: r.purchased_or_issued_in,
      issued_out: r.issued_out,
      closing_stock: r.has_closing_count ? r.closing_stock : 'Pending',
      consumed_qty: r.has_closing_count ? r.consumed_qty : 'Pending',
      rate: r.rate,
      consumption_cost: r.has_closing_count ? r.consumption_cost : 0,
      closing_value: r.has_closing_count ? r.closing_value : 0,
      status: !r.has_closing_count
        ? 'Pending Count'
        : r.is_negative_consumption
          ? 'NEGATIVE VARIANCE'
          : 'OK',
    });

    ['rate', 'consumption_cost', 'closing_value'].forEach((colKey) => {
      excelRow.getCell(colKey).numFmt = '₹#,##0.00';
    });

    if (r.is_negative_consumption) {
      excelRow.eachCell((cell) => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFEE2E2' },
        };
        cell.font = { color: { argb: 'FFB91C1C' }, bold: true };
      });
    }
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: 'A1',
    to: 'M1',
  };
}

export async function exportMonthlyReportWorkbook(
  db: Database.Database,
  outputPath: string,
  year: number,
  month: number,
  departmentId?: number
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Lab Inventory Manager';
  wb.created = new Date();

  const rows = getMonthlyConsumptionReport(db, year, month, departmentId);
  const sheetTitle = `${year}-${String(month).padStart(2, '0')} Consumption`;
  const sheet = wb.addWorksheet(sheetTitle);
  addMonthlyRowsToSheet(sheet, rows);

  await wb.xlsx.writeFile(outputPath);
}

export async function exportFullDatabaseWorkbook(db: Database.Database, outputPath: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Lab Inventory Manager';
  wb.created = new Date();

  // 1. Master Items
  const itemsSheet = wb.addWorksheet('Master Items');
  itemsSheet.columns = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Item Name (NOP)', key: 'name', width: 24 },
    { header: 'Department', key: 'department_name', width: 16 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Tracking Mode', key: 'tracking_mode', width: 14 },
    { header: 'Purchase Unit', key: 'purchase_unit', width: 14 },
    { header: 'Tests per Pack', key: 'tests_per_pack', width: 14 },
    { header: 'Current Rate (₹)', key: 'current_rate', width: 16 },
    { header: 'Rate / Tracking Unit (₹)', key: 'rate_per_tracking_unit', width: 22 },
    { header: 'Current Stock', key: 'current_stock', width: 15 },
    { header: 'Low Stock Threshold', key: 'low_stock_threshold', width: 18 },
  ];
  styleHeaderRow(itemsSheet.getRow(1));
  for (const item of listItems(db, true)) {
    const r = itemsSheet.addRow(item);
    r.getCell('current_rate').numFmt = '₹#,##0.00';
    r.getCell('rate_per_tracking_unit').numFmt = '₹#,##0.00';
  }

  // 2. Multi-Year Monthly Consumption Summary (across all distinct year/month periods)
  const periods = db
    .prepare(`
      SELECT DISTINCT year, month FROM (
        SELECT year, month FROM monthly_stock_counts WHERE is_opening_seed = 0
        UNION
        SELECT year, month FROM purchase_invoices
        UNION
        SELECT year, month FROM store_issues
      )
      ORDER BY year DESC, month DESC
    `)
    .all() as Array<{ year: number; month: number }>;

  const summarySheet = wb.addWorksheet('Monthly Consumption');
  summarySheet.columns = [
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Month', key: 'month', width: 8 },
    { header: 'Department', key: 'department_name', width: 16 },
    { header: 'Item Name (NOP)', key: 'item_name', width: 24 },
    { header: 'Unit', key: 'unit_label', width: 10 },
    { header: 'Opening Stock', key: 'opening_stock', width: 14 },
    { header: 'Purchased / In', key: 'purchased_or_issued_in', width: 16 },
    { header: 'Issued Out', key: 'issued_out', width: 12 },
    { header: 'Closing Stock', key: 'closing_stock', width: 14 },
    { header: 'Consumed Qty', key: 'consumed_qty', width: 14 },
    { header: 'Rate (₹)', key: 'rate', width: 12 },
    { header: 'Consumption Cost (₹)', key: 'consumption_cost', width: 20 },
    { header: 'Closing Value (₹)', key: 'closing_value', width: 18 },
  ];
  styleHeaderRow(summarySheet.getRow(1));

  const depts = listDepartments(db);
  for (const p of periods) {
    for (const dept of depts) {
      const mRows = getMonthlyConsumptionReport(db, p.year, p.month, dept.id);
      for (const r of mRows) {
        const er = summarySheet.addRow({
          year: p.year,
          month: p.month,
          department_name: r.department_name,
          item_name: r.item_name,
          unit_label: r.unit_label,
          opening_stock: r.opening_stock,
          purchased_or_issued_in: r.purchased_or_issued_in,
          issued_out: r.issued_out,
          closing_stock: r.has_closing_count ? r.closing_stock : 'Pending',
          consumed_qty: r.has_closing_count ? r.consumed_qty : 'Pending',
          rate: r.rate,
          consumption_cost: r.has_closing_count ? r.consumption_cost : 0,
          closing_value: r.has_closing_count ? r.closing_value : 0,
        });
        er.getCell('rate').numFmt = '₹#,##0.00';
        er.getCell('consumption_cost').numFmt = '₹#,##0.00';
        er.getCell('closing_value').numFmt = '₹#,##0.00';
        if (r.is_negative_consumption) {
          er.eachCell((cell) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
            cell.font = { color: { argb: 'FFB91C1C' }, bold: true };
          });
        }
      }
    }
  }

  // 3. Supplier Purchase Bills
  const billsSheet = wb.addWorksheet('Supplier Bills');
  billsSheet.columns = [
    { header: 'Invoice Date', key: 'invoice_date', width: 14 },
    { header: 'Supplier', key: 'supplier_name', width: 18 },
    { header: 'Invoice No', key: 'invoice_number', width: 18 },
    { header: 'Item Name', key: 'item_name', width: 22 },
    { header: 'Department', key: 'department_name', width: 15 },
    { header: 'Qty', key: 'qty_purchased', width: 10 },
    { header: 'Batch No', key: 'batch_no', width: 15 },
    { header: 'Expiry', key: 'expiry_mmyy', width: 10 },
    { header: 'Base Rate (₹)', key: 'base_rate', width: 14 },
    { header: 'GST %', key: 'gst_percent', width: 9 },
    { header: 'Landed Rate (₹)', key: 'landed_unit_cost', width: 16 },
    { header: 'Line Total (₹)', key: 'line_total', width: 16 },
    { header: 'Units/Tests Added', key: 'units_added', width: 18 },
    { header: 'Rate/Unit (₹)', key: 'rate_per_tracking_unit', width: 14 },
  ];
  styleHeaderRow(billsSheet.getRow(1));

  const billRows = db
    .prepare(`
      SELECT
        pi.invoice_date, s.name AS supplier_name, pi.invoice_number,
        i.name AS item_name, d.name AS department_name,
        pii.qty_purchased, pii.batch_no, pii.expiry_mmyy,
        pii.base_rate, pii.gst_percent, pii.landed_unit_cost,
        pii.line_total, pii.units_added, pii.rate_per_tracking_unit
      FROM purchase_invoice_items pii
      JOIN purchase_invoices pi ON pi.id = pii.invoice_id
      JOIN suppliers s ON s.id = pi.supplier_id
      JOIN items i ON i.id = pii.item_id
      JOIN departments d ON d.id = pii.department_id
      ORDER BY pi.invoice_date DESC, pii.id DESC
    `)
    .all() as Record<string, unknown>[];

  for (const br of billRows) {
    const r = billsSheet.addRow(br);
    ['base_rate', 'landed_unit_cost', 'line_total', 'rate_per_tracking_unit'].forEach((k) => {
      r.getCell(k).numFmt = '₹#,##0.00';
    });
  }

  // 4. Central Store Issues
  const issuesSheet = wb.addWorksheet('Central Store Issues');
  issuesSheet.columns = [
    { header: 'Issue Date', key: 'issue_date', width: 14 },
    { header: 'Item Name', key: 'item_name', width: 24 },
    { header: 'Unit', key: 'purchase_unit', width: 10 },
    { header: 'From', key: 'from_department_name', width: 16 },
    { header: 'Issued To', key: 'to_department_name', width: 16 },
    { header: 'Qty', key: 'qty', width: 10 },
    { header: 'Rate (₹)', key: 'unit_rate_snapshot', width: 13 },
    { header: 'Total Value (₹)', key: 'total_value', width: 16 },
    { header: 'Notes', key: 'notes', width: 26 },
  ];
  styleHeaderRow(issuesSheet.getRow(1));
  const issueRows = db
    .prepare(`
      SELECT
        si.issue_date, i.name AS item_name, i.purchase_unit,
        fd.name AS from_department_name, td.name AS to_department_name,
        si.qty, si.unit_rate_snapshot, si.total_value, si.notes
      FROM store_issues si
      JOIN items i ON i.id = si.item_id
      JOIN departments fd ON fd.id = si.from_department_id
      JOIN departments td ON td.id = si.to_department_id
      ORDER BY si.issue_date DESC, si.id DESC
    `)
    .all() as Record<string, unknown>[];

  for (const ir of issueRows) {
    const r = issuesSheet.addRow(ir);
    r.getCell('unit_rate_snapshot').numFmt = '₹#,##0.00';
    r.getCell('total_value').numFmt = '₹#,##0.00';
  }

  // 5. Month-End Counts
  const countsSheet = wb.addWorksheet('Month-End Counts');
  countsSheet.columns = [
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Month', key: 'month', width: 8 },
    { header: 'Department', key: 'department_name', width: 16 },
    { header: 'Item Name', key: 'item_name', width: 24 },
    { header: 'Shelf / Fridge', key: 'shelf_qty', width: 15 },
    { header: 'In Machine', key: 'in_machine_qty', width: 14 },
    { header: 'Total Remaining', key: 'total_remaining', width: 16 },
    { header: 'Opening Seed?', key: 'is_opening_seed', width: 14 },
    { header: 'Counted At', key: 'counted_at', width: 22 },
  ];
  styleHeaderRow(countsSheet.getRow(1));
  const countRows = db
    .prepare(`
      SELECT
        m.year, m.month, d.name AS department_name, i.name AS item_name,
        m.shelf_qty, m.in_machine_qty, m.total_remaining,
        CASE WHEN m.is_opening_seed = 1 THEN 'Yes' ELSE 'No' END AS is_opening_seed,
        m.counted_at
      FROM monthly_stock_counts m
      JOIN departments d ON d.id = m.department_id
      JOIN items i ON i.id = m.item_id
      ORDER BY m.year DESC, m.month DESC, d.sort_order ASC, i.name ASC
    `)
    .all() as Record<string, unknown>[];
  for (const cr of countRows) {
    countsSheet.addRow(cr);
  }

  await wb.xlsx.writeFile(outputPath);
}
