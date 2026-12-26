/** steward serve — the run manager (plan §12b, §7, D9–D11, OQ2).
 *
 *  `start()` resolves the agent, claims the `Idempotency-Key` (a replay attaches to the first run; another body is a
 *  mismatch), enforces one active run per stored session, writes the run row (`queued`) and runs it in the background:
 *  `running` → `runLoop` → `succeeded` / `failed` (error code only) / `cancelled` (the caller's abort). Live events get
 *  a per-run sequence; deltas are persisted coalesced through `DeltaCoalescer` (stored runs only) and every event and
 *  row boundary goes to an in-memory ring per live run, so a subscriber that joins late replays from the ring and SSE
 *  ids only ever name stored rows.
 *
 *  Unstored runs (`stored: false`, §7, S1 review N1): their conversation lives in a per-run in-memory
 *  `SqliteStorage(':memory:')` closed at the end; a named session is read for history but never written; the run row
 *  keeps metadata only; `skipContent()` answers the Console exporter's `content.skip` for their traces, so neither
 *  their content nor (as history) a later stored run's input carries their text. Their answer is kept in memory for a
 *  short time for the live answer only (`liveAnswer`). */

import { randomBytes } from 'node:crypto';
import { runLoop, LoopError, DEFAULT_BUDGET, type LoopDeps, type LoopErrorCause } from '../loop.ts';
import { SqliteStorage } from '../memory/sqlite.ts';
import type { Storage } from '../memory/contract.ts';
import type { ImagePart, ProviderMessage } from '../provider/types.ts';
import type { ModelParams } from '../provider/params.ts';
import { acceptedParamsOf, loggableKey, modelProblem, paramsForRun, providerForRun, readsImages, sendsImageDetail, imageCooldownMs } from './models.ts';
import { READ_ONLY } from '../tools.ts';
import { toolFromRegistry } from '../transport/loop-adapter.ts';
import type { Telemetry } from '../telemetry/hooks.ts';
import type { StewardEvent } from '../telemetry/events.ts';
import { newTraceId } from '../telemetry/ids.ts';
import { DeltaCoalescer } from './coalesce.ts';
import type { ServeCodeAgent, ServeDefinition } from './define.ts';
import type { AgentLoader, AgentSnapshot } from '../console/agents.ts';
import { RESTARTED_CODE as RESTARTED, redactStored, type AppliedRequest, type Recovery, type StopReason, type RunUsage, type RunEvent, type RunMode, type RunRow, type RunStore } from './store.ts';
import { errorClass } from './node-version.ts';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
/** `<prefix>_<26 [0-9a-z]>` */
export function newId(prefix: 'run' | 'sess'): string {
  return `${prefix}_${Array.from(randomBytes(26), (b) => ALPHABET[b % 36]).join('')}`;
}

/** an unstored `wait` stopped because serve's hold maximum (STEWARD_SERVE_HOLD_MAX_S) cut the agent's wall short —
 *  not the agent's own budget (§6.2a, §13d) */
export const HOLD_MAX_CODE = 'SERVE_HOLD_MAX';

export interface RunCaller { id: string; keyId?: string }

function stopReasonOf(cause: LoopErrorCause): StopReason {
  return cause === 'caller-abort' ? 'cancelled' : cause;
}

/** OQ2: an agent may set `resumeOnRestart` only when every tool it lists is safe to repeat — a `read` code tool or one
 *  marked `idempotent: true`. Anything else (a draft/act tool without the mark, an MCP tool, whose side effects serve
 *  can't know) could repeat a side effect when the cut run runs its turn again. Returns the startup refusal, or null. */
export function resumeOnRestartProblem(def: ServeDefinition): string | null {
  for (const [name, a] of Object.entries(def.agents)) {
    if (a.resumeOnRestart !== true) continue;
    const tools = 'tools' in a && Array.isArray(a.tools) ? a.tools : [];
    for (const t of tools) {
      const tool = def.tools?.get(t);
      if (tool === undefined) return `agents.${name}: resumeOnRestart needs every tool to be safe to repeat; "${t}" is not a code tool marked idempotent: true (MCP tools never are)`;
      if (tool.permission !== 'read' && tool.idempotent !== true) return `agents.${name}: resumeOnRestart needs every tool to be safe to repeat; "${t}" (${tool.permission}) is not marked idempotent: true`;
    }
  }
  return null;
}

export type ResumeResult = 'started' | 'finished' | 'busy' | 'not_resumable' | 'agent_unavailable';

/** a served agent as one run uses it: a code agent as written; a Console agent as its loaded version (or fallback) */
interface ResolvedAgent { agent: RunAgent; ref: { id: string; version?: string }; version?: string }
/** an agent as a run uses it: a Console version also carries its params */
type RunAgent = ServeCodeAgent & { params?: ModelParams };

export interface RunRequest {
  caller: RunCaller;
  agent: string;
  input: string;
  mode: RunMode;
  stored: boolean;
  metadata?: Record<string, string>;
  /** a session the caller owns (the route checks ownership); unstored runs only read it */
  sessionId?: string;
  idempotency?: { key: string; bodySha256: string };
  /** clamp the agent's wall to this (an unstored `wait` holds at most STEWARD_SERVE_HOLD_MAX_S, §6.2a) */
  wallCapMs?: number;
  /** a resumed run: its input message in the session (history is what came before it) */
  inputMessageId?: string;
  /** OpenAI adapter: the response this one continues (kept on the run row) */
  previousResponseId?: string;
  /** OpenAI adapter: background + stream (its stream can be read again) */
  resumableStream?: boolean;
  /** OpenAI adapter: messages the caller sent before the turn (a stored run adds them to its session before the
   *  turn; an unstored run uses them as history in memory only) */
  history?: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  /** OpenAI adapter, opted in by the agent (`callerParams`): appended to the agent's system prompt for this run */
  instructions?: string;
  /** OpenAI adapter, opted in by the agent: model params over the agent's own for this run */
  params?: ModelParams;
  /** pictures riding the turn (never stored) */
  images?: ImagePart[];
}

export type StartResult =
  | { kind: 'started' | 'attached'; run: RunRow }
  | { kind: 'mismatch' | 'unknown_agent' | 'session_busy' | 'session_not_found' | 'agent_unavailable' }
  /** a caller's parameter (`RunRequest.params`) the run's model doesn't take, or a value outside its range */
  | { kind: 'param_refused'; key: string; problem: 'unsupported' | 'above' | 'below' | 'invalid'; integer: boolean; limit?: number }
  | { kind: 'images_refused' }
  | { kind: 'image_detail_refused' }
  | { kind: 'models_cooling'; retryAfterS: number };

export type RunMessage =
  | { kind: 'event'; event: RunEvent }
  /** a stored-row boundary: SSE writes `id: seq` (re-join resumes only here) */
  | { kind: 'boundary'; seq: number }
  | { kind: 'end'; run: RunRow };

export interface RunManagerOptions {
  store: RunStore;
  /** stored sessions */
  sessions: Storage;
  def: ServeDefinition;
  log: (line: string) => void;
  telemetry?: Telemetry;
  coalesce?: { maxBytes?: number; maxMs?: number };
  now?: () => number;
  /** Console agents' loaders by agent name (`steward serve` starts them); a Console agent with no snapshot yet is
   *  `agent_unavailable` */
  consoleAgents?: ReadonlyMap<string, AgentLoader>;
  /** how long an ended run's ring and live answer stay readable (default 60 s) */
  keepEndedMs?: number;
}

interface Live {
  /** waits for the stored-row writes queued so far (a row's boundary is published when it closes, before its write) */
  drainRows?: () => Promise<void>;
  id: string;
  caller: string;
  stored: boolean;
  sessionId: string | null;
  traceId: string;
  ac: AbortController;
  seq: number;
  ring: RunMessage[];
  listeners: Set<(m: RunMessage) => void>;
  done: Promise<RunRow>;
  ended: RunRow | null;
  answer: string | null;
  /** review L1: the params and instructions that reached the model (an unstored run's live here only) */
  applied?: AppliedRequest;
  /** the text streamed so far (a hold cut answers it: plan §6.2a adapter row, "the output so far") */
  partial?: string;
  status: 'queued' | 'running' | 'waiting_approval';
  /** the agent's name (approvals are per agent) */
  agent: string;
  /** the trace's agent: the name for a code agent, `{ id, version }` of the Console snapshot for a Console agent */
  ref: { id: string; version?: string };
  /** approvals of this run waiting for a person now */
  waiting: number;
  /** aborted by the drain: ends `interrupted` (stored) or `failed` SERVE_RESTARTED (unstored), never cancelled */
  stopping: boolean;
  /** when the run's (clamped) wall ends, ms since the epoch */
  wallEndsAt: number;
  /** the run's event emitter (set while it executes): telemetry's model events join the run's stream through it */
  emit: ((type: string, data: unknown) => void) | null;
  /** usage and cost summed from the trace's model.end events (the run and the runs it starts) */
  meter: { seen: boolean; usage: RunUsage; usd: number; priced: boolean };
}

export class RunManager {
  private readonly o: RunManagerOptions;
  private readonly now: () => number;
  private readonly live = new Map<string, Live>();
  private readonly busySessions = new Map<string, string>();
  /** starts that won their Idempotency-Key claim and have not written their run row yet: a replay racing the row write
   *  waits on this instead of finding nothing (one process owns the store, so memory is authoritative) */
  private readonly pendingStarts = new Map<string, Promise<RunRow | null>>();
  private readonly unstoredTraces = new Set<string>();
  private readonly byTrace = new Map<string, Live>();
  private readonly kicked = new Map<string, number>();
  /** per Console agent: the last version whose model the provider serves (a later unservable one never runs) */
  private readonly lastGood = new Map<string, AgentSnapshot>();
  /** sessions the idle TTL is deleting now (review diff check): a create for one waits for the delete to land, then
   *  either finds the session kept or answers not found — never 409 for a session going away, never a run in it */
  private readonly expiring = new Map<string, Promise<void>>();
  /** log lines already written (once per agent + version / agent + param key) */
  private readonly loggedOnce = new Set<string>();
  private unstoredOpen = 0;
  private closing = false;

  constructor(o: RunManagerOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
  }

  /** a telemetry observer: the model events of a run's trace join its stream (no content: model, hop, status, usage,
   *  cost) and their usage and cost are summed onto the run row */
  readonly observe = (e: StewardEvent): void => {
    if (e.type !== 'model.start' && e.type !== 'model.end') return;
    const l = this.byTrace.get(e.traceId);
    if (l === undefined || l.ended !== null) return;
    if (e.type === 'model.start') { l.emit?.('model.start', { model: e.requestedModel, hop: e.hop }); return; }
    if (e.usage) {
      const m = l.meter;
      m.seen = true;
      m.usage = { input: m.usage.input + e.usage.input, cacheRead: m.usage.cacheRead + e.usage.cacheRead, cacheWrite: m.usage.cacheWrite + e.usage.cacheWrite, output: m.usage.output + e.usage.output };
      if (e.cost?.priced === true && typeof e.cost.usd === 'number') m.usd += e.cost.usd; else m.priced = false;
    }
    l.emit?.('model.end', {
      model: e.served?.model ?? e.requestedModel, hop: e.hop, status: e.status, ...(e.errorCode !== undefined ? { errorCode: e.errorCode } : {}),
      ...(e.usage ? { usage: e.usage } : {}), ...(e.cost ? { cost: e.cost } : {}),
    });
  };

  /** the caller (`key:<id>`, `static`, `local`) of the live run on this trace, or null (the key budget guard) */
  callerOfTrace(traceId: string): string | null {
    return this.byTrace.get(traceId)?.caller ?? null;
  }

  /** the approvals `tools` predicate (option 1): the calling run's OWN agent list decides; a call serve can't place
   *  on a run is gated (fail closed) */
  approvalGated(tool: string, ctx: { traceId: string }): boolean {
    const l = this.byTrace.get(ctx.traceId);
    if (l === undefined) return true;
    const a = this.o.def.agents[l.agent];
    return a !== undefined && Object.hasOwn(this.o.def.agents, l.agent) && (a.approvals?.tools ?? []).includes(tool);
  }

  /** approvals `onWait`: the run waits for a person (D12) */
  async onApprovalWait(info: { traceId: string; approvalId: string; tool: string; expiresAt: string }): Promise<void> {
    const l = this.byTrace.get(info.traceId);
    if (l === undefined || l.ended !== null) return;
    l.waiting += 1;
    l.emit?.('approval.waiting', { approvalId: info.approvalId, tool: info.tool, expiresAt: info.expiresAt });
    if (l.status !== 'waiting_approval') {
      l.status = 'waiting_approval';
      l.emit?.('run.status', { status: 'waiting_approval' });
      await this.o.store.setStatus(l.id, 'waiting_approval', this.now());
    }
  }

  /** approvals `onSettle`: the wait ended; the run goes on (running once no other approval of it waits) */
  async onApprovalSettle(info: { traceId: string; approvalId: string; outcome: string }): Promise<void> {
    const l = this.byTrace.get(info.traceId);
    if (l === undefined || l.ended !== null) return;
    l.waiting = Math.max(0, l.waiting - 1);
    l.emit?.('approval.settled', { approvalId: info.approvalId, outcome: info.outcome });
    if (l.waiting === 0 && l.status === 'waiting_approval') {
      l.status = 'running';
      l.emit?.('run.status', { status: 'running' });
      await this.o.store.setStatus(l.id, 'running', this.now());
    }
  }

  /** `ContentOptions.skip` for the Console exporter: true for the trace of an unstored run (and runs it spawns) */
  skipContent(ctx: { traceId: string }): boolean {
    return this.unstoredTraces.has(ctx.traceId);
  }

  openUnstoredSessions(): number { return this.unstoredOpen; }

  /** the answer of a live or recently ended run, from memory (the only place an unstored answer exists) */
  liveAnswer(runId: string): string | null { return this.live.get(runId)?.answer ?? null; }

  /** review M5: this process holds the run (live, or ended within its keep time): an unstored run's answer is here only */
  isHeld(runId: string): boolean { return this.live.has(runId); }

  /** review L1: a live run's applied params and instructions (null when it is not held here) */
  liveApplied(runId: string): AppliedRequest | null { return this.live.get(runId)?.applied ?? null; }

  get(runId: string): Promise<RunRow | null> { return this.o.store.getRun(runId); }

  /** a stored session with an active run (one at a time; LangGraph's default multitask strategy `reject`) */
  isSessionBusy(sessionId: string): boolean { return this.busySessions.has(sessionId); }

  /** resolves once every stored row of a live run that has closed so far is in the store (now for any other run) */
  async storedThrough(runId: string): Promise<void> {
    await this.live.get(runId)?.drainRows?.();
  }

  /** review round 2, the optional session idle TTL: delete the sessions idle since `now - ttlMs` (no run started or
   *  ended in them since; never one with an open run — queued, running, waiting, interrupted — nor one busy in this
   *  process). Each is claimed in the index (compare-and-set), its transcript deleted through the Storage, then its index
   *  row dropped; a failed delete leaves the row for the next purge. Answers how many were deleted. */
  async expireIdleSessions(now: number, ttlMs: number): Promise<number> {
    const del = this.o.sessions.deleteSession?.bind(this.o.sessions);
    if (del === undefined) return 0;
    const before = now - ttlMs;
    let deleted = 0;
    const skipped = new Set<string>();
    for (;;) {
      const ids = (await this.o.store.idleSessions(before, 500 + skipped.size)).filter((id) => !skipped.has(id));
      if (ids.length === 0) return deleted;
      for (const id of ids) {
        if (this.busySessions.has(id) || this.expiring.has(id)) { skipped.add(id); continue; }
        let done: () => void = () => {};
        this.expiring.set(id, new Promise<void>((r) => { done = r; }));
        try {
          if (!(await this.o.store.claimIdleSession(id, before, now))) { skipped.add(id); continue; }
          await del(id);
          await this.o.store.forgetSession(id);
          deleted += 1;
        } catch (e) {
          skipped.add(id);
          this.o.log(`serve: deleting an idle session failed (${errorClass(e)}); retried on the next purge`);
        } finally {
          this.expiring.delete(id);
          done();
        }
      }
    }
  }

  isLive(runId: string): boolean { const l = this.live.get(runId); return l !== undefined && l.ended === null; }

  /** S3 review M6 (`DELETE /v1/conversations/{id}`): delete a session and its transcript now (Storage.deleteSession) and
   *  forget its index row; never one with an open (or interrupted) run, guarded against a racing start like the idle
   *  purge */
  async deleteSessionNow(id: string): Promise<'deleted' | 'busy' | 'unsupported'> {
    const del = this.o.sessions.deleteSession?.bind(this.o.sessions);
    if (del === undefined) return 'unsupported';
    if (this.busySessions.has(id) || this.expiring.has(id)) return 'busy';
    let done: () => void = () => {};
    this.expiring.set(id, new Promise<void>((r) => { done = r; }));
    try {
      await del(id);
      await this.o.store.forgetSession(id);
      return 'deleted';
    } finally {
      this.expiring.delete(id);
      done();
    }
  }

  /** S3 review M6 (`DELETE /v1/responses/{id}`): delete an ended run (its row, events and idempotency keys) */
  async deleteRun(id: string): Promise<'deleted' | 'open' | 'not_found'> {
    if (this.isLive(id)) return 'open';
    const row = await this.o.store.getRun(id);
    if (row === null) return 'not_found';
    if (row.endedAt === null) return 'open';
    const l = this.live.get(id);
    if (l !== undefined && l.ended !== null) this.live.delete(id);
    return (await this.o.store.deleteRun(id)) ? 'deleted' : 'not_found';
  }

  /** after a restart (OQ2): queued stored runs start again; interrupted ones resume on their own only for agents with
   *  `resumeOnRestart` (every tool safe to repeat, checked at startup), the rest wait for `POST …/resume` */
  async recover(rec: Recovery): Promise<{ started: string[]; left: string[]; finished: string[] }> {
    const out = { started: [] as string[], left: [] as string[], finished: [] as string[] };
    const auto = (row: RunRow): boolean => {
      const a = this.o.def.agents[row.agent];
      return a !== undefined && Object.hasOwn(this.o.def.agents, row.agent) && a.resumeOnRestart === true
        && resumeOnRestartProblem({ ...this.o.def, agents: { [row.agent]: a } }) === null;
    };
    const interrupted = [...rec.interrupted, ...rec.interruptedBefore];
    // review H1: an interrupted run still owns its session (C-1) until it is resumed or cancelled, so no newer run can
    // interleave with it; the oldest one per session holds it
    for (const row of [...interrupted].sort((x, y) => x.createdAt - y.createdAt)) {
      if (row.sessionId !== null && !this.busySessions.has(row.sessionId)) this.busySessions.set(row.sessionId, row.id);
    }
    for (const row of [...rec.requeued, ...interrupted.filter(auto)]) {
      const r = await this.resumeRow(row);
      if (r === 'started') out.started.push(row.id);
      else if (r === 'finished') out.finished.push(row.id);
      else out.left.push(row.id);
    }
    for (const row of interrupted) if (!auto(row)) out.left.push(row.id);
    return out;
  }

  /** the agent a run uses now: code agents as written; a Console agent as its current snapshot (one per run, taken at
   *  start: D5), its allow-list as the tools; null when a Console agent has no snapshot (and no fallback) yet — then one
   *  background load is started, at most every 5 s */
  private resolveAgent(name: string): ResolvedAgent | null {
    const a = this.o.def.agents[name];
    if (a === undefined) return null;
    if (!('console' in a)) {
      // startup refuses these (cli.ts); a manager built without the CLI never runs an agent on another model
      if (modelProblem(this.o.def.provider, a.model) !== null) {
        this.logOnce(`model:${name}`, `serve.agent_model_unservable agent=${name} model=${JSON.stringify(a.model)}`);
        return null;
      }
      return { agent: a, ref: { id: name } };
    }
    const loader = this.o.consoleAgents?.get(name);
    const snap = this.consoleSnapshot(name).serving;
    if (snap === null) {
      const t = this.now();
      if (loader !== undefined && t - (this.kicked.get(name) ?? 0) >= 5_000) { this.kicked.set(name, t); void loader.ready().catch(() => {}); }
      return null;
    }
    const agent: RunAgent = {
      systemPrompt: snap.config.systemPrompt, model: snap.config.model, tools: [...snap.config.tools], params: snap.config.params,
      ...(a.policy ? { policy: a.policy } : {}), ...(a.budget ? { budget: a.budget } : {}), ...(a.approvals ? { approvals: a.approvals } : {}),
      ...(a.exposeToolIO !== undefined ? { exposeToolIO: a.exposeToolIO } : {}),
    };
    return { agent, ref: { id: snap.agentRef.id, version: snap.agentRef.version }, version: snap.version };
  }

  /** a Console agent's version as runs use it now: the loader's current snapshot, or — when that version names a model
   *  the provider can't serve — the last good one (never the wrong model), with the refused one beside it */
  private consoleSnapshot(name: string): { serving: AgentSnapshot | null; refused: AgentSnapshot | null } {
    const snap = this.o.consoleAgents?.get(name)?.current() ?? null;
    if (snap === null) return { serving: null, refused: null };
    if (modelProblem(this.o.def.provider, snap.config.model) === null) {
      this.lastGood.set(name, snap);
      return { serving: snap, refused: null };
    }
    const kept = this.lastGood.get(name) ?? null;
    this.logOnce(`version:${name}:${snap.version}`, `serve.agent_version_unservable agent=${name} version=${snap.version} model=${JSON.stringify(snap.config.model)} kept=${kept?.version ?? 'none'}`);
    return { serving: kept, refused: snap };
  }

  /** review L5: what `GET /v1/agents` shows for an agent, per request — for a Console agent the version runs use now
   *  (`fallback: true` while that is the app's fallback) and a newer version refused as unservable; nothing for a code
   *  agent. Never starts a load. */
  agentView(name: string): { version?: string; fallback?: true; refusedVersion?: string } {
    const a = this.o.def.agents[name];
    if (a === undefined || !('console' in a)) return {};
    const { serving, refused } = this.consoleSnapshot(name);
    return {
      ...(serving !== null ? { version: serving.version } : {}),
      ...(serving?.source === 'fallback' ? { fallback: true as const } : {}),
      ...(refused !== null ? { refusedVersion: refused.version } : {}),
    };
  }

  /** run a stored `queued`/`interrupted` run again in its session. Its input is its own input message (review H1: the
   *  id stored at admission; rows from before schema 4 fall back to the session's last user message); an answer stored
   *  right after that message, before any later user message (the crash came between the two writes), ends the run
   *  with that answer */
  async resumeRow(row: RunRow): Promise<ResumeResult> {
    if (!row.stored || row.sessionId === null || !Object.hasOwn(this.o.def.agents, row.agent)) return 'not_resumable';
    if (row.status !== 'queued' && row.status !== 'interrupted') return 'not_resumable';
    const holder = this.busySessions.get(row.sessionId);
    if ((holder !== undefined && holder !== row.id) || this.isLive(row.id)) return 'busy';
    const msgs = (await this.o.sessions.sessionMessages(row.sessionId)).filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content !== null);
    const lastUser = row.inputMessageId !== null ? msgs.findIndex((m) => m.id === row.inputMessageId) : msgs.map((m) => m.role).lastIndexOf('user');
    if (lastUser < 0 || msgs[lastUser]!.role !== 'user') return 'not_resumable';
    const nextUser = msgs.findIndex((m, i) => i > lastUser && m.role === 'user');
    const after = msgs.slice(lastUser + 1, nextUser < 0 ? undefined : nextUser).find((m) => m.role === 'assistant');
    if (after !== undefined) {
      return (await this.o.store.finishRun(row.id, { status: 'succeeded', answer: after.content ?? '', stopReason: 'answered', endedAt: this.now() })) ? 'finished' : 'not_resumable';
    }
    const req: RunRequest = {
      caller: { id: row.caller, ...(row.caller.startsWith('key:') ? { keyId: row.caller.slice(4) } : {}) },
      agent: row.agent, input: msgs[lastUser]!.content ?? '', mode: row.mode, stored: true, sessionId: row.sessionId,
      inputMessageId: msgs[lastUser]!.id,
    };
    const resolved = this.resolveAgent(row.agent);
    if (resolved === null) return 'agent_unavailable';
    this.busySessions.set(row.sessionId, row.id);
    const live = this.track(row.id, req, row.sessionId, resolved.agent.budget?.wallMs ?? DEFAULT_BUDGET.wallMs);
    live.ref = resolved.ref;
    live.seq = await this.o.store.lastEventSeq(row.id);
    void this.execute(live, req, resolved.agent);
    return 'started';
  }

  async start(req: RunRequest): Promise<StartResult> {
    if (!Object.hasOwn(this.o.def.agents, req.agent)) return { kind: 'unknown_agent' };
    const resolved = this.resolveAgent(req.agent);
    if (resolved === null) return { kind: 'agent_unavailable' };
    const agent = resolved.agent;
    // review M4: a picture goes only to a model that reads one — the model of this run (a Console version's, which may
    // switch at any time), never a silent text-only send
    if (req.images !== undefined && req.images.length > 0 && !readsImages(this.o.def.provider, agent.model)) return { kind: 'images_refused' };
    // review L5: a picture's detail level only where the model's adapter sends it (auto, the default, is never set)
    if (req.images?.some((i) => i.detail !== undefined) === true && !sendsImageDetail(this.o.def.provider, agent.model)) return { kind: 'image_detail_refused' };
    // diff check M7: every model that reads pictures is cooling down: refuse now with the time left (a run would only
    // fail, with nothing sent)
    if (req.images !== undefined && req.images.length > 0) {
      const ms = imageCooldownMs(this.o.def.provider, agent.model);
      if (ms > 0) return { kind: 'models_cooling', retryAfterS: Math.max(1, Math.ceil(ms / 1_000)) };
    }
    // review M2: a caller's parameter is checked against what the run's model takes (the provider's range, narrower
    // than OpenAI's for some): refused, never dropped and never logged as the agent's fault
    if (req.params !== undefined) {
      const specs = acceptedParamsOf(this.o.def.provider, agent.model);
      for (const [key, v] of Object.entries(req.params)) {
        if (v === null) continue;
        const spec = Object.hasOwn(specs, key) ? specs[key]! : undefined;
        if (spec === undefined) return { kind: 'param_refused', key, problem: 'unsupported', integer: false };
        const integer = spec.type === 'integer';
        if (typeof v !== 'number' || spec.type === 'string' || (integer && !Number.isInteger(v))) return { kind: 'param_refused', key, problem: 'invalid', integer };
        if (spec.min !== undefined && v < spec.min) return { kind: 'param_refused', key, problem: 'below', integer, limit: spec.min };
        if (spec.max !== undefined && v > spec.max) return { kind: 'param_refused', key, problem: 'above', integer, limit: spec.max };
      }
    }
    const at = this.now();
    const id = newId('run');
    if (req.stored && req.sessionId !== undefined && (await this.o.sessions.getSession(req.sessionId)) === null) return { kind: 'session_not_found' };
    let settle: (r: RunRow | null) => void = () => {};
    if (req.idempotency) {
      const claim = await this.o.store.claimIdempotency({ caller: req.caller.id, key: req.idempotency.key, bodySha256: req.idempotency.bodySha256, targetId: id, stored: req.stored, createdAt: at });
      if (!claim.bodyMatches) return { kind: 'mismatch' };
      if (!claim.created) {
        const pending = this.pendingStarts.get(claim.targetId);
        const first = pending !== undefined ? await pending : await this.o.store.getRun(claim.targetId);
        if (first) return { kind: 'attached', run: (await this.o.store.getRun(first.id)) ?? first };
        // the claim names a run that was never created (a refused start whose release failed): treat as a new request
        await this.o.store.releaseIdempotency(req.caller.id, req.idempotency.key, claim.targetId);
        return this.start(req);
      }
      this.pendingStarts.set(id, new Promise<RunRow | null>((r) => { settle = r; }));
    }
    try {
      let sessionId: string | null = null;
      let inputMessageId: string | undefined;
      if (req.stored) {
        if (req.sessionId !== undefined) sessionId = req.sessionId;
        else {
          sessionId = (await this.o.sessions.createSession({ id: newId('sess'), user_id: req.caller.id, title: req.agent })).id;
          await this.o.store.recordSession({ id: sessionId, caller: req.caller.id, agent: req.agent, createdAt: at });
        }
        for (let exp = this.expiring.get(sessionId); exp !== undefined; exp = this.expiring.get(sessionId)) await exp;
        if (this.busySessions.has(sessionId)) {
          if (req.idempotency) await this.o.store.releaseIdempotency(req.caller.id, req.idempotency.key, id);
          settle(null);
          return { kind: 'session_busy' };
        }
        this.busySessions.set(sessionId, id);
        // the session may have been deleted (idle TTL) since the check above: never write into a deleted transcript
        if (req.sessionId !== undefined && (await this.o.sessions.getSession(sessionId)) === null) {
          this.busySessions.delete(sessionId);
          if (req.idempotency) await this.o.store.releaseIdempotency(req.caller.id, req.idempotency.key, id);
          settle(null);
          return { kind: 'session_not_found' };
        }
        await this.o.store.touchSession(sessionId, at);
        for (const h of req.history ?? []) {
          await this.o.sessions.appendMessage({ session_id: sessionId, role: h.role, content: h.content, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
        }
        inputMessageId = (await this.o.sessions.appendMessage({ session_id: sessionId, role: 'user', content: req.input, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 })).id;
      }
      // review L1: what will reach the model besides the input, kept so the Response can echo it (stored runs; an
      // unstored run's lives on the live entry only)
      const sent = paramsForRun(this.o.def.provider, agent.model, req.params !== undefined ? { ...(agent.params ?? {}), ...req.params } : agent.params).accepted;
      const applied: AppliedRequest = { params: sent, ...(req.instructions !== undefined ? { instructions: req.stored ? redactStored(req.instructions, 'serve.instructions', id, this.o.def.hooks?.redact).text : req.instructions } : {}) };
      const row = await this.o.store.createRun({
        id, sessionId, agent: req.agent, caller: req.caller.id, mode: req.mode, stored: req.stored, ...(resolved.version !== undefined ? { agentVersion: resolved.version } : {}),
        inputBytes: Buffer.byteLength(req.input, 'utf8'), ...(req.metadata ? { metadata: req.metadata } : {}), createdAt: at,
        ...(inputMessageId !== undefined ? { inputMessageId } : {}),
        ...(req.previousResponseId !== undefined ? { previousResponseId: req.previousResponseId } : {}),
        ...(req.resumableStream === true ? { resumableStream: true } : {}),
        applied,
      });
      const wall = agent.budget?.wallMs ?? DEFAULT_BUDGET.wallMs;
      const live = this.track(id, req, sessionId, req.wallCapMs !== undefined ? Math.min(wall, req.wallCapMs) : wall);
      live.ref = resolved.ref;
      live.applied = applied;
      settle(row);
      void this.execute(live, req, agent);
      return { kind: 'started', run: row };
    } catch (e) {
      if (req.idempotency) await this.o.store.releaseIdempotency(req.caller.id, req.idempotency.key, id).catch(() => {});
      settle(null);
      throw e;
    } finally {
      this.pendingStarts.delete(id);
    }
  }

  /** live messages after `afterSeq` (replayed from the ring), then live; null when the run is not in memory */
  subscribe(runId: string, afterSeq: number, fn: (m: RunMessage) => void): (() => void) | null {
    const l = this.live.get(runId);
    if (!l) return null;
    for (const m of l.ring) {
      if (m.kind === 'end' || (m.kind === 'event' ? m.event.seq : m.seq) > afterSeq) fn(m);
    }
    if (l.ended !== null) return () => {};
    l.listeners.add(fn);
    return () => { l.listeners.delete(fn); };
  }

  /** the run's row when it ends, or its current row after `ms` */
  async waitFor(runId: string, ms: number): Promise<RunRow> {
    const l = this.live.get(runId);
    if (l) {
      let t: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((r) => { t = setTimeout(() => r(null), Math.max(0, Math.min(ms, 2 ** 31 - 1))); });
      const got = await Promise.race([l.done, timeout]);
      clearTimeout(t);
      if (got) return got;
    }
    const row = await this.o.store.getRun(runId);
    if (!row) throw new Error('waitFor: no such run');
    return row;
  }

  /** a stored run's `text.delta` rows joined (the text it produced before it stopped) */
  private async storedDeltaText(runId: string): Promise<string> {
    let text = '';
    for (let after = 0; ;) {
      const page = await this.o.store.readEvents(runId, after, 500);
      for (const e of page) if (e.type === 'text.delta') text += String((e.data as { delta?: unknown } | null)?.delta ?? '');
      if (page.length < 500) return text;
      after = page[page.length - 1]!.seq;
    }
  }

  /** 'cancelling' (abort sent), 'cancelled' (already), 'finished' (ended otherwise), 'not_found' */
  async cancel(runId: string): Promise<'cancelling' | 'cancelled' | 'finished' | 'not_found'> {
    const l = this.live.get(runId);
    if (l && l.ended === null) { l.ac.abort(new Error('cancelled')); return 'cancelling'; }
    const row = await this.o.store.getRun(runId);
    if (!row) return 'not_found';
    // review M1: a stored run not live in this process (interrupted, or queued and never started here) is not
    // terminal (B-5): end it cancelled. The store's write is a compare-and-set on the open statuses, so a racing
    // resume either won (the run is live: abort it) or lost (the run stays cancelled and resume answers RUN_FINISHED).
    if (row.status === 'interrupted' || row.status === 'queued') {
      // review M1: an interrupted run keeps the text its stored rows hold (already redacted whole at recovery: L6)
      const partial = row.status === 'interrupted' ? await this.storedDeltaText(runId) : '';
      const done = await this.o.store.finishRun(runId, { status: 'cancelled', stopReason: 'cancelled', endedAt: this.now(), ...(partial !== '' ? { answer: partial } : {}) });
      if (done !== null) {
        if (row.sessionId !== null && this.busySessions.get(row.sessionId) === runId) this.busySessions.delete(row.sessionId);
        return 'cancelled';
      }
      const raced = this.live.get(runId);
      if (raced && raced.ended === null) { raced.ac.abort(new Error('cancelled')); return 'cancelling'; }
      return ((await this.o.store.getRun(runId))?.status ?? 'cancelled') === 'cancelled' ? 'cancelled' : 'finished';
    }
    return row.status === 'cancelled' ? 'cancelled' : 'finished';
  }

  /** when a live run's wall ends (null when it is not live): streams end at this + 60 s */
  wallEndsAt(runId: string): number | null {
    const l = this.live.get(runId);
    return l !== undefined && l.ended === null ? l.wallEndsAt : null;
  }

  /** the in-memory status of a live run (null when it is not live) */
  liveStatus(runId: string): 'queued' | 'running' | 'waiting_approval' | null {
    const l = this.live.get(runId);
    return l !== undefined && l.ended === null ? l.status : null;
  }

  /** abort every live run because the process stops: stored runs end `interrupted` (SERVE_RESTARTED, resumable),
   *  unstored runs `failed` SERVE_RESTARTED; resolves when they have ended */
  async abortAll(): Promise<void> {
    this.closing = true;
    const running = [...this.live.values()].filter((l) => l.ended === null);
    for (const l of running) { l.stopping = true; l.ac.abort(new Error('serve stopping')); }
    await Promise.all(running.map((l) => l.done.catch(() => null)));
  }

  /** the drain: let live runs finish for up to `ms`, then abort the rest (`abortAll`) */
  async drain(ms: number): Promise<void> {
    this.closing = true;
    const running = [...this.live.values()].filter((l) => l.ended === null);
    if (running.length > 0 && ms > 0) {
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all(running.map((l) => l.done.catch(() => null))),
        new Promise<void>((r) => { t = setTimeout(r, ms); }),
      ]);
      clearTimeout(t);
    }
    await this.abortAll();
  }

  async close(): Promise<void> {
    await this.abortAll();
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** the run's usage and cost: from telemetry when it saw the model calls (cache parts, sub-runs, prices), else the
   *  loop's token counts with no cost */
  private meterOf(l: Live, fallback: RunUsage): { usage: RunUsage; costUsd?: number; priced?: boolean } {
    const m = l.meter;
    if (!m.seen) return { usage: fallback };
    return { usage: m.usage, ...(m.priced ? { costUsd: m.usd, priced: true } : { priced: false }) };
  }

  private async rowOf(l: Live): Promise<RunRow> {
    return l.ended ?? (await this.o.store.getRun(l.id)) ?? (await l.done);
  }

  private track(id: string, req: RunRequest, sessionId: string | null, wallMs: number): Live {
    let resolveDone: (r: RunRow) => void = () => {};
    const done = new Promise<RunRow>((r) => { resolveDone = r; });
    const l: Live = {
      id, caller: req.caller.id, stored: req.stored, sessionId, traceId: newTraceId(), ac: new AbortController(), seq: 0,
      ring: [], listeners: new Set(), done, ended: null, answer: null, status: 'queued', stopping: false, agent: req.agent, waiting: 0, ref: { id: req.agent },
      wallEndsAt: this.now() + wallMs, emit: null,
      meter: { seen: false, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, usd: 0, priced: true },
    };
    this.byTrace.set(l.traceId, l);
    (l as Live & { resolve: (r: RunRow) => void }).resolve = resolveDone;
    this.live.set(id, l);
    if (!req.stored) this.unstoredTraces.add(l.traceId);
    return l;
  }

  private publish(l: Live, m: RunMessage): void {
    l.ring.push(m);
    for (const fn of l.listeners) { try { fn(m); } catch { /* a subscriber never breaks the run */ } }
  }

  private logOnce(key: string, line: string): void {
    if (this.loggedOnce.has(key)) return;
    this.loggedOnce.add(key);
    this.o.log(line);
  }

  private async execute(l: Live, req: RunRequest, agent: RunAgent): Promise<void> {
    const rawDeltas: Array<{ seq: number; raw: string }> = [];
    const coalescer = new DeltaCoalescer({
      ...(this.o.coalesce ?? {}),
      write: (rows) => {
        if (!l.stored) return Promise.resolve();
        // the raw delta texts, so the rows can be redacted as one text when the run ends (review H2)
        for (const r of rows) if (r.type === 'text.delta') rawDeltas.push({ seq: r.seq, raw: String((r.data as { delta?: unknown }).delta ?? '') });
        return this.o.store.appendEvents(l.id, rows);
      },
      onRowClosed: (seq) => { this.publish(l, { kind: 'boundary', seq }); },
      onError: (e) => { this.o.log(`serve: storing events of ${l.id} failed (${errorClass(e)})`); },
    });
    const emit = (type: string, data: unknown): void => {
      const event: RunEvent = { seq: ++l.seq, type, data, at: this.now() };
      if (type === 'text.delta') l.partial = (l.partial ?? '') + String((data as { delta?: unknown } | null)?.delta ?? '');
      // the live message goes out first, then the coalescer may close a row (its boundary follows the event)
      this.publish(l, { kind: 'event', event });
      coalescer.push(event);
    };
    l.emit = emit;
    l.drainRows = () => coalescer.drain();
    let scratch: SqliteStorage | null = null;
    let end: RunRow | null = null;
    try {
      await this.o.store.setStatus(l.id, 'running', this.now());
      l.status = 'running';
      emit('run.start', { runId: l.id, agent: req.agent });
      // history: the named (stored) session's user/assistant turns; an unstored run reads it and writes nothing back
      const historyFrom = l.stored ? l.sessionId : (req.sessionId ?? null);
      let history: ProviderMessage[] = [];
      if (historyFrom !== null) {
        let rows = (await this.o.sessions.sessionMessages(historyFrom)).filter((r) => (r.role === 'user' || r.role === 'assistant') && r.content !== null);
        // a resumed run's history is what came before its own input message (review H1); otherwise the input is the last
        const at = req.inputMessageId !== undefined ? rows.findIndex((r) => r.id === req.inputMessageId) : -1;
        if (at >= 0) rows = rows.slice(0, at + 1);
        history = rows.map((r) => ({ role: r.role as 'user' | 'assistant', content: r.content }));
        if (l.stored) history = history.slice(0, -1); // the current input rides as the user message
        history = history.slice(-40);
      }
      // an unstored run's caller-sent history lives in memory only
      if (!l.stored && req.history !== undefined) history = [...history, ...req.history.map((h) => ({ role: h.role, content: h.content }))].slice(-40);
      let toolSessionId = l.sessionId ?? '';
      if (!l.stored) {
        scratch = SqliteStorage.memory();
        this.unstoredOpen += 1;
        toolSessionId = (await scratch.createSession({ id: newId('sess'), user_id: l.caller, title: null })).id;
        await scratch.appendMessage({ session_id: toolSessionId, role: 'user', content: req.input, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
      }
      // the wall serve imposed (the hold maximum) is shorter than the agent's own: a wall stop is serve's, not a budget's
      const holdCut = req.wallCapMs !== undefined && req.wallCapMs < (agent.budget?.wallMs ?? DEFAULT_BUDGET.wallMs);
      const registry = this.o.def.tools;
      const policy = agent.policy ?? READ_ONLY;
      const tools = registry === undefined ? [] : (agent.tools ?? []).filter((n) => registry.get(n) !== undefined)
        .map((n) => toolFromRegistry(n, registry, policy, { sessionId: toolSessionId }));
      // the agent's model (a router's chain for it, resolved now) and the params that model takes; the rest is
      // logged once per agent and key (never the value) and dropped
      const checked = paramsForRun(this.o.def.provider, agent.model, req.params !== undefined ? { ...(agent.params ?? {}), ...req.params } : agent.params);
      for (const [reason, keys] of [['unknown', checked.unknown], ['invalid', checked.invalid]] as const) {
        for (const k of keys) this.logOnce(`param:${req.agent}:${k}`, `serve.agent_param_dropped agent=${req.agent} key=${loggableKey(k)} reason=${reason}`);
      }
      const deps: LoopDeps = {
        provider: providerForRun(this.o.def.provider, agent.model),
        ...(Object.keys(checked.accepted).length > 0 ? { params: checked.accepted } : {}),
        tools,
        history,
        ...(req.images !== undefined && req.images.length > 0 ? { images: req.images } : {}),
        signal: l.ac.signal,
        onDelta: (d) => { emit('text.delta', { delta: d }); },
        onTool: (e) => { emit(e.phase === 'call' ? 'tool.start' : 'tool.end', e.phase === 'call' ? { name: e.name } : { name: e.name, status: e.isError ? 'error' : 'ok' }); },
        ...(agent.budget || req.wallCapMs !== undefined ? {
          budget: { ...(agent.budget ?? {}), ...(req.wallCapMs !== undefined ? { wallMs: Math.min(agent.budget?.wallMs ?? DEFAULT_BUDGET.wallMs, req.wallCapMs) } : {}) },
        } : {}),
        ...(this.o.telemetry ? {
          telemetry: this.o.telemetry,
          trace: {
            traceId: l.traceId, name: 'serve.run', agent: l.ref, sessionId: toolSessionId,
            ...(req.caller.keyId !== undefined ? { caller: { keyId: req.caller.keyId } } : {}),
          },
        } : {}),
      };
      try {
        const result = await runLoop(req.instructions !== undefined ? `${agent.systemPrompt}\n\n${req.instructions}` : agent.systemPrompt, req.input, deps);
        l.answer = result.answer;
        if (l.stored && l.sessionId !== null) {
          // the session keeps the answer as the run store does: redacted whole (review H2: every copy agrees)
          const kept = redactStored(result.answer, 'serve.answer', l.id, this.o.def.hooks?.redact).text;
          await this.o.sessions.appendMessage({ session_id: l.sessionId, role: 'assistant', content: kept, tool_calls_json: null, tool_results_json: null, tokens_in: result.tokens.in, tokens_out: result.tokens.out });
        }
        end = await this.o.store.finishRun(l.id, {
          status: 'succeeded', answer: result.answer, hops: result.hops, endedAt: this.now(),
          stopReason: result.stopReason === 'budget-wall-answered' ? 'answered-at-wall' : 'answered',
          ...this.meterOf(l, { input: result.tokens.in, cacheRead: 0, cacheWrite: 0, output: result.tokens.out }),
        });
      } catch (err) {
        const cancelled = err instanceof LoopError && err.cause === 'caller-abort';
        if (l.stopping && cancelled) {
          // the process is going away under the run: a stored run resumes later, an unstored one can't
          end = l.stored
            ? await this.o.store.interruptRun(l.id, RESTARTED)
            : await this.o.store.finishRun(l.id, { status: 'failed', errorCode: RESTARTED, stopReason: 'restarted', endedAt: this.now() });
        } else {
          // a hold cut and a cancel keep the output so far (review M1: as the stored rows do; an unstored run's lives in
          // memory only): the caller gets what came, and every read agrees
          const hasPartial = (l.partial ?? '') !== '';
          const cut = !cancelled && err instanceof LoopError && err.cause === 'budget-wall' && holdCut && hasPartial;
          const keep = (cut || cancelled) && hasPartial;
          if (keep && !l.stored) l.answer = l.partial!;
          end = await this.o.store.finishRun(l.id, cancelled
          ? { status: 'cancelled', stopReason: 'cancelled', endedAt: this.now(), ...(l.meter.seen ? this.meterOf(l, l.meter.usage) : {}), ...(keep ? { answer: l.partial! } : {}) }
          : {
            status: 'failed', endedAt: this.now(), ...(l.meter.seen ? this.meterOf(l, l.meter.usage) : {}),
            ...(cut ? { answer: l.partial! } : {}),
            errorCode: !(err instanceof LoopError) ? 'INTERNAL' : err.cause === 'budget-wall' && holdCut ? HOLD_MAX_CODE : err.code,
            stopReason: !(err instanceof LoopError) || err.cause === undefined ? 'internal' : err.cause === 'budget-wall' && holdCut ? 'hold-max' : stopReasonOf(err.cause),
          });
        }
      }
    } catch (e) {
      this.o.log(`serve: run ${l.id} could not be run (${errorClass(e)})`);
      end = await this.o.store.finishRun(l.id, { status: 'failed', errorCode: 'INTERNAL', stopReason: 'internal', endedAt: this.now() }).catch(() => null);
    } finally {
      if (scratch !== null) { await scratch.close?.(); this.unstoredOpen -= 1; }
      if (l.sessionId !== null && this.busySessions.get(l.sessionId) === l.id) this.busySessions.delete(l.sessionId);
      if (l.sessionId !== null) await this.o.store.touchSession(l.sessionId, this.now()).catch(() => {});
      const row = end ?? (await this.o.store.getRun(l.id));
      if (row !== null) {
        if (row.status === 'interrupted') emit('run.status', { status: 'interrupted' });
        else emit('run.end', { run: { id: row.id, status: row.status, stopReason: row.stopReason } });
        await coalescer.end();
        if (l.stored && rawDeltas.length > 0) {
          await this.o.store.redactDeltaRows(l.id, rawDeltas).catch((e: unknown) => { this.o.log(`serve: redacting the events of ${l.id} failed (${errorClass(e)})`); });
          rawDeltas.length = 0;
        }
        if (req.idempotency) {
          await this.o.store.completeIdempotency(req.caller.id, req.idempotency.key, { id: row.id, status: row.status, ...(row.answer !== null ? { answer: row.answer } : {}) }).catch(() => {});
        }
        l.ended = row;
        this.publish(l, { kind: 'end', run: row });
        l.listeners.clear();
        (l as Live & { resolve: (r: RunRow) => void }).resolve(row);
      }
      this.unstoredTraces.delete(l.traceId);
      this.byTrace.delete(l.traceId);
      l.emit = null;
      const keep = setTimeout(() => { if (this.live.get(l.id) === l) this.live.delete(l.id); }, this.o.keepEndedMs ?? 60_000);
      keep.unref();
      if (this.closing) this.live.delete(l.id);
    }
  }
}
