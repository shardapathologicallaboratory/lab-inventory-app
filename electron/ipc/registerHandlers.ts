import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettingsInfo,
  CreatePurchaseInvoiceInput,
  CreateStoreIssueInput,
  Day1ImportRow,
  SaveItemInput,
  SaveMonthCountsInput,
} from '@shared/types';
import { getDb } from '../db/connection';
import { getCurrentSchemaVersion } from '../db/migrations';
import * as repo from '../db/repositories/inventoryRepo';
import { getLabDataPaths } from '../paths';
import { createBackup, listBackups, restoreBackup } from '../services/backup';
import {
  exportFullDatabaseWorkbook,
  exportMonthlyReportWorkbook,
  parseOpeningStockFile,
} from '../services/excelService';
import {
  extractInvoiceWithGemini,
  getGeminiConfig,
  saveGeminiConfig,
  testGeminiConnection,
} from '../services/geminiInvoiceService';
import { runWindowsNativeOcr } from '../services/windowsOcrService';
import {
  getTelegramBotStatus,
  getTelegramConfig,
  saveTelegramConfig,
  startOrRestartTelegramBot,
} from '../services/telegramBotService';
import {
  backupDataAndRestartToUpdate,
  checkForUpdatesNonBlocking,
  getUpdateStatus,
} from '../services/updater';

function readPackagePublishConfig(): { owner: string; repo: string } {
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    const pub = pkg.build?.publish?.[0] || {};
    return {
      owner: process.env.GH_OWNER || pub.owner || 'shardapathologicallaboratory',
      repo: process.env.GH_REPO || pub.repo || 'lab-inventory-app',
    };
  } catch {
    return {
      owner: process.env.GH_OWNER || 'shardapathologicallaboratory',
      repo: process.env.GH_REPO || 'lab-inventory-app',
    };
  }
}

export function registerIpcHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle('app:getSettingsInfo', (): AppSettingsInfo => {
    const db = getDb();
    const { dataDir, dbPath, backupsDir } = getLabDataPaths();
    const lastWeeklyRow = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'last_weekly_backup_at'`)
      .get() as { value: string } | undefined;
    const autoCheckRow = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'auto_check_updates'`)
      .get() as { value: string } | undefined;
    const pub = readPackagePublishConfig();
    const geminiCfg = getGeminiConfig(db);
    const tgCfg = getTelegramConfig(db);

    return {
      appVersion: app.getVersion(),
      schemaVersion: getCurrentSchemaVersion(db),
      dataDir,
      dbPath,
      backupsDir,
      lastWeeklyBackupAt: lastWeeklyRow?.value || null,
      githubOwner: pub.owner,
      githubRepo: pub.repo,
      autoCheckUpdates: autoCheckRow?.value !== 'false',
      geminiConfigured: geminiCfg.apiKey.length > 0,
      geminiModel: geminiCfg.model,
      telegramConfigured: tgCfg.botToken.length > 0,
      telegramAuthorizedIds: tgCfg.authorizedIdsRaw,
      telegramBotStatus: getTelegramBotStatus(),
    };
  });

  ipcMain.handle('app:openDataFolder', async () => {
    const { dataDir } = getLabDataPaths();
    await shell.openPath(dataDir);
    return true;
  });

  ipcMain.handle('dashboard:getSummary', () => {
    return repo.getDashboardSummary(getDb());
  });

  ipcMain.handle('departments:list', () => {
    return repo.listDepartments(getDb());
  });

  ipcMain.handle('suppliers:list', () => {
    return repo.listSuppliers(getDb());
  });

  ipcMain.handle(
    'suppliers:create',
    (_e, input: { name: string; gstin?: string; phone?: string; notes?: string }) => {
      return repo.createSupplier(getDb(), input);
    }
  );

  ipcMain.handle('items:list', (_e, includeInactive = false) => {
    return repo.listItems(getDb(), Boolean(includeInactive));
  });

  ipcMain.handle('items:save', (_e, input: SaveItemInput) => {
    return repo.saveItem(getDb(), input);
  });

  ipcMain.handle('items:setActive', (_e, itemId: number, isActive: boolean) => {
    repo.setItemActive(getDb(), itemId, isActive);
    return true;
  });

  ipcMain.handle('invoices:checkDuplicate', (_e, supplierId: number, invoiceNumber: string) => {
    return repo.checkDuplicateInvoice(getDb(), supplierId, invoiceNumber);
  });

  ipcMain.handle('invoices:create', (_e, input: CreatePurchaseInvoiceInput) => {
    return repo.createPurchaseInvoice(getDb(), input);
  });

  ipcMain.handle('invoices:listRecent', (_e, limit = 50) => {
    return repo.listRecentInvoices(getDb(), limit);
  });

  ipcMain.handle('invoices:getLines', (_e, invoiceId: number) => {
    return repo.getInvoiceLines(getDb(), invoiceId);
  });

  ipcMain.handle('issues:create', (_e, input: CreateStoreIssueInput) => {
    return repo.createStoreIssue(getDb(), input);
  });

  ipcMain.handle('issues:list', (_e, limit = 100) => {
    return repo.listStoreIssues(getDb(), limit);
  });

  ipcMain.handle('issues:delete', (_e, issueId: number) => {
    repo.deleteStoreIssue(getDb(), issueId);
    return true;
  });

  ipcMain.handle('counts:getSheet', (_e, year: number, month: number, departmentId: number) => {
    return repo.getMonthCountSheet(getDb(), year, month, departmentId);
  });

  ipcMain.handle('counts:save', (_e, input: SaveMonthCountsInput) => {
    return repo.saveMonthCounts(getDb(), input);
  });

  ipcMain.handle('reports:monthly', (_e, year: number, month: number, departmentId?: number) => {
    return repo.getMonthlyConsumptionReport(getDb(), year, month, departmentId);
  });

  ipcMain.handle('reports:yearlyTrends', (_e, year: number) => {
    return repo.getYearlyTrends(getDb(), year);
  });

  ipcMain.handle('reports:itemHistory', (_e, itemId: number) => {
    return repo.getItemHistory(getDb(), itemId);
  });

  ipcMain.handle('excel:pickAndParseOpening', async () => {
    const win = getMainWindow();
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Select Day-1 Opening Stock Excel or CSV File',
      filters: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xls', 'csv'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return parseOpeningStockFile(res.filePaths[0]);
  });

  ipcMain.handle(
    'excel:importDay1',
    (_e, rows: Day1ImportRow[], openingYear: number, openingMonth: number) => {
      return repo.importDay1Rows(getDb(), rows, openingYear, openingMonth);
    }
  );

  ipcMain.handle(
    'excel:exportMonthly',
    async (_e, year: number, month: number, departmentId?: number) => {
      const win = getMainWindow();
      const defaultName = `Lab_Consumption_${year}_${String(month).padStart(2, '0')}.xlsx`;
      const res = await dialog.showSaveDialog(win ?? undefined!, {
        title: 'Export Monthly Consumption Report',
        defaultPath: defaultName,
        filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
      });
      if (res.canceled || !res.filePath) return null;
      await exportMonthlyReportWorkbook(getDb(), res.filePath, year, month, departmentId);
      return res.filePath;
    }
  );

  ipcMain.handle('excel:exportFull', async () => {
    const win = getMainWindow();
    const today = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'Export Full Multi-Year Lab Inventory Workbook',
      defaultPath: `Lab_Inventory_Full_Workbook_${today}.xlsx`,
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await exportFullDatabaseWorkbook(getDb(), res.filePath);
    return res.filePath;
  });

  ipcMain.handle('backups:list', () => {
    return listBackups();
  });

  ipcMain.handle('backups:createManual', async () => {
    return createBackup('manual');
  });

  ipcMain.handle('backups:restore', async (_e, backupFilePath: string) => {
    const result = await restoreBackup(backupFilePath);
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('app:databaseRestored');
    }
    return result;
  });

  ipcMain.handle('updater:getStatus', () => {
    return getUpdateStatus();
  });

  ipcMain.handle('updater:check', async () => {
    return checkForUpdatesNonBlocking(getMainWindow, true);
  });

  ipcMain.handle('updater:backupAndRestart', async () => {
    await backupDataAndRestartToUpdate();
    return true;
  });

  ipcMain.handle(
    'gemini:saveConfig',
    (_e, input: { apiKey?: string; model?: string; clearApiKey?: boolean }) => {
      return saveGeminiConfig(getDb(), input);
    }
  );

  ipcMain.handle('gemini:testConnection', async () => {
    return testGeminiConnection(getDb());
  });

  ipcMain.handle(
    'gemini:extractInvoice',
    async (_e, input: { base64Data: string; mimeType: string }) => {
      return extractInvoiceWithGemini(getDb(), input);
    }
  );

  ipcMain.handle('ocr:windowsRecognize', async (_e, base64Data: string) => {
    return runWindowsNativeOcr(base64Data);
  });

  ipcMain.handle(
    'telegram:saveConfig',
    async (_e, input: { botToken?: string; authorizedIds?: string; clearToken?: boolean }) => {
      saveTelegramConfig(getDb(), input);
      return startOrRestartTelegramBot(getDb, getMainWindow);
    }
  );

  ipcMain.handle('telegram:listActivity', (_e, limit = 50) => {
    return repo.listTelegramActivity(getDb(), limit);
  });

  ipcMain.handle('telegram:reverseEntry', (_e, logId: number) => {
    repo.reverseTelegramEntry(getDb(), logId);
    return true;
  });
}
