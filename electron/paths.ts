import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export interface AppPaths {
  dataDir: string;
  dbPath: string;
  backupsDir: string;
}

export function getLabDataPaths(): AppPaths {
  const customRoot = process.env.LAB_INVENTORY_DATA_DIR;
  const documentsDir = app ? app.getPath('documents') : path.join(process.env.USERPROFILE || process.cwd(), 'Documents');
  const dataDir = customRoot && customRoot.trim()
    ? path.resolve(customRoot.trim())
    : path.join(documentsDir, 'LabInventoryData');

  const backupsDir = path.join(dataDir, 'backups');
  const dbPath = path.join(dataDir, 'lab_inventory.db');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  return { dataDir, dbPath, backupsDir };
}
