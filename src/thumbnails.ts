// Encrypted thumbnails that were on screen recently, so scrolling back does not
// download them again. Only ciphertext belongs here: a card decrypts its thumbnail
// each time it comes near the screen and releases it when it leaves.
export class ThumbnailCache {
  // A Map keeps insertion order, so the first entry is the least recently used.
  private entries = new Map<string, Uint8Array>();
  private bytes = 0;
  // 24 MiB holds several hundred thumbnails.
  constructor(private limit = 24 * 1024 * 1024) {}

  get(id: string) {
    const data = this.entries.get(id);
    if (data) {
      this.entries.delete(id);
      this.entries.set(id, data);
    }
    return data;
  }

  add(id: string, data: Uint8Array) {
    this.drop(id);
    this.entries.set(id, data);
    this.bytes += data.length;
    for (const oldest of this.entries.keys()) {
      if (this.bytes <= this.limit) break;
      this.drop(oldest);
    }
  }

  // Drops thumbnails of images that were deleted or given a new thumbnail.
  keep(ids: Set<string>) {
    for (const id of this.entries.keys()) if (!ids.has(id)) this.drop(id);
  }

  clear() {
    this.keep(new Set());
  }

  private drop(id: string) {
    const data = this.entries.get(id);
    if (!data) return;
    this.entries.delete(id);
    this.bytes -= data.length;
  }
}
