import { it, expect } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, cp, mkdir, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { openStore } from '../../server/store';
import { withMaintenanceLock } from '../../server/maintenance';
import { createBackup } from '../../server/backup';
import { sweepOrphans } from '../../server/deletions';
import {
  createVault,
  encryptCatalog,
  encryptObject,
  decryptCatalog,
  decryptObject,
  unlockVault,
} from '../../src/crypto/vault';
import { deriveArgon } from '../../src/crypto/argon';

it('restores a consistent snapshot without active sessions or unreferenced objects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'stillroom-backup-'));
  const source = join(root, 'source'),
    target = join(root, 'snapshot'),
    restored = join(root, 'restored');
  const db = openStore(source);
  try {
    const passphrase = 'a sufficiently long random vault passphrase';
    const created = await createVault(passphrase, deriveArgon);
    const catalog = { v: 1 as const, categories: ['private category'], images: [] };
    const packet = await encryptCatalog(created.vault, catalog);
    db.prepare('INSERT INTO vault VALUES (1,?,?,1)').run(
      JSON.stringify(created.envelope),
      JSON.stringify(packet),
    );
    const image = await encryptObject(
      created.vault,
      'original',
      new TextEncoder().encode('private original bytes'),
    );
    await writeFile(join(source, 'objects', image.ref.id), image.data);
    db.prepare('INSERT INTO objects VALUES (?,?,?)').run(
      image.ref.id,
      image.data.length,
      Date.now(),
    );
    db.prepare('INSERT INTO current_objects VALUES (?)').run(image.ref.id);
    const orphan = crypto.randomUUID();
    db.prepare('INSERT INTO objects VALUES (?,16,0)').run(orphan);
    await writeFile(join(source, 'objects', orphan), new Uint8Array(16));
    db.prepare('INSERT INTO credentials VALUES (?, ?, 0, ?, ?, ?, ?, ?, 0)').run(
      'admin',
      Buffer.from([1]),
      '[]',
      'Upload PC',
      'admin',
      '100.80.0.1',
      Date.now(),
    );
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(
      'session-hash',
      'admin',
      Date.now(),
      Date.now(),
      '100.80.0.1',
    );
    db.prepare('INSERT INTO pending_deletions VALUES (?)').run(orphan);
    await withMaintenanceLock(source, async () => {
      await expect(createBackup(source, target)).rejects.toThrow('backup or deletion');
    });
    expect(await createBackup(source, target)).toBe(1);
    const manifest = JSON.parse(await readFile(join(target, 'manifest.json'), 'utf8'));
    for (const file of manifest.files)
      expect(
        createHash('sha256')
          .update(await readFile(join(target, file.path)))
          .digest('hex'),
      ).toBe(file.sha256);
    await cp(target, restored, { recursive: true });
    const restoreDB = openStore(restored);
    try {
      expect(restoreDB.prepare('SELECT * FROM sessions').all()).toHaveLength(0);
      expect(restoreDB.prepare('SELECT * FROM objects').all()).toHaveLength(1);
      expect(restoreDB.prepare('SELECT * FROM pending_deletions').all()).toHaveLength(0);
      const row = restoreDB.prepare('SELECT * FROM vault').get() as {
        envelope: string;
        catalog: string;
      };
      const key = await unlockVault(JSON.parse(row.envelope), passphrase, deriveArgon);
      expect(await decryptCatalog(key, JSON.parse(row.catalog))).toEqual(catalog);
      expect(
        new TextDecoder().decode(
          await decryptObject(
            key,
            image.ref,
            await readFile(join(restored, 'objects', image.ref.id)),
          ),
        ),
      ).toBe('private original bytes');
    } finally {
      restoreDB.close();
    }
    await symlink(source, join(root, 'link'));
    const before = (await readdir(source)).sort();
    for (const inside of [
      source,
      join(source, 'nested'),
      join(source, '..snapshot'),
      join(source, 'objects', 'nested'),
      join(root, 'link', 'nested'),
      join(root, 'link', 'objects', 'nested'),
    ])
      await expect(createBackup(source, inside), inside).rejects.toThrow('outside');
    expect((await readdir(source)).sort()).toEqual(before);
    // Outside, including a name that only looks like the data directory's, and a
    // destination or data directory reached through a symlink.
    await mkdir(join(root, 'disk'));
    await symlink(join(root, 'disk'), join(root, 'mounted'));
    for (const allowed of ['source-backup', '..snapshot', 'mounted/snapshot'])
      expect(await createBackup(source, join(root, allowed)), allowed).toBe(1);
    expect(await createBackup(join(root, 'link'), join(root, 'from-link'))).toBe(1);
    await expect(createBackup(join(root, 'link'), join(source, 'nested'))).rejects.toThrow(
      'outside',
    );
    await expect(createBackup(source, target)).rejects.toThrow();
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('sweeps uploaded files that no catalog commit ever adopted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stillroom-sweep-'));
  const db = openStore(dir);
  try {
    const put = async (id: string, age: number, current: boolean) => {
      await writeFile(join(dir, 'objects', id), Buffer.alloc(32, 1));
      db.prepare('INSERT INTO objects VALUES (?,?,?)').run(id, 32, Date.now() - age);
      if (current) db.prepare('INSERT INTO current_objects VALUES (?)').run(id);
    };
    const kept = randomUUID(),
      inFlight = randomUUID(),
      queued = randomUUID(),
      orphan = randomUUID();
    await put(kept, 5 * 3_600_000, true);
    await put(inFlight, 60_000, false);
    await put(queued, 5 * 3_600_000, false);
    await put(orphan, 5 * 3_600_000, false);
    db.prepare('INSERT INTO pending_deletions VALUES (?)').run(queued);
    expect(await withMaintenanceLock(dir, () => sweepOrphans(db, dir))).toBe(1);
    const left = (db.prepare('SELECT id FROM objects ORDER BY id').all() as { id: string }[]).map(
      (o) => o.id,
    );
    expect(left.sort()).toEqual([kept, inFlight, queued].sort());
    await expect(readFile(join(dir, 'objects', orphan))).rejects.toThrow();
    await expect(readFile(join(dir, 'objects', inFlight))).resolves.toBeDefined();
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('queues every orphan before removing any file, so a commit cannot adopt one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stillroom-sweep-'));
  const db = openStore(dir);
  try {
    const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
    for (const id of ids) {
      await writeFile(join(dir, 'objects', id), Buffer.alloc(32, 1));
      db.prepare('INSERT INTO objects VALUES (?,32,0)').run(id);
    }
    const queued = () =>
      (db.prepare('SELECT id FROM pending_deletions ORDER BY id').all() as { id: string }[]).map(
        (row) => row.id,
      );
    const sweep = sweepOrphans(db, dir);
    // The sweep is waiting on its first file here, which is when a commit can run.
    expect(queued()).toEqual(ids);
    expect(await sweep).toBe(3);
    expect(queued()).toEqual([]);
    expect(db.prepare('SELECT * FROM objects').all()).toEqual([]);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
