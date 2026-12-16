import Database from 'better-sqlite3';
import { getLabDataPaths } from '../paths';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!dbInstance) {
    const { dbPath } = getLabDataPaths();
    dbInstance = openDatabaseAt(dbPath);
  }
  return dbInstance;
}

export function openDatabaseAt(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // Ignore checkpoint errors when closing
    }
    dbInstance.close();
    dbInstance = null;
  }
}

export function reopenDb(): Database.Database {
  closeDb();
  return getDb();
}
