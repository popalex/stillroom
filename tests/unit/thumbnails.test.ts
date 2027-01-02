import { describe, expect, it } from 'vitest';
import { ThumbnailCache } from '../../src/thumbnails';

const bytes = (length: number) => new Uint8Array(length).fill(7);

describe('thumbnail cache', () => {
  it('drops the least recently used thumbnails over the limit', () => {
    const cache = new ThumbnailCache(10);
    const [a, b, c] = [bytes(4), bytes(4), bytes(4)];
    cache.add('a', a);
    cache.add('b', b);
    expect(cache.get('a')).toBe(a);
    cache.add('c', c);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(a);
    expect(cache.get('c')).toBe(c);
  });

  it('counts a replaced thumbnail once and never keeps one over the limit', () => {
    const cache = new ThumbnailCache(10);
    const other = bytes(4);
    cache.add('other', other);
    for (let i = 0; i < 5; i++) cache.add('a', bytes(4));
    expect(cache.get('other')).toBe(other);
    cache.add('huge', bytes(11));
    expect(cache.get('huge')).toBeUndefined();
  });

  it('drops thumbnails that are no longer in the collection, and all on clear', () => {
    const cache = new ThumbnailCache();
    const a = bytes(4);
    cache.add('a', a);
    cache.add('b', bytes(4));
    cache.keep(new Set(['a']));
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(a);
    cache.clear();
    expect(cache.get('a')).toBeUndefined();
  });
});
