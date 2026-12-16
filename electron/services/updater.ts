import { app, BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatusState } from '@shared/types';
import { createBackup } from './backup';

let currentStatus: UpdateStatusState = { status: 'idle' };
let initialized = false;

function broadcastStatus(mainWindow: BrowserWindow | null, status: UpdateStatusState) {
  currentStatus = status;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', status);
  }
}

export function getUpdateStatus(): UpdateStatusState {
  return currentStatus;
}

export function initAutoUpdater(getMainWindow: () => BrowserWindow | null): void {
  if (initialized) return;
  initialized = true;

  // Never interrupt lab technicians mid-entry; wait for explicit banner click
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on('checking-for-update', () => {
    broadcastStatus(getMainWindow(), { status: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    broadcastStatus(getMainWindow(), { status: 'available', version: info.version });
  });

  autoUpdater.on('update-not-available', () => {
    broadcastStatus(getMainWindow(), { status: 'not-available' });
  });

  autoUpdater.on('download-progress', (progress) => {
    const version =
      currentStatus.status === 'available' || currentStatus.status === 'downloading'
        ? currentStatus.version
        : '';
    broadcastStatus(getMainWindow(), {
      status: 'downloading',
      version,
      percent: Math.round(progress.percent || 0),
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    broadcastStatus(getMainWindow(), { status: 'downloaded', version: info.version });
  });

  autoUpdater.on('error', (err) => {
    const msg = err?.message || 'Unable to check for updates';
    const isOffline =
      msg.includes('ERR_NAME_NOT_RESOLVED') ||
      msg.includes('ERR_INTERNET_DISCONNECTED') ||
      msg.includes('ENOTFOUND') ||
      msg.includes('ECONNREFUSED') ||
      msg.includes('ETIMEDOUT') ||
      msg.includes('net::');

    if (isOffline) {
      broadcastStatus(getMainWindow(), {
        status: 'offline',
        message: 'Offline mode — update check skipped.',
      });
    } else {
      broadcastStatus(getMainWindow(), { status: 'error', message: msg });
    }
  });
}

export async function checkForUpdatesNonBlocking(getMainWindow: () => BrowserWindow | null, isManual = false): Promise<UpdateStatusState> {
  // In unpackaged dev mode, electron-updater does not have app-update.yml unless configured
  if (!app.isPackaged) {
    const status: UpdateStatusState = isManual
      ? { status: 'not-available' }
      : { status: 'idle' };
    broadcastStatus(getMainWindow(), status);
    return status;
  }

  try {
    await autoUpdater.checkForUpdates();
    return currentStatus;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Offline — update check failed';
    const status: UpdateStatusState = { status: 'offline', message };
    broadcastStatus(getMainWindow(), status);
    return status;
  }
}

export async function backupDataAndRestartToUpdate(): Promise<void> {
  await createBackup('pre_update');
  if (app.isPackaged) {
    autoUpdater.quitAndInstall(false, true);
  }
}
