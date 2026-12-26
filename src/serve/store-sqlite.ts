/** steward serve — the SQLite run store (plan D13, §7). Same contract as the Postgres store; WAL mode; every write is one
 *  synchronous better-sqlite3 transaction, so concurrent callers in this process are serialised. */

import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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
  stored INTEGER NOT NULL,
  input_bytes INTEGER NOT NULL,
  answer TEXT,
  redactions INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  usage_json TEXT,
  cost_usd REAL,
  priced INTEGER,
  hops INTEGER,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER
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
  at INTEGER NOT NULL,
  PRIMARY KEY(run_id, seq)
);
CREATE TABLE IF NOT EXISTS steward_serve_idempotency(
  caller TEXT NOT NULL,
  key TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  target_id TEXT NOT NULL,
  stored INTEGER NOT NULL,
  answer_json TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(caller, key)
);
CREATE INDEX IF NOT EXISTS steward_serve_idempotency_created ON steward_serve_idempotency(created_at);
CREATE TABLE IF NOT EXISTS steward_serve_lease(id INTEGER PRIMARY KEY CHECK(id = 1), owner TEXT NOT NULL, until INTEGER NOT NULL);
`;

interface Row {
  id: string; session_id: string | null; agent: string; agent_version: string | null; caller: string; status: string; mode: string;
  stored: number; input_bytes: number; answer: string | null; redactions: number; error_code: string | null; stop_reason?: string | null; input_message_id?: string | null; previous_response_id?: string | null; resumable_stream?: number | string | null; applied_json?: string | null; usage_json: string | null;
  cost_usd: number | null; priced: number | null; hops: number | null; metadata_json: string | null; created_at: number;
  started_at: number | null; ended_at: number | null;
}

const toRun = (r: Row): RunRow => ({
  id: r.id, sessionId: r.session_id, agent: r.agent, agentVersion: r.agent_version, caller: r.caller, status: r.status as RunStatus,
  mode: r.mode as RunRow['mode'], stored: r.stored === 1, inputBytes: r.input_bytes, answer: r.answer, redactions: r.redactions,
  errorCode: r.error_code, stopReason: r.stop_reason ?? null, usage: r.usage_json === null ? null : JSON.parse(r.usage_json) as RunRow['usage'], costUsd: r.cost_usd,
  priced: r.priced === null ? null : r.priced === 1, hops: r.hops,
  metadata: r.metadata_json === null ? null : JSON.parse(r.metadata_json) as Record<string, string>,
  createdAt: r.created_at, startedAt: r.started_at, endedAt: r.ended_at, inputMessageId: r.input_message_id ?? null, previousResponseId: r.previous_response_id ?? null, resumableStream: r.resumable_stream !== null && r.resumable_stream !== undefined && Number(r.resumable_stream) === 1,
  applied: r.applied_json === null || r.applied_json === undefined ? null : JSON.parse(r.applied_json) as AppliedRequest,
});

const OPEN = `('queued','running','waiting_approval','interrupted')`;

export interface SqliteRunStoreOptions {
  /** the entry file's `hooks.redact`, run after the built-in patterns on every stored text */
  redact?: RedactFn;
}

/** S3 diff check L7: a store still busy past the busy timeout while opening is held by another process: refuse the way a
 *  held lease does (SERVE_STORE_LEASED), never as an internal error */
function busyIsLeased<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (typeof (e as { code?: unknown }).code === 'string' && (e as { code: string }).code.startsWith('SQLITE_BUSY')) {
      throw new ServeStartupError('SERVE_STORE_LEASED', 'storage: another process is opening this store; one process per store; start again when it has stopped');
    }
    throw e;
  }
}

export class SqliteRunStore implements RunStore {
  private readonly db: Database.Database;
  private readonly redact: RedactFn | undefined;
  private owner: string | null = null;
  private leaseMs = 0;

  constructor(path: string, opts: SqliteRunStoreOptions = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('busy_timeout = 5000');
    // switching a fresh file to WAL needs a lock another process opening it may hold; SQLite answers that SQLITE_BUSY at
    // once, without the busy wait (S3 diff check L7)
    busyIsLeased(() => this.db.pragma('journal_mode = WAL'));
    this.db.pragma('synchronous = NORMAL');
    this.redact = opts.redact;
  }

  static memory(opts: SqliteRunStoreOptions = {}): SqliteRunStore { return new SqliteRunStore(':memory:', opts); }

  async open(owner: string, leaseMs: number, now: number): Promise<void> {
    // schema and lease in one BEGIN IMMEDIATE transaction: the write lock is taken first (waiting up to the busy
    // timeout), never upgraded from a read lock, which SQLite refuses at once with SQLITE_BUSY when another process
    // writes meanwhile (S3 diff check L7)
    const take = this.db.transaction(() => {
      this.db.exec(DDL);
      const v = this.db.prepare(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`).get() as { value: string } | undefined;
      if (v !== undefined && Number(v.value) > SERVE_STORE_SCHEMA) {
        throw new ServeStartupError('SERVE_CONFIG_INVALID', `storage: the serve store has schema ${v.value}, newer than this steward (${SERVE_STORE_SCHEMA}); run the newer version`);
      }
      // a new store got the schema-1 DDL above; both then take every later step, in the same transaction
      const have = v === undefined ? 1 : Number(v.value);
      for (const m of SERVE_STORE_MIGRATIONS) if (m.to > have) this.db.exec(m.sql);
      this.db.prepare(`INSERT INTO steward_serve_meta(key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(SERVE_STORE_SCHEMA));
      const held = this.db.prepare('SELECT owner, until FROM steward_serve_lease WHERE id = 1').get() as { owner: string; until: number } | undefined;
      if (held && held.owner !== owner && held.until >= now && !leaseHolderGone(held.owner)) throw leasedError(held.owner, held.until, now);
      this.db.prepare('INSERT INTO steward_serve_lease(id, owner, until) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, until = excluded.until')
        .run(owner, now + leaseMs);
    });
    busyIsLeased(() => take.immediate());
    this.owner = owner;
    this.leaseMs = leaseMs;
  }

  async renewLease(now: number): Promise<boolean> {
    if (this.owner === null) return false;
    return this.db.prepare('UPDATE steward_serve_lease SET until = ? WHERE id = 1 AND owner = ?').run(now + this.leaseMs, this.owner).changes === 1;
  }

  async releaseLease(): Promise<void> {
    if (this.owner !== null) this.db.prepare('DELETE FROM steward_serve_lease WHERE id = 1 AND owner = ?').run(this.owner);
    this.owner = null;
  }

  async createRun(r: NewRun): Promise<RunRow> {
    this.db.prepare(`INSERT INTO steward_serve_runs(id, session_id, agent, agent_version, caller, status, mode, stored, input_bytes, metadata_json, created_at, input_message_id, previous_response_id, resumable_stream, applied_json)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      r.id, r.sessionId, r.agent, r.agentVersion ?? null, r.caller, r.mode, r.stored ? 1 : 0, r.inputBytes,
      r.stored && r.metadata !== undefined ? JSON.stringify(r.metadata) : null, r.createdAt, r.stored ? (r.inputMessageId ?? null) : null, r.stored ? (r.previousResponseId ?? null) : null, r.stored && r.resumableStream === true ? 1 : null, r.stored && r.applied !== undefined ? JSON.stringify(r.applied) : null,
    );
    return this.mustGet(r.id);
  }

  async getRun(id: string): Promise<RunRow | null> {
    const r = this.db.prepare('SELECT * FROM steward_serve_runs WHERE id = ?').get(id) as Row | undefined;
    return r === undefined ? null : toRun(r);
  }

  private mustGet(id: string): RunRow {
    return toRun(this.db.prepare('SELECT * FROM steward_serve_runs WHERE id = ?').get(id) as Row);
  }

  async setStatus(id: string, status: 'running' | 'waiting_approval' | 'queued', at: number): Promise<RunRow | null> {
    const changed = status === 'running'
      ? this.db.prepare(`UPDATE steward_serve_runs SET status = 'running', started_at = COALESCE(started_at, ?), error_code = NULL, stop_reason = NULL WHERE id = ? AND status IN ${OPEN}`).run(at, id).changes
      : this.db.prepare(`UPDATE steward_serve_runs SET status = ? WHERE id = ? AND status IN ${OPEN}`).run(status, id).changes;
    return changed === 1 ? this.mustGet(id) : null;
  }

  async lastEventSeq(runId: string): Promise<number> {
    const r = this.db.prepare('SELECT MAX(seq) AS m FROM steward_serve_run_events WHERE run_id = ?').get(runId) as { m: number | null };
    return r.m ?? 0;
  }

  async interruptRun(id: string, code: string): Promise<RunRow | null> {
    const changed = this.db.prepare(`UPDATE steward_serve_runs SET status = 'interrupted', error_code = ?, stop_reason = 'restarted' WHERE id = ? AND stored = 1 AND status IN ${OPEN}`).run(code, id).changes;
    return changed === 1 ? this.mustGet(id) : null;
  }

  async finishRun(id: string, end: RunEnd): Promise<RunRow | null> {
    const tx = this.db.transaction((): RunRow | null => {
      const cur = this.db.prepare(`SELECT stored FROM steward_serve_runs WHERE id = ? AND status IN ${OPEN}`).get(id) as { stored: number } | undefined;
      if (cur === undefined) return null;
      let answer: string | null = null;
      let redactions = 0;
      if (cur.stored === 1 && end.answer !== undefined) {
        const r = redactStored(end.answer, 'serve.answer', id, this.redact);
        answer = r.text;
        redactions = r.redactions;
      }
      this.db.prepare(`UPDATE steward_serve_runs SET status = ?, answer = ?, redactions = redactions + ?, error_code = ?, stop_reason = ?, usage_json = ?,
        cost_usd = ?, priced = ?, hops = ?, ended_at = ? WHERE id = ?`).run(
        end.status, answer, redactions, end.errorCode ?? null, end.stopReason ?? null, end.usage === undefined ? null : JSON.stringify(end.usage),
        end.costUsd ?? null, end.priced === undefined ? null : end.priced ? 1 : 0, end.hops ?? null, end.endedAt, id,
      );
      return this.mustGet(id);
    });
    return tx();
  }

  async appendEvents(runId: string, events: readonly RunEvent[]): Promise<void> {
    const tx = this.db.transaction(() => {
      const run = this.db.prepare('SELECT stored FROM steward_serve_runs WHERE id = ?').get(runId) as { stored: number } | undefined;
      if (run === undefined) throw new Error('appendEvents: no such run');
      if (run.stored !== 1) throw new Error('appendEvents: an unstored run keeps no events');
      const ins = this.db.prepare('INSERT INTO steward_serve_run_events(run_id, seq, type, data_json, at) VALUES (?, ?, ?, ?, ?)');
      let n = 0;
      for (const e of events) {
        const r = redactEventData(e.data, runId, this.redact);
        n += r.redactions;
        ins.run(runId, e.seq, e.type, JSON.stringify(r.data), e.at);
      }
      if (n > 0) this.db.prepare('UPDATE steward_serve_runs SET redactions = redactions + ? WHERE id = ?').run(n, runId);
    });
    tx();
  }

  async redactDeltaRows(runId: string, rows: ReadonlyArray<{ seq: number; raw: string }>): Promise<void> {
    if (rows.length === 0) return;
    const ordered = [...rows].sort((a, b) => a.seq - b.seq);
    let red: { texts: string[]; redactions: number };
    try { red = redactAcross(ordered.map((r) => r.raw), 'serve.event', runId, this.redact); } catch { red = { texts: ordered.map(() => REDACTION_FAILED), redactions: ordered.length }; }
    const tx = this.db.transaction(() => {
      const get = this.db.prepare(`SELECT data_json FROM steward_serve_run_events WHERE run_id = ? AND seq = ? AND type = 'text.delta'`);
      const set = this.db.prepare('UPDATE steward_serve_run_events SET data_json = ? WHERE run_id = ? AND seq = ?');
      ordered.forEach((r, i) => {
        const cur = get.get(runId, r.seq) as { data_json: string } | undefined;
        if (cur === undefined) return;
        set.run(JSON.stringify({ ...(JSON.parse(cur.data_json) as Record<string, unknown>), delta: red.texts[i] }), runId, r.seq);
      });
    });
    tx();
  }

  async readEvents(runId: string, afterSeq: number, limit: number): Promise<RunEvent[]> {
    const rows = this.db.prepare('SELECT seq, type, data_json, at FROM steward_serve_run_events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .all(runId, afterSeq, limit) as { seq: number; type: string; data_json: string; at: number }[];
    return rows.map((r) => ({ seq: r.seq, type: r.type, data: JSON.parse(r.data_json) as unknown, at: r.at }));
  }

  async listRuns(caller: string, page: { limit: number; cursor?: string }): Promise<RunPage> {
    const cur = page.cursor !== undefined ? decodeCursor(page.cursor) : null;
    const rows = (cur === null
      ? this.db.prepare('SELECT * FROM steward_serve_runs WHERE caller = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(caller, page.limit + 1)
      : this.db.prepare(`SELECT * FROM steward_serve_runs WHERE caller = ? AND (created_at < ? OR (created_at = ? AND id < ?))
          ORDER BY created_at DESC, id DESC LIMIT ?`).all(caller, cur.createdAt, cur.createdAt, cur.id, page.limit + 1)) as Row[];
    const total = (this.db.prepare('SELECT count(*) AS n FROM steward_serve_runs WHERE caller = ?').get(caller) as { n: number }).n;
    const runs = rows.slice(0, page.limit).map(toRun);
    const last = runs[runs.length - 1];
    return { runs, total, nextCursor: rows.length > page.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  async recordSession(x: SessionIndexRow): Promise<void> {
    this.db.prepare('INSERT INTO steward_serve_sessions(id, caller, agent, created_at, metadata_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .run(x.id, x.caller, x.agent, x.createdAt, x.metadata !== undefined ? JSON.stringify(x.metadata) : null);
  }

  async sessionMetadata(id: string): Promise<Record<string, string> | null> {
    const row = this.db.prepare('SELECT metadata_json FROM steward_serve_sessions WHERE id = ?').get(id) as { metadata_json: string | null } | undefined;
    return row === undefined ? null : row.metadata_json === null ? {} : JSON.parse(row.metadata_json) as Record<string, string>;
  }

  async setSessionMetadata(id: string, metadata: Record<string, string>): Promise<boolean> {
    return this.db.prepare('UPDATE steward_serve_sessions SET metadata_json = ? WHERE id = ?').run(JSON.stringify(metadata), id).changes === 1;
  }

  async endSession(id: string, at: number): Promise<void> {
    this.db.prepare('UPDATE steward_serve_sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(at, id);
  }

  async touchSession(id: string, at: number): Promise<void> {
    this.db.prepare('UPDATE steward_serve_sessions SET last_active_at = MAX(COALESCE(last_active_at, 0), ?) WHERE id = ?').run(at, id);
  }

  async idleSessions(before: number, limit: number): Promise<string[]> {
    return (this.db.prepare(`SELECT s.id FROM steward_serve_sessions s WHERE COALESCE(s.last_active_at, s.created_at) < ?
      AND NOT EXISTS (SELECT 1 FROM steward_serve_runs r WHERE r.session_id = s.id AND r.status IN ('queued','running','waiting_approval','interrupted'))
      ORDER BY COALESCE(s.last_active_at, s.created_at), s.id LIMIT ?`).all(before, limit) as { id: string }[]).map((r) => r.id);
  }

  async claimIdleSession(id: string, before: number, at: number): Promise<boolean> {
    return this.db.prepare(`UPDATE steward_serve_sessions SET ended_at = COALESCE(ended_at, ?) WHERE id = ? AND COALESCE(last_active_at, created_at) < ?
      AND NOT EXISTS (SELECT 1 FROM steward_serve_runs r WHERE r.session_id = steward_serve_sessions.id AND r.status IN ('queued','running','waiting_approval','interrupted'))`).run(at, id, before).changes === 1;
  }

  async forgetSession(id: string): Promise<void> {
    this.db.prepare('DELETE FROM steward_serve_sessions WHERE id = ?').run(id);
  }

  async deleteRun(id: string): Promise<boolean> {
    return this.db.transaction(() => {
      this.db.prepare('DELETE FROM steward_serve_run_events WHERE run_id = ?').run(id);
      this.db.prepare('DELETE FROM steward_serve_idempotency WHERE target_id = ?').run(id);
      return this.db.prepare('DELETE FROM steward_serve_runs WHERE id = ?').run(id).changes === 1;
    })();
  }

  async listSessions(caller: string, page: { limit: number; cursor?: string }): Promise<SessionPage> {
    const cur = page.cursor !== undefined ? decodeCursor(page.cursor) : null;
    type S = { id: string; caller: string; agent: string; created_at: number };
    const rows = (cur === null
      ? this.db.prepare('SELECT id, caller, agent, created_at FROM steward_serve_sessions WHERE caller = ? AND ended_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?').all(caller, page.limit + 1)
      : this.db.prepare(`SELECT id, caller, agent, created_at FROM steward_serve_sessions WHERE caller = ? AND ended_at IS NULL
          AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?`).all(caller, cur.createdAt, cur.createdAt, cur.id, page.limit + 1)) as S[];
    const total = (this.db.prepare('SELECT count(*) AS n FROM steward_serve_sessions WHERE caller = ? AND ended_at IS NULL').get(caller) as { n: number }).n;
    const sessions = rows.slice(0, page.limit).map((r) => ({ id: r.id, caller: r.caller, agent: r.agent, createdAt: Number(r.created_at) }));
    const last = sessions[sessions.length - 1];
    return { sessions, total, nextCursor: rows.length > page.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  async claimIdempotency(c: IdempotencyClaim): Promise<IdempotencyResult> {
    const tx = this.db.transaction((): IdempotencyResult => {
      const ins = this.db.prepare(`INSERT INTO steward_serve_idempotency(caller, key, body_sha256, target_id, stored, created_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(caller, key) DO NOTHING`).run(c.caller, c.key, c.bodySha256, c.targetId, c.stored ? 1 : 0, c.createdAt);
      const row = this.db.prepare('SELECT body_sha256, target_id, answer_json FROM steward_serve_idempotency WHERE caller = ? AND key = ?')
        .get(c.caller, c.key) as { body_sha256: string; target_id: string; answer_json: string | null };
      return {
        created: ins.changes === 1, targetId: row.target_id, bodyMatches: row.body_sha256 === c.bodySha256,
        answer: row.answer_json === null ? null : JSON.parse(row.answer_json) as unknown,
      };
    });
    return tx();
  }

  async completeIdempotency(caller: string, key: string, answer: Record<string, unknown>): Promise<void> {
    const tx = this.db.transaction(() => {
      const row = this.db.prepare('SELECT stored FROM steward_serve_idempotency WHERE caller = ? AND key = ?').get(caller, key) as { stored: number } | undefined;
      if (row === undefined) return;
      const keep = row.stored === 1 ? answer : minimalAnswer(answer);
      this.db.prepare('UPDATE steward_serve_idempotency SET answer_json = ? WHERE caller = ? AND key = ?').run(JSON.stringify(keep), caller, key);
    });
    tx();
  }

  async releaseIdempotency(caller: string, key: string, targetId: string): Promise<void> {
    this.db.prepare('DELETE FROM steward_serve_idempotency WHERE caller = ? AND key = ? AND target_id = ?').run(caller, key, targetId);
  }

  async recoverAfterRestart(now: number): Promise<Recovery> {
    const tx = this.db.transaction((): Recovery => {
      const before = (this.db.prepare(`SELECT * FROM steward_serve_runs WHERE stored = 1 AND status = 'interrupted' ORDER BY created_at, id`).all() as Row[]).map(toRun);
      const unstored = (this.db.prepare(`SELECT id FROM steward_serve_runs WHERE stored = 0 AND status IN ${OPEN}`).all() as { id: string }[]).map((r) => r.id);
      this.db.prepare(`UPDATE steward_serve_runs SET status = 'failed', error_code = ?, stop_reason = 'restarted', ended_at = ? WHERE stored = 0 AND status IN ${OPEN}`).run(RESTARTED_CODE, now);
      const cut = (this.db.prepare(`SELECT id FROM steward_serve_runs WHERE stored = 1 AND status IN ('running','waiting_approval')`).all() as { id: string }[]).map((r) => r.id);
      this.db.prepare(`UPDATE steward_serve_runs SET status = 'interrupted', error_code = ?, stop_reason = 'restarted' WHERE stored = 1 AND status IN ('running','waiting_approval')`).run(RESTARTED_CODE);
      const queued = (this.db.prepare(`SELECT * FROM steward_serve_runs WHERE stored = 1 AND status = 'queued' ORDER BY created_at, id`).all() as Row[]).map(toRun);
      return { requeued: queued, interrupted: cut.map((id) => this.mustGet(id)), interruptedBefore: before, failedUnstored: unstored.map((id) => this.mustGet(id)) };
    });
    return tx();
  }

  async purge(o: PurgeOptions): Promise<{ events: number; runs: number; idempotency: number }> {
    const batch = o.batch ?? PURGE_DEFAULTS.batch;
    const eventsBefore = o.now - (o.eventsAfterEndMs ?? PURGE_DEFAULTS.eventsAfterEndMs);
    const runsBefore = o.now - (o.runsMs ?? PURGE_DEFAULTS.runsMs);
    const idemBefore = o.now - (o.idempotencyMs ?? PURGE_DEFAULTS.idempotencyMs);
    const between = o.between ?? yieldToLoop;
    // review L7: better-sqlite3 is synchronous, so each batch holds the event loop; yield between batches
    const loop = async (sql: string, ...args: unknown[]): Promise<number> => {
      const st = this.db.prepare(sql);
      let total = 0;
      for (;;) { const n = st.run(...args, batch).changes; total += n; if (n < batch) return total; await between(); }
    };
    let events = await loop(`DELETE FROM steward_serve_run_events WHERE rowid IN (SELECT e.rowid FROM steward_serve_run_events e
      JOIN steward_serve_runs r ON r.id = e.run_id WHERE r.ended_at IS NOT NULL AND r.ended_at < ? LIMIT ?)`, eventsBefore);
    // events of runs about to be purged go first, so no event outlives its run
    events += await loop(`DELETE FROM steward_serve_run_events WHERE rowid IN (SELECT e.rowid FROM steward_serve_run_events e
      JOIN steward_serve_runs r ON r.id = e.run_id WHERE r.created_at < ? LIMIT ?)`, runsBefore);
    const runs = await loop('DELETE FROM steward_serve_runs WHERE rowid IN (SELECT rowid FROM steward_serve_runs WHERE created_at < ? LIMIT ?)', runsBefore);
    const idempotency = await loop('DELETE FROM steward_serve_idempotency WHERE rowid IN (SELECT rowid FROM steward_serve_idempotency WHERE created_at < ? LIMIT ?)', idemBefore);
    return { events, runs, idempotency };
  }

  async dumpRows(): Promise<unknown[]> {
    return ['steward_serve_runs', 'steward_serve_run_events', 'steward_serve_idempotency']
      .flatMap((t) => this.db.prepare(`SELECT * FROM ${t}`).all());
  }

  async close(): Promise<void> {
    if (this.db.open) this.db.close();
  }
}
