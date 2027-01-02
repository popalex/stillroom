import Database from 'better-sqlite3';
import { join } from 'node:path';

export class MaintenanceBusyError extends Error {
  statusCode = 409;
  constructor() {
    super('A backup or deletion is running. Try again shortly.');
  }
}

// The lock is an open SQLite transaction on an otherwise empty file. The operating
// system drops it when the holder exits, even after a crash, and it holds between
// the server's container and a backup running on the host. The file itself stays.
export async function withMaintenanceLock<T>(dataDir: string, work: () => Promise<T>): Promise<T> {
  const lock = new Database(join(dataDir, 'maintenance.sqlite'), { timeout: 0 });
  try {
    try {
      lock.exec('BEGIN EXCLUSIVE');
    } catch (error) {
      if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY'))
        throw new MaintenanceBusyError();
      throw error;
    }
    return await work();
  } finally {
    lock.close();
  }
}
