// Prototype (a model of the seam, not the seam): the Console's POST /v1/events write path on a real
// PostgreSQL 17, fed with real Steward events (runLoop + MockProvider, schema v1).
// Planned contract under test (plan Stage 1.4): validate every item first (Zod, size, projectId = the key's
// project), then write the valid ones in ONE transaction with one multi-row statement per kind built from
// arrays (unnest), de-duplicated in memory and sorted by span_id; rows keyed (project_id, span_id); the
// project id always comes from the key. Also the migrator: one pg_advisory_xact_lock held for the run.
//
// Run from the steward worktree root: node --import tsx <this file> <port> [mutation]
// Mutations: no-dedupe | span-key-only | project-from-event | start-upsert | no-validate | no-sort | migrate-no-lock
import { createRequire } from 'node:module';
const STEWARD = process.env.STEWARD_REPO ?? process.cwd();
const require = createRequire(STEWARD + '/package.json');
const pg = require('pg');
const { z } = require('zod');
const { runLoop } = await import(STEWARD + '/src/loop.ts');
const { MockProvider } = await import(STEWARD + '/src/provider/mock.ts');
const { createTelemetry } = await import(STEWARD + '/src/telemetry/hooks.ts');
const { memorySink } = await import(STEWARD + '/src/telemetry/sinks/sqlite.ts');

const PORT = Number(process.argv[2]);
const MUT = process.argv[3] ?? 'none';
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const conn = (database: string) => ({ host: '127.0.0.1', port: PORT, user: 'postgres', database });
const admin = new pg.Client(conn('postgres'));
await admin.connect();

// ---------------------------------------------------------------- schema (planned migrations 0001/0002, telemetry part)
const SPAN_PK = MUT === 'span-key-only' ? 'PRIMARY KEY (span_id)' : 'PRIMARY KEY (project_id, span_id)';
const CONFLICT = MUT === 'span-key-only' ? '(span_id)' : '(project_id, span_id)';
const MIGRATIONS = [
  { id: 1, name: 'projects', sql: `
    CREATE TABLE projects(id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'), name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE project_keys(id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      secret_sha256 bytea NOT NULL, label text NOT NULL, scope text NOT NULL CHECK (scope IN ('ingest')),
      created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz,
      rejected_items bigint NOT NULL DEFAULT 0);` },
  { id: 2, name: 'telemetry', sql: `
    CREATE TABLE spans(project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
      trace_id text NOT NULL, parent_span_id text, run_id text NOT NULL, session_id text, agent_id text, agent_version text,
      kind text NOT NULL, name text NOT NULL, status text NOT NULL, error_code text,
      started_at timestamptz NOT NULL, ended_at timestamptz, received_at timestamptz NOT NULL DEFAULT now(),
      attrs jsonb NOT NULL DEFAULT '{}', ${SPAN_PK});
    CREATE INDEX spans_runs ON spans (project_id, started_at DESC, span_id) WHERE kind = 'run';
    CREATE INDEX spans_trace ON spans (project_id, trace_id);
    CREATE INDEX spans_session ON spans (project_id, session_id);
    CREATE INDEX spans_received ON spans (project_id, received_at);
    CREATE TABLE usage(project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE, span_id text NOT NULL,
      trace_id text NOT NULL, run_id text NOT NULL, session_id text, agent_id text, agent_version text,
      provider text, model_id text, model text NOT NULL,
      input_tokens bigint NOT NULL, cache_read_tokens bigint NOT NULL, cache_write_tokens bigint NOT NULL, output_tokens bigint NOT NULL,
      cost_usd numeric, priced boolean NOT NULL, ts timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
      ${MUT === 'span-key-only' ? 'PRIMARY KEY (span_id)' : 'PRIMARY KEY (project_id, span_id)'},
      CHECK (priced = (cost_usd IS NOT NULL)));
    CREATE INDEX usage_received ON usage (project_id, received_at);
    CREATE INDEX usage_run ON usage (project_id, run_id);
    CREATE TABLE unknown_events(id bigserial PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      key_id text NOT NULL, type text, v integer, raw jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX unknown_events_received ON unknown_events (received_at);` },
];

// ---------------------------------------------------------------- migrator (planned src/db/migrate.ts)
const MIGRATION_LOCK = 0x5354_4557; // 'STEW'
async function migrate(c: any, label: string, pauseMs = 0): Promise<string[]> {
  await c.query('BEGIN');
  try {
    if (MUT !== 'migrate-no-lock') await c.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations(id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await c.query('SELECT id FROM schema_migrations')).rows.map((r: any) => r.id));
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs)); // widen the race window
    const ran: string[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await c.query('SAVEPOINT m'); await c.query(m.sql);
      await c.query('INSERT INTO schema_migrations(id, name) VALUES ($1, $2)', [m.id, m.name]);
      await c.query('RELEASE SAVEPOINT m');
      ran.push(`${label}:${m.id}`);
    }
    await c.query('COMMIT');
    return ran;
  } catch (err) { await c.query('ROLLBACK'); throw err; }
}

async function freshDb(name: string): Promise<any> {
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${name}`);
  const c = new pg.Client(conn(name)); await c.connect();
  await migrate(c, 'boot');
  for (const p of ['pa', 'pb']) {
    await c.query(`INSERT INTO projects(id, name) VALUES ($1, $1)`, [p]);
    await c.query(`INSERT INTO project_keys(id, project_id, secret_sha256, label, scope) VALUES ($1, $2, '\\x00', 'k', 'ingest')`, [`k_${p}`, p]);
  }
  return c;
}

// ---------------------------------------------------------------- validation (planned src/ingest/schema.ts)
const hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));
const base = {
  v: z.literal(1), ts: z.number().int().nonnegative(), projectId: z.string(), traceId: hex(32), spanId: hex(16),
  parentSpanId: hex(16).optional(), runId: hex(16), sessionId: z.string().min(1).max(256).optional(),
  agent: z.looseObject({ id: z.string().min(1).max(128), version: z.string().max(128).optional() }).optional(),
  name: z.string().min(1).max(512),
};
const endFields = { ms: z.number().nonnegative(), errorCode: z.string().max(128).optional() };
const usageSchema = z.looseObject({ input: z.number().int().nonnegative(), cacheRead: z.number().int().nonnegative(), cacheWrite: z.number().int().nonnegative(), output: z.number().int().nonnegative() });
const KNOWN = new Map<string, any>([
  ['run.start', z.looseObject({ ...base, type: z.literal('run.start') })],
  ['run.end', z.looseObject({ ...base, ...endFields, type: z.literal('run.end'), status: z.enum(['ok', 'error', 'aborted']), hops: z.number().int().nonnegative() })],
  ['model.start', z.looseObject({ ...base, type: z.literal('model.start'), hop: z.number().int().nonnegative(), requestedModel: z.string().max(256) })],
  ['model.end', z.looseObject({ ...base, ...endFields, type: z.literal('model.end'), hop: z.number().int().nonnegative(), requestedModel: z.string().max(256),
    status: z.enum(['ok', 'error', 'denied']), served: z.looseObject({ model: z.string().max(256), kind: z.string().max(64).optional(), modelId: z.string().max(256).optional(), provider: z.string().max(128).optional() }).optional(),
    usage: usageSchema.optional(), cost: z.looseObject({ usd: z.number().nonnegative().nullable(), priced: z.boolean() }).refine((c: any) => c.priced === (c.usd !== null)).optional() })],
  ['tool.start', z.looseObject({ ...base, type: z.literal('tool.start'), hop: z.number().int().nonnegative(), tool: z.string().max(256), argBytes: z.number().int().nonnegative() })],
  ['tool.end', z.looseObject({ ...base, ...endFields, type: z.literal('tool.end'), hop: z.number().int().nonnegative(), tool: z.string().max(256), status: z.enum(['ok', 'error', 'denied']), argBytes: z.number().int().nonnegative(), resultBytes: z.number().int().nonnegative() })],
  ['workflow.start', z.looseObject({ ...base, type: z.literal('workflow.start'), workflowId: z.string().max(256) })],
  ['workflow.end', z.looseObject({ ...base, ...endFields, type: z.literal('workflow.end'), workflowId: z.string().max(256), status: z.enum(['ok', 'error', 'paused']) })],
]);
const ITEM_MAX = 64 * 1024;
type Rejected = { index: number; code: 'PROJECT_MISMATCH' | 'INVALID_EVENT' | 'TOO_LARGE' };
function validate(events: unknown[], keyProject: string): { valid: any[]; unknown: any[]; rejected: Rejected[] } {
  const valid: any[] = []; const unknown: any[] = []; const rejected: Rejected[] = [];
  events.forEach((e: any, index) => {
    if (MUT === 'no-validate') { valid.push(e); return; }
    if (Buffer.byteLength(JSON.stringify(e)) > ITEM_MAX) return rejected.push({ index, code: 'TOO_LARGE' });
    if (typeof e !== 'object' || e === null || typeof e.type !== 'string') return rejected.push({ index, code: 'INVALID_EVENT' });
    if (MUT !== 'project-from-event' && e.projectId !== keyProject) return rejected.push({ index, code: 'PROJECT_MISMATCH' });
    const schema = e.v === 1 ? KNOWN.get(e.type) : undefined;
    if (!schema) return void unknown.push(e); // unknown type or version: stored raw, counted
    const r = schema.safeParse(e);
    if (!r.success) return rejected.push({ index, code: 'INVALID_EVENT' });
    valid.push(r.data);
  });
  return { valid, unknown, rejected };
}

// ---------------------------------------------------------------- writer (planned src/ingest/write.ts)
const kindOf = (t: string) => t.split('.')[0];
const ENVELOPE = new Set(['v', 'ts', 'projectId', 'traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'agent', 'type', 'name', 'status', 'errorCode']);
const attrsOf = (e: any) => Object.fromEntries(Object.entries(e).filter(([k]) => !ENVELOPE.has(k)));
function dedupe<T extends { spanId: string }>(rows: T[], keep: 'first' | 'last'): T[] {
  if (MUT === 'no-dedupe') return rows;
  const m = new Map<string, T>();
  for (const r of rows) if (keep === 'last' || !m.has(r.spanId)) m.set(r.spanId, r);
  return [...m.values()];
}
const sorted = <T extends { spanId: string }>(rows: T[]) => (MUT === 'no-sort' ? rows : [...rows].sort((a, b) => (a.spanId < b.spanId ? -1 : a.spanId > b.spanId ? 1 : 0)));
const col = (rows: any[], f: (r: any) => unknown) => rows.map(f);

async function writeBatch(c: any, keyId: string, keyProject: string, events: unknown[]) {
  const { valid, unknown, rejected } = validate(events, keyProject);
  const pid = (e: any) => (MUT === 'project-from-event' ? e.projectId : keyProject);
  const starts = sorted(dedupe(valid.filter((e) => e.type.endsWith('.start')), 'first'));
  const ends = sorted(dedupe(valid.filter((e) => !e.type.endsWith('.start')), 'last'));
  const usage = sorted(dedupe(ends.filter((e) => e.type === 'model.end' && e.usage), 'first'));
  await c.query('BEGIN');
  try {
    if (starts.length) await c.query(`INSERT INTO spans(project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, started_at, attrs)
      SELECT p, s, t, ps, r, se, a, av, k, n, 'open', to_timestamp(ts / 1000.0), at FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::float8[], $12::jsonb[])
        AS x(p, s, t, ps, r, se, a, av, k, n, ts, at)
      ON CONFLICT ${CONFLICT} DO ${MUT === 'start-upsert' ? 'UPDATE SET status = excluded.status, ended_at = NULL' : 'NOTHING'}`,
      [col(starts, pid), col(starts, (e) => e.spanId), col(starts, (e) => e.traceId), col(starts, (e) => e.parentSpanId ?? null), col(starts, (e) => e.runId), col(starts, (e) => e.sessionId ?? null),
       col(starts, (e) => e.agent?.id ?? null), col(starts, (e) => e.agent?.version ?? null), col(starts, (e) => kindOf(e.type)), col(starts, (e) => e.name), col(starts, (e) => e.ts), col(starts, (e) => JSON.stringify(attrsOf(e)))]);
    if (ends.length) await c.query(`INSERT INTO spans(project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, attrs)
      SELECT p, s, t, ps, r, se, a, av, k, n, st, ec, to_timestamp((ts - ms) / 1000.0), to_timestamp(ts / 1000.0), at
        FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[], $13::float8[], $14::float8[], $15::jsonb[])
        AS x(p, s, t, ps, r, se, a, av, k, n, st, ec, ts, ms, at)
      ON CONFLICT ${CONFLICT} DO UPDATE SET trace_id = excluded.trace_id, parent_span_id = excluded.parent_span_id, run_id = excluded.run_id,
        session_id = excluded.session_id, agent_id = excluded.agent_id, agent_version = excluded.agent_version, kind = excluded.kind, name = excluded.name,
        status = excluded.status, error_code = excluded.error_code, started_at = excluded.started_at, ended_at = excluded.ended_at, attrs = excluded.attrs`,
      [col(ends, pid), col(ends, (e) => e.spanId), col(ends, (e) => e.traceId), col(ends, (e) => e.parentSpanId ?? null), col(ends, (e) => e.runId), col(ends, (e) => e.sessionId ?? null),
       col(ends, (e) => e.agent?.id ?? null), col(ends, (e) => e.agent?.version ?? null), col(ends, (e) => kindOf(e.type)), col(ends, (e) => e.name), col(ends, (e) => e.status), col(ends, (e) => e.errorCode ?? null),
       col(ends, (e) => e.ts), col(ends, (e) => e.ms), col(ends, (e) => JSON.stringify(attrsOf(e)))]);
    if (usage.length) await c.query(`INSERT INTO usage(project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, provider, model_id, model,
        input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT * FROM (SELECT p, s, t, r, se, a, av, pr, mi, mo, i, cr, cw, o, cu, pc, to_timestamp(ts / 1000.0)
        FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::int8[], $12::int8[], $13::int8[], $14::int8[], $15::numeric[], $16::bool[], $17::float8[])
        AS x(p, s, t, r, se, a, av, pr, mi, mo, i, cr, cw, o, cu, pc, ts)) q
      ON CONFLICT ${MUT === 'span-key-only' ? '(span_id)' : '(project_id, span_id)'} DO NOTHING`,
      [col(usage, pid), col(usage, (e) => e.spanId), col(usage, (e) => e.traceId), col(usage, (e) => e.runId), col(usage, (e) => e.sessionId ?? null), col(usage, (e) => e.agent?.id ?? null), col(usage, (e) => e.agent?.version ?? null),
       col(usage, (e) => e.served?.provider ?? e.served?.kind ?? null), col(usage, (e) => e.served?.modelId ?? null), col(usage, (e) => e.served?.model ?? e.requestedModel),
       col(usage, (e) => e.usage.input), col(usage, (e) => e.usage.cacheRead), col(usage, (e) => e.usage.cacheWrite), col(usage, (e) => e.usage.output),
       col(usage, (e) => e.cost?.usd ?? null), col(usage, (e) => !!e.cost?.priced), col(usage, (e) => e.ts)]);
    if (unknown.length) await c.query(`INSERT INTO unknown_events(project_id, key_id, type, v, raw) SELECT $1, $2, ty, vv, raw FROM unnest($3::text[], $4::int[], $5::jsonb[]) AS x(ty, vv, raw)`,
      [keyProject, keyId, col(unknown, (e) => (typeof e.type === 'string' ? e.type : null)), col(unknown, (e) => (Number.isInteger(e.v) ? e.v : null)), col(unknown, (e) => JSON.stringify(e))]);
    await c.query(`UPDATE project_keys SET last_used_at = now(), rejected_items = rejected_items + $2 WHERE id = $1`, [keyId, rejected.length]);
    await c.query('COMMIT');
  } catch (err) { await c.query('ROLLBACK'); throw err; }
  return { accepted: valid.length + unknown.length, rejected };
}

// ---------------------------------------------------------------- real Steward events
async function genEvents(runs: number, hops: number, projectId = 'pa') {
  const sink = memorySink();
  const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(200) });
  const tools = [tool('search_files'), tool('read_file')];
  const script = () => [
    ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
      toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
      usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
    { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
  ];
  for (let r = 0; r < runs; r++) {
    const prices = r % 5 === 4 ? {} : { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } }; // every 5th run unpriced
    await runLoop('s', 'u', { provider: new MockProvider(script() as any), tools, budget: { maxHops: hops + 2 },
      telemetry: createTelemetry({ projectId, observers: [sink.observe], prices }),
      trace: { sessionId: `sess_${r % 7}`, agent: { id: 'writer' } } } as any);
  }
  return sink.events as any[];
}
const batches = (ev: any[], n = 200) => Array.from({ length: Math.ceil(ev.length / n) }, (_, i) => ev.slice(i * n, i * n + n));
const SNAP = `SELECT md5(string_agg(x, '|' ORDER BY x COLLATE "C")) FROM (
  SELECT concat_ws(',', project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, error_code, started_at, ended_at, attrs::text, received_at) AS x FROM spans
  UNION ALL SELECT concat_ws(',', project_id, span_id, model, input_tokens, output_tokens, cost_usd, priced, ts, received_at) FROM usage) t`;
const counts = async (c: any, p?: string) => (await c.query(`SELECT (SELECT count(*) FROM spans ${p ? 'WHERE project_id = $1' : ''})::int AS spans,
  (SELECT count(*) FROM usage ${p ? 'WHERE project_id = $1' : ''})::int AS usage`, p ? [p] : [])).rows[0];
const snap = async (c: any) => (await c.query(SNAP)).rows[0].md5;
const tryWrite = async (c: any, key: string, proj: string, ev: unknown[]) => { try { return { ok: true as const, r: await writeBatch(c, key, proj, ev) }; } catch (err: any) { return { ok: false as const, code: err.code, msg: err.message }; } };

console.log(`mutation = ${MUT}; server = ${(await admin.query('SHOW server_version')).rows[0].server_version}`);
const ev = await genEvents(40, 6);
const types = ev.reduce((m: any, e: any) => ((m[e.type] = (m[e.type] ?? 0) + 1), m), {});
console.log(`events: ${ev.length} ${JSON.stringify(types)}`);

// S1 normal order
const a = await freshDb('ingest_a');
let firstErr: any = null;
for (const b of batches(ev)) { const w = await tryWrite(a, 'k_pa', 'pa', b); if (!w.ok && !firstErr) firstErr = w; }
const ref = { ...(await counts(a)), hash: await snap(a) };
const expectSpans = new Set(ev.map((e: any) => e.spanId)).size;
const expectUsage = ev.filter((e: any) => e.type === 'model.end' && e.usage).length;
check('S1 normal order stores every span and usage row once', !firstErr && ref.spans === expectSpans && ref.usage === expectUsage, `${JSON.stringify(ref)} expected spans ${expectSpans} usage ${expectUsage}${firstErr ? ' err ' + firstErr.code : ''}`);
const unpriced = (await a.query(`SELECT count(*) FILTER (WHERE NOT priced AND cost_usd IS NULL)::int AS n, count(*) FILTER (WHERE priced)::int AS p FROM usage`)).rows[0];
check('S1 unpriced calls stored as NULL cost, never 0', unpriced.n > 0 && unpriced.p > 0, JSON.stringify(unpriced));

// S2 replay: every batch twice, then the whole stream again -> byte-identical tables (received_at included)
for (const b of batches(ev)) await tryWrite(a, 'k_pa', 'pa', b);
check('S2 replaying every batch changes nothing (hash incl. received_at)', (await snap(a)) === ref.hash);

// S3 duplicates inside one batch (the same end twice, the same start twice)
const dupBatch = [...ev.slice(0, 50), ...ev.slice(0, 50)];
const b3 = await freshDb('ingest_b');
const w3 = await tryWrite(b3, 'k_pa', 'pa', dupBatch);
check('S3 a batch holding the same events twice is stored (in-batch dedupe)', w3.ok && (await counts(b3)).spans === new Set(ev.slice(0, 50).map((e: any) => e.spanId)).size, w3.ok ? JSON.stringify(await counts(b3)) : `${w3.code} ${w3.msg}`);

// S4 reversed stream: every end before its start -> same rows (received_at/started_at aside)
const c4 = await freshDb('ingest_c');
for (const b of batches([...ev].reverse())) await tryWrite(c4, 'k_pa', 'pa', b);
const SNAP_NO_TIME = `SELECT md5(string_agg(x, '|' ORDER BY x COLLATE "C")) FROM (SELECT concat_ws(',', project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, error_code, ended_at, attrs::text) AS x FROM spans) t`;
check('S4 end-before-start gives the same rows as normal order', (await c4.query(SNAP_NO_TIME)).rows[0].md5 === (await a.query(SNAP_NO_TIME)).rows[0].md5);

// S5 a late start after its end changes nothing
const one = ev.filter((e: any) => e.runId === ev[0].runId);
const d5 = await freshDb('ingest_d');
await tryWrite(d5, 'k_pa', 'pa', one.filter((e: any) => !e.type.endsWith('.start')));
const before5 = await snap(d5);
await tryWrite(d5, 'k_pa', 'pa', one.filter((e: any) => e.type.endsWith('.start')));
const openAfter = (await d5.query(`SELECT count(*)::int AS n FROM spans WHERE status = 'open'`)).rows[0].n;
check('S5 late starts after their ends change nothing', before5 === (await snap(d5)) && openAfter === 0, `open rows after late starts: ${openAfter}`);

// S6 cross-project: key of pb sends (a) events naming pa, (b) pb events reusing pa's span ids
const before6 = { pa: await counts(a, 'pa'), hash: (await a.query(`SELECT md5(string_agg(concat_ws(',', span_id, status, name, attrs::text, ended_at), '|' ORDER BY span_id COLLATE "C")) FROM spans WHERE project_id = 'pa'`)).rows[0].md5 };
const w6a = await tryWrite(a, 'k_pb', 'pb', ev.slice(0, 100));
const mismatch = w6a.ok ? w6a.r.rejected.filter((r) => r.code === 'PROJECT_MISMATCH').length : -1;
const reused = ev.slice(0, 100).map((e: any) => ({ ...e, projectId: 'pb', status: e.type.endsWith('.end') ? (e.type === 'run.end' ? 'aborted' : 'error') : e.status, name: 'overwritten' }));
const w6b = await tryWrite(a, 'k_pb', 'pb', reused);
const after6 = (await a.query(`SELECT md5(string_agg(concat_ws(',', span_id, status, name, attrs::text, ended_at), '|' ORDER BY span_id COLLATE "C")) FROM spans WHERE project_id = 'pa'`)).rows[0].md5;
check('S6a events naming another project are rejected PROJECT_MISMATCH', mismatch === 100, `rejected ${mismatch}`);
check('S6b span ids reused by another project never touch the first project\'s rows', after6 === before6.hash && w6b.ok, w6b.ok ? `pa unchanged: ${after6 === before6.hash}; pb rows ${(await counts(a, 'pb')).spans}` : `${w6b.code} ${w6b.msg}`);

// S7 one invalid item: rejected with its index, the rest of the batch stored
const e7 = await freshDb('ingest_e');
const bad = [...ev.slice(0, 20)]; bad[5] = { ...bad[5], spanId: 'not-hex' }; bad[9] = { ...bad[9], ts: 'yesterday' };
const w7 = await tryWrite(e7, 'k_pa', 'pa', bad);
const stored7 = (await counts(e7)).spans;
const expect7 = new Set(bad.filter((_, i) => i !== 5 && i !== 9).map((e: any) => e.spanId)).size;
check('S7 invalid items rejected with their index; the rest stored', w7.ok && JSON.stringify(w7.r.rejected) === JSON.stringify([{ index: 5, code: 'INVALID_EVENT' }, { index: 9, code: 'INVALID_EVENT' }]) && stored7 === expect7,
  w7.ok ? `rejected ${JSON.stringify(w7.r.rejected)} stored ${stored7}/${expect7}` : `${w7.code} ${w7.msg}`);

// S8 unknown event type and unknown version: stored raw, counted, not rejected
const w8 = await tryWrite(e7, 'k_pa', 'pa', [{ ...ev[0], type: 'content', kind: 'model.input', seq: 0 }, { ...ev[1], v: 2 }]);
const raw8 = (await e7.query(`SELECT count(*)::int AS n FROM unknown_events`)).rows[0].n;
check('S8 unknown type / version stored raw in unknown_events', w8.ok && raw8 === 2 && w8.r.rejected.length === 0, `unknown rows ${raw8}`);

// S9 concurrency: the same batch sent twice at once (an exporter retry after a timeout) on two connections,
// plus two batches with the same spans in opposite order -> no deadlock, same rows
const f9 = await freshDb('ingest_f');
const c9 = new pg.Client(conn('ingest_f')); await c9.connect();
let deadlocks = 0; let other = 0;
const ends9 = ev.filter((e: any) => !e.type.endsWith('.start'));
for (let i = 0; i < 30; i++) {
  const part = ends9.slice((i * 37) % 200, ((i * 37) % 200) + 150);
  const rs = await Promise.all([tryWrite(f9, 'k_pa', 'pa', part), tryWrite(c9, 'k_pa', 'pa', [...part].reverse())]);
  for (const r of rs) if (!r.ok) { if (r.code === '40P01') deadlocks++; else other++; }
}
check('S9 concurrent overlapping batches in opposite order: 0 deadlocks', deadlocks === 0 && other === 0, `deadlocks ${deadlocks} other errors ${other}`);
await c9.end();

// S10 migrator: two processes boot at once -> every migration applied exactly once, both succeed
await admin.query(`DROP DATABASE IF EXISTS mig_race`); await admin.query(`CREATE DATABASE mig_race`);
const m1 = new pg.Client(conn('mig_race')); const m2 = new pg.Client(conn('mig_race')); await m1.connect(); await m2.connect();
const race = await Promise.allSettled([migrate(m1, 'A', 300), migrate(m2, 'B', 300)]);
const applied = (await m1.query(`SELECT count(*)::int AS n FROM schema_migrations`).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n;
const ranTotal = race.filter((r) => r.status === 'fulfilled').reduce((n, r: any) => n + r.value.length, 0);
check('S10 two migrators at once: both succeed, each migration applied once', race.every((r) => r.status === 'fulfilled') && applied === MIGRATIONS.length && ranTotal === MIGRATIONS.length,
  race.map((r: any) => (r.status === 'fulfilled' ? `ok ${r.value.join('/') || '(none)'}` : `err ${r.reason?.code} ${String(r.reason?.message).slice(0, 80)}`)).join(' | '));
await m1.end(); await m2.end();

await Promise.all([a.end(), b3.end(), c4.end(), d5.end(), e7.end(), f9.end()]);
await admin.end();
const failed = results.filter((r) => !r.ok).length;
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
