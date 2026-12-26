/** steward serve — the run store contract (plan D13, §7, OQ2, D11). One store per serve process (a lease row refuses a
 *  second process on the same store, `SERVE_STORE_LEASED`), implemented for SQLite (`./store-sqlite.ts`) and PostgreSQL
 *  (`./store-postgres.ts`) with the same tables and the same contract suite (`test/serve-store.test.ts`).
 *
 *  The store itself enforces the content rules, so no caller can get them wrong:
 *  - every text it writes (the answer, every string inside event data) is redacted whole (`redactAcross`: the
 *    built-ins over the entire text, never a window that cuts it; review H2) with the app's function after; the run row counts the replacements (`redactions`); a text whose app redaction throws is replaced whole;
 *  - a run keeps an error CODE only, never a message;
 *  - an unstored run (`store: false`) keeps metadata only: no `metadata`, no `answer`, no events (appending throws),
 *    and its idempotency row keeps `{ id, status }` only. */

import { hostname } from 'node:os';
import { ServeStartupError } from './config.ts';
import { createHash } from 'node:crypto';
import { RedactError, findBuiltins, sanitizeText, type RedactFn } from '../console/redact.ts';

export type RunStatus = 'queued' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type RunMode = 'wait' | 'stream' | 'background';
export const TERMINAL_STATUSES: readonly RunStatus[] = Object.freeze(['succeeded', 'failed', 'cancelled']);
export const RESTARTED_CODE = 'SERVE_RESTARTED';

export interface RunUsage { input: number; cacheRead: number; cacheWrite: number; output: number }

export interface RunRow {
  id: string;
  sessionId: string | null;
  agent: string;
  agentVersion: string | null;
  /** the principal id (`key:<keyId>`, `static`, `local`) */
  caller: string;
  status: RunStatus;
  mode: RunMode;
  stored: boolean;
  inputBytes: number;
  /** redacted; always null for an unstored run */
  answer: string | null;
  redactions: number;
  errorCode: string | null;
  /** why the run stopped (null while it runs): what the API's `stopReason` says */
  stopReason: string | null;
  usage: RunUsage | null;
  costUsd: number | null;
  priced: boolean | null;
  hops: number | null;
  /** always null for an unstored run */
  metadata: Record<string, string> | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** the session message holding this run's input; null for unstored runs and rows written before schema 4 */
  inputMessageId: string | null;
  /** the OpenAI adapter's `previous_response_id` of this run (stored runs; schema 6) */
  previousResponseId: string | null;
  /** created with `background` and `stream`: its stream can be read again (`starting_after`; schema 8) */
  resumableStream: boolean;
  /** what reached the model besides the input (schema 9; null before): the params sent (the caller's opted-in ones
   *  over the agent's own) and the caller's instructions, redacted (stored runs only) */
  applied: AppliedRequest | null;
}

export interface AppliedRequest { params: Record<string, string | number>; instructions?: string }

export interface NewRun {
  id: string;
  sessionId: string | null;
  agent: string;
  agentVersion?: string;
  caller: string;
  mode: RunMode;
  stored: boolean;
  inputBytes: number;
  metadata?: Record<string, string>;
  createdAt: number;
  /** the session message holding this run's input (stored runs): resume reads exactly that message (review H1) */
  inputMessageId?: string;
  /** the OpenAI adapter's `previous_response_id` (stored runs only) */
  previousResponseId?: string;
  /** created with `background` and `stream` */
  resumableStream?: boolean;
  applied?: AppliedRequest;
}

/** why a run stopped. `answered` (the model's answer), `answered-at-wall` (the final answer the loop asked for at its
 *  wall), the loop's own causes (`budget-hop`, `budget-wall`, `budget-token`, `budget-console`, `provider`,
 *  `tool-invalid`, `hook-denied`), `key-revoked` (serve's key guard: the run's serve key was revoked), `hold-max` (serve's hold maximum cut an unstored wait: SERVE_HOLD_MAX), `cancelled`,
 *  `restarted` (the process stopped under it: interrupted or SERVE_RESTARTED), `internal` */
export type StopReason =
  | 'answered' | 'answered-at-wall' | 'budget-hop' | 'budget-wall' | 'budget-token' | 'budget-console' | 'provider'
  | 'tool-invalid' | 'hook-denied' | 'key-revoked' | 'hold-max' | 'cancelled' | 'restarted' | 'internal';

export interface RunEnd {
  status: 'succeeded' | 'failed' | 'cancelled';
  stopReason?: StopReason;
  answer?: string;
  errorCode?: string;
  usage?: RunUsage;
  costUsd?: number;
  priced?: boolean;
  hops?: number;
  endedAt: number;
}

export interface RunEvent { seq: number; type: string; data: unknown; at: number }

export interface IdempotencyClaim {
  caller: string;
  key: string;
  /** `canonicalSha256` of the request body */
  bodySha256: string;
  /** the run (or session) this request creates if it wins */
  targetId: string;
  stored: boolean;
  createdAt: number;
}

export interface IdempotencyResult {
  /** true: this request owns the key and creates `targetId`; false: a replay of the first request */
  created: boolean;
  /** the first request's target */
  targetId: string;
  /** false → answer `422 IDEMPOTENCY_MISMATCH` */
  bodyMatches: boolean;
  /** the first request's answer once completed (unstored: `{ id, status }` only) */
  answer: unknown;
}

export interface RunPage { runs: RunRow[]; total: number; nextCursor: string | null }

/** serve's index of the sessions it created, per caller (`GET /v1/sessions`); the messages live in the session Storage */
export interface SessionIndexRow { id: string; caller: string; agent: string; createdAt: number; metadata?: Record<string, string> }
export interface SessionPage { sessions: SessionIndexRow[]; total: number; nextCursor: string | null }

export interface PurgeOptions {
  now: number;
  /** rows per statement (default 5,000, p6) */
  batch?: number;
  /** default 24 h after the run ends */
  eventsAfterEndMs?: number;
  /** default 30 days after creation */
  runsMs?: number;
  /** default 24 h after creation */
  idempotencyMs?: number;
  /** awaited between two batches (review L7: default one turn of the event loop, so requests are answered while a
   *  large purge runs; tests gate it) */
  between?: () => Promise<void>;
}

/** one turn of the event loop */
export const yieldToLoop = (): Promise<void> => new Promise((r) => { setImmediate(r); });

export interface Recovery {
  /** stored `queued` runs: start them again */
  requeued: RunRow[];
  /** stored `running`/`waiting_approval` runs, now `interrupted` (`SERVE_RESTARTED`), resumable */
  interrupted: RunRow[];
  /** stored runs already `interrupted` before this start (a graceful drain cut them): resumable like `interrupted` */
  interruptedBefore: RunRow[];
  /** unstored runs that had not ended: now `failed` (`SERVE_RESTARTED`); their input is gone */
  failedUnstored: RunRow[];
}

export interface RunStore {
  /** create the tables, check the schema version and take the lease (`SERVE_STORE_LEASED` when another live owner holds it) */
  open(owner: string, leaseMs: number, now: number): Promise<void>;
  /** extend the lease; false when another process took it over */
  renewLease(now: number): Promise<boolean>;
  releaseLease(): Promise<void>;
  createRun(r: NewRun): Promise<RunRow>;
  /** review H2: re-redact a run's stored `text.delta` rows as one text, from their raw texts (in seq order), so the rows
   *  joined equal the stored answer redacted whole (a key split across two rows is replaced once, in the row where it
   *  starts). Only rows that exist are touched; their other data fields are kept. */
  redactDeltaRows(runId: string, rows: ReadonlyArray<{ seq: number; raw: string }>): Promise<void>;
  getRun(id: string): Promise<RunRow | null>;
  /** a non-terminal status change; `running` sets `startedAt` once and clears an `interrupted` code; null when the run
   *  is missing or already ended */
  setStatus(id: string, status: 'running' | 'waiting_approval' | 'queued', at: number): Promise<RunRow | null>;
  /** a stored open run becomes `interrupted` with `code` (resumable: `setStatus(…, 'running')` continues it); null when
   *  the run is missing, ended or unstored (an unstored run can't resume: end it `failed` instead) */
  interruptRun(id: string, code: string): Promise<RunRow | null>;
  /** end a run once; null when it is missing or already ended (the fence) */
  finishRun(id: string, end: RunEnd): Promise<RunRow | null>;
  /** stored runs only (throws for an unstored run) */
  appendEvents(runId: string, events: readonly RunEvent[]): Promise<void>;
  readEvents(runId: string, afterSeq: number, limit: number): Promise<RunEvent[]>;
  /** the highest stored event seq of a run (0 when none): a resumed run numbers its events after it */
  lastEventSeq(runId: string): Promise<number>;
  listRuns(caller: string, page: { limit: number; cursor?: string }): Promise<RunPage>;
  recordSession(s: SessionIndexRow): Promise<void>;
  /** a session's metadata (OpenAI conversations keep it): {} when it has none, null when the session is not indexed */
  sessionMetadata(id: string): Promise<Record<string, string> | null>;
  /** replace a session's metadata whole; false when the session is not indexed */
  setSessionMetadata(id: string, metadata: Record<string, string>): Promise<boolean>;
  /** a deleted session leaves the list (its row stays, marked ended) */
  endSession(id: string, at: number): Promise<void>;
  /** a run started or ended in the session: its idle time counts from `at` */
  touchSession(id: string, at: number): Promise<void>;
  /** sessions idle since before `before` (last activity, else creation) with no open run (queued, running, waiting
   *  for approval, interrupted), ended ones included; at most `limit`, oldest first */
  idleSessions(before: number, limit: number): Promise<string[]>;
  /** mark an idle session ended if it still is idle with no open run (compare-and-set); true when it is */
  claimIdleSession(id: string, before: number, at: number): Promise<boolean>;
  /** drop a session's index row (after its transcript is deleted) */
  forgetSession(id: string): Promise<void>;
  /** S3 review M6 (`DELETE /v1/responses/{id}`): delete an ended run, its events and the idempotency keys naming it, in
   *  one transaction; false when there is no such run. The caller checks the run has ended. */
  deleteRun(id: string): Promise<boolean>;
  /** the caller's open sessions, newest first; a cursor that does not decode is the caller's error (check first) */
  listSessions(caller: string, page: { limit: number; cursor?: string }): Promise<SessionPage>;
  claimIdempotency(c: IdempotencyClaim): Promise<IdempotencyResult>;
  completeIdempotency(caller: string, key: string, answer: Record<string, unknown>): Promise<void>;
  /** undo a won claim whose create was refused before its target existed (only while it still names `targetId`) */
  releaseIdempotency(caller: string, key: string, targetId: string): Promise<void>;
  recoverAfterRestart(now: number): Promise<Recovery>;
  purge(o: PurgeOptions): Promise<{ events: number; runs: number; idempotency: number }>;
  /** every row of the serve tables (support dumps and leak tests) */
  dumpRows(): Promise<unknown[]>;
  close(): Promise<void>;
}

export const SERVE_STORE_SCHEMA = 9;
/** additive migrations: `to` is the schema a step brings the store to (schema 1 is the first DDL) */
export const SERVE_STORE_MIGRATIONS: readonly { to: number; sql: string }[] = Object.freeze([
  { to: 2, sql: 'ALTER TABLE steward_serve_runs ADD COLUMN stop_reason TEXT' },
  // BIGINT is SQLite's INTEGER affinity too, so one statement serves both stores
  { to: 3, sql: 'CREATE TABLE IF NOT EXISTS steward_serve_sessions(id TEXT PRIMARY KEY, caller TEXT NOT NULL, agent TEXT NOT NULL, created_at BIGINT NOT NULL, ended_at BIGINT)' },
  { to: 3, sql: 'CREATE INDEX IF NOT EXISTS steward_serve_sessions_caller ON steward_serve_sessions(caller, created_at DESC, id DESC) WHERE ended_at IS NULL' },
  // review H1: a run is pinned to its own input message
  { to: 4, sql: 'ALTER TABLE steward_serve_runs ADD COLUMN input_message_id TEXT' },
  // review round 2: a session's last activity (a run started or ended in it), for the optional idle TTL
  { to: 5, sql: 'ALTER TABLE steward_serve_sessions ADD COLUMN last_active_at BIGINT' },
  // S3: a Response names the one it continues (`previous_response_id`), also when read back later
  { to: 6, sql: 'ALTER TABLE steward_serve_runs ADD COLUMN previous_response_id TEXT' },
  // S3: an OpenAI conversation's metadata (up to 16 string pairs), kept on serve's own sessions index
  { to: 7, sql: 'ALTER TABLE steward_serve_sessions ADD COLUMN metadata_json TEXT' },
  // S3: only a response created with background + stream streams again (OpenAI's rule); 1 or null, both stores
  { to: 8, sql: 'ALTER TABLE steward_serve_runs ADD COLUMN resumable_stream BIGINT' },
  // S3 review L1: the params and instructions that reached the model, echoed on the Response
  { to: 9, sql: 'ALTER TABLE steward_serve_runs ADD COLUMN applied_json TEXT' },
]);
export const DAY_MS = 86_400_000;
export const PURGE_DEFAULTS = Object.freeze({ batch: 5_000, eventsAfterEndMs: DAY_MS, runsMs: 30 * DAY_MS, idempotencyMs: DAY_MS });

// ---------------------------------------------------------------------------------------------------------------
// shared helpers

/** review L2: may a lease `owner` (`host:pid:nonce`, as `steward serve` writes it) be taken over before it expires?
 *  Only when it names this host and its pid no longer exists (`kill(pid, 0)` → ESRCH), as a PID lock file or
 *  Postgres' postmaster.pid is judged. Another host, an unparsable owner, or a live pid: no. */
export function leaseHolderGone(owner: string, host: string = hostname()): boolean {
  const m = /^(.+):(\d+):[^:]*$/.exec(owner);
  if (m === null || m[1] !== host) return false;
  const pid = Number(m[2]);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try { process.kill(pid, 0); return false; } catch (e) { return (e as { code?: string }).code === 'ESRCH'; }
}

/** the refusal for a store another process holds: who, and until when */
export function leasedError(owner: string, until: number, now: number): ServeStartupError {
  const holder = /^(.+:\d+):[^:]*$/.exec(owner)?.[1] ?? 'another process';
  const secs = Math.max(0, Math.ceil((until - now) / 1_000));
  return new ServeStartupError('SERVE_STORE_LEASED', `storage: held by ${holder} until ${new Date(until).toISOString()} (${secs} s); one process per store; if that process is gone, start again after that`);
}

/** SHA-256 of canonical JSON (object keys sorted at every level); compare bodies by this, never by stored text */
export function canonicalSha256(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v), 'utf8').digest('hex');
}
function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

/** what a store writes when the app's redaction fails: never the text */
export const REDACTION_FAILED = '[REDACTION FAILED]';

/** redact one stored text: built-ins, then the app's function (`info.kind` is `serve.answer` or `serve.event`; a
 *  store write belongs to no span, so `spanId` is empty) */
export function redactStored(text: string, kind: string, runId: string, appFn: RedactFn | undefined): { text: string; redactions: number } {
  try {
    const parts = redactAcross([text], kind, runId, appFn);
    return { text: parts.texts[0]!, redactions: parts.redactions };
  } catch {
    return { text: REDACTION_FAILED, redactions: 1 };
  }
}

/** Review H2: serve's stored texts are redacted WHOLE — never through content capture's 72 KiB window, which cuts
 *  what it can't see. The built-ins run once over the joined text (they are linear, and a match found on the whole text
 *  never needs stitching: a PEM block or a key can run across any boundary); then each part gets its own share: a
 *  match's marker sits in the part where it starts and its text is removed from every part it covers, so the parts
 *  joined equal the whole text redacted. The app's function runs on each part after that. Throws like `redactText`. */
export function redactAcross(parts: readonly string[], kind: string, runId: string, appFn: RedactFn | undefined): { texts: string[]; redactions: number } {
  const clean = parts.map((p) => sanitizeText(p).text); // length-preserving, so offsets hold
  const matches = findBuiltins(clean.join(''));
  const out: string[] = [];
  let base = 0;
  let mi = 0;
  for (const part of clean) {
    const end = base + part.length;
    let s = '';
    let at = base;
    while (mi < matches.length && matches[mi]!.start < end) {
      const m = matches[mi]!;
      if (m.start >= at) { s += part.slice(at - base, m.start - base) + `[REDACTED:${m.cls}]`; }
      at = Math.max(at, Math.min(m.end, end));
      if (m.end > end) break; // it goes on in the next part
      mi += 1;
    }
    if (at < end) s += part.slice(at - base);
    out.push(s);
    base = end;
  }
  if (appFn !== undefined) {
    for (let i = 0; i < out.length; i++) {
      let answer: unknown;
      try { answer = appFn(out[i]!, { kind, runId, spanId: '' }); } catch { throw new RedactError(`the app's redact function threw (${kind})`); }
      if (typeof answer !== 'string') throw new RedactError(`the app's redact function returned ${answer === null ? 'null' : typeof answer} (${kind})`);
      out[i] = sanitizeText(answer).text;
    }
  }
  return { texts: out, redactions: matches.length };
}

/** redact every string inside an event's data (deltas, tool IO, a run.end's answer) */
export function redactEventData(data: unknown, runId: string, appFn: RedactFn | undefined): { data: unknown; redactions: number } {
  let n = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') { const r = redactStored(v, 'serve.event', runId, appFn); n += r.redactions; return r.text; }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { data: walk(data), redactions: n };
}

/** the idempotency answer an unstored run may keep */
export function minimalAnswer(answer: Record<string, unknown>): Record<string, unknown> {
  return { id: answer['id'], status: answer['status'] };
}

export function encodeCursor(createdAt: number, id: string): string {
  return Buffer.from(`${createdAt}:${id}`, 'utf8').toString('base64url');
}
export function decodeCursor(c: string): { createdAt: number; id: string } | null {
  const t = Buffer.from(c, 'base64url').toString('utf8');
  const i = t.indexOf(':');
  if (i <= 0) return null;
  const createdAt = Number(t.slice(0, i));
  if (!Number.isSafeInteger(createdAt)) return null;
  return { createdAt, id: t.slice(i + 1) };
}
