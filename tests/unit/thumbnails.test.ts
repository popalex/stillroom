import { describe, expect, it } from 'vitest';
import { nearestMissing, ThumbnailCache } from '../../src/thumbnails';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const signal = () => new AbortController().signal;
// Downloads that finish only when told to, in the order they were requested.
function server(size = 4) {
  const open = new Map<string, { finish: () => void; fail: () => void; signal: AbortSignal }>();
  const log: string[] = [];
  const download = (id: string, signal: AbortSignal) =>
    new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      log.push(id);
      const end = (act: () => void) => () => (open.delete(id), act());
      open.set(id, {
        signal,
        finish: end(() => resolve(new Uint8Array(size))),
        fail: end(() => reject(new Error('offline'))),
      });
      signal.addEventListener('abort', () => (open.delete(id), reject(signal.reason)));
    });
  const finishAll = async () => {
    while (open.size) {
      for (const request of [...open.values()]) request.finish();
      await settle();
    }
  };
  return { open, log, download, finishAll };
}
const ids = (count: number) => Array.from({ length: count }, (_, i) => `t${i}`);

describe('thumbnail cache', () => {
  it('looks outward from the middle of the screen, within reach', () => {
    const list = ids(7);
    const have = new Set<string>();
    const order: number[] = [];
    for (let i; (i = nearestMissing(list, 2, 6, (id) => !have.has(id))) >= 0;) {
      order.push(i);
      have.add(list[i]);
    }
    expect(order).toEqual([2, 3, 1, 4, 0, 5]);
    expect(nearestMissing([], 0, 5, () => true)).toBe(-1);
  });

  it('loads nearby thumbnails ahead once, and then needs no download', async () => {
    const { log, download, finishAll } = server();
    const cache = new ThumbnailCache(1e6, 1e6, download);
    cache.follow(ids(20), 10);
    await finishAll();
    expect(log.slice(0, 3)).toEqual(['t10', 't11', 't9']);
    expect([...log].sort()).toEqual(ids(20).sort());
    expect((await cache.load('t0', signal())).length).toBe(4);
    expect(log.length).toBe(20);
  });

  it('gives way to a thumbnail on screen, then carries on', async () => {
    const { open, log, download, finishAll } = server();
    const cache = new ThumbnailCache(1e6, 1e6, download);
    cache.follow(ids(20), 0);
    const shown = cache.load('t15', signal());
    await settle();
    expect([...open.keys()]).toEqual(['t15']);
    open.get('t15')!.finish();
    await shown;
    await finishAll();
    expect(new Set(log).size).toBe(20);
  });

  it('shares a download that is already running', async () => {
    const { open, log, download } = server();
    const cache = new ThumbnailCache(1e6, 1e6, download);
    cache.follow(ids(3), 0);
    const shown = cache.load('t1', signal());
    open.get('t1')!.finish();
    expect((await shown).length).toBe(4);
    expect(log.filter((id) => id === 't1').length).toBe(1);
  });

  it('stays within its limits and stops when everything nearby is loaded', async () => {
    const { log, download, finishAll } = server(64 * 1024);
    const cache = new ThumbnailCache(8 * 64 * 1024, 6 * 64 * 1024, download);
    cache.follow(ids(50), 0);
    await finishAll();
    expect(log).toEqual(ids(6));
    cache.follow(ids(50), 40);
    await finishAll();
    expect(log.length).toBe(12);
    // The first ones were pushed out to stay within the limit.
    void cache.load('t0', signal());
    expect(log.length).toBe(13);
  });

  it('stops after a failure until a card loads again', async () => {
    const { open, log, download, finishAll } = server();
    const cache = new ThumbnailCache(1e6, 1e6, download);
    cache.follow(ids(20), 0);
    for (const request of [...open.values()]) request.fail();
    await settle();
    expect(log.length).toBe(6);
    const shown = cache.load('t0', signal());
    open.get('t0')!.finish();
    await shown;
    await finishAll();
    expect(new Set(log).size).toBe(20);
  });

  it('drops deleted thumbnails, and on clear cancels and drops everything', async () => {
    const { open, log, download, finishAll } = server();
    const cache = new ThumbnailCache(1e6, 1e6, download);
    cache.follow(ids(2), 0);
    await finishAll();
    cache.keep(new Set(['t0']));
    await cache.load('t0', signal());
    expect(log.length).toBe(2);
    cache.follow(ids(30), 0);
    expect(open.size).toBe(6);
    const { length } = log;
    cache.clear();
    await settle();
    expect(open.size).toBe(0);
    expect(log.length).toBe(length);
  });
});
