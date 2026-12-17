export type DepartmentCode = 'CENTRAL_STORE' | 'BIOCHEM' | 'IMMUNO';

export type ItemCategory = 'Reagents' | 'Stationery' | 'Daily Use Materials';
export type TrackingMode = 'TESTS' | 'PACK_UNIT';
export type PurchaseUnit = 'BOX' | 'KIT' | 'PKT' | 'PCS' | 'BOTTLE';
export type GstPercent = 0 | 5 | 12 | 18;
export type InvoiceSourceType = 'MANUAL' | 'PDF_OCR' | 'IMAGE_OCR';

export interface Department {
  id: number;
  code: DepartmentCode | string;
  name: string;
  is_central_store: number;
  sort_order: number;
}

export interface Supplier {
  id: number;
  name: string;
  gstin: string | null;
  phone: string | null;
  notes: string | null;
  created_at: string;
}

export interface MasterItem {
  id: number;
  name: string;
  department_id: number;
  department_name?: string;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  purchase_unit: PurchaseUnit;
  tests_per_pack: number;
  current_rate: number;
  rate_per_tracking_unit: number;
  low_stock_threshold: number;
  is_active: number;
  created_at: string;
  updated_at: string;
  current_stock?: number;
}

export interface SaveItemInput {
  id?: number;
  name: string;
  department_id: number;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  purchase_unit: PurchaseUnit;
  tests_per_pack: number;
  current_rate: number;
  low_stock_threshold: number;
}

export interface PurchaseInvoiceLineInput {
  item_id?: number;
  new_item?: SaveItemInput;
  department_id: number;
  qty_purchased: number;
  batch_no: string;
  expiry_mmyy: string;
  base_rate: number;
  gst_percent: GstPercent;
}

export interface CreatePurchaseInvoiceInput {
  invoice_date: string;
  supplier_id: number;
  invoice_number: string;
  source_type: InvoiceSourceType;
  notes?: string;
  lines: PurchaseInvoiceLineInput[];
}

export interface PurchaseInvoiceSummary {
  id: number;
  invoice_date: string;
  year: number;
  month: number;
  supplier_id: number;
  supplier_name: string;
  invoice_number: string;
  total_amount: number;
  source_type: InvoiceSourceType;
  line_count: number;
  created_at: string;
}

export interface CreateStoreIssueInput {
  issue_date: string;
  item_id: number;
  to_department_id: number;
  qty: number;
  notes?: string;
}

export interface StoreIssueRecord {
  id: number;
  issue_date: string;
  year: number;
  month: number;
  item_id: number;
  item_name: string;
  purchase_unit: string;
  from_department_id: number;
  from_department_name: string;
  to_department_id: number;
  to_department_name: string;
  qty: number;
  unit_rate_snapshot: number;
  total_value: number;
  notes: string | null;
  created_at: string;
}

export interface MonthCountRow {
  item_id: number;
  item_name: string;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  purchase_unit: PurchaseUnit;
  tests_per_pack: number;
  rate_per_tracking_unit: number;
  prev_closing: number;
  purchased_in: number;
  issued_in: number;
  issued_out: number;
  shelf_qty: number | null;
  in_machine_qty: number | null;
  total_remaining: number | null;
  notes: string;
  counted_at: string | null;
}

export interface SaveMonthCountLine {
  item_id: number;
  shelf_qty: number;
  in_machine_qty: number;
  notes?: string;
}

export interface SaveMonthCountsInput {
  year: number;
  month: number;
  department_id: number;
  lines: SaveMonthCountLine[];
}

export interface MonthlyConsumptionRow {
  item_id: number;
  item_name: string;
  department_id: number;
  department_name: string;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  unit_label: string;
  opening_stock: number;
  purchased_or_issued_in: number;
  issued_out: number;
  closing_stock: number;
  has_closing_count: boolean;
  consumed_qty: number;
  is_negative_consumption: boolean;
  rate: number;
  consumption_cost: number;
  closing_value: number;
}

export interface YearlyTrendPoint {
  month: number;
  month_label: string;
  department_id: number;
  department_name: string;
  purchased_value: number;
  consumption_cost: number;
  closing_value: number;
}

export interface ItemHistoryEvent {
  id: number;
  event_date: string;
  year: number;
  month: number;
  department_id: number;
  department_name: string;
  event_type: 'OPENING' | 'PURCHASE' | 'ISSUE_OUT' | 'ISSUE_IN' | 'MONTH_CLOSE';
  reference_table: string;
  reference_id: number | null;
  qty_delta: number;
  unit_cost: number;
  batch_no: string | null;
  expiry_mmyy: string | null;
  notes: string | null;
  created_at: string;
}

export interface Day1ImportRow {
  nop: string;
  department: string;
  category: ItemCategory;
  tracking_mode: TrackingMode;
  purchase_unit: PurchaseUnit;
  tests_per_pack: number;
  opening_stock: number;
  in_machine: number;
  rate: number;
  low_stock_threshold: number;
}

export interface Day1ImportResult {
  itemsCreated: number;
  itemsUpdated: number;
  countsRecorded: number;
}

export interface BackupFileInfo {
  filename: string;
  fullPath: string;
  kind: 'weekly' | 'manual' | 'pre_migration' | 'pre_restore' | 'pre_update' | 'other';
  sizeBytes: number;
  createdAt: string;
}

export interface TelegramBotStatus {
  running: boolean;
  botUsername?: string;
  authorizedCount: number;
  lastError?: string;
}

export interface TelegramActivityRecord {
  id: number;
  telegram_user_id: string;
  telegram_username: string | null;
  raw_message: string;
  action_type: 'PETTY_IN' | 'ISSUE' | 'COUNT';
  summary: string;
  reference_table: string | null;
  reference_id: number | null;
  status: 'COMMITTED' | 'REVERSED';
  created_at: string;
}

export interface AppSettingsInfo {
  appVersion: string;
  schemaVersion: number;
  dataDir: string;
  dbPath: string;
  backupsDir: string;
  lastWeeklyBackupAt: string | null;
  githubOwner: string;
  githubRepo: string;
  autoCheckUpdates: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  telegramConfigured: boolean;
  telegramAuthorizedIds: string;
  telegramBotStatus: TelegramBotStatus;
}

export interface GeminiInvoiceExtractResult {
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  printedGrandTotal?: number;
  lines: ParsedInvoiceCandidateLine[];
  modelUsed: string;
}

export type UpdateStatusState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; version: string }
  | { status: 'not-available' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'downloaded'; version: string }
  | { status: 'offline'; message: string }
  | { status: 'error'; message: string };

export interface DashboardSummary {
  totalItems: number;
  lowStockItems: Array<{
    item_id: number;
    name: string;
    department_name: string;
    tracking_mode: TrackingMode;
    unit_label: string;
    current_stock: number;
    low_stock_threshold: number;
  }>;
  expiringBatches: Array<{
    item_id: number;
    item_name: string;
    department_name: string;
    batch_no: string;
    expiry_mmyy: string;
    invoice_date: string;
  }>;
  monthlySpendByDept: Array<{
    department_id: number;
    department_name: string;
    total_spend: number;
  }>;
  recentInvoices: PurchaseInvoiceSummary[];
  recentIssues: StoreIssueRecord[];
}

export interface ParsedInvoiceCandidateLine {
  rawText: string;
  productName: string;
  packText: string;
  qty: number;
  batchNo: string;
  expiryMmyy: string;
  baseRate: number;
  gstPercent: GstPercent;
  matchedItemId: number | null;
  matchedItemName: string | null;
  matchConfidence: number;
}
