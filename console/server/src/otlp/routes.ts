/** `POST /otlp/v1/traces` (phase-9 plan D1, D4, D5, §6.3; stage 9.2): its own `/otlp` scope, because OTLP needs
 *  gzip, `application/x-protobuf` and `google.rpc.Status` failures, none of which the `/v1` hooks allow.
 *
 *  `onRequest`, before the body is read (E32): project key of scope `ingest` (D12; `evals`/`serve` → 403) → the
 *  shared per-key bucket → media type (`application/json` or `application/x-protobuf`, parameters ignored) and
 *  encoding (`gzip` or none) else 415. The scope's own parsers read raw bytes with `bodyLimit` = the cap (the
 *  compressed body), so Fastify never JSON-parses a gzip body; the handler inflates with `maxOutputLength` = the cap
 *  (p1: a 200 MiB bomb refused after 0.4 ms), asynchronously, so inflate stays off the main thread. Every failure is a
 *  `Status` in the request's encoding (a 415 in JSON). Unknown `/otlp/*` paths (metrics, logs) and the whole scope
 *  with `STEWARD_CONSOLE_OTLP=off` answer `404` with a `Status` body (D15). */

import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { tx, toDbProblem } from '../db/pool.ts';
import { HttpProblem } from '../http/problem.ts';
import type { TokenBucket } from '../ingest/bucket.ts';
import { authenticateKey, KeyRefused } from '../ingest/key-auth.ts';
import type { LivePublisher } from '../live/publisher.ts';
import type { OtlpConfig } from '../config.ts';
import { contentSettings, recordBusy, type ContentDeps } from '../content/write.ts';
import { recut } from '../content/redact.ts';
import { OtlpBodyError } from './decode-json.ts';
import type { MapResult } from './map.ts';
import type { DecodePool } from './decode-pool.ts';
import { contentTypeOf, encodingOf, grpcCodeFor, OTLP_JSON, OTLP_PROTOBUF, statusBody, successBody, type OtlpEncoding } from './status.ts';
import { partialMessage, writeOtlp, type RedactedContent } from './write.ts';

const inflate = promisify(gunzip) as (buf: Buffer, o: { maxOutputLength: number }) => Promise<Buffer>;

export interface OtlpDeps {
  pool: Pool;
  bucket: TokenBucket;
  config: OtlpConfig;
  now: () => Date;
  live: LivePublisher;
  content: Omit<ContentDeps, 'pool'>;
  /** OQ6 (c): after a commit that wrote usage, the budget alerts (soft counts all spend); never fails the answer */
  onUsage?: (projectId: string) => Promise<void>;
  /** decode + map off the request thread, under a memory limit (decode-pool.ts) */
  decode: DecodePool;
}

function sendStatus(req: FastifyRequest, reply: FastifyReply, p: HttpProblem): FastifyReply {
  const enc: OtlpEncoding = p.status === 415 ? 'json' : encodingOf(req.headers['content-type']);
  const headers = { ...p.headers };
  if (p.status === 503) headers['retry-after'] = '5';
  return reply.code(p.status).headers(headers).type(contentTypeOf(enc)).send(statusBody(grpcCodeFor(p.status), p.message, enc));
}

/** any error in the scope → the §6.3 status; decode failures and stray RangeErrors are 400, never 500 */
export function toOtlpProblem(err: unknown): HttpProblem {
  if (err instanceof HttpProblem) return err;
  if (err instanceof OtlpBodyError) return new HttpProblem(400, 'INVALID_BATCH', err.message);
  // Fastify's own errors first: FST_ERR_CTP_BODY_TOO_LARGE is itself a RangeError
  const f = err as FastifyError;
  if (f.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return new HttpProblem(413, 'BODY_TOO_LARGE', 'the body is larger than this Console accepts');
  if (f.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'the body must be application/json or application/x-protobuf');
  if (err instanceof RangeError) return new HttpProblem(400, 'INVALID_BATCH', 'the body could not be decoded');
  const db = toDbProblem(err);
  if (db) return db;
  if (typeof f.statusCode === 'number' && f.statusCode >= 400 && f.statusCode < 500) return new HttpProblem(f.statusCode, 'INVALID_REQUEST', 'the request could not be read');
  return new HttpProblem(500, 'INTERNAL', 'internal error');
}

/** D8: content items of the spans, redacted by the project's rules before the transaction (switch off → dropped) */
async function redactContent(d: ContentDeps, projectId: string, m: MapResult, now: Date): Promise<{ items: RedactedContent[] | null; dropped: number }> {
  const all = m.spans.flatMap((s) => s.content.map((c) => ({ spanId: s.spanId, ...c })));
  if (all.length === 0) return { items: null, dropped: 0 };
  const s = await contentSettings(d.pool, projectId);
  if (!s.enabled) return { items: null, dropped: all.length };
  const r = await d.scheduler.submit(projectId, s.rules, all.map((x) => x.text));
  if (!r.ok) {
    if (r.code === 'REDACTION_BUSY') await recordBusy(d.pool, r.blame ?? [null], now);
    d.log('otlp content redaction refused; content dropped', { projectId, code: r.code });
    return { items: null, dropped: all.length };
  }
  return {
    items: all.map((x, i) => {
      const c = recut(r.strings[i]!, []);
      return { spanId: x.spanId, kind: x.kind, seq: x.seq, text: c.text, consoleRedactions: r.redactions[i]!, truncated: c.cut, bytes: Buffer.byteLength(x.text, 'utf8') };
    }),
    dropped: 0,
  };
}

export function otlpRoutes(app: FastifyInstance, deps: OtlpDeps): void {
  const cap = deps.config.maxBytes;
  app.register(async (o) => {
    o.setErrorHandler((err, req, reply) => {
      const p = toOtlpProblem(err);
      if (p.status >= 500 && p.code === 'INTERNAL') req.log.error({ code: (err as { code?: unknown }).code ?? null }, 'otlp request failed');
      return sendStatus(req, reply, p);
    });
    o.setNotFoundHandler((req, reply) => sendStatus(req, reply, new HttpProblem(404, 'NOT_FOUND', 'not found: this Console accepts OTLP traces at /otlp/v1/traces only')));
    if (!deps.config.enabled) return;

    o.removeAllContentTypeParsers();
    o.addContentTypeParser([OTLP_JSON, OTLP_PROTOBUF], { parseAs: 'buffer', bodyLimit: cap }, (_req, body, done) => { done(null, body); });

    o.addHook('onRequest', async (req) => {
      if (req.is404) return;
      try {
        req.ingestKey = await authenticateKey(deps.pool, req.headers.authorization, 'ingest');
      } catch (err) {
        if (err instanceof KeyRefused) req.log.info({ keyId: err.keyId, reason: err.reason }, 'otlp key refused');
        throw err;
      }
      const wait = deps.bucket.take(req.ingestKey.id);
      if (wait !== null) throw new HttpProblem(429, 'RATE_LIMITED', 'too many requests for this key; retry later', { 'retry-after': String(wait) });
      const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (type !== OTLP_JSON && type !== OTLP_PROTOBUF) throw new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'the body must be application/json or application/x-protobuf');
      const enc = (req.headers['content-encoding'] ?? '').trim().toLowerCase();
      if (enc !== '' && enc !== 'identity' && enc !== 'gzip') throw new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Encoding must be gzip or none');
    });

    o.post('/v1/traces', { bodyLimit: cap }, async (req, reply) => {
      const key = req.ingestKey!;
      const enc = encodingOf(req.headers['content-type']);
      let buf = req.body as Buffer;
      if ((req.headers['content-encoding'] ?? '').trim().toLowerCase() === 'gzip') {
        try {
          buf = await inflate(buf, { maxOutputLength: cap });
        } catch (err) {
          if ((err as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE') throw new HttpProblem(413, 'BODY_TOO_LARGE', 'the body is larger than this Console accepts after decompression');
          throw new HttpProblem(400, 'INVALID_BATCH', 'the body is not valid gzip');
        }
      }
      const now = deps.now();
      const out = await deps.decode.run(enc, buf, key.projectId, now);
      if (!out.ok) throw new HttpProblem(out.status, out.code, out.message);
      const map = out.map;
      if (map.spans.length === 0 && map.rejected.length === 0) return reply.code(200).type(contentTypeOf(enc)).send(successBody(enc));
      const cd: ContentDeps = { pool: deps.pool, ...deps.content };
      const content = await redactContent(cd, key.projectId, map, now);
      let w;
      try {
        w = await tx(deps.pool, (c) => writeOtlp(c, key, { map, caps: deps.config, content: content.items, contentDropped: content.dropped, now }));
      } catch (err) {
        // K20: by code only
        req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: key.id }, 'otlp write failed; batch rolled back');
        throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the batch was not stored; retry');
      }
      // §14 bench: the lock wait and hold (lock granted → COMMIT done) per batch; numbers only, debug level
      req.log.debug({ otlpLockWaitMs: Math.round(w.lockWaitMs * 10) / 10, otlpLockHoldMs: Math.round((performance.now() - w.lockedAt) * 10) / 10, spans: w.accepted }, 'otlp batch');
      deps.live.publish(key.projectId, w.runIds);
      if (w.usageRows > 0) await deps.onUsage?.(key.projectId).catch((err: unknown) => req.log.warn({ code: (err as { code?: unknown }).code ?? null }, 'budget alert evaluation after OTLP ingest failed'));
      const rejected = [...w.rejected.values()].reduce((a, b) => a + b, 0);
      const partial = rejected > 0 ? { rejectedSpans: rejected, errorMessage: partialMessage(w.rejected, deps.config) } : undefined;
      return reply.code(200).type(contentTypeOf(enc)).send(successBody(enc, partial));
    });
  }, { prefix: '/otlp' });
}
