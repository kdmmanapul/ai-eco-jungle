import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

describe("rate limiter", () => {
  it("allows the limit, refuses the next, and says how long to wait", () => {
    const limiter = createRateLimiter();
    const limit = { count: 2, perMs: 1000 };
    expect(limiter.take("a", limit, 0)).toBe(0);
    expect(limiter.take("a", limit, 100)).toBe(0);
    expect(limiter.take("a", limit, 200)).toBe(800);
    expect(limiter.take("b", limit, 200)).toBe(0); // another key is not affected
    expect(limiter.take("a", limit, 1001)).toBe(0); // the first request has aged out
  });

  it("a refused request does not push the wait further out", () => {
    const limiter = createRateLimiter();
    const limit = { count: 1, perMs: 1000 };
    expect(limiter.take("a", limit, 0)).toBe(0);
    for (let t = 100; t < 1000; t += 100) expect(limiter.take("a", limit, t)).toBe(1000 - t);
    expect(limiter.take("a", limit, 1000)).toBe(0);
  });

  it("forgets idle keys", () => {
    const limiter = createRateLimiter();
    limiter.take("a", { count: 1, perMs: 1000 }, 0);
    limiter.take("b", { count: 1, perMs: 1000 }, 900);
    limiter.sweep(1500);
    expect(limiter.size).toBe(1);
  });
});
