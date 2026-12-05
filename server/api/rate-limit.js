// Small in-memory sliding-window rate limiter (one process only).
//
//   const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
//   const { allowed, retryAfter } = limiter.hit("run:r_abc");
//
// Each key keeps the times of its allowed hits inside the window. A hit over
// the limit is refused and not recorded, so waiting always helps.
// retryAfter is whole seconds until the next hit would be allowed.
// Keys with no recent hits are swept at most once per window, so the map
// does not grow forever.
// Used by clue checks (clues.js) and suspect chat (chat.js) to stop guessing
// and runaway AI costs. The counts live in memory, so they reset on restart and
// are not shared between processes; fine for one Render instance.

function createRateLimiter({ limit, windowMs, now = Date.now }) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("limit must be a positive integer");
  if (!Number.isInteger(windowMs) || windowMs < 1) throw new Error("windowMs must be a positive integer");

  const hits = new Map(); // key -> array of timestamps, oldest first
  let lastSweep = now();

  // Drop timestamps that have fallen out of the window. Returns the same array
  // when nothing is dropped, so sweep() can tell whether anything changed.
  function recent(times, at) {
    let i = 0;
    while (i < times.length && times[i] <= at - windowMs) i++;
    return i === 0 ? times : times.slice(i);
  }

  // Forget keys whose hits have all expired.
  function sweep() {
    const at = now();
    for (const [key, times] of hits) {
      const kept = recent(times, at);
      if (kept.length === 0) hits.delete(key);
      else if (kept !== times) hits.set(key, kept);
    }
    lastSweep = at;
  }

  function hit(key) {
    const at = now();
    if (at - lastSweep >= windowMs) sweep();

    const times = recent(hits.get(key) ?? [], at);
    if (times.length >= limit) {
      hits.set(key, times);
      // The oldest hit leaves the window at times[0] + windowMs: that is when a
      // slot frees up. At least 1 second so clients never retry instantly.
      const retryAfter = Math.max(1, Math.ceil((times[0] + windowMs - at) / 1000));
      return { allowed: false, retryAfter };
    }
    times.push(at);
    hits.set(key, times);
    return { allowed: true, retryAfter: 0 };
  }

  return { hit, sweep, get size() { return hits.size; } };
}

module.exports = { createRateLimiter };
