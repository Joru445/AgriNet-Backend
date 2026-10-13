/**
 * In-memory sliding-window rate limiter.
 *
 * Structured so the store can be swapped for Redis (or another shared store)
 * when scaling to multiple instances — only the `Store` class needs to change.
 *
 * Identity:
 *   - Authenticated requests: `{uid}:{ip}`
 *   - Unauthenticated requests: `{ip}`
 */

// ── Store ────────────────────────────────────────────────────────

class MapStore {
  constructor() {
    /** @type {Map<string, { count: number, resetAt: number }>} */
    this.entries = new Map();

    // Periodic cleanup every 60 s to prevent memory leaks from stale keys.
    this._interval = setInterval(() => this._cleanup(), 60_000);
    if (this._interval.unref) this._interval.unref();
  }

  /**
   * Increment the counter for `key`. Returns `{ ok, remaining, resetAt }`.
   */
  increment(key, windowMs, max) {
    const now = Date.now();
    let entry = this.entries.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      this.entries.set(key, entry);
    }

    entry.count += 1;

    return {
      ok: entry.count <= max,
      remaining: Math.max(0, max - entry.count),
      resetAt: entry.resetAt,
    };
  }

  _cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now >= entry.resetAt) this.entries.delete(key);
    }
  }

  shutdown() {
    clearInterval(this._interval);
    this.entries.clear();
  }
}

// ── Singleton shared across all middleware instances ──────────────

const defaultStore = new MapStore();

// ── Middleware factory ───────────────────────────────────────────

/**
 * Create a rate-limit middleware.
 *
 * @param {object}  opts
 * @param {number}  opts.max        Max requests per window (default 60)
 * @param {number}  opts.windowMs   Window duration in ms    (default 60 000)
 * @param {string}  [opts.message]  Custom 429 message
 * @param {object}  [opts.store]    Store instance (for testing / Redis swap)
 * @returns {import("express").RequestHandler}
 */
let nextPolicyId = 0;

export function rateLimit({
  max = 60,
  windowMs = 60_000,
  message = "Too many requests. Please try again later.",
  store = defaultStore,
} = {}) {
  const policyId = ++nextPolicyId;
  return (req, res, next) => {
    // Build identity key: uid + IP for authenticated, IP only for anonymous.
    const uid = req.user?.uid || "";
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const key = uid ? `${policyId}:${uid}:${ip}` : `${policyId}:${ip}`;

    const { ok, remaining, resetAt } = store.increment(key, windowMs, max);

    // Always set standard headers so clients can self-throttle.
    res.set("X-RateLimit-Limit", String(max));
    res.set("X-RateLimit-Remaining", String(remaining));
    res.set("X-RateLimit-Reset", String(Math.ceil(resetAt / 1000)));

    if (!ok) {
      const retryAfterSec = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
      res.set("Retry-After", String(retryAfterSec));

      return res.status(429).json({
        success: false,
        message,
      });
    }

    next();
  };
}
