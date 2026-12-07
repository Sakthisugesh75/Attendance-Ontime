// Fixed-window counter kept in memory. Good enough for a single-instance internal app;
// swap for Redis if the app is ever run on several instances.
const windows = new Map<string, { count: number; resetAt: number }>();

/** Drop finished windows now and then, so keys from many addresses can't grow memory forever. */
const SWEEP_EVERY_MS = 60_000;
const SWEEP_ABOVE = 10_000;
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < SWEEP_EVERY_MS && windows.size < SWEEP_ABOVE) return;
  lastSweep = now;
  for (const [key, w] of windows) if (w.resetAt <= now) windows.delete(key);
}

function current(key: string, windowMs: number) {
  const now = Date.now();
  sweep(now);
  let w = windows.get(key);
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + windowMs };
    windows.set(key, w);
  }
  return w;
}

/** Records a hit and returns true when `key` has gone over `limit` hits in the window. */
export function hitRateLimit(key: string, limit: number, windowMs: number): boolean {
  const w = current(key, windowMs);
  w.count++;
  return w.count > limit;
}

/** True when `key` already has `limit` hits in the window (does not count this check). */
export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  return current(key, windowMs).count >= limit;
}

/** Hits so far in `key`'s current window. */
export function rateLimitCount(key: string, windowMs: number): number {
  return current(key, windowMs).count;
}

/** Forgets every window whose key starts with `prefix` (e.g. HR unlocking a sign-in). */
export function clearRateLimits(prefix: string) {
  for (const key of windows.keys()) if (key.startsWith(prefix)) windows.delete(key);
}
