import { app, BrowserWindow, dialog } from 'electron';
import dns from 'node:dns';
import path from 'node:path';
import { closeDb, getDb } from './db/connection';
import { runMigrations } from './db/migrations';
import { seedSampleDataIfEmpty } from './db/seed';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { getLabDataPaths } from './paths';
import { runWeeklyBackupIfDue } from './services/backup';
import { startOrRestartTelegramBot, stopTelegramBot } from './services/telegramBotService';
import { checkForUpdatesNonBlocking, initAutoUpdater } from './services/updater';

dns.setDefaultResultOrder('ipv4first');

let mainWindow: BrowserWindow | null = null;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: 'Lab Inventory Manager',
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function bootstrap() {
  try {
    getLabDataPaths();
    const db = getDb();
    await runMigrations(db);
    seedSampleDataIfEmpty(db);
    await runWeeklyBackupIfDue();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox(
      'Database Initialization Error',
      `Could not initialize LabInventoryData database.\n\nDetails: ${message}`
    );
    app.quit();
    return;
  }

  registerIpcHandlers(() => mainWindow);
  initAutoUpdater(() => mainWindow);
  createWindow();

  // Non-blocking background update check and Telegram polling over Ethernet after UI renders
  setTimeout(() => {
    void checkForUpdatesNonBlocking(() => mainWindow, false);
    void startOrRestartTelegramBot(getDb, () => mainWindow);
  }, 3000);
}

app.whenReady().then(bootstrap);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    void stopTelegramBot();
    closeDb();
    app.quit();
  }
});

app.on('before-quit', () => {
  void stopTelegramBot();
  closeDb();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
