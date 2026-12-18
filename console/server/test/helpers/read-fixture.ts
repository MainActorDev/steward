/** The shared read fixture (phase-3 plan §9.9): real events — the SDK's own contract fixtures
 *  (`contracts/events/v1/*.jsonl`, written by `runLoop` + `MockProvider`) — re-stamped onto the test clock with fresh ids
 *  per instance and posted through `/v1/events`, so every read is tested against rows the real writer made.
 *  30 top-level runs over 40 days: 2 open and recent (one from an app whose clock is 30 h behind), 2 open and old (one
 *  received 30 h ago, one 3 days ago), one parent with two spawned children, one workflow with two stages and a resume,
 *  sessions of 1–4 runs plus runs without one, priced and unpriced models, tool errors, an abort and two denials, two
 *  agents. `expected()` folds the posted events into the values the reads must return, with code independent of
 *  `src/read/`. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { postEvents, seedKey, noLimit, type Ev } from './ingest.ts';
import { SESSION_COOKIE } from '../../src/accounts/sessions.ts';
import { login, makeApp, seedUser, type TestApp } from './app.ts';
import type { TestDb } from './pg.ts';

const CONTRACTS = fileURLToPath(new URL('../../../../contracts/events/v1/', import.meta.url));
export type Scenario = 'tree' | 'spawn' | 'workflow-pause-resume' | 'denied' | 'errors' | 'priced-unpriced';

export const scenario = (name: Scenario): Ev[] => readFileSync(`${CONTRACTS}${name}.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Ev);

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

export interface InstanceOptions {
  /** the instance number: ids become unique per instance */
  i: number;
  projectId: string;
  /** app time of the scenario's first event */
  at: number;
  /** maps the scenario's session id (undefined = none) to the posted one */
  session?: (orig: string | undefined) => string | undefined;
  /** the agent id to stamp on every event (null: remove it) */
  agent?: string | null;
  /** model calls become priced at this many USD each, served by `model` */
  price?: number;
  model?: string;
  /** keep only the first `take` events (an open run) */
  take?: number;
}

const hexOf = (i: number, n: number): string => i.toString(16).padStart(n, '0');

/** one copy of a scenario, re-stamped */
export function instance(name: Scenario, o: InstanceOptions): Ev[] {
  const src = scenario(name);
  const t0 = src[0]!.ts;
  const id16 = (x: string): string => `${hexOf(o.i, 8)}${x.slice(8)}`;
  const id32 = (x: string): string => `${hexOf(o.i, 16)}${x.slice(16)}`;
  const out = src.slice(0, o.take ?? src.length).map((e) => {
    const c: Ev = { ...e, projectId: o.projectId, ts: o.at + (e.ts - t0), traceId: id32(e.traceId), spanId: id16(e.spanId), runId: id16(e.runId) };
    if (e.parentSpanId) c.parentSpanId = id16(e.parentSpanId as string);
    if (o.session) {
      const s = o.session(e.sessionId as string | undefined);
      if (s === undefined) delete c.sessionId; else c.sessionId = s;
    }
    if (o.agent === null) delete c.agent;
    else if (o.agent !== undefined) c.agent = { id: o.agent };
    if (c.type === 'model.end' && o.price !== undefined) {
      c.cost = { usd: o.price, priced: true };
      c.served = { model: o.model ?? 'model-a', kind: 'mock', provider: 'mockco' };
    }
    return c;
  });
  return out;
}

/** the 40-day fixture for `projectId`, relative to `now` (ms); received-at overrides for the old open runs */
export function fixtureEvents(projectId: string, now: number): { events: Ev[]; receivedAt: Map<string, number> } {
  const ev: Ev[] = [];
  const receivedAt = new Map<string, number>();
  let i = 1;
  const add = (name: Scenario, o: Omit<InstanceOptions, 'i' | 'projectId'>): Ev[] => { const x = instance(name, { ...o, i: i++, projectId }); ev.push(...x); return x; };
  // 15 finished single runs over 40 days: sessions of 4, 2, 1 and 3 runs, then 5 without a session; two agents, two models
  const sessions = ['sess_A', 'sess_A', 'sess_A', 'sess_A', 'sess_B', 'sess_B', 'sess_C', 'sess_D', 'sess_D', 'sess_D'];
  for (let k = 0; k < 15; k++) {
    const sess = sessions[k];
    add('tree', { at: now - (2 + k * 2.5) * D, session: () => sess, agent: k % 2 ? 'reader' : 'writer', price: 0.001 * (k + 1), model: k % 3 ? 'model-a' : 'model-b' });
  }
  add('priced-unpriced', { at: now - 1 * D, session: () => 'sess_P', agent: 'writer' });          // 2 runs, one unpriced
  add('denied', { at: now - 2 * H, agent: 'reader' });                                               // 2 runs, 2 denials
  add('errors', { at: now - 3 * H, session: () => 'sess_E', agent: 'writer' });                      // 3 runs: provider error, abort, tool errors
  add('spawn', { at: now - 5 * H, session: (s) => (s === 'sess_1' ? 'sess_S' : s === undefined ? undefined : `sess_S_${s}`), agent: 'writer' }); // 1 top-level + 2 children
  add('workflow-pause-resume', { at: now - 6 * H, session: () => 'sess_W' });                        // 3 stage runs (top-level: workflow parent)
  // open runs: run.start + model.start only
  add('tree', { at: now - 10 * MIN, session: () => 'sess_O', agent: 'writer', take: 2 });              // running
  add('tree', { at: now - 30 * H, session: () => undefined, agent: 'reader', take: 2 });               // running: app clock 30 h behind, received now
  const a30 = add('tree', { at: now - 30 * H - 5 * MIN, session: () => undefined, agent: 'writer', take: 2 }); // abandoned inside the errors window
  receivedAt.set(a30[0]!.spanId, now - 30 * H);
  const a3d = add('tree', { at: now - 3 * D, session: () => undefined, agent: 'writer', take: 2 });   // abandoned 3 days ago
  receivedAt.set(a3d[0]!.spanId, now - 3 * D);
  return { events: ev, receivedAt };
}

export interface ReadFixture extends TestApp {
  projectId: string;
  now: Date;
  cookie: string;
  key: string;
  events: Ev[];
  receivedAt: Map<string, number>;
  get(url: string): Promise<{ statusCode: number; json: () => any; body: string; headers: Record<string, unknown> }>;
}

/** an app on `db` with a fixed clock, a member session and the fixture posted to `projectId` */
export async function readFixture(db: TestDb, projectId = 'rf', events?: { events: Ev[]; receivedAt: Map<string, number> }): Promise<ReadFixture> {
  const nowMs = Math.floor(Date.now() / 1000) * 1000;
  const now = new Date(nowMs);
  const t = await makeApp(db, {}, { now: () => now, ingestBucket: noLimit() });
  const { key } = await seedKey(t.pool, projectId);
  const fx = events ?? fixtureEvents(projectId, nowMs);
  await post(t, key, fx.events);
  await stampReceived(t.pool, projectId, fx.receivedAt);
  await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
  const cookie = await login(t.app, 'member@example.com');
  const get: ReadFixture['get'] = (url) => t.app.inject({ method: 'GET', url, headers: { host: 'localhost:7430', cookie: `${SESSION_COOKIE}=${cookie}` } }) as never;
  return { ...t, projectId, now, cookie, key, events: fx.events, receivedAt: fx.receivedAt, get };
}

export async function post(t: TestApp, key: string, events: Ev[]): Promise<void> {
  for (let k = 0; k < events.length; k += 200) {
    const r = await postEvents(t.app, key, events.slice(k, k + 200));
    if (r.statusCode !== 200 || r.json().rejected.length) throw new Error(`post → ${r.statusCode} ${r.body}`);
  }
}

export async function stampReceived(pool: Pool, projectId: string, receivedAt: Map<string, number>): Promise<void> {
  for (const [spanId, at] of receivedAt) {
    // every span of that run shares its received time (the run was sent then)
    const run = (await pool.query(`SELECT run_id FROM spans WHERE project_id = $1 AND span_id = $2`, [projectId, spanId])).rows[0]!.run_id;
    await pool.query(`UPDATE spans SET received_at = $3 WHERE project_id = $1 AND run_id = $2`, [projectId, run, new Date(at)]);
    await pool.query(`UPDATE usage SET received_at = $3 WHERE project_id = $1 AND run_id = $2`, [projectId, run, new Date(at)]);
  }
}

// ---- the independent fold ------------------------------------------------------------------------------------------

export interface XSpan {
  spanId: string; parentSpanId: string | null; runId: string; traceId: string; kind: string; name: string; status: string; errorCode: string | null;
  sessionId: string | null; agentId: string | null; startedAt: number; endedAt: number | null; receivedAt: number;
  tool: string | null; model: string | null;
}
export interface XUsage { spanId: string; runId: string; sessionId: string | null; agentId: string | null; model: string; provider: string | null; tokens: number; input: number; cacheRead: number; cacheWrite: number; output: number; costUsd: number | null; ts: number }
export interface XRun extends XSpan { derived: string; topLevel: boolean; parentRunId: string | null }
export interface XNumbers { modelCalls: number; toolCalls: number; tokens: number; costUsd: number | null; unpricedCalls: number }

export interface Expected {
  spans: Map<string, XSpan>;
  usage: XUsage[];
  runs: XRun[];
  /** run id → subtree numbers */
  subtree(runId: string): XNumbers;
  own(runId: string): XNumbers;
  subtreeIds(runId: string): string[];
}

const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;

/** what the store holds for these events (last end else first start per span) and what every read derives from it */
export function expected(events: readonly Ev[], now: number, receivedAt: Map<string, number> = new Map()): Expected {
  const pick = new Map<string, Ev>();
  for (const e of events) if (!pick.has(e.spanId) || !e.type.endsWith('.start')) pick.set(e.spanId, e);
  const runReceived = new Map<string, number>();
  for (const [spanId, at] of receivedAt) runReceived.set(pick.get(spanId)!.runId, at);
  const spans = new Map<string, XSpan>();
  for (const e of pick.values()) {
    const end = !e.type.endsWith('.start');
    spans.set(e.spanId, {
      spanId: e.spanId, parentSpanId: (e.parentSpanId as string | undefined) ?? null, runId: e.runId, traceId: e.traceId, kind: e.type.split('.')[0]!, name: e.name,
      status: end ? (e.status as string) : 'open', errorCode: end ? ((e.errorCode as string | undefined) ?? null) : null,
      sessionId: (e.sessionId as string | undefined) ?? null, agentId: (e.agent as { id: string } | undefined)?.id ?? null,
      startedAt: end ? e.ts - ((e.ms as number | undefined) ?? 0) : e.ts, endedAt: end ? e.ts : null, receivedAt: runReceived.get(e.runId) ?? now,
      tool: (e['tool'] as string | undefined) ?? null, model: (e.served as { model?: string } | undefined)?.model ?? (e.requestedModel as string | undefined) ?? null,
    });
  }
  const usage: XUsage[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (e.type !== 'model.end' || !e.usage || seen.has(e.spanId)) continue;
    seen.add(e.spanId);
    const u = e.usage as { input: number; cacheRead: number; cacheWrite: number; output: number };
    const cost = e.cost as { usd: number | null; priced: boolean } | undefined;
    const served = e.served as { model?: string; provider?: string; kind?: string } | undefined;
    usage.push({ spanId: e.spanId, runId: e.runId, sessionId: (e.sessionId as string | undefined) ?? null, agentId: (e.agent as { id: string } | undefined)?.id ?? null,
      model: served?.model ?? (e.requestedModel as string), provider: served?.provider ?? served?.kind ?? null, input: u.input, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, output: u.output,
      tokens: u.input + u.cacheRead + u.cacheWrite + u.output, costUsd: cost?.priced ? cost.usd : null, ts: e.ts });
  }
  const parentKind = (s: XSpan): string | null => (s.parentSpanId === null ? null : spans.get(s.parentSpanId)?.kind ?? null);
  const runs: XRun[] = [...spans.values()].filter((s) => s.kind === 'run').map((s) => {
    const pk = parentKind(s);
    const topLevel = pk !== 'run' && pk !== 'tool';
    const derived = s.status !== 'open' ? s.status : now - s.receivedAt <= 24 * H ? 'running' : 'abandoned';
    return { ...s, derived, topLevel, parentRunId: topLevel ? null : spans.get(s.parentSpanId!)!.runId };
  });
  const children = (id: string): string[] => runs.filter((r) => r.parentRunId === id).map((r) => r.spanId);
  const subtreeIds = (id: string): string[] => [id, ...children(id).flatMap(subtreeIds)];
  const own = (id: string): XNumbers => {
    const ss = [...spans.values()].filter((s) => s.runId === id);
    const us = usage.filter((u) => u.runId === id);
    const priced = us.filter((u) => u.costUsd !== null);
    return { modelCalls: ss.filter((s) => s.kind === 'model').length, toolCalls: ss.filter((s) => s.kind === 'tool').length, tokens: us.reduce((a, u) => a + u.tokens, 0),
      costUsd: priced.length ? r6(priced.reduce((a, u) => a + u.costUsd!, 0)) : null, unpricedCalls: us.length - priced.length };
  };
  const subtree = (id: string): XNumbers => subtreeIds(id).map(own).reduce((a, b) => ({
    modelCalls: a.modelCalls + b.modelCalls, toolCalls: a.toolCalls + b.toolCalls, tokens: a.tokens + b.tokens,
    costUsd: a.costUsd === null ? b.costUsd : b.costUsd === null ? a.costUsd : r6(a.costUsd + b.costUsd), unpricedCalls: a.unpricedCalls + b.unpricedCalls,
  }));
  return { spans, usage, runs, subtree, own, subtreeIds };
}

export const iso = (ms: number): string => new Date(ms).toISOString();
