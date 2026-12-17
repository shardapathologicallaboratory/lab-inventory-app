import { app } from 'electron';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { getLabDataPaths } from '../paths';

export const TARGET_SCHEMA_VERSION = 2;

interface Migration {
  version: number;
  description: string;
  up: (db: Database.Database) => void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: 'Initial Lab Inventory schema (master items, bills, store issues, monthly counts, stock ledger, settings)',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_meta (
          version INTEGER PRIMARY KEY,
          description TEXT NOT NULL,
          app_version TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS departments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL UNIQUE,
          is_central_store INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS suppliers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          gstin TEXT,
          phone TEXT,
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          department_id INTEGER NOT NULL REFERENCES departments(id),
          category TEXT NOT NULL CHECK (category IN ('Reagents', 'Stationery', 'Daily Use Materials')),
          tracking_mode TEXT NOT NULL CHECK (tracking_mode IN ('TESTS', 'PACK_UNIT')),
          purchase_unit TEXT NOT NULL CHECK (purchase_unit IN ('BOX', 'KIT', 'PKT', 'PCS', 'BOTTLE')),
          tests_per_pack REAL NOT NULL DEFAULT 1 CHECK (tests_per_pack > 0),
          current_rate REAL NOT NULL DEFAULT 0 CHECK (current_rate >= 0),
          rate_per_tracking_unit REAL NOT NULL DEFAULT 0 CHECK (rate_per_tracking_unit >= 0),
          low_stock_threshold REAL NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS purchase_invoices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_date TEXT NOT NULL,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
          invoice_number TEXT NOT NULL COLLATE NOCASE,
          total_amount REAL NOT NULL DEFAULT 0,
          source_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_type IN ('MANUAL', 'PDF_OCR', 'IMAGE_OCR')),
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(supplier_id, invoice_number)
        );

        CREATE TABLE IF NOT EXISTS purchase_invoice_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
          item_id INTEGER NOT NULL REFERENCES items(id),
          department_id INTEGER NOT NULL REFERENCES departments(id),
          qty_purchased REAL NOT NULL CHECK (qty_purchased > 0),
          batch_no TEXT NOT NULL DEFAULT '',
          expiry_mmyy TEXT NOT NULL DEFAULT '',
          base_rate REAL NOT NULL CHECK (base_rate >= 0),
          gst_percent REAL NOT NULL CHECK (gst_percent IN (0, 5, 12, 18)),
          landed_unit_cost REAL NOT NULL CHECK (landed_unit_cost >= 0),
          line_total REAL NOT NULL CHECK (line_total >= 0),
          units_added REAL NOT NULL CHECK (units_added > 0),
          rate_per_tracking_unit REAL NOT NULL CHECK (rate_per_tracking_unit >= 0),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS store_issues (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          issue_date TEXT NOT NULL,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          item_id INTEGER NOT NULL REFERENCES items(id),
          from_department_id INTEGER NOT NULL REFERENCES departments(id),
          to_department_id INTEGER NOT NULL REFERENCES departments(id),
          qty REAL NOT NULL CHECK (qty > 0),
          unit_rate_snapshot REAL NOT NULL DEFAULT 0,
          total_value REAL NOT NULL DEFAULT 0,
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS monthly_stock_counts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
          department_id INTEGER NOT NULL REFERENCES departments(id),
          item_id INTEGER NOT NULL REFERENCES items(id),
          shelf_qty REAL NOT NULL DEFAULT 0 CHECK (shelf_qty >= 0),
          in_machine_qty REAL NOT NULL DEFAULT 0 CHECK (in_machine_qty >= 0),
          total_remaining REAL NOT NULL DEFAULT 0 CHECK (total_remaining >= 0),
          is_opening_seed INTEGER NOT NULL DEFAULT 0,
          counted_at TEXT NOT NULL DEFAULT (datetime('now')),
          notes TEXT,
          UNIQUE(year, month, department_id, item_id)
        );

        CREATE TABLE IF NOT EXISTS stock_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_date TEXT NOT NULL,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          item_id INTEGER NOT NULL REFERENCES items(id),
          department_id INTEGER NOT NULL REFERENCES departments(id),
          event_type TEXT NOT NULL CHECK (event_type IN ('OPENING', 'PURCHASE', 'ISSUE_OUT', 'ISSUE_IN', 'MONTH_CLOSE')),
          reference_table TEXT NOT NULL,
          reference_id INTEGER,
          qty_delta REAL NOT NULL,
          unit_cost REAL NOT NULL DEFAULT 0,
          batch_no TEXT,
          expiry_mmyy TEXT,
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        -- Multi-year composite indexes for instant retrieval across 1-2+ years of data
        CREATE INDEX IF NOT EXISTS idx_items_dept_active ON items(department_id, is_active, name);
        CREATE INDEX IF NOT EXISTS idx_invoices_ym_supplier ON purchase_invoices(year, month, supplier_id);
        CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON purchase_invoice_items(invoice_id);
        CREATE INDEX IF NOT EXISTS idx_invoice_items_item_dept ON purchase_invoice_items(item_id, department_id);
        CREATE INDEX IF NOT EXISTS idx_issues_ym_to_dept_item ON store_issues(year, month, to_department_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_issues_ym_from_dept_item ON store_issues(year, month, from_department_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_counts_ym_dept_item ON monthly_stock_counts(year, month, department_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_ledger_ym_dept_item ON stock_ledger(year, month, department_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_ledger_item_date ON stock_ledger(item_id, event_date, id);
      `);
    },
  },
  {
    version: 2,
    description: 'Add petty_stock_entries (ad-hoc/stationery inward) and telegram_activity_log tables',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS petty_stock_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entry_date TEXT NOT NULL,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          item_id INTEGER NOT NULL REFERENCES items(id),
          department_id INTEGER NOT NULL REFERENCES departments(id),
          qty REAL NOT NULL CHECK (qty > 0),
          unit_rate_snapshot REAL NOT NULL DEFAULT 0,
          total_value REAL NOT NULL DEFAULT 0,
          source TEXT NOT NULL DEFAULT 'TELEGRAM' CHECK (source IN ('DESKTOP', 'TELEGRAM')),
          staff_telegram_id TEXT,
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS telegram_activity_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          telegram_user_id TEXT NOT NULL,
          telegram_username TEXT,
          raw_message TEXT NOT NULL,
          action_type TEXT NOT NULL CHECK (action_type IN ('PETTY_IN', 'ISSUE', 'COUNT')),
          summary TEXT NOT NULL,
          reference_table TEXT,
          reference_id INTEGER,
          status TEXT NOT NULL DEFAULT 'COMMITTED' CHECK (status IN ('COMMITTED', 'REVERSED')),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_petty_ym_dept_item ON petty_stock_entries(year, month, department_id, item_id);
        CREATE INDEX IF NOT EXISTS idx_telegram_log_date ON telegram_activity_log(created_at DESC, id DESC);
      `);
    },
  },
];

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

async function createPreMigrationBackup(db: Database.Database): Promise<string | null> {
  const { dbPath, backupsDir } = getLabDataPaths();
  if (!fs.existsSync(dbPath)) return null;

  const stat = fs.statSync(dbPath);
  if (stat.size === 0) return null;

  const filename = `backup_pre_migration_${formatBackupTimestamp()}.db`;
  const targetPath = path.join(backupsDir, filename);
  await db.backup(targetPath);
  return targetPath;
}

export function getCurrentSchemaVersion(db: Database.Database): number {
  const tableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_meta'")
    .get();
  if (!tableExists) return 0;

  const row = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_meta')
    .get() as { version: number };
  return row?.version ?? 0;
}

export async function runMigrations(db: Database.Database): Promise<{
  previousVersion: number;
  currentVersion: number;
  preMigrationBackupPath: string | null;
}> {
  const currentVersion = getCurrentSchemaVersion(db);
  const pending = MIGRATIONS.filter((m) => m.version > currentVersion).sort((a, b) => a.version - b.version);

  if (pending.length === 0) {
    return {
      previousVersion: currentVersion,
      currentVersion,
      preMigrationBackupPath: null,
    };
  }

  let preMigrationBackupPath: string | null = null;
  if (currentVersion > 0) {
    preMigrationBackupPath = await createPreMigrationBackup(db);
  }

  const appVersion = app ? app.getVersion() : '1.0.0';

  for (const migration of pending) {
    const applyMigration = db.transaction(() => {
      migration.up(db);
      db.prepare(
        `INSERT OR REPLACE INTO schema_meta (version, description, app_version, applied_at)
         VALUES (?, ?, ?, datetime('now'))`
      ).run(migration.version, migration.description, appVersion);
    });
    applyMigration();
  }

  return {
    previousVersion: currentVersion,
    currentVersion: getCurrentSchemaVersion(db),
    preMigrationBackupPath,
  };
}
