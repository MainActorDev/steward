/** steward serve — the PostgreSQL run store (plan D13, §7). Same contract and tables as the SQLite store.
 *
 *  - Idempotent create under concurrency: `INSERT … ON CONFLICT (caller, key) DO UPDATE SET <no-op> RETURNING …,
 *    (xmax = 0) AS created` — one statement that always returns the row (`ON CONFLICT DO NOTHING` plus a re-select
 *    misses ~10–18 % under READ COMMITTED with 50 racing requests; `references/console-pitfalls.md`).
 *  - The lease is one upsert that only takes the row from a dead owner (`until < now`) or renews our own.
 *  - Every write to the run, event and idempotency tables runs in a transaction with
 *    `SET LOCAL log_parameter_max_length_on_error = 0` (one rule, so no content write can miss it), so an operator who
 *    raised that setting never gets prompts or answers in the PostgreSQL log through a failing write. (Statement
 *    logging, `log_statement`/`log_min_duration_statement`, logs parameters on success too: docs/serve.md says to keep
 *    `log_parameter_max_length = 0` for the serve role.)
 *  - Retention deletes in batches of `batch` rows per statement (p6: 5,000), so no long lock.
 *  - Milliseconds are BIGINT (`pg` returns them as strings; converted here), cost is DOUBLE PRECISION (a number). */

import pg from 'pg';
import type { RedactFn } from '../console/redact.ts';
import { ServeStartupError } from './config.ts';
import {
  PURGE_DEFAULTS, RESTARTED_CODE, SERVE_STORE_MIGRATIONS, SERVE_STORE_SCHEMA, decodeCursor, encodeCursor, minimalAnswer, yieldToLoop, leaseHolderGone, leasedError, redactAcross, redactEventData, redactStored, REDACTION_FAILED,
  type IdempotencyClaim, type IdempotencyResult, type NewRun, type PurgeOptions, type Recovery, type RunEnd, type RunEvent,
  type RunPage, type RunRow, type RunStatus, type RunStore, type SessionIndexRow, type SessionPage,
  type AppliedRequest,
} from './store.ts';

const DDL = `
CREATE TABLE IF NOT EXISTS steward_serve_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS steward_serve_runs(
  id TEXT PRIMARY KEY,
  session_id TEXT,
  agent TEXT NOT NULL,
  agent_version TEXT,
  caller TEXT NOT NULL,
  status TEXT NOT NULL,
  mode TEXT NOT NULL,
  stored BOOLEAN NOT NULL,
  input_bytes INTEGER NOT NULL,
  answer TEXT,
  redactions INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  usage_json TEXT,
  cost_usd DOUBLE PRECISION,
  priced BOOLEAN,
  hops INTEGER,
  metadata_json TEXT,
  created_at BIGINT NOT NULL,
  started_at BIGINT,
  ended_at BIGINT
);
CREATE INDEX IF NOT EXISTS steward_serve_runs_caller ON steward_serve_runs(caller, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS steward_serve_runs_open ON steward_serve_runs(status) WHERE status IN ('queued','running','waiting_approval','interrupted');
CREATE INDEX IF NOT EXISTS steward_serve_runs_ended ON steward_serve_runs(ended_at) WHERE ended_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS steward_serve_runs_created ON steward_serve_runs(created_at);
CREATE TABLE IF NOT EXISTS steward_serve_run_events(
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL,
  at BIGINT NOT NULL,
  PRIMARY KEY(run_id, seq)
);
CREATE TABLE IF NOT EXISTS steward_serve_idempotency(
  caller TEXT NOT NULL,
  key TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  target_id TEXT NOT NULL,
  stored BOOLEAN NOT NULL,
  answer_json TEXT,
  created_at BIGINT NOT NULL,
  PRIMARY KEY(caller, key)
);
CREATE INDEX IF NOT EXISTS steward_serve_idempotency_created ON steward_serve_idempotency(created_at);
CREATE TABLE IF NOT EXISTS steward_serve_lease(id INTEGER PRIMARY KEY CHECK(id = 1), owner TEXT NOT NULL, until BIGINT NOT NULL);
`;
/** an advisory-lock key of its own, so concurrent first opens don't race the DDL */
const DDL_LOCK = 0x5e57_5e01;
const OPEN = `('queued','running','waiting_approval','interrupted')`;
const NO_PARAM_LOG = 'SET LOCAL log_parameter_max_length_on_error = 0';

interface Row {
  id: string; session_id: string | null; agent: string; agent_version: string | null; caller: string; status: string; mode: string;
  stored: boolean; input_bytes: number; answer: string | null; redactions: number; error_code: string | null; stop_reason?: string | null; input_message_id?: string | null; previous_response_id?: string | null; resumable_stream?: number | string | null; applied_json?: string | null; usage_json: string | null;
  cost_usd: number | null; priced: boolean | null; hops: number | null; metadata_json: string | null; created_at: string;
  started_at: string | null; ended_at: string | null;
}
const ms = (v: string | null): number | null => (v === null ? null : Number(v));
const toRun = (r: Row): RunRow => ({
  id: r.id, sessionId: r.session_id, agent: r.agent, agentVersion: r.agent_version, caller: r.caller, status: r.status as RunStatus,
  mode: r.mode as RunRow['mode'], stored: r.stored, inputBytes: r.input_bytes, answer: r.answer, redactions: r.redactions,
  errorCode: r.error_code, stopReason: r.stop_reason ?? null, usage: r.usage_json === null ? null : JSON.parse(r.usage_json) as RunRow['usage'], costUsd: r.cost_usd,
  priced: r.priced, hops: r.hops, metadata: r.metadata_json === null ? null : JSON.parse(r.metadata_json) as Record<string, string>,
  createdAt: Number(r.created_at), startedAt: ms(r.started_at), endedAt: ms(r.ended_at), inputMessageId: r.input_message_id ?? null, previousResponseId: r.previous_response_id ?? null, resumableStream: r.resumable_stream !== null && r.resumable_stream !== undefined && Number(r.resumable_stream) === 1,
  applied: r.applied_json === null || r.applied_json === undefined ? null : JSON.parse(r.applied_json) as AppliedRequest,
});

/** a connection string whose sessions use `schema` (tests and multi-tenant installs) */
export function pgUrlWithSchema(url: string, schema: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('pgUrlWithSchema: schema must be a plain lower-case identifier');
  const u = new URL(url);
  u.searchParams.set('options', `-c search_path=${schema}`);
  return u.toString();
}

export interface PostgresRunStoreOptions {
  redact?: RedactFn;
  /** pool size (default 10) */
  max?: number;
}

export class PostgresRunStore implements RunStore {
  private readonly pool: pg.Pool;
  private readonly redact: RedactFn | undefined;
  private owner: string | null = null;
  private leaseMs = 0;
  private closed = false;

  constructor(connectionString: string, opts: PostgresRunStoreOptions = {}) {
    this.pool = new pg.Pool({ connectionString, max: opts.max ?? 10 });
    // an idle client's error (the server restarted) must not crash the process; the next query reconnects
    this.pool.on('error', () => {});
    this.redact = opts.redact;
  }

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>, content = false): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      if (content) await c.query(NO_PARAM_LOG);
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async open(owner: string, leaseMs: number, now: number): Promise<void> {
    await this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [DDL_LOCK]);
      await c.query(DDL);
      const v = await c.query<{ value: string }>(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`);
      const have = v.rows[0]?.value;
      if (have !== undefined && Number(have) > SERVE_STORE_SCHEMA) {
        throw new ServeStartupError('SERVE_CONFIG_INVALID', `storage: the serve store has schema ${have}, newer than this steward (${SERVE_STORE_SCHEMA}); run the newer version`);
      }
      // a new store got the schema-1 DDL above; both then take every later step, in the same transaction (under the lock)
      const from = have === undefined ? 1 : Number(have);
      for (const m of SERVE_STORE_MIGRATIONS) if (m.to > from) await c.query(m.sql);
      await c.query(`INSERT INTO steward_serve_meta(key, value) VALUES ('schema', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(SERVE_STORE_SCHEMA)]);
      const held = (await c.query<{ owner: string; until: string }>('SELECT owner, until FROM steward_serve_lease WHERE id = 1 FOR UPDATE')).rows[0];
      if (held !== undefined && held.owner !== owner && Number(held.until) >= now && !leaseHolderGone(held.owner)) throw leasedError(held.owner, Number(held.until), now);
      await c.query(`INSERT INTO steward_serve_lease(id, owner, until) VALUES (1, $1, $2)
        ON CONFLICT (id) DO UPDATE SET owner = EXCLUDED.owner, until = EXCLUDED.until`, [owner, now + leaseMs]);
    });
    this.owner = owner;
    this.leaseMs = leaseMs;
  }

  async renewLease(now: number): Promise<boolean> {
    if (this.owner === null) return false;
    const r = await this.pool.query('UPDATE steward_serve_lease SET until = $1 WHERE id = 1 AND owner = $2', [now + this.leaseMs, this.owner]);
    return r.rowCount === 1;
  }

  async releaseLease(): Promise<void> {
    if (this.owner !== null) await this.pool.query('DELETE FROM steward_serve_lease WHERE id = 1 AND owner = $1', [this.owner]);
    this.owner = null;
  }

  async createRun(r: NewRun): Promise<RunRow> {
    return this.tx(async (c) => {
      const q = await c.query<Row>(`INSERT INTO steward_serve_runs(id, session_id, agent, agent_version, caller, status, mode, stored, input_bytes, metadata_json, created_at, input_message_id, previous_response_id, resumable_stream, applied_json)
        VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`, [
        r.id, r.sessionId, r.agent, r.agentVersion ?? null, r.caller, r.mode, r.stored, r.inputBytes,
        r.stored && r.metadata !== undefined ? JSON.stringify(r.metadata) : null, r.createdAt, r.stored ? (r.inputMessageId ?? null) : null, r.stored ? (r.previousResponseId ?? null) : null, r.stored && r.resumableStream === true ? 1 : null, r.stored && r.applied !== undefined ? JSON.stringify(r.applied) : null,
      ]);
      return toRun(q.rows[0] as Row);
    }, true);
  }

  async getRun(id: string): Promise<RunRow | null> {
    const q = await this.pool.query<Row>('SELECT * FROM steward_serve_runs WHERE id = $1', [id]);
    return q.rows[0] ? toRun(q.rows[0]) : null;
  }

  async setStatus(id: string, status: 'running' | 'waiting_approval' | 'queued', at: number): Promise<RunRow | null> {
    const q = await this.tx((c) => (status === 'running'
      ? c.query<Row>(`UPDATE steward_serve_runs SET status = 'running', started_at = COALESCE(started_at, $1), error_code = NULL, stop_reason = NULL
          WHERE id = $2 AND status IN ${OPEN} RETURNING *`, [at, id])
      : c.query<Row>(`UPDATE steward_serve_runs SET status = $1 WHERE id = $2 AND status IN ${OPEN} RETURNING *`, [status, id])), true);
    return q.rows[0] ? toRun(q.rows[0]) : null;
  }

  async lastEventSeq(runId: string): Promise<number> {
    const q = await this.pool.query<{ m: string | number | null }>('SELECT MAX(seq) AS m FROM steward_serve_run_events WHERE run_id = $1', [runId]);
    return Number(q.rows[0]?.m ?? 0);
  }

  async interruptRun(id: string, code: string): Promise<RunRow | null> {
    const q = await this.tx((c) => c.query<Row>(`UPDATE steward_serve_runs SET status = 'interrupted', error_code = $1, stop_reason = 'restarted'
      WHERE id = $2 AND stored AND status IN ${OPEN} RETURNING *`, [code, id]), true);
    return q.rows[0] ? toRun(q.rows[0]) : null;
  }

  async finishRun(id: string, end: RunEnd): Promise<RunRow | null> {
    return this.tx(async (c) => {
      const cur = await c.query<{ stored: boolean }>(`SELECT stored FROM steward_serve_runs WHERE id = $1 AND status IN ${OPEN} FOR UPDATE`, [id]);
      const row = cur.rows[0];
      if (!row) return null;
      let answer: string | null = null;
      let redactions = 0;
      if (row.stored && end.answer !== undefined) {
        const r = redactStored(end.answer, 'serve.answer', id, this.redact);
        answer = r.text;
        redactions = r.redactions;
      }
      const q = await c.query<Row>(`UPDATE steward_serve_runs SET status = $1, answer = $2, redactions = redactions + $3, error_code = $4,
        usage_json = $5, cost_usd = $6, priced = $7, hops = $8, ended_at = $9, stop_reason = $11 WHERE id = $10 RETURNING *`, [
        end.status, answer, redactions, end.errorCode ?? null, end.usage === undefined ? null : JSON.stringify(end.usage),
        end.costUsd ?? null, end.priced ?? null, end.hops ?? null, end.endedAt, id, end.stopReason ?? null,
      ]);
      return toRun(q.rows[0] as Row);
    }, true);
  }

  async appendEvents(runId: string, events: readonly RunEvent[]): Promise<void> {
    await this.tx(async (c) => {
      const run = await c.query<{ stored: boolean }>('SELECT stored FROM steward_serve_runs WHERE id = $1', [runId]);
      const r0 = run.rows[0];
      if (!r0) throw new Error('appendEvents: no such run');
      if (!r0.stored) throw new Error('appendEvents: an unstored run keeps no events');
      let n = 0;
      for (const e of events) {
        const r = redactEventData(e.data, runId, this.redact);
        n += r.redactions;
        await c.query('INSERT INTO steward_serve_run_events(run_id, seq, type, data_json, at) VALUES ($1, $2, $3, $4, $5)',
          [runId, e.seq, e.type, JSON.stringify(r.data), e.at]);
      }
      if (n > 0) await c.query('UPDATE steward_serve_runs SET redactions = redactions + $1 WHERE id = $2', [n, runId]);
    }, true);
  }

  async redactDeltaRows(runId: string, rows: ReadonlyArray<{ seq: number; raw: string }>): Promise<void> {
    if (rows.length === 0) return;
    const ordered = [...rows].sort((a, b) => a.seq - b.seq);
    let red: { texts: string[]; redactions: number };
    try { red = redactAcross(ordered.map((r) => r.raw), 'serve.event', runId, this.redact); } catch { red = { texts: ordered.map(() => REDACTION_FAILED), redactions: ordered.length }; }
    await this.tx(async (c) => {
      for (const [i, r] of ordered.entries()) {
        const cur = await c.query<{ data_json: string }>(`SELECT data_json FROM steward_serve_run_events WHERE run_id = $1 AND seq = $2 AND type = 'text.delta'`, [runId, r.seq]);
        const row = cur.rows[0];
        if (row === undefined) continue;
        await c.query('UPDATE steward_serve_run_events SET data_json = $1 WHERE run_id = $2 AND seq = $3', [JSON.stringify({ ...(JSON.parse(row.data_json) as Record<string, unknown>), delta: red.texts[i] }), runId, r.seq]);
      }
    }, true);
  }

  async readEvents(runId: string, afterSeq: number, limit: number): Promise<RunEvent[]> {
    const q = await this.pool.query<{ seq: number; type: string; data_json: string; at: string }>(
      'SELECT seq, type, data_json, at FROM steward_serve_run_events WHERE run_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [runId, afterSeq, limit]);
    return q.rows.map((r) => ({ seq: r.seq, type: r.type, data: JSON.parse(r.data_json) as unknown, at: Number(r.at) }));
  }

  async listRuns(caller: string, page: { limit: number; cursor?: string }): Promise<RunPage> {
    const cur = page.cursor !== undefined ? decodeCursor(page.cursor) : null;
    const q = cur === null
      ? await this.pool.query<Row>('SELECT * FROM steward_serve_runs WHERE caller = $1 ORDER BY created_at DESC, id DESC LIMIT $2', [caller, page.limit + 1])
      : await this.pool.query<Row>(`SELECT * FROM steward_serve_runs WHERE caller = $1 AND (created_at, id) < ($2, $3)
          ORDER BY created_at DESC, id DESC LIMIT $4`, [caller, cur.createdAt, cur.id, page.limit + 1]);
    const total = Number((await this.pool.query<{ n: string }>('SELECT count(*) AS n FROM steward_serve_runs WHERE caller = $1', [caller])).rows[0]?.n ?? 0);
    const runs = q.rows.slice(0, page.limit).map(toRun);
    const last = runs[runs.length - 1];
    return { runs, total, nextCursor: q.rows.length > page.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  async recordSession(x: SessionIndexRow): Promise<void> {
    await this.pool.query('INSERT INTO steward_serve_sessions(id, caller, agent, created_at, metadata_json) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
      [x.id, x.caller, x.agent, x.createdAt, x.metadata !== undefined ? JSON.stringify(x.metadata) : null]);
  }

  async sessionMetadata(id: string): Promise<Record<string, string> | null> {
    const r = await this.pool.query<{ metadata_json: string | null }>('SELECT metadata_json FROM steward_serve_sessions WHERE id = $1', [id]);
    const row = r.rows[0];
    return row === undefined ? null : row.metadata_json === null ? {} : JSON.parse(row.metadata_json) as Record<string, string>;
  }

  async setSessionMetadata(id: string, metadata: Record<string, string>): Promise<boolean> {
    return ((await this.pool.query('UPDATE steward_serve_sessions SET metadata_json = $1 WHERE id = $2', [JSON.stringify(metadata), id])).rowCount ?? 0) === 1;
  }

  async endSession(id: string, at: number): Promise<void> {
    await this.pool.query('UPDATE steward_serve_sessions SET ended_at = $1 WHERE id = $2 AND ended_at IS NULL', [at, id]);
  }

  async touchSession(id: string, at: number): Promise<void> {
    await this.pool.query('UPDATE steward_serve_sessions SET last_active_at = GREATEST(COALESCE(last_active_at, 0), $1) WHERE id = $2', [at, id]);
  }

  async idleSessions(before: number, limit: number): Promise<string[]> {
    const r = await this.pool.query<{ id: string }>(`SELECT s.id FROM steward_serve_sessions s WHERE COALESCE(s.last_active_at, s.created_at) < $1
      AND NOT EXISTS (SELECT 1 FROM steward_serve_runs r WHERE r.session_id = s.id AND r.status IN ('queued','running','waiting_approval','interrupted'))
      ORDER BY COALESCE(s.last_active_at, s.created_at), s.id LIMIT $2`, [before, limit]);
    return r.rows.map((x) => x.id);
  }

  async claimIdleSession(id: string, before: number, at: number): Promise<boolean> {
    const r = await this.pool.query(`UPDATE steward_serve_sessions SET ended_at = COALESCE(ended_at, $1) WHERE id = $2 AND COALESCE(last_active_at, created_at) < $3
      AND NOT EXISTS (SELECT 1 FROM steward_serve_runs r WHERE r.session_id = steward_serve_sessions.id AND r.status IN ('queued','running','waiting_approval','interrupted'))`, [at, id, before]);
    return r.rowCount === 1;
  }

  async forgetSession(id: string): Promise<void> {
    await this.pool.query('DELETE FROM steward_serve_sessions WHERE id = $1', [id]);
  }

  async deleteRun(id: string): Promise<boolean> {
    return this.tx(async (c) => {
      await c.query('DELETE FROM steward_serve_run_events WHERE run_id = $1', [id]);
      await c.query('DELETE FROM steward_serve_idempotency WHERE target_id = $1', [id]);
      return ((await c.query('DELETE FROM steward_serve_runs WHERE id = $1', [id])).rowCount ?? 0) === 1;
    });
  }

  async listSessions(caller: string, page: { limit: number; cursor?: string }): Promise<SessionPage> {
    const cur = page.cursor !== undefined ? decodeCursor(page.cursor) : null;
    type S = { id: string; caller: string; agent: string; created_at: string | number };
    const q = cur === null
      ? await this.pool.query<S>('SELECT id, caller, agent, created_at FROM steward_serve_sessions WHERE caller = $1 AND ended_at IS NULL ORDER BY created_at DESC, id DESC LIMIT $2', [caller, page.limit + 1])
      : await this.pool.query<S>(`SELECT id, caller, agent, created_at FROM steward_serve_sessions WHERE caller = $1 AND ended_at IS NULL
          AND (created_at, id) < ($2, $3) ORDER BY created_at DESC, id DESC LIMIT $4`, [caller, cur.createdAt, cur.id, page.limit + 1]);
    const total = Number((await this.pool.query<{ n: string }>('SELECT count(*) AS n FROM steward_serve_sessions WHERE caller = $1 AND ended_at IS NULL', [caller])).rows[0]?.n ?? 0);
    const sessions = q.rows.slice(0, page.limit).map((r) => ({ id: r.id, caller: r.caller, agent: r.agent, createdAt: Number(r.created_at) }));
    const last = sessions[sessions.length - 1];
    return { sessions, total, nextCursor: q.rows.length > page.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  async claimIdempotency(c: IdempotencyClaim): Promise<IdempotencyResult> {
    const q = await this.tx((cl) => cl.query<{ body_sha256: string; target_id: string; answer_json: string | null; created: boolean }>(
      `INSERT INTO steward_serve_idempotency(caller, key, body_sha256, target_id, stored, created_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (caller, key) DO UPDATE SET caller = EXCLUDED.caller
       RETURNING body_sha256, target_id, answer_json, (xmax = 0) AS created`,
      [c.caller, c.key, c.bodySha256, c.targetId, c.stored, c.createdAt]), true);
    const row = q.rows[0];
    if (!row) throw new Error('claimIdempotency: no row returned');
    return {
      created: row.created, targetId: row.target_id, bodyMatches: row.body_sha256 === c.bodySha256,
      answer: row.answer_json === null ? null : JSON.parse(row.answer_json) as unknown,
    };
  }

  async completeIdempotency(caller: string, key: string, answer: Record<string, unknown>): Promise<void> {
    await this.tx(async (c) => {
      const r = await c.query<{ stored: boolean }>('SELECT stored FROM steward_serve_idempotency WHERE caller = $1 AND key = $2 FOR UPDATE', [caller, key]);
      const row = r.rows[0];
      if (!row) return;
      const keep = row.stored ? answer : minimalAnswer(answer);
      await c.query('UPDATE steward_serve_idempotency SET answer_json = $1 WHERE caller = $2 AND key = $3', [JSON.stringify(keep), caller, key]);
    }, true);
  }

  async releaseIdempotency(caller: string, key: string, targetId: string): Promise<void> {
    await this.tx((c) => c.query('DELETE FROM steward_serve_idempotency WHERE caller = $1 AND key = $2 AND target_id = $3', [caller, key, targetId]), true);
  }

  async recoverAfterRestart(now: number): Promise<Recovery> {
    return this.tx(async (c) => {
      const before = await c.query<Row>(`SELECT * FROM steward_serve_runs WHERE stored = true AND status = 'interrupted' ORDER BY created_at, id`);
      const failed = await c.query<Row>(`UPDATE steward_serve_runs SET status = 'failed', error_code = $1, ended_at = $2, stop_reason = 'restarted'
        WHERE stored = false AND status IN ${OPEN} RETURNING *`, [RESTARTED_CODE, now]);
      const cut = await c.query<Row>(`UPDATE steward_serve_runs SET status = 'interrupted', error_code = $1, stop_reason = 'restarted'
        WHERE stored = true AND status IN ('running','waiting_approval') RETURNING *`, [RESTARTED_CODE]);
      const queued = await c.query<Row>(`SELECT * FROM steward_serve_runs WHERE stored = true AND status = 'queued' ORDER BY created_at, id`);
      return { requeued: queued.rows.map(toRun), interrupted: cut.rows.map(toRun), interruptedBefore: before.rows.map(toRun), failedUnstored: failed.rows.map(toRun) };
    }, true);
  }

  async purge(o: PurgeOptions): Promise<{ events: number; runs: number; idempotency: number }> {
    const batch = o.batch ?? PURGE_DEFAULTS.batch;
    const eventsBefore = o.now - (o.eventsAfterEndMs ?? PURGE_DEFAULTS.eventsAfterEndMs);
    const runsBefore = o.now - (o.runsMs ?? PURGE_DEFAULTS.runsMs);
    const idemBefore = o.now - (o.idempotencyMs ?? PURGE_DEFAULTS.idempotencyMs);
    const between = o.between ?? yieldToLoop;
    const loop = async (sql: string, before: number): Promise<number> => {
      let total = 0;
      for (;;) {
        const n = (await this.pool.query(sql, [before, batch])).rowCount ?? 0;
        total += n;
        if (n < batch) return total;
        await between();
      }
    };
    let events = await loop(`DELETE FROM steward_serve_run_events WHERE (run_id, seq) IN (SELECT e.run_id, e.seq FROM steward_serve_run_events e
      JOIN steward_serve_runs r ON r.id = e.run_id WHERE r.ended_at IS NOT NULL AND r.ended_at < $1 LIMIT $2)`, eventsBefore);
    // events of runs about to be purged go first, so no event outlives its run
    events += await loop(`DELETE FROM steward_serve_run_events WHERE (run_id, seq) IN (SELECT e.run_id, e.seq FROM steward_serve_run_events e
      JOIN steward_serve_runs r ON r.id = e.run_id WHERE r.created_at < $1 LIMIT $2)`, runsBefore);
    const runs = await loop('DELETE FROM steward_serve_runs WHERE id IN (SELECT id FROM steward_serve_runs WHERE created_at < $1 LIMIT $2)', runsBefore);
    const idempotency = await loop(`DELETE FROM steward_serve_idempotency WHERE (caller, key) IN
      (SELECT caller, key FROM steward_serve_idempotency WHERE created_at < $1 LIMIT $2)`, idemBefore);
    return { events, runs, idempotency };
  }

  async dumpRows(): Promise<unknown[]> {
    const out: unknown[] = [];
    for (const t of ['steward_serve_runs', 'steward_serve_run_events', 'steward_serve_idempotency']) {
      out.push(...(await this.pool.query(`SELECT * FROM ${t}`)).rows);
    }
    return out;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pool.end();
  }
}
