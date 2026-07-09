// In-memory cache helper mimicking Redis behavior.
// Allows cache-aside operations, pattern-based eviction, and TTL.

interface CacheEntry {
  value: any;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry>();

export const cacheService = {
  /**
   * Retrieve an item from the cache.
   */
  async get<T>(key: string): Promise<T | null> {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    
    if (Date.now() > entry.expiresAt) {
      memoryCache.delete(key);
      return null;
    }
    
    return entry.value as T;
  },

  /**
   * Set an item in the cache with a Time-To-Live (TTL) in seconds.
   */
  async set(key: string, value: any, ttlSeconds: number): Promise<void> {
    memoryCache.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000
    });
  },

  /**
   * Delete a specific key from the cache.
   */
  async delete(key: string): Promise<void> {
    memoryCache.delete(key);
  },

  /**
   * Evict cache keys matching a prefix/wildcard pattern (e.g. "pandit:slots:pandit_id:*").
   */
  async deletePattern(pattern: string): Promise<void> {
    const prefix = pattern.replace("*", "");
    for (const key of memoryCache.keys()) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
      }
    }
  }
};
