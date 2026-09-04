/**
 * Minimal zero-dependency TTL-LRU cache.
 *
 * Covers exactly the surface nklient uses: get/set/has/clear/size/forEach
 * plus max-capacity eviction, TTL expiry, and a dispose hook fired on
 * eviction, overwrite, and lazy expiry-removal (mirroring lru-cache's
 * `noDisposeOnSet: false`). `clear()` intentionally does NOT dispose:
 * cache owners destroy entries themselves on the clear path (see
 * ProxyAgentCache.clear), and UrlCache entries need no disposal.
 * Expiry is enforced lazily on access; capacity bounds memory, so no
 * background sweep exists by design.
 */
export interface LruCacheOptions<V> {
  max?: number;
  ttl?: number;
  dispose?: (value: V, key: string) => void;
}

interface LruEntry<V> {
  value: V;
  expires: number;
}

export class LruCache<V> {
  private store = new Map<string, LruEntry<V>>();
  private readonly max: number;
  private readonly ttl: number;
  private readonly dispose?: (value: V, key: string) => void;

  constructor(options: LruCacheOptions<V> = {}) {
    this.max = options.max || 100;
    this.ttl = options.ttl || 0;
    this.dispose = options.dispose;
  }

  private isExpired(entry: LruEntry<V>): boolean {
    return entry.expires !== 0 && Date.now() > entry.expires;
  }

  private takeIfLive(key: string): LruEntry<V> | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }
    if (this.isExpired(entry)) {
      this.store.delete(key);
      if (this.dispose) {
        this.dispose(entry.value, key);
      }
      return undefined;
    }
    return entry;
  }

  get(key: string): V | undefined {
    const entry = this.takeIfLive(key);
    if (!entry) {
      return undefined;
    }
    // Refresh recency: re-insert at the newest position.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V): void {
    const old = this.store.get(key);
    if (old) {
      this.store.delete(key);
      if (this.dispose) {
        this.dispose(old.value, key);
      }
    }
    this.store.set(key, { value, expires: this.ttl ? Date.now() + this.ttl : 0 });
    while (this.store.size > this.max) {
      const oldest = this.store.keys().next();
      if (oldest.done) {
        break;
      }
      const victim = this.store.get(oldest.value as string) as LruEntry<V>;
      this.store.delete(oldest.value as string);
      if (this.dispose) {
        this.dispose(victim.value, oldest.value as string);
      }
    }
  }

  has(key: string): boolean {
    return this.takeIfLive(key) !== undefined;
  }

  forEach(fn: (value: V, key: string) => void): void {
    for (const [key, entry] of this.store) {
      fn(entry.value, key);
    }
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
