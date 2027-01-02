import { afterEach, beforeEach, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MaintenanceBusyError, withMaintenanceLock } from '../../server/maintenance';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stillroom-lock-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('releases the lock when the process holding it is killed', async () => {
  const code = `
    import { withMaintenanceLock } from ${JSON.stringify(pathToFileURL(resolve('server/maintenance.ts')).href)};
    await withMaintenanceLock(${JSON.stringify(dir)}, async () => {
      console.log('held');
      await new Promise((done) => setTimeout(done, 60_000));
    });`;
  const holder = spawn(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', code],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = once(holder, 'exit');
  try {
    await Promise.race([
      once(holder.stdout, 'data'),
      exited.then(() => {
        throw new Error('The lock holder exited early.');
      }),
    ]);
    await expect(withMaintenanceLock(dir, async () => 'ran')).rejects.toThrow(MaintenanceBusyError);
  } finally {
    holder.kill('SIGKILL');
    await exited;
  }
  expect(await withMaintenanceLock(dir, async () => 'ran')).toBe('ran');
});

it('releases the lock when the work fails, and ignores an old lock directory', async () => {
  mkdirSync(join(dir, 'maintenance.lock'));
  await expect(
    withMaintenanceLock(dir, async () => {
      throw new Error('failed');
    }),
  ).rejects.toThrow('failed');
  expect(await withMaintenanceLock(dir, async () => 'ran')).toBe('ran');
});
