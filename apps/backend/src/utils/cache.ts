interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

/**
 * Ultra-fast In-Memory Cache with TTL and pattern invalidation.
 * Boosts read endpoint throughput and delivers sub-millisecond responses.
 */
export class MemoryCache {
  private static store = new Map<string, CacheEntry<any>>();
  private static readonly MAX_ENTRIES = 500;
  private static sweepTimer: NodeJS.Timeout | null = null;

  private static ensureSweepTimer(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.store.entries()) {
        if (now > entry.expiresAt) {
          this.store.delete(key);
        }
      }
    }, 60 * 1000);
    this.sweepTimer.unref();
  }

  static get<T>(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.data as T;
  }

  static set<T>(key: string, data: T, ttlSeconds = 15): void {
    this.ensureSweepTimer();
    if (!this.store.has(key) && this.store.size >= this.MAX_ENTRIES) {
      const now = Date.now();
      for (const [k, entry] of this.store.entries()) {
        if (now > entry.expiresAt) {
          this.store.delete(k);
        }
      }
      // If still full, evict oldest inserted key
      if (this.store.size >= this.MAX_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
    }
    this.store.set(key, {
      data,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  static invalidatePattern(prefix: string): void {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  static clear(): void {
    this.store.clear();
  }
}
