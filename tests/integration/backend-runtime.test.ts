import { describe, expect, it } from "vitest";
import { createStaticFeatureGates, createTokenBucketRateLimiter } from "../../src/runtime/index.ts";

describe("token bucket rate limiter", () => {
  it("allows a burst up to capacity, then denies", () => {
    const t = 1_000_000;
    const limiter = createTokenBucketRateLimiter({ capacity: 3, refillPerMinute: 60, maxKeys: 10, now: () => t });
    expect([1, 2, 3, 4].map(() => limiter.tryConsume("k", 1))).toEqual([true, true, true, false]);
  });

  it("refills proportionally to elapsed time and never above capacity", () => {
    let t = 0;
    const limiter = createTokenBucketRateLimiter({ capacity: 2, refillPerMinute: 60, maxKeys: 10, now: () => t });
    expect(limiter.tryConsume("k", 2)).toBe(true);
    expect(limiter.tryConsume("k", 1)).toBe(false);
    t += 999;
    expect(limiter.tryConsume("k", 1)).toBe(false);
    t += 1;
    expect(limiter.tryConsume("k", 1)).toBe(true);
    t += 3_600_000;
    expect(limiter.tryConsume("k", 2)).toBe(true);
    expect(limiter.tryConsume("k", 1)).toBe(false);
  });

  it("a clock moving backwards does not refill", () => {
    let t = 10_000;
    const limiter = createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 60, maxKeys: 10, now: () => t });
    expect(limiter.tryConsume("k", 1)).toBe(true);
    t = 0;
    expect(limiter.tryConsume("k", 1)).toBe(false);
  });

  it("keys are independent", () => {
    const limiter = createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 1, maxKeys: 10, now: () => 0 });
    expect(limiter.tryConsume("a", 1)).toBe(true);
    expect(limiter.tryConsume("a", 1)).toBe(false);
    expect(limiter.tryConsume("b", 1)).toBe(true);
  });

  it("bounded memory: evicts the least recently used key", () => {
    const limiter = createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 1, maxKeys: 2, now: () => 0 });
    expect(limiter.tryConsume("a", 1)).toBe(true);
    expect(limiter.tryConsume("b", 1)).toBe(true);
    expect(limiter.tryConsume("a", 1)).toBe(false); // touches a → b is now oldest
    expect(limiter.tryConsume("c", 1)).toBe(true); // evicts b
    expect(limiter.tryConsume("a", 1)).toBe(false); // a kept its empty bucket
    expect(limiter.tryConsume("b", 1)).toBe(true); // b was evicted, starts full (documented)
  });

  it("stays bounded under a flood of distinct keys", () => {
    const limiter = createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 1, maxKeys: 100, now: () => 0 });
    for (let i = 0; i < 50_000; i += 1) limiter.tryConsume(`k${i}`, 1);
    expect(limiter.tryConsume("k49999", 1)).toBe(false);
  });

  it("fails closed on malformed keys, costs and clocks", () => {
    const limiter = createTokenBucketRateLimiter({ capacity: 5, refillPerMinute: 1, maxKeys: 10, now: () => 0 });
    for (const cost of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 6]) expect(limiter.tryConsume("k", cost)).toBe(false);
    expect(limiter.tryConsume("", 1)).toBe(false);
    expect(limiter.tryConsume("x".repeat(513), 1)).toBe(false);
    const broken = createTokenBucketRateLimiter({ capacity: 5, refillPerMinute: 1, maxKeys: 10, now: () => Number.NaN });
    expect(broken.tryConsume("k", 1)).toBe(false);
    const throwing = createTokenBucketRateLimiter({
      capacity: 5,
      refillPerMinute: 1,
      maxKeys: 10,
      now: () => {
        throw new Error("clock");
      },
    });
    expect(throwing.tryConsume("k", 1)).toBe(false);
  });

  it("rejects invalid options", () => {
    expect(() => createTokenBucketRateLimiter({ capacity: 0, refillPerMinute: 1, maxKeys: 1 })).toThrow(RangeError);
    expect(() => createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 0, maxKeys: 1 })).toThrow(RangeError);
    expect(() => createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: Number.NaN, maxKeys: 1 })).toThrow(RangeError);
    expect(() => createTokenBucketRateLimiter({ capacity: 1, refillPerMinute: 1, maxKeys: 0 })).toThrow(RangeError);
    expect(() => createTokenBucketRateLimiter({ capacity: 1.5, refillPerMinute: 1, maxKeys: 1 })).toThrow(RangeError);
  });
});

describe("static feature gates", () => {
  it("default deny", () => {
    const gates = createStaticFeatureGates();
    for (const app of ["sinera", "dashboard"] as const) {
      expect(gates.preflightEnabled(app)).toBe(false);
      expect(gates.executionEnabled(app)).toBe(false);
    }
  });

  it("enables only the listed applications, independently per gate", () => {
    const gates = createStaticFeatureGates({ preflightEnabledApps: ["sinera"], executionEnabledApps: [] });
    expect(gates.preflightEnabled("sinera")).toBe(true);
    expect(gates.preflightEnabled("dashboard")).toBe(false);
    expect(gates.executionEnabled("sinera")).toBe(false);
  });

  it("unknown application at runtime → false", () => {
    const gates = createStaticFeatureGates({ preflightEnabledApps: ["sinera"], executionEnabledApps: ["sinera"] });
    for (const value of ["SINERA", "other", "", "__proto__", "constructor"]) {
      // @ts-expect-error runtime value outside Application
      expect(gates.preflightEnabled(value)).toBe(false);
      // @ts-expect-error runtime value outside Application
      expect(gates.executionEnabled(value)).toBe(false);
    }
  });

  it("refuses an unknown application in configuration", () => {
    // @ts-expect-error runtime value outside Application
    expect(() => createStaticFeatureGates({ executionEnabledApps: ["sinera", "evil"] })).toThrow(TypeError);
  });

  it("is not affected by later mutation of the configuration array", () => {
    const apps: ("sinera" | "dashboard")[] = [];
    const gates = createStaticFeatureGates({ executionEnabledApps: apps });
    apps.push("sinera");
    expect(gates.executionEnabled("sinera")).toBe(false);
  });
});
