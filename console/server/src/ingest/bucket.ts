/** The per-key token bucket (design §Failure modes "Ingest flood"): 20 requests per second, burst 40, in memory (one
 *  instance, DC9). A request without a token gets 429 with `Retry-After` (whole seconds, at least 1). */

export interface BucketOptions { ratePerSec: number; burst: number }
export const INGEST_BUCKET: BucketOptions = { ratePerSec: 20, burst: 40 };

export class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private readonly now: () => number, private readonly o: BucketOptions = INGEST_BUCKET) {}

  /** takes one token for `key`; returns null when allowed, else the seconds until a token is back */
  take(key: string): number | null {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.o.burst, at: t };
    b.tokens = Math.min(this.o.burst, b.tokens + (Math.max(0, t - b.at) / 1000) * this.o.ratePerSec);
    b.at = t;
    this.buckets.set(key, b);
    if (this.buckets.size > 10_000) this.sweep(t);
    if (b.tokens >= 1) { b.tokens -= 1; return null; }
    return Math.max(1, Math.ceil((1 - b.tokens) / this.o.ratePerSec));
  }

  private sweep(t: number): void {
    for (const [k, b] of this.buckets) if (b.tokens + ((t - b.at) / 1000) * this.o.ratePerSec >= this.o.burst) this.buckets.delete(k);
  }
}
