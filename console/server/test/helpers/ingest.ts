/** Ingest test helpers: real Steward events (runLoop + MockProvider, schema v1), a project with a key, and a poster. */

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { createTelemetry, memorySink, MockProvider, runLoop, type LoopTool, type StewardEvent } from '@mainactordev/steward';
import { TokenBucket } from '../../src/ingest/bucket.ts';
import { generateKey, secretHash } from '../../src/projects/keys.ts';

/** an ingest bucket that never refuses (tests that post many batches quickly) */
export const noLimit = (): TokenBucket => new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 });

export type Ev = StewardEvent & Record<string, unknown>;

/** `runs` runs of `hops` hops each (two tool calls per hop but the last); every 5th run unpriced */
export async function genEvents(runs: number, hops: number, projectId = 'pa', observers: Array<(e: StewardEvent) => void> = []): Promise<Ev[]> {
  const sink = memorySink();
  const tool = (name: string): LoopTool => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(200) }) as unknown as LoopTool;
  const tools = [tool('search_files'), tool('read_file')];
  const script = () => [
    ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
      toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
      usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
    { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
  ];
  for (let r = 0; r < runs; r++) {
    const prices = r % 5 === 4 ? {} : { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } };
    await runLoop('s', 'u', {
      provider: new MockProvider(script() as never), tools, budget: { maxHops: hops + 2 },
      telemetry: createTelemetry({ projectId, observers: [sink.observe, ...observers], prices } as never),
      trace: { sessionId: `sess_${r % 7}`, agent: { id: 'writer' } },
    } as never);
  }
  return sink.events as Ev[];
}

export const batches = <T>(ev: readonly T[], n = 200): T[][] => Array.from({ length: Math.ceil(ev.length / n) }, (_, i) => ev.slice(i * n, i * n + n));

export interface SeededKey { key: string; keyId: string }

/** a project (if missing) and a new key for it (scope `ingest` unless given) */
export async function seedKey(pool: Pool, projectId: string, o: { revoked?: boolean; scope?: 'ingest' | 'evals' | 'serve' } = {}): Promise<SeededKey> {
  await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, [projectId]);
  const g = generateKey();
  await pool.query(
    `INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, revoked_at) VALUES ($1, $2, $3, 'test', $5, 'test', $4)`,
    [g.keyId, projectId, secretHash(g.secret), o.revoked ? new Date() : null, o.scope ?? 'ingest']);
  return { key: g.key, keyId: g.keyId };
}

export interface PostOptions { exporter?: unknown; headers?: Record<string, string>; raw?: string }

export function postEvents(app: FastifyInstance, key: string | null, events: unknown[], o: PostOptions = {}): Promise<LightMyRequestResponse> {
  const body = o.raw ?? JSON.stringify({ events, ...(o.exporter !== undefined ? { exporter: o.exporter } : {}) });
  return app.inject({
    method: 'POST', url: '/v1/events',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...o.headers },
    payload: body,
  });
}

/** spans + usage, every column including received_at: equal hashes = byte-identical tables */
export const SNAPSHOT_SQL = `SELECT md5(string_agg(x, '|' ORDER BY x COLLATE "C")) AS h FROM (
  SELECT concat_ws(',', project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, attrs::text, received_at) AS x FROM spans
  UNION ALL SELECT concat_ws(',', 'u', project_id, span_id, trace_id, run_id, session_id, agent_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at) FROM usage) t`;

export async function snapshot(pool: Pool): Promise<string> { return (await pool.query<{ h: string }>(SNAPSHOT_SQL)).rows[0]!.h; }

export async function counts(pool: Pool, projectId?: string): Promise<{ spans: number; usage: number }> {
  const w = projectId ? 'WHERE project_id = $1' : '';
  const r = await pool.query(`SELECT (SELECT count(*) FROM spans ${w})::int AS spans, (SELECT count(*) FROM usage ${w})::int AS usage`, projectId ? [projectId] : []);
  return r.rows[0];
}

/** the rows the store must hold for these events: per span the last end (or the first start), per model.end with usage one row */
export function expectedRows(ev: readonly Ev[]): { spans: Map<string, Ev>; usage: Map<string, Ev> } {
  const spans = new Map<string, Ev>();
  for (const e of ev) if (!spans.has(e.spanId) || !e.type.endsWith('.start')) spans.set(e.spanId, e);
  const usage = new Map<string, Ev>();
  for (const e of ev) if (e.type === 'model.end' && e['usage'] && !usage.has(e.spanId)) usage.set(e.spanId, e);
  return { spans, usage };
}

/** stage 5.2 (phase-5 plan §6.3): every 2xx ack carries `budget`; checks its shape and returns the ack without it, so
 *  pre-5.2 whole-body assertions keep their meaning */
export function ack(body: Record<string, unknown>): Record<string, unknown> {
  const { budget, ...rest } = body as { budget?: Record<string, unknown> };
  if (typeof budget !== 'object' || budget === null || !['none', 'ok', 'soft', 'hard'].includes(String(budget['state'])) || typeof budget['spentUsd'] !== 'number') {
    throw new Error(`the ack has no valid budget block: ${JSON.stringify(budget)}`);
  }
  return rest;
}
