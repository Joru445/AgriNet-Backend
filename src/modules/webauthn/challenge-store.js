/**
 * In-memory challenge store for WebAuthn.
 *
 * Challenges are short-lived, single-use, and tied to a specific operation.
 * Structured so the store can be swapped for Redis when scaling to multiple
 * instances — only this module needs to change.
 */

const CHALLENGE_TTL_MS = 300_000;
const CLEANUP_INTERVAL_MS = 60_000;

class ChallengeStore {
  constructor() {
    /** @type {Map<string, { challenge: string, type: string, createdAt: number }>} */
    this.entries = new Map();

    this._interval = setInterval(() => this._cleanup(), CLEANUP_INTERVAL_MS);
    if (this._interval.unref) this._interval.unref();
  }

  /**
   * Store a challenge.
   * @param {string} key - Unique key (e.g., userId or IP-based identifier)
   * @param {string} challenge - The base64url challenge
   * @param {string} type - "registration" or "authentication"
   */
  set(key, challenge, type) {
    this._cleanup();

    const existing = this.entries.get(key);
    if (existing) {
      const age = Date.now() - existing.createdAt;
      if (age < CHALLENGE_TTL_MS) {
        return false;
      }
    }

    this.entries.set(key, {
      challenge,
      type,
      createdAt: Date.now(),
    });

    return true;
  }

  /**
   * Get and consume a challenge (single-use).
   * @param {string} key
   * @param {string} expectedType
   * @returns {{ challenge: string } | null}
   */
  consume(key, expectedType) {
    const entry = this.entries.get(key);

    if (!entry) {
      return null;
    }

    this.entries.delete(key);

    const age = Date.now() - entry.createdAt;
    if (age > CHALLENGE_TTL_MS) {
      return null;
    }

    if (entry.type !== expectedType) {
      return null;
    }

    return { challenge: entry.challenge };
  }

  _cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now - entry.createdAt > CHALLENGE_TTL_MS) {
        this.entries.delete(key);
      }
    }
  }

  shutdown() {
    clearInterval(this._interval);
    this.entries.clear();
  }
}

export const challengeStore = new ChallengeStore();
