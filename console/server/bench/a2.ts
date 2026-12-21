/** A2 bench (phase-3 plan §13, P22, P25): a year of data, the real server as a child process, every read of §9.5
 *  measured with a member session, the ingest leg and the live leg.
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/a2.ts --seed full|small [--requests 200] [--concurrency 4] [--content 60]
 *        [--ingest-batches 200] [--streams 200] [--live-batches 100] [--database-url <seeded scratch db>] [--keep] [--out <dir>]
 *        [--slack 1]
 *    (also `steward-console bench a2 …`)
 *
 *  Creates a scratch database (`steward_a2_<random>`) with a role that may CREATE DATABASE, migrates it, seeds it with
 *  `bench/seed.sql` (SQL straight into the real schema, P22) plus one member user with a random Argon2id password kept
 *  in memory, and `ANALYZE`s it. Then starts `bin/steward-console.ts serve` with the explicit environment of
 *  `a2-child-env.ts` (jobs off, no backup directory, logins on with a matching public URL on a fixed free port of
 *  127.0.0.1; never `process.env`), signs in through `POST /api/auth/login`, and measures:
 *  - every read route, `requests` times at `concurrency` with parameters drawn from the seed (random project, runs pages
 *    up to depth 40, random runs for traces incl. the largest trace, all three usage ranges, session pages and details);
 *  - ingest: 200-event batches of real events (`runLoop` + `MockProvider`), `concurrency` exporters with a key each,
 *    each paced under the per-key bucket;
 *  - live: `streams` open streams with the member cookie, then `liveBatches` batches at 10/s; latency from the batch's
 *    ack (the publish happens before the ack is written) to each stream receiving its run id;
 *  - the child's RSS every second (`ps -o rss=`).
 *  Writes `a2.json` and `a2.md` to `--out` (default a temp directory). The scratch database is dropped unless `--keep`
 *  or `--database-url`. */

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request, Agent, type IncomingMessage } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Client, type Pool } from 'pg';
import { createTelemetry, memorySink, MockProvider, runLoop, type LoopTool, type StewardEvent } from '@mainactordev/steward';
import { hashPassword } from '../src/accounts/passwords.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { assertBenchProjects, assertChildEnv, childEnv, freePort } from './a2-child-env.ts';
import { contentMarkdown, contentTargets, runContentLeg, type ContentLegResult } from './a2-content.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SERVER = fileURLToPath(new URL('..', import.meta.url));
export const MEMBER_EMAIL = 'bench-member@bench.invalid';

export const SEEDS = { full: { projects: 10, runs: 3650, days: 365 }, small: { projects: 1, runs: 300, days: 30 } } as const;
export type SeedSize = keyof typeof SEEDS;

/** `bench/seed.sql` with its parameters filled in; the content part (stage 4.2) only with `contentItems` */
export function seedSql(size: SeedSize, contentItems?: number): string {
  const s = SEEDS[size];
  const all = readFileSync(join(HERE, 'seed.sql'), 'utf8').replaceAll('{{PROJECTS}}', String(s.projects)).replaceAll('{{RUNS}}', String(s.runs)).replaceAll('{{DAYS}}', String(s.days));
  const [head, rest] = all.split('-- content:begin');
  return contentItems === undefined ? head! : `${head}-- content:begin${rest!.replaceAll('{{CONTENT_ITEMS}}', String(contentItems))}`;
}

/** seeds a migrated database, adds the member user, ANALYZE; returns the member's password (memory only). Its own
 *  connection: the Console pool's statement timeout would cancel the full seed. */
export async function seedDatabase(databaseUrl: string, size: SeedSize, contentItems?: number): Promise<string> {
  const c = new Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    await c.query(seedSql(size, contentItems));
    await c.query('ANALYZE');
  } finally { await c.end(); }
  const pool = createPool(databaseUrl, { max: 1 });
  try { return await addMember(pool); } finally { await pool.end(); }
}

async function addMember(pool: Pool): Promise<string> {
  const password = randomBytes(18).toString('base64url');
  await pool.query(`INSERT INTO users (email, name, role, password_hash) VALUES ($1, 'Bench member', 'member', $2)`, [MEMBER_EMAIL, await hashPassword(password)]);
  return password;
}

export interface A2Options {
  adminUrl: string;
  seed: SeedSize;
  /** an already seeded scratch database: skip create, migrate is still run, the member password is reset */
  databaseUrl?: string;
  requests?: number;
  concurrency?: number;
  ingestBatches?: number;
  streams?: number;
  liveBatches?: number;
  keep?: boolean;
  out?: string;
  /** multiplies every latency target (default 1); the nightly CI run on a shared runner uses 2, so only a miss by more
   *  than 2× fails it (phase-3 plan §12.2-5). Errors, missing and dropped streams stay at 0 whatever the slack. */
  slack?: number;
  /** stage 4.2 (§14): the content leg, with this many seeded items per run (the plan: 60) */
  contentItems?: number;
  /** the parent environment; only `PASSED_THROUGH` variables reach the child */
  parentEnv?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

export interface Stats { n: number; errors: number; p50: number; p95: number; p99: number; max: number }
export interface A2Result {
  childEnv: NodeJS.ProcessEnv;
  authCheck: { withCookie: number; withoutCookie: number };
  routes: Record<string, Stats>;
  ingest: Stats & { events: number };
  live: { streams: number; opened: number; batches: number; p50: number; p95: number; max: number; missing: number; dropped: number };
  content?: ContentLegResult;
  rss: { maxKb: number; endKb: number };
  jobRuns: number;
  meta: Record<string, unknown>;
  targets: { name: string; target: string; value: string; met: boolean }[];
}

/** The A2 targets (§13): runs page p95 ≤ 300 ms, trace p95 ≤ 500 ms, every other read p95 ≤ 300 ms, ingest ack
 *  p99 ≤ 500 ms, live publish-to-receive p95 ≤ 1 s with every stream open and none missing or dropped, 0 errors.
 *  `slack` multiplies the latency limits only (the nightly CI run: 2). */
export function a2Targets(r: Pick<A2Result, 'routes' | 'ingest' | 'live'>, slack = 1): A2Result['targets'] {
  if (!(Number.isFinite(slack) && slack >= 1)) throw new RangeError(`slack must be a number >= 1 (got ${slack})`);
  const lim = (ms: number): number => ms * slack;
  const shown = (ms: number): string => (slack === 1 ? `${ms} ms` : `${lim(ms)} ms (${ms} × ${slack})`);
  const readTarget = (route: string): number => (route.endsWith('/trace') ? 500 : 300);
  const { ingest, live } = r;
  return [
    ...Object.entries(r.routes).map(([route, s]) => ({ name: route, target: `p95 ≤ ${shown(readTarget(route))}, 0 errors`, value: `p95 ${s.p95} ms, ${s.errors} errors`, met: s.p95 <= lim(readTarget(route)) && s.errors === 0 })),
    { name: 'ingest ack', target: `p99 ≤ ${shown(500)}, 0 errors`, value: `p99 ${ingest.p99} ms, ${ingest.errors} errors`, met: ingest.p99 <= lim(500) && ingest.errors === 0 },
    { name: `live (${live.streams} streams)`, target: `publish-to-receive p95 ≤ ${shown(1000)}, none missing or dropped`, value: `p95 ${live.p95} ms, ${live.missing} missing, ${live.dropped} dropped, ${live.opened} opened`, met: live.p95 <= lim(1000) && live.missing === 0 && live.dropped === 0 && live.opened === live.streams },
  ];
}

const pct = (xs: number[], p: number): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
const r1 = (x: number): number => Math.round(x * 10) / 10;
const stats = (ms: number[], errors: number): Stats => ({ n: ms.length, errors, p50: r1(pct(ms, 50)), p95: r1(pct(ms, 95)), p99: r1(pct(ms, 99)), max: r1(Math.max(0, ...ms)) });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

async function inParallel(n: number, total: number, work: (i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < total) await work(next++); }));
}

/** real Steward events: runs of `hops` hops until `n` events */
async function genEvents(n: number, projectId: string, hops = 6): Promise<StewardEvent[]> {
  const sink = memorySink();
  const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(200) }) as unknown as LoopTool;
  const tools = [tool('search_files'), tool('read_file')];
  for (let r = 0; sink.events.length < n; r++) {
    const script = [
      ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
        toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
        usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
      { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
    ];
    await runLoop('s', 'u', {
      provider: new MockProvider(script as never), tools, budget: { maxHops: hops + 2 },
      telemetry: createTelemetry({ projectId, observers: [sink.observe], prices: r % 5 === 4 ? {} : { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } } } as never),
      trace: { sessionId: `bench_${r % 7}`, agent: { id: 'bench-writer' } },
    } as never);
  }
  return sink.events.slice(0, n);
}

/** a minimal SSE reader over node:http (no EventSource, as the web client) */
interface Stream { res: IncomingMessage | null; status: number; ended: boolean; onEvent: (event: string, data: any, at: number) => void; close(): void }
function openStream(agent: Agent, port: number, cookie: string, onEvent: Stream['onEvent']): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const s: Stream = { res: null, status: 0, ended: false, onEvent, close: () => req.destroy() };
    const req = request({ host: '127.0.0.1', port, path: '/api/live', agent, headers: { accept: 'text/event-stream', cookie } }, (res) => {
      s.res = res; s.status = res.statusCode ?? 0;
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        const at = performance.now();
        buf += c;
        let k: number;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, k); buf = buf.slice(k + 2);
          if (block.startsWith(':')) continue;
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev) s.onEvent(ev, data ? JSON.parse(data) : null, at);
        }
      });
      res.on('close', () => { s.ended = true; });
      resolve(s);
    });
    req.on('error', (e) => { s.ended = true; if (!s.res) reject(e); });
    req.end();
  });
}

function rssKb(pid: number): number {
  try { return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) || 0; } catch { return 0; }
}

export async function runA2(o: A2Options): Promise<A2Result> {
  const log = o.log ?? ((l: string) => { process.stderr.write(`${l}\n`); });
  const REQ = o.requests ?? 200;
  const CONC = o.concurrency ?? 4;
  const INGEST = o.ingestBatches ?? 200;
  const STREAMS = o.streams ?? 200;
  const LIVE = o.liveBatches ?? 100;
  const own = o.databaseUrl === undefined;
  const name = `steward_a2_${randomBytes(4).toString('hex')}`;
  const url = o.databaseUrl ?? (() => { const u = new URL(o.adminUrl); u.pathname = `/${name}`; return u.toString(); })();
  const root = new Client({ connectionString: o.adminUrl });
  await root.connect();
  if (own) await root.query(`CREATE DATABASE ${name}`);
  // the bench's own reads (parameter sampling over a year of spans) may take longer than the Console's 10 s limit
  const pool = createPool(url, { max: 4, statementTimeoutMs: 600_000 });
  let child: ChildProcess | null = null;
  try {
    await migrate(pool);
    const before = (await pool.query<{ id: string }>('SELECT id FROM projects')).rows.map((r) => r.id);
    assertBenchProjects(before);
    let password: string;
    if (before.length === 0) {
      const t0 = performance.now();
      password = await seedDatabase(url, o.seed, o.contentItems);
      log(`seeded (${o.seed}) in ${Math.round(performance.now() - t0)} ms`);
    } else {
      password = randomBytes(18).toString('base64url');
      await pool.query(`UPDATE users SET password_hash = $2 WHERE email = $1`, [MEMBER_EMAIL, await hashPassword(password)]);
    }
    const projects = (await pool.query<{ id: string }>('SELECT id FROM projects ORDER BY id')).rows.map((r) => r.id);
    assertBenchProjects(projects);
    const counts = (await pool.query(`SELECT (SELECT count(*) FROM spans)::int AS spans, (SELECT count(*) FROM usage)::int AS usage,
      (SELECT count(*) FROM spans WHERE kind = 'run')::int AS runs, pg_database_size(current_database())::int8 AS db_bytes`)).rows[0];
    // ingest keys: one per exporter + one for the live leg, on the first project
    const keys = Array.from({ length: CONC + 1 }, () => generateKey());
    for (const g of keys) await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', 'ingest', 'bench')`, [g.keyId, projects[0], secretHash(g.secret)]);

    // the child
    const port = await freePort();
    const env = childEnv({ databaseUrl: url, port }, o.parentEnv ?? process.env);
    assertChildEnv(env);
    child = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let childOut = '';
    child.stdout!.on('data', (b: Buffer) => { childOut += b.toString(); });
    child.stderr!.on('data', (b: Buffer) => { childOut += b.toString(); });
    const base = `http://127.0.0.1:${port}`;
    for (let k = 0; ; k++) {
      try { if ((await fetch(`${base}/readyz`)).status === 200) break; } catch { /* not yet */ }
      if (k > 600 || child.exitCode !== null) throw new Error(`the child did not become ready:\n${childOut.slice(-2000)}`);
      await sleep(100);
    }
    const rss: number[] = [];
    const sampler = setInterval(() => { if (child?.pid) rss.push(rssKb(child.pid)); }, 1000);
    sampler.unref();

    // sign in as the member (CSRF: Origin = the child's public URL)
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email: MEMBER_EMAIL, password }) });
    if (login.status !== 200) throw new Error(`member login → ${login.status} ${await login.text()}`);
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const get = (path: string): Promise<Response> => fetch(`${base}${path}`, { headers: { cookie } });
    const authCheck = { withCookie: (await get('/api/projects')).status, withoutCookie: (await fetch(`${base}/api/projects`)).status };

    // parameters drawn from the seed
    const runIds = new Map<string, string[]>();
    const sessionIds = new Map<string, string[]>();
    for (const p of projects) {
      runIds.set(p, (await pool.query(`SELECT span_id FROM spans WHERE project_id = $1 AND kind = 'run' ORDER BY random() LIMIT 100`, [p])).rows.map((r) => r.span_id));
      sessionIds.set(p, (await pool.query(`SELECT DISTINCT session_id FROM spans TABLESAMPLE SYSTEM (10) WHERE project_id = $1 AND kind = 'run' AND session_id IS NOT NULL LIMIT 100`, [p])).rows.map((r) => r.session_id));
      if (sessionIds.get(p)!.length === 0) sessionIds.set(p, (await pool.query(`SELECT DISTINCT session_id FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NOT NULL LIMIT 100`, [p])).rows.map((r) => r.session_id));
    }
    const largest = (await pool.query(`SELECT t.project_id, (SELECT r.span_id FROM spans r WHERE r.project_id = t.project_id AND r.trace_id = t.trace_id AND r.kind = 'run' ORDER BY r.started_at LIMIT 1) AS run_id, t.n
      FROM (SELECT project_id, trace_id, count(*) AS n FROM spans GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 1) t`)).rows[0] as { project_id: string; run_id: string; n: string };
    // runs cursors up to depth 40 and sessions cursors up to depth 10, walked once (not measured)
    const runCursors = new Map<string, (string | null)[]>();
    const sessCursors = new Map<string, (string | null)[]>();
    for (const p of projects) {
      const rc: (string | null)[] = [null];
      while (rc.length <= 40) { const j = (await (await get(`/api/projects/${p}/runs${rc.at(-1) ? `?cursor=${rc.at(-1)}` : ''}`)).json()) as { next: string | null }; if (!j.next) break; rc.push(j.next); }
      runCursors.set(p, rc);
      const sc: (string | null)[] = [null];
      while (sc.length <= 10) { const j = (await (await get(`/api/projects/${p}/sessions${sc.at(-1) ? `?cursor=${sc.at(-1)}` : ''}`)).json()) as { next: string | null }; if (!j.next) break; sc.push(j.next); }
      sessCursors.set(p, sc);
    }
    const q = (c: string | null): string => (c ? `?cursor=${c}` : '');
    const ranges = ['7d', '30d', '90d'];
    const ROUTES: Record<string, (i: number) => string> = {
      'GET /api/projects/:id/runs': () => { const p = pick(projects); return `/api/projects/${p}/runs${q(pick(runCursors.get(p)!))}`; },
      'GET /api/projects/:id/runs/:runId/trace': (i) => (i % 10 === 0 ? `/api/projects/${largest.project_id}/runs/${largest.run_id}/trace` : (() => { const p = pick(projects); return `/api/projects/${p}/runs/${pick(runIds.get(p)!)}/trace`; })()),
      'GET /api/projects/:id/sessions': () => { const p = pick(projects); return `/api/projects/${p}/sessions${q(pick(sessCursors.get(p)!))}`; },
      'GET /api/projects/:id/sessions/:sessionId': () => { const p = pick(projects); return `/api/projects/${p}/sessions/${encodeURIComponent(pick(sessionIds.get(p)!))}`; },
      'GET /api/projects/:id/errors': () => `/api/projects/${pick(projects)}/errors`,
      'GET /api/projects/:id/usage': (i) => `/api/projects/${pick(projects)}/usage?range=${ranges[i % 3]}`,
      'GET /api/projects/:id/agents': () => `/api/projects/${pick(projects)}/agents`,
      'GET /api/system': () => '/api/system',
      'GET /api/projects': () => '/api/projects',
      'GET /api/projects/:id/keys': () => `/api/projects/${pick(projects)}/keys`,
      'GET /api/projects/:id/delete-preview': () => `/api/projects/${pick(projects)}/delete-preview`,
    };
    const routes: Record<string, Stats> = {};
    for (const [route, path] of Object.entries(ROUTES)) {
      const ms: number[] = []; let errors = 0;
      await inParallel(CONC, REQ, async (i) => {
        const t0 = performance.now();
        const r = await get(path(i));
        await r.arrayBuffer();
        ms.push(performance.now() - t0);
        if (r.status !== 200) errors++;
      });
      routes[route] = stats(ms, errors);
      log(`${route}: p95 ${routes[route].p95} ms, errors ${errors}`);
    }

    // ingest: CONC exporters, one key each, each at most 10 batches/s (the bucket admits 20/s per key)
    const evs = await genEvents(INGEST * 200, projects[0]!);
    const acks: number[] = []; let ingestErrors = 0;
    await inParallel(CONC, INGEST, async (b) => {
      const k = keys[b % CONC]!;
      const body = JSON.stringify({ events: evs.slice(b * 200, b * 200 + 200), exporter: { dropped: 0, rejected: 0, sdkVersion: 'bench', instanceId: `bench${b % CONC}` } });
      const t0 = performance.now();
      const r = await fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k.key}` }, body });
      const j = (await r.json()) as { rejected?: unknown[] };
      const ms = performance.now() - t0;
      acks.push(ms);
      if (r.status !== 200 || (j.rejected?.length ?? 1) !== 0) ingestErrors++;
      if (ms < 100) await sleep(100 - ms);
    });
    const ingest = { ...stats(acks, ingestErrors), events: evs.length };
    log(`ingest: ack p99 ${ingest.p99} ms, errors ${ingestErrors}`);

    // live: STREAMS streams, LIVE batches at 10/s on the live key, one new run per batch
    const agent = new Agent({ keepAlive: true, maxSockets: Infinity });
    const ackAt = new Map<string, number>();
    const seen: Map<string, number>[] = [];
    const lat: number[] = [];
    const streams: Stream[] = [];
    for (let k = 0; k < STREAMS; k++) {
      const got = new Map<string, number>();
      seen.push(got);
      streams.push(await openStream(agent, port, cookie, (event, data, at) => {
        if (event !== 'runs') return;
        for (const ids of Object.values(data.projects as Record<string, string[] | null>)) for (const id of ids ?? []) got.set(id, at);
      }));
    }
    const opened = streams.filter((s) => s.status === 200).length;
    await sleep(1100);
    const liveEvents = await genEvents(LIVE * 40, projects[0]!, 3);
    const byRun = new Map<string, StewardEvent[]>();
    for (const e of liveEvents) { const l = byRun.get(e.runId) ?? []; l.push(e); byRun.set(e.runId, l); }
    const liveRuns = [...byRun.keys()].slice(0, LIVE);
    const liveKey = keys[CONC]!;
    for (const runId of liveRuns) {
      const t0 = performance.now();
      const r = await fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${liveKey.key}` }, body: JSON.stringify({ events: byRun.get(runId) }) });
      await r.arrayBuffer();
      ackAt.set(runId, performance.now());
      const wait = 100 - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
    }
    await sleep(2000);
    let missing = 0;
    for (const got of seen.slice(0, opened)) {
      for (const id of liveRuns) {
        const at = got.get(id);
        if (at === undefined) { missing++; continue; }
        lat.push(Math.max(0, at - ackAt.get(id)!));
      }
    }
    const dropped = streams.filter((s) => s.status === 200 && s.ended).length;
    for (const s of streams) s.close();
    agent.destroy();
    const live = { streams: STREAMS, opened, batches: liveRuns.length, p50: r1(pct(lat, 50)), p95: r1(pct(lat, 95)), max: r1(Math.max(0, ...lat)), missing, dropped };
    log(`live: p95 ${live.p95} ms over ${opened} streams, missing ${missing}, dropped ${dropped}`);

    const content = o.contentItems !== undefined ? await runContentLeg({ pool, base, cookie, projects, keys: keys.slice(0, CONC), requests: REQ, concurrency: CONC, batches: INGEST, log }) : undefined;

    const jobRuns = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM job_runs')).rows[0]!.n;
    clearInterval(sampler);
    if (child.pid) rss.push(rssKb(child.pid));
    const meta = {
      seed: o.seed, counts, node: process.version, cpu: cpus()[0]?.model ?? 'unknown', cpus: cpus().length,
      postgres: (await pool.query('SHOW server_version')).rows[0].server_version, sharedBuffers: (await pool.query('SHOW shared_buffers')).rows[0].shared_buffers,
      largestTrace: { spans: Number(largest.n) }, requestsPerRoute: REQ, concurrency: CONC, at: new Date().toISOString(),
    };
    const targets = [...a2Targets({ routes, ingest, live }, o.slack ?? 1), ...(content ? contentTargets(content, o.slack ?? 1) : [])];
    const result: A2Result = { childEnv: env, authCheck, routes, ingest, live, ...(content ? { content } : {}), rss: { maxKb: Math.max(0, ...rss), endKb: rss.at(-1) ?? 0 }, jobRuns, meta, targets };
    const out = o.out ?? mkdtempSync(join(tmpdir(), 'steward-a2-'));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'a2.json'), `${JSON.stringify({ ...result, childEnv: { ...env, DATABASE_URL: '(scratch database)' } }, null, 2)}\n`);
    writeFileSync(join(out, 'a2.md'), markdown(result));
    log(`wrote ${join(out, 'a2.json')} and a2.md`);
    return result;
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise((r) => child!.once('exit', r));
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(10_000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    await pool.end();
    if (own && !o.keep) await root.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    else if (own) log(`kept the scratch database: ${url.replace(/\/\/[^@]*@/, '//…@')}`);
    await root.end();
  }
}

export function markdown(r: A2Result): string {
  const m = r.meta as Record<string, any>;
  const lines = [
    `# A2 bench (${m['seed']} seed)`, '',
    `${m['counts'].spans} spans, ${m['counts'].usage} usage rows, ${m['counts'].runs} run spans; largest trace ${m['largestTrace'].spans} spans; database ${Math.round(Number(m['counts'].db_bytes) / 1e6)} MB.`,
    `PostgreSQL ${m['postgres']} (shared_buffers ${m['sharedBuffers']}), Node ${m['node']}, ${m['cpu']} × ${m['cpus']}; ${m['requestsPerRoute']} requests per route at concurrency ${m['concurrency']}, member session.`, '',
    '| route | n | p50 ms | p95 ms | p99 ms | max ms | errors |', '|---|---|---|---|---|---|---|',
    ...Object.entries(r.routes).map(([k, s]) => `| \`${k}\` | ${s.n} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max} | ${s.errors} |`),
    `| ingest ack (200-event batches) | ${r.ingest.n} | ${r.ingest.p50} | ${r.ingest.p95} | ${r.ingest.p99} | ${r.ingest.max} | ${r.ingest.errors} |`, '',
    `Live: ${r.live.opened}/${r.live.streams} streams, ${r.live.batches} batches at 10/s; ack-to-receive p50 ${r.live.p50} ms, p95 ${r.live.p95} ms, max ${r.live.max} ms; ${r.live.missing} missing, ${r.live.dropped} dropped.`,
    ...(r.content ? contentMarkdown(r.content) : []),
    `Console RSS: max ${Math.round(r.rss.maxKb / 1024)} MB, end ${Math.round(r.rss.endKb / 1024)} MB. job_runs rows written by the child: ${r.jobRuns}.`, '',
    '| target | value | met |', '|---|---|---|',
    ...r.targets.map((t) => `| ${t.name}: ${t.target} | ${t.value} | ${t.met ? 'yes' : 'NO'} |`), '',
  ];
  return `${lines.join('\n')}\n`;
}

/** the command line (also `steward-console bench a2 …`); returns the exit code */
export async function a2Main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { values } = parseArgs({ args: argv, options: {
    seed: { type: 'string', default: 'small' }, requests: { type: 'string' }, concurrency: { type: 'string' }, 'ingest-batches': { type: 'string' },
    streams: { type: 'string' }, 'live-batches': { type: 'string' }, 'database-url': { type: 'string' }, keep: { type: 'boolean' }, out: { type: 'string' },
    slack: { type: 'string' }, content: { type: 'string' },
  } });
  const adminUrl = env['STEWARD_BENCH_PG'] ?? env['STEWARD_TEST_PG'];
  if (!adminUrl) { process.stderr.write('set STEWARD_TEST_PG (or STEWARD_BENCH_PG) to a postgres:// URL of a role that may CREATE DATABASE\n'); return 2; }
  if (values.seed !== 'small' && values.seed !== 'full') { process.stderr.write('--seed is small or full\n'); return 2; }
  const n = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v));
  const slack = n(values.slack);
  if (slack !== undefined && !(Number.isFinite(slack) && slack >= 1)) { process.stderr.write('--slack is a number >= 1\n'); return 2; }
  const opts: A2Options = { adminUrl, seed: values.seed, parentEnv: env };
  for (const [k, v] of [['requests', n(values.requests)], ['concurrency', n(values.concurrency)], ['ingestBatches', n(values['ingest-batches'])], ['streams', n(values.streams)], ['liveBatches', n(values['live-batches'])]] as const) {
    if (v !== undefined) (opts as unknown as Record<string, number>)[k] = v;
  }
  if (values['database-url']) opts.databaseUrl = values['database-url'];
  if (values.keep) opts.keep = true;
  if (values.out) opts.out = values.out;
  if (slack !== undefined) opts.slack = slack;
  if (values.content !== undefined) opts.contentItems = Number(values.content);
  const r = await runA2(opts);
  process.stdout.write(markdown(r));
  return r.targets.every((t) => t.met) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await a2Main(process.argv.slice(2));
