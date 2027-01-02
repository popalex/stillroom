import Database from 'better-sqlite3';
import { chmodSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

type Device = { label: string; role: string; ip: string; revoked: number };

function openExisting(dataDir: string) {
  const path = join(dataDir, 'vault.sqlite');
  if (!existsSync(path)) throw new Error(`No gallery database in ${dataDir}. Check DATA_DIR.`);
  // Files SQLite creates as another user, such as root, would lock the server out.
  const owner = statSync(path).uid;
  if (process.getuid && process.getuid() !== owner)
    throw new Error(`Run this as the user that owns the data directory (uid ${owner}).`);
  return new Database(path, { fileMustExist: true });
}

export function listDevices(dataDir: string): Device[] {
  const db = openExisting(dataDir);
  try {
    return db
      .prepare('SELECT label, role, ip, revoked FROM credentials ORDER BY created')
      .all() as Device[];
  } finally {
    db.close();
  }
}

// Removes every enrollment, so the next server start issues a new bootstrap code.
// The vault and its images are left alone. Returns the path of the database copy.
export async function resetAccess(dataDir: string) {
  const db = openExisting(dataDir);
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const copy = join(dataDir, `vault-before-reset-${stamp}.sqlite`);
    await db.backup(copy);
    chmodSync(copy, 0o600);
    // The server reuses a code file it finds, and an old code may have been seen.
    rmSync(join(dataDir, 'bootstrap-token'), { force: true });
    // Deleting a credential also deletes its device preferences.
    db.pragma('foreign_keys = ON');
    // Revoked rows go too: any credential row stops the server issuing a code.
    db.transaction(() => {
      for (const table of ['sessions', 'challenges', 'invitations', 'credentials'])
        db.prepare(`DELETE FROM ${table}`).run();
    })();
    return copy;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077);
  const dataDir = resolve(process.env.DATA_DIR || 'data');
  try {
    const devices = listDevices(dataDir);
    console.log(`Data directory: ${dataDir}`);
    console.log('This removes every enrolled device. Each one must be enrolled again:');
    for (const d of devices)
      console.log(`  ${d.label} (${d.role}, ${d.ip}${d.revoked ? ', revoked' : ''})`);
    if (!devices.length) console.log('  none');
    console.log('Images stay, and still need your vault passphrase or recovery secret.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    // Without this, a closed stdin would end the process with a success code.
    const closed = new Promise<string>((done) => prompt.once('close', () => done('')));
    const answer = await Promise.race([prompt.question('Type "reset" to continue: '), closed]);
    prompt.close();
    if (answer.trim() !== 'reset') throw new Error('Cancelled. Nothing was changed.');
    const copy = await resetAccess(dataDir);
    console.log(`Access reset. The previous database is saved at ${copy}`);
    console.log('Restart the server to get a new enrollment code. With Docker Compose:');
    console.log('  docker compose restart viewer');
    console.log(`Then read the code from ${join(dataDir, 'bootstrap-token')}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
