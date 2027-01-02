import { fetchObject } from './api';

const MiB = 1024 * 1024;
const LANES = 6;

// Which thumbnail to load next: the nearest one to `center` that is missing,
// looking at the `reach` nearest in total. Returns -1 when none is left.
export function nearestMissing(
  ids: string[],
  center: number,
  reach: number,
  missing: (id: string) => boolean,
) {
  for (let step = 0, looked = 0; looked < reach && step <= ids.length; step++)
    for (const index of step ? [center + step, center - step] : [center]) {
      if (index < 0 || index >= ids.length || looked >= reach) continue;
      looked++;
      if (missing(ids[index])) return index;
    }
  return -1;
}

// Encrypted thumbnails, kept so that scrolling needs no download. Cards load
// theirs through here, and while none is waiting the nearest others are loaded
// ahead of time. Only ciphertext belongs here: a card decrypts its thumbnail when
// it comes near the screen and releases it when it leaves.
export class ThumbnailCache {
  // A Map keeps insertion order, so the first entry is the least recently used.
  private entries = new Map<string, Uint8Array>();
  private bytes = 0;
  private loading = new Map<string, { promise: Promise<Uint8Array>; stop: () => void }>();
  private waiting = 0;
  private ids: string[] = [];
  private center = 0;
  private failed = false;
  private closed = false;
  // `ahead` is how much to load ahead of time. It stays below `limit`, so that
  // does not push out what it just loaded.
  constructor(
    private limit = 96 * MiB,
    private ahead = 72 * MiB,
    private download = fetchObject,
  ) {}

  async load(id: string, signal: AbortSignal) {
    const cached = this.entries.get(id);
    if (cached) {
      this.entries.delete(id);
      this.entries.set(id, cached);
      return cached;
    }
    this.waiting++;
    try {
      const started = this.loading.get(id);
      if (started) {
        const data = await started.promise.catch(() => null);
        signal.throwIfAborted();
        if (data) return data;
      } else {
        // Free the connection for what is on screen.
        for (const { stop } of this.loading.values()) stop();
      }
      const data = await this.download(id, signal, 'high');
      signal.throwIfAborted();
      this.add(id, data);
      this.failed = false;
      return data;
    } finally {
      this.waiting--;
      this.fill();
    }
  }

  // Follows the grid: `ids` in the order shown, `center` in the middle of the screen.
  follow(ids: string[], center: number) {
    this.closed = false;
    this.ids = ids;
    this.center = center;
    this.fill();
  }

  // Drops thumbnails of images that were deleted or given a new thumbnail.
  keep(ids: Set<string>) {
    for (const id of this.entries.keys()) if (!ids.has(id)) this.drop(id);
  }

  clear() {
    this.closed = true;
    for (const { stop } of this.loading.values()) stop();
    this.keep(new Set());
  }

  private fill() {
    // One failure stops loading ahead until a card loads again, so an ended
    // session or a lost connection is not met with hundreds of requests.
    while (!this.closed && !this.failed && !this.waiting && this.loading.size < LANES) {
      const average = this.entries.size ? this.bytes / this.entries.size : 64 * 1024;
      const index = nearestMissing(
        this.ids,
        this.center,
        Math.floor(this.ahead / average),
        (id) => !this.entries.has(id) && !this.loading.has(id),
      );
      if (index < 0) return;
      this.loadAhead(this.ids[index]);
    }
  }

  private loadAhead(id: string) {
    const controller = new AbortController();
    const promise = this.download(id, controller.signal, 'low');
    this.loading.set(id, { promise, stop: () => controller.abort() });
    promise
      .then(
        (data) => {
          if (!controller.signal.aborted) this.add(id, data);
        },
        () => {
          if (!controller.signal.aborted) this.failed = true;
        },
      )
      .finally(() => {
        this.loading.delete(id);
        this.fill();
      });
  }

  private add(id: string, data: Uint8Array) {
    if (this.closed) return;
    this.drop(id);
    this.entries.set(id, data);
    this.bytes += data.length;
    for (const oldest of this.entries.keys()) {
      if (this.bytes <= this.limit) break;
      this.drop(oldest);
    }
  }

  private drop(id: string) {
    const data = this.entries.get(id);
    if (!data) return;
    this.entries.delete(id);
    this.bytes -= data.length;
  }
}

// Phones lock whenever the page goes to the background, so loading everything on
// each unlock would use a lot of mobile data. They load only what is nearby.
export const createThumbnailCache = () =>
  matchMedia('(pointer: coarse)').matches
    ? new ThumbnailCache(32 * MiB, 8 * MiB)
    : new ThumbnailCache();
