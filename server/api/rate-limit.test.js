// Tests for the sliding-window rate limiter, on a fake clock so no test waits.
const test = require("node:test");
const assert = require("node:assert");
const { createRateLimiter } = require("./rate-limit");

function fakeClock(start = 1_000_000) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  return now;
}

test("allows up to the limit, then refuses with a Retry-After", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now });
  for (let i = 0; i < 3; i++) {
    assert.deepStrictEqual(limiter.hit("a"), { allowed: true, retryAfter: 0 });
    now.advance(1000);
  }
  const refused = limiter.hit("a");
  assert.strictEqual(refused.allowed, false);
  // First hit was 3s ago, so it leaves the window in 57s.
  assert.strictEqual(refused.retryAfter, 57);
});

test("keys are counted separately", () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: fakeClock() });
  assert.strictEqual(limiter.hit("a").allowed, true);
  assert.strictEqual(limiter.hit("b").allowed, true);
  assert.strictEqual(limiter.hit("a").allowed, false);
});

test("the window slides: old hits expire one by one", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now });
  limiter.hit("a");
  now.advance(30_000);
  limiter.hit("a");
  assert.strictEqual(limiter.hit("a").allowed, false);
  now.advance(30_000); // the first hit is now exactly a window old
  assert.strictEqual(limiter.hit("a").allowed, true);
  assert.strictEqual(limiter.hit("a").allowed, false);
});

test("refused hits are not recorded, so waiting always helps", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now });
  limiter.hit("a");
  for (let i = 0; i < 5; i++) {
    now.advance(10_000);
    assert.strictEqual(limiter.hit("a").allowed, false);
  }
  now.advance(10_000);
  assert.strictEqual(limiter.hit("a").allowed, true);
});

test("retryAfter is at least 1 second", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now });
  limiter.hit("a");
  now.advance(59_999);
  assert.deepStrictEqual(limiter.hit("a"), { allowed: false, retryAfter: 1 });
});

test("idle keys are swept so the map does not grow forever", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 5, windowMs: 60_000, now });
  for (let i = 0; i < 100; i++) limiter.hit("run-" + i);
  assert.strictEqual(limiter.size, 100);
  now.advance(60_000);
  limiter.hit("fresh"); // triggers the once-per-window sweep
  assert.strictEqual(limiter.size, 1);
});

test("sweep keeps keys that still have recent hits", () => {
  const now = fakeClock();
  const limiter = createRateLimiter({ limit: 5, windowMs: 60_000, now });
  limiter.hit("old");
  now.advance(40_000);
  limiter.hit("new");
  now.advance(20_000);
  limiter.sweep();
  assert.strictEqual(limiter.size, 1);
  assert.strictEqual(limiter.hit("new").allowed, true);
});

test("rejects a bad configuration", () => {
  assert.throws(() => createRateLimiter({ limit: 0, windowMs: 1000 }));
  assert.throws(() => createRateLimiter({ limit: 1, windowMs: 0 }));
});
