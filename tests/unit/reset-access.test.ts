import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { buildApp, hash } from '../../server/app';
import { openStore } from '../../server/store';
import { listDevices, resetAccess } from '../../server/reset-access';

const config = (dataDir: string) => ({
  origin: 'https://test.example.ts.net',
  rpID: 'test.example.ts.net',
  dataDir,
  production: true,
  host: '127.0.0.1',
});
const session = 'a'.repeat(64);
const headers = (ip: string) => ({
  origin: 'https://test.example.ts.net',
  'x-vault-request': '1',
  'x-forwarded-for': ip,
  'x-forwarded-proto': 'https',
  'x-forwarded-host': 'test.example.ts.net',
  cookie: `__Host-stillroom=${session}`,
});
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stillroom-reset-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('replaces every enrollment with a new code and keeps the vault', async () => {
  const db = openStore(dir);
  const image = randomUUID();
  for (const [id, role, ip, revoked] of [
    ['lost', 'admin', '100.80.0.1', 0],
    ['phone', 'viewer', '100.80.0.2', 0],
    ['old', 'admin', '100.80.0.3', 1],
  ])
    db.prepare('INSERT INTO credentials VALUES (?,?,0,?,?,?,?,?,?)').run(
      id,
      Buffer.from([1]),
      '[]',
      id,
      role,
      ip,
      Date.now(),
      revoked,
    );
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(
    hash(session),
    'lost',
    Date.now(),
    Date.now(),
    '100.80.0.1',
  );
  db.prepare('INSERT INTO invitations VALUES (?,?,?,?,?)').run(
    hash('i'.repeat(64)),
    'admin',
    '100.80.0.1',
    Date.now() + 60_000,
    'lost',
  );
  db.prepare("INSERT INTO device_preferences VALUES ('lost','name-asc','dark','large')").run();
  db.prepare("INSERT INTO vault VALUES (1,'{}','{}',7)").run();
  db.prepare('INSERT INTO objects VALUES (?,32,0)').run(image);
  db.prepare('INSERT INTO current_objects VALUES (?)').run(image);
  writeFileSync(join(dir, 'objects', image), Buffer.alloc(32, 1));
  const stale = 's'.repeat(64);
  writeFileSync(join(dir, 'bootstrap-token'), stale);
  db.close();

  // The reset may run while the server is up, as it does under Docker Compose.
  let app = await buildApp(config(dir));
  const status = (ip: string) => app.inject({ url: '/api/status', headers: headers(ip) });
  const enroll = (token: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/register/options',
      headers: headers('100.80.0.9'),
      payload: { token, label: 'New PC' },
    });
  try {
    expect((await status('100.80.0.1')).json().user.label).toBe('lost');
    expect(listDevices(dir).map((device) => device.label)).toEqual(['lost', 'phone', 'old']);
    const copy = await resetAccess(dir);
    expect(listDevices(dir)).toEqual([]);
    expect(statSync(copy).mode & 0o777).toBe(0o600);
    const saved = new Database(copy, { readonly: true });
    expect(saved.prepare('SELECT count(*) AS n FROM credentials').get()).toEqual({ n: 3 });
    saved.close();
    expect((await status('100.80.0.1')).json().user).toBeNull();
    // Until it restarts, the running server has no code that could be accepted.
    expect((await enroll(stale)).statusCode).toBe(403);

    await app.close();
    app = await buildApp(config(dir));
    const code = readFileSync(join(dir, 'bootstrap-token'), 'utf8').trim();
    expect(code).not.toBe(stale);
    expect((await status('100.80.0.9')).json().registered).toBe(false);
    expect((await enroll(stale)).statusCode).toBe(403);
    expect((await enroll('i'.repeat(64))).statusCode).toBe(403);
    expect((await enroll(code)).statusCode).toBe(200);
  } finally {
    await app.close();
  }
  const after = openStore(dir);
  expect(after.prepare('SELECT * FROM vault').get()).toMatchObject({ revision: 7 });
  expect(after.prepare('SELECT id FROM current_objects').all()).toEqual([{ id: image }]);
  expect(after.prepare('SELECT * FROM device_preferences').all()).toEqual([]);
  after.close();
  expect(existsSync(join(dir, 'objects', image))).toBe(true);
});

it('refuses a directory without a database instead of creating one', async () => {
  await expect(resetAccess(dir)).rejects.toThrow('Check DATA_DIR');
  expect(existsSync(join(dir, 'vault.sqlite'))).toBe(false);
});
