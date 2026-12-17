/** Login throttling (design §Accounts): 5 failed attempts per (IP, email) and 50 per IP within 15 minutes; the next
 *  attempt is refused with 429 and `Retry-After` before any lookup or hash. In memory: one instance (DC9). */

export interface ThrottleOptions { perPair: number; perIp: number; windowMs: number }
export const LOGIN_THROTTLE: ThrottleOptions = { perPair: 5, perIp: 50, windowMs: 15 * 60_000 };

export class LoginThrottle {
  private readonly fails = new Map<string, number[]>();
  constructor(private readonly o: ThrottleOptions = LOGIN_THROTTLE) {}

  /** seconds until an attempt is allowed again, or null when it is allowed now */
  retryAfter(ip: string, email: string, now: number): number | null {
    const waits = [this.wait(`pair ${ip} ${email.toLowerCase()}`, this.o.perPair, now), this.wait(`ip ${ip}`, this.o.perIp, now)].filter((w): w is number => w !== null);
    return waits.length ? Math.max(1, Math.ceil(Math.max(...waits) / 1000)) : null;
  }

  fail(ip: string, email: string, now: number): void {
    for (const k of [`pair ${ip} ${email.toLowerCase()}`, `ip ${ip}`]) this.fails.set(k, [...this.recent(k, now), now]);
    if (this.fails.size > 10_000) this.sweep(now);
  }

  private recent(key: string, now: number): number[] { return (this.fails.get(key) ?? []).filter((t) => now - t < this.o.windowMs); }

  private wait(key: string, max: number, now: number): number | null {
    const r = this.recent(key, now);
    if (r.length < max) return null;
    return r[r.length - max]! + this.o.windowMs - now;
  }

  private sweep(now: number): void { for (const k of [...this.fails.keys()]) if (this.recent(k, now).length === 0) this.fails.delete(k); }
}
