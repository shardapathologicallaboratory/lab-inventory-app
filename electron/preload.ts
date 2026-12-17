import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettingsInfo,
  BackupFileInfo,
  CreatePurchaseInvoiceInput,
  CreateStoreIssueInput,
  DashboardSummary,
  Day1ImportResult,
  Day1ImportRow,
  Department,
  GeminiInvoiceExtractResult,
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
  TelegramBotStatus,
  UpdateStatusState,
  YearlyTrendPoint,
} from '@shared/types';

export interface LabInventoryApi {
  getSettingsInfo: () => Promise<AppSettingsInfo>;
  openDataFolder: () => Promise<boolean>;
  getDashboardSummary: () => Promise<DashboardSummary>;
  listDepartments: () => Promise<Department[]>;
  listSuppliers: () => Promise<Supplier[]>;
  createSupplier: (input: {
    name: string;
    gstin?: string;
    phone?: string;
    notes?: string;
  }) => Promise<Supplier>;
  listItems: (includeInactive?: boolean) => Promise<MasterItem[]>;
  saveItem: (input: SaveItemInput) => Promise<MasterItem>;
  setItemActive: (itemId: number, isActive: boolean) => Promise<boolean>;
  checkDuplicateInvoice: (
    supplierId: number,
    invoiceNumber: string
  ) => Promise<{ isDuplicate: boolean; existingDate?: string }>;
  createPurchaseInvoice: (input: CreatePurchaseInvoiceInput) => Promise<PurchaseInvoiceSummary>;
  listRecentInvoices: (limit?: number) => Promise<PurchaseInvoiceSummary[]>;
  getInvoiceLines: (invoiceId: number) => Promise<unknown[]>;
  createStoreIssue: (input: CreateStoreIssueInput) => Promise<StoreIssueRecord>;
  listStoreIssues: (limit?: number) => Promise<StoreIssueRecord[]>;
  deleteStoreIssue: (issueId: number) => Promise<boolean>;
  getMonthCountSheet: (year: number, month: number, departmentId: number) => Promise<MonthCountRow[]>;
  saveMonthCounts: (input: SaveMonthCountsInput) => Promise<{ savedCount: number }>;
  getMonthlyReport: (
    year: number,
    month: number,
    departmentId?: number
  ) => Promise<MonthlyConsumptionRow[]>;
  getYearlyTrends: (year: number) => Promise<YearlyTrendPoint[]>;
  getItemHistory: (itemId: number) => Promise<ItemHistoryEvent[]>;
  pickAndParseOpening: () => Promise<{
    headers: string[];
    rows: Record<string, unknown>[];
    suggestedRows: Day1ImportRow[];
  } | null>;
  importDay1: (
    rows: Day1ImportRow[],
    openingYear: number,
    openingMonth: number
  ) => Promise<Day1ImportResult>;
  exportMonthly: (year: number, month: number, departmentId?: number) => Promise<string | null>;
  exportFull: () => Promise<string | null>;
  listBackups: () => Promise<BackupFileInfo[]>;
  createManualBackup: () => Promise<BackupFileInfo>;
  restoreBackup: (backupFilePath: string) => Promise<{ safetyBackup: BackupFileInfo }>;
  getUpdateStatus: () => Promise<UpdateStatusState>;
  checkForUpdates: () => Promise<UpdateStatusState>;
  backupAndRestartToUpdate: () => Promise<boolean>;
  saveGeminiConfig: (input: {
    apiKey?: string;
    model?: string;
    clearApiKey?: boolean;
  }) => Promise<{ configured: boolean; model: string }>;
  testGeminiConnection: () => Promise<{ ok: boolean; model: string; message: string }>;
  extractInvoiceWithGemini: (input: {
    base64Data: string;
    mimeType: string;
  }) => Promise<GeminiInvoiceExtractResult>;
  windowsNativeOcr: (base64Data: string) => Promise<{
    lines: string[];
    words: Array<{ text: string; x: number; y: number; width: number; height: number }>;
  }>;
  saveTelegramConfig: (input: {
    botToken?: string;
    authorizedIds?: string;
    clearToken?: boolean;
  }) => Promise<TelegramBotStatus>;
  listTelegramActivity: (limit?: number) => Promise<TelegramActivityRecord[]>;
  reverseTelegramEntry: (logId: number) => Promise<boolean>;
  onUpdateStatus: (cb: (status: UpdateStatusState) => void) => () => void;
  onDatabaseRestored: (cb: () => void) => () => void;
  onTelegramActivityUpdated: (cb: () => void) => () => void;
}

const api: LabInventoryApi = {
  getSettingsInfo: () => ipcRenderer.invoke('app:getSettingsInfo'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  getDashboardSummary: () => ipcRenderer.invoke('dashboard:getSummary'),
  listDepartments: () => ipcRenderer.invoke('departments:list'),
  listSuppliers: () => ipcRenderer.invoke('suppliers:list'),
  createSupplier: (input) => ipcRenderer.invoke('suppliers:create', input),
  listItems: (includeInactive = false) => ipcRenderer.invoke('items:list', includeInactive),
  saveItem: (input) => ipcRenderer.invoke('items:save', input),
  setItemActive: (itemId, isActive) => ipcRenderer.invoke('items:setActive', itemId, isActive),
  checkDuplicateInvoice: (supplierId, invoiceNumber) =>
    ipcRenderer.invoke('invoices:checkDuplicate', supplierId, invoiceNumber),
  createPurchaseInvoice: (input) => ipcRenderer.invoke('invoices:create', input),
  listRecentInvoices: (limit = 50) => ipcRenderer.invoke('invoices:listRecent', limit),
  getInvoiceLines: (invoiceId) => ipcRenderer.invoke('invoices:getLines', invoiceId),
  createStoreIssue: (input) => ipcRenderer.invoke('issues:create', input),
  listStoreIssues: (limit = 100) => ipcRenderer.invoke('issues:list', limit),
  deleteStoreIssue: (issueId) => ipcRenderer.invoke('issues:delete', issueId),
  getMonthCountSheet: (year, month, departmentId) =>
    ipcRenderer.invoke('counts:getSheet', year, month, departmentId),
  saveMonthCounts: (input) => ipcRenderer.invoke('counts:save', input),
  getMonthlyReport: (year, month, departmentId) =>
    ipcRenderer.invoke('reports:monthly', year, month, departmentId),
  getYearlyTrends: (year) => ipcRenderer.invoke('reports:yearlyTrends', year),
  getItemHistory: (itemId) => ipcRenderer.invoke('reports:itemHistory', itemId),
  pickAndParseOpening: () => ipcRenderer.invoke('excel:pickAndParseOpening'),
  importDay1: (rows, openingYear, openingMonth) =>
    ipcRenderer.invoke('excel:importDay1', rows, openingYear, openingMonth),
  exportMonthly: (year, month, departmentId) =>
    ipcRenderer.invoke('excel:exportMonthly', year, month, departmentId),
  exportFull: () => ipcRenderer.invoke('excel:exportFull'),
  listBackups: () => ipcRenderer.invoke('backups:list'),
  createManualBackup: () => ipcRenderer.invoke('backups:createManual'),
  restoreBackup: (backupFilePath) => ipcRenderer.invoke('backups:restore', backupFilePath),
  getUpdateStatus: () => ipcRenderer.invoke('updater:getStatus'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  backupAndRestartToUpdate: () => ipcRenderer.invoke('updater:backupAndRestart'),
  saveGeminiConfig: (input) => ipcRenderer.invoke('gemini:saveConfig', input),
  testGeminiConnection: () => ipcRenderer.invoke('gemini:testConnection'),
  extractInvoiceWithGemini: (input) => ipcRenderer.invoke('gemini:extractInvoice', input),
  windowsNativeOcr: (base64Data) => ipcRenderer.invoke('ocr:windowsRecognize', base64Data),
  saveTelegramConfig: (input) => ipcRenderer.invoke('telegram:saveConfig', input),
  listTelegramActivity: (limit = 50) => ipcRenderer.invoke('telegram:listActivity', limit),
  reverseTelegramEntry: (logId) => ipcRenderer.invoke('telegram:reverseEntry', logId),
  onUpdateStatus: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatusState) => cb(status);
    ipcRenderer.on('updater:status', listener);
    return () => ipcRenderer.removeListener('updater:status', listener);
  },
  onDatabaseRestored: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('app:databaseRestored', listener);
    return () => ipcRenderer.removeListener('app:databaseRestored', listener);
  },
  onTelegramActivityUpdated: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('telegram:activityUpdated', listener);
    return () => ipcRenderer.removeListener('telegram:activityUpdated', listener);
  },
};

contextBridge.exposeInMainWorld('labApi', api);
