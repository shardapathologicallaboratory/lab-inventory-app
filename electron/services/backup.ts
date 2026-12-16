import fs from 'node:fs';
import path from 'node:path';
import type { BackupFileInfo } from '@shared/types';
import { getDb, openDatabaseAt, reopenDb, closeDb } from '../db/connection';
import { runMigrations } from '../db/migrations';
import { getLabDataPaths } from '../paths';

const WEEKLY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WEEKLY_BACKUPS = 10;

function formatTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function detectBackupKind(filename: string): BackupFileInfo['kind'] {
  if (filename.startsWith('backup_weekly_')) return 'weekly';
  if (filename.startsWith('backup_manual_')) return 'manual';
  if (filename.startsWith('backup_pre_migration_')) return 'pre_migration';
  if (filename.startsWith('backup_pre_restore_')) return 'pre_restore';
  if (filename.startsWith('backup_pre_update_')) return 'pre_update';
  return 'other';
}

export async function createBackup(prefix: 'manual' | 'weekly' | 'pre_restore' | 'pre_update'): Promise<BackupFileInfo> {
  const db = getDb();
  const { backupsDir } = getLabDataPaths();
  let filename = `backup_${prefix}_${formatTimestamp()}.db`;
  let targetPath = path.join(backupsDir, filename);

  // Avoid filename collisions within the same minute
  let counter = 1;
  while (fs.existsSync(targetPath)) {
    filename = `backup_${prefix}_${formatTimestamp()}_${counter}.db`;
    targetPath = path.join(backupsDir, filename);
    counter += 1;
  }

  await db.backup(targetPath);

  if (prefix === 'weekly') {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('last_weekly_backup_at', ?)`).run(
      new Date().toISOString()
    );
    pruneWeeklyBackups();
  }

  const stat = fs.statSync(targetPath);
  return {
    filename,
    fullPath: targetPath,
    kind: detectBackupKind(filename),
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

export function pruneWeeklyBackups(): void {
  const { backupsDir } = getLabDataPaths();
  if (!fs.existsSync(backupsDir)) return;

  const weeklyFiles = fs
    .readdirSync(backupsDir)
    .filter((f) => f.startsWith('backup_weekly_') && f.endsWith('.db'))
    .map((filename) => {
      const fullPath = path.join(backupsDir, filename);
      const stat = fs.statSync(fullPath);
      return { filename, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const old of weeklyFiles.slice(MAX_WEEKLY_BACKUPS)) {
    try {
      fs.unlinkSync(old.fullPath);
    } catch {
      // Ignore file removal error
    }
  }
}

export async function runWeeklyBackupIfDue(): Promise<BackupFileInfo | null> {
  const db = getDb();
  const row = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'last_weekly_backup_at'`)
    .get() as { value: string } | undefined;

  const lastRunMs = row?.value ? Date.parse(row.value) : 0;
  if (!lastRunMs || Number.isNaN(lastRunMs) || Date.now() - lastRunMs >= WEEKLY_INTERVAL_MS) {
    return createBackup('weekly');
  }
  return null;
}

export function listBackups(): BackupFileInfo[] {
  const { backupsDir } = getLabDataPaths();
  if (!fs.existsSync(backupsDir)) return [];

  return fs
    .readdirSync(backupsDir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const fullPath = path.join(backupsDir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        fullPath,
        kind: detectBackupKind(filename),
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreBackup(backupFilePath: string): Promise<{ safetyBackup: BackupFileInfo }> {
  const resolved = path.resolve(backupFilePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('Selected backup file does not exist.');
  }

  // Validate backup integrity before replacing active DB
  const testDb = openDatabaseAt(resolved);
  try {
    const check = testDb.pragma('integrity_check', { simple: true });
    if (check !== 'ok') {
      throw new Error(`Backup integrity check failed: ${String(check)}`);
    }
  } finally {
    testDb.close();
  }

  // Create a safety backup of the current live DB before overwriting
  const safetyBackup = await createBackup('pre_restore');

  const { dbPath } = getLabDataPaths();
  closeDb();

  // Remove WAL/SHM sidecar files if present so the restored DB opens cleanly
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (suffix && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }

  fs.copyFileSync(resolved, dbPath);

  const reopened = reopenDb();
  await runMigrations(reopened);

  return { safetyBackup };
}
