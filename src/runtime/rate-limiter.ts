/**
 * Per-process token-bucket limiter.
 *
 * This is a bounded-work guard ONLY. It is not an authority, not an
 * idempotency or replay mechanism and not a cross-instance quota: each process
 * has its own buckets, buckets are lost on restart, and when more than
 * `maxKeys` keys are live the least-recently-used key is evicted (its next
 * request starts from a full bucket). Memory is O(maxKeys).
 *
 * Fail closed: malformed keys or costs are rejected (tryConsume → false).
 */
import type { RateLimiter } from "../core/ports.ts";

export interface TokenBucketRateLimiterOptions {
  /** Maximum tokens in a bucket (burst). Integer 1..1 000 000. */
  readonly capacity: number;
  /** Tokens added per minute. Finite, > 0, <= 60 000 000. */
  readonly refillPerMinute: number;
  /** Maximum live keys. Integer 1..1 000 000. */
  readonly maxKeys: number;
  /** Milliseconds; defaults to Date.now. A clock moving backwards never refills. */
  readonly now?: () => number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const MAX_KEY_LENGTH = 512;

export function createTokenBucketRateLimiter(options: TokenBucketRateLimiterOptions): RateLimiter {
  const { capacity, refillPerMinute, maxKeys } = options;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1_000_000) {
    throw new RangeError("capacity must be an integer in 1..1000000");
  }
  if (!Number.isFinite(refillPerMinute) || refillPerMinute <= 0 || refillPerMinute > 60_000_000) {
    throw new RangeError("refillPerMinute must be a finite number in (0, 60000000]");
  }
  if (!Number.isInteger(maxKeys) || maxKeys < 1 || maxKeys > 1_000_000) {
    throw new RangeError("maxKeys must be an integer in 1..1000000");
  }
  const now = options.now ?? Date.now;
  const perMs = refillPerMinute / 60_000;
  // Map iteration order is insertion order; re-inserting on use makes the first key the least recently used.
  const buckets = new Map<string, Bucket>();

  return Object.freeze({
    tryConsume(key: string, cost: number): boolean {
      if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY_LENGTH) return false;
      if (!Number.isInteger(cost) || cost < 1 || cost > capacity) return false;
      let t: number;
      try {
        t = now();
      } catch {
        return false;
      }
      if (!Number.isFinite(t)) return false;

      let bucket = buckets.get(key);
      if (bucket === undefined) {
        bucket = { tokens: capacity, updatedAt: t };
      } else {
        buckets.delete(key);
        const elapsed = t - bucket.updatedAt;
        if (elapsed > 0) {
          bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * perMs);
          bucket.updatedAt = t;
        }
      }
      buckets.set(key, bucket);
      while (buckets.size > maxKeys) {
        const oldest = buckets.keys().next();
        if (oldest.done === true) break;
        buckets.delete(oldest.value);
      }
      if (bucket.tokens < cost) return false;
      bucket.tokens -= cost;
      return true;
    },
  });
}
