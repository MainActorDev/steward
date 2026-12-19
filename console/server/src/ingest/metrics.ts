/** Ingest metrics for the System page (phase-3 plan P11): every `/v1/events` answer — including the 401/413/415/429
 *  refusals the `/v1` `onRequest` hooks send before the handler runs — is recorded by one `onResponse` hook as
 *  (time, status, `reply.elapsedTime`, accepted events) in a ring of the last 5 minutes, capped at 50,000 entries
 *  (oldest dropped first), plus counters since start. In memory, per instance; no table.
 *  0.1.1 (plan phase 4, D17): `sanitized` counts the stored events in which a free-text string held U+0000 or an
 *  unpaired surrogate and was stored with U+FFFD instead. */

import type { FastifyInstance } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    /** events the ingest handler accepted (0 when the request never reached it) */
    ingestAccepted: number;
    /** events stored with U+FFFD in place of U+0000 or an unpaired surrogate (0 when none, or not reached) */
    ingestSanitized: number;
  }
}

export const METRICS_WINDOW_MS = 5 * 60_000;
export const METRICS_CAP = 50_000;

export interface IngestSummary {
  windowSeconds: number;
  /** true when the 50,000-entry cap cut the 5-minute window (the tile then says "last N requests") */
  capped: boolean;
  eventsPerMin: number;
  requests: number;
  /** share of 4xx/5xx answers in the window; null with no request */
  errorRate: number | null;
  p95AckMs: number | null;
  /** events stored with U+FFFD in free text, in the window */
  sanitized: number;
  since: string;
  total: { requests: number; errors: number; events: number; sanitized: number };
}

export class IngestMetrics {
  private readonly cap: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly at: Float64Array;
  private readonly status: Uint16Array;
  private readonly ms: Float64Array;
  private readonly accepted: Uint32Array;
  private readonly sanitized: Uint32Array;
  private head = 0; // next write position
  private size = 0;
  private readonly startedAt: number;
  private totals = { requests: 0, errors: 0, events: 0, sanitized: 0 };

  constructor(o: { cap?: number; windowMs?: number; now?: () => number } = {}) {
    this.cap = o.cap ?? METRICS_CAP;
    this.windowMs = o.windowMs ?? METRICS_WINDOW_MS;
    this.now = o.now ?? Date.now;
    this.at = new Float64Array(this.cap);
    this.status = new Uint16Array(this.cap);
    this.ms = new Float64Array(this.cap);
    this.accepted = new Uint32Array(this.cap);
    this.sanitized = new Uint32Array(this.cap);
    this.startedAt = this.now();
  }

  get length(): number { return this.size; }

  record(status: number, elapsedMs: number, accepted: number, sanitized = 0): void {
    const i = this.head;
    this.at[i] = this.now();
    this.status[i] = status;
    this.ms[i] = elapsedMs;
    this.accepted[i] = accepted;
    this.sanitized[i] = sanitized;
    this.head = (i + 1) % this.cap;
    if (this.size < this.cap) this.size++;
    this.totals.requests++;
    if (status >= 400) this.totals.errors++;
    this.totals.events += accepted;
    this.totals.sanitized += sanitized;
  }

  summary(): IngestSummary {
    const now = this.now();
    const from = now - this.windowMs;
    const acks: number[] = [];
    let requests = 0; let errors = 0; let events = 0; let sanitized = 0; let oldest = now;
    for (let k = 0; k < this.size; k++) {
      const i = (this.head - this.size + k + this.cap) % this.cap;
      if (this.at[i]! < from) continue;
      requests++;
      if (this.status[i]! >= 400) errors++;
      events += this.accepted[i]!;
      sanitized += this.sanitized[i]!;
      acks.push(this.ms[i]!);
      if (this.at[i]! < oldest) oldest = this.at[i]!;
    }
    const capped = this.size === this.cap && requests === this.cap;
    const windowMs = capped ? Math.max(1, now - oldest) : this.windowMs;
    acks.sort((a, b) => a - b);
    const p95 = acks.length ? acks[Math.min(acks.length - 1, Math.ceil(0.95 * acks.length) - 1)]! : null;
    return {
      windowSeconds: Math.round(windowMs / 1000),
      capped,
      eventsPerMin: Math.round((events / (windowMs / 60_000)) * 10) / 10,
      requests,
      errorRate: requests ? Math.round((errors / requests) * 10_000) / 10_000 : null,
      p95AckMs: p95 === null ? null : Math.round(p95 * 10) / 10,
      sanitized,
      since: new Date(this.startedAt).toISOString(),
      total: { ...this.totals },
    };
  }
}

/** the `/v1` scope's `onResponse` hook: every `/v1/events` answer, refusals by the `onRequest` hooks included (M8) */
export function ingestMetricsHook(v1: FastifyInstance, metrics: IngestMetrics): void {
  v1.addHook('onResponse', async (req, reply) => {
    if (req.routeOptions.url !== '/v1/events') return;
    const ok = reply.statusCode < 300;
    metrics.record(reply.statusCode, reply.elapsedTime, ok ? req.ingestAccepted : 0, ok ? req.ingestSanitized : 0);
  });
}
