import type Database from 'better-sqlite3';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';

export type DeletionFailure = (id: string, error: unknown) => void;

// Removes files already queued in pending_deletions. A file that cannot be removed
// stays queued for the next drain. Returns how many were removed.
async function removeQueued(
  db: Database.Database,
  dataDir: string,
  queued: { id: string }[],
  onFailure?: DeletionFailure,
) {
  let removed = 0;
  for (const { id } of queued) {
    try {
      await unlink(join(dataDir, 'objects', id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        onFailure?.(id, error);
        continue;
      }
    }
    db.transaction(() => {
      db.prepare('DELETE FROM objects WHERE id=?').run(id);
      db.prepare('DELETE FROM pending_deletions WHERE id=?').run(id);
    })();
    removed++;
  }
  return removed;
}

// The caller holds the maintenance lock until all file deletions finish.
export async function drainDeletions(
  db: Database.Database,
  dataDir: string,
  onFailure?: DeletionFailure,
) {
  const queued = db.prepare('SELECT id FROM pending_deletions').all() as { id: string }[];
  await removeQueued(db, dataDir, queued, onFailure);
  return (db.prepare('SELECT count(*) AS count FROM pending_deletions').get() as { count: number })
    .count;
}

// Files that were uploaded but never committed to a catalog: a batch interrupted
// before its commit, or a failed upload. Nothing references them, so nothing
// would ever remove them. The grace period keeps an upload still in flight safe,
// since its files exist before the commit that adopts them. One statement finds and
// queues them, because a catalog commit takes no lock but refuses queued files.
export async function sweepOrphans(
  db: Database.Database,
  dataDir: string,
  grace = 3_600_000,
  onFailure?: DeletionFailure,
) {
  const queued = db
    .prepare(
      `INSERT INTO pending_deletions
       SELECT id FROM objects
       WHERE created < ?
         AND id NOT IN (SELECT id FROM current_objects)
         AND id NOT IN (SELECT id FROM pending_deletions)
       RETURNING id`,
    )
    .all(Date.now() - grace) as { id: string }[];
  return removeQueued(db, dataDir, queued, onFailure);
}
