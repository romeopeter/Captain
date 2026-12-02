import { TooManyRequestsError } from '../kernel/errors.js';

/**
 * Fixed-window, in-memory rate limiter (used to slow down password guessing on sign-in).
 *
 * Scope: per process. Behind several instances the effective limit is `max * instances`; a shared
 * store (Redis) can replace this class without touching the routes that use it.
 */
export class FixedWindowRateLimiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #hits = new Map<string, { count: number; resetAt: number }>();
  #lastSweep = 0;

  constructor(options: { max: number; windowSeconds: number }) {
    this.#max = options.max;
    this.#windowMs = options.windowSeconds * 1000;
  }

  /** Records a hit for `key`; throws TooManyRequestsError once the window's budget is spent. */
  hit(key: string, now: number = Date.now()): void {
    this.#sweep(now);
    const entry = this.#hits.get(key);
    if (entry === undefined || entry.resetAt <= now) {
      this.#hits.set(key, { count: 1, resetAt: now + this.#windowMs });
      return;
    }
    entry.count++;
    if (entry.count > this.#max) {
      throw new TooManyRequestsError(Math.ceil((entry.resetAt - now) / 1000));
    }
  }

  /** Clears a key (e.g. after a successful sign-in). */
  reset(key: string): void {
    this.#hits.delete(key);
  }

  #sweep(now: number): void {
    if (now - this.#lastSweep < this.#windowMs) return;
    this.#lastSweep = now;
    for (const [key, entry] of this.#hits) {
      if (entry.resetAt <= now) this.#hits.delete(key);
    }
  }
}
