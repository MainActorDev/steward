/** Content capture (Console stage 4.1, plan 20261219T000000Z-butler-console-v1-phase-4, D2, D3, D5, D12, D16, D17,
 *  K3, K5, K6). Built by `consoleExporter({ …, content: true })`; nothing here runs without that option.
 *
 *  - The capture is a PASSIVE interceptor (`steward.content`): it sees the final value of every allowed model and tool
 *    call, adds no decision note, never denies, is never awaited. Denied calls, tool calls that never reach a tool and
 *    tools run inside the claude-cli provider are not captured.
 *  - The hooks only SNAPSHOT values (strings, the message list's fields, the tool's arguments serialised right there —
 *    the tool receives the same object and may change it). Sanitising, redaction, cutting and delivery run on the next
 *    macrotask, so the provider call is not held up; `drain()` (the exporter's `flush()` / `close()`) runs that work now.
 *  - Model input is captured BY POSITION on the list the provider received (D16): per run, and at a run's first call per
 *    session, the hashes of the last captured list are kept; a `system` message at position 0 is compared on its own;
 *    then every message from the first position whose hash differs is stored, `seq` = its index in the sent list. When
 *    leading messages were not stored again, one `model.input.prefix` item names the call that last captured them.
 *  - Every item goes through `redactText` (sanitise → built-ins on the window → the app's function), then the size cut
 *    (the serialised item ≤ 65,536 bytes: `text` first, then tool-call arguments longest first, never inside a marker).
 *  - Hold until ack (D3): while the Console has not said `content: 'on'`, items wait in a bounded hold buffer; `on`
 *    releases them in order, `off` / `unsupported` discard them and stop capturing (the hooks return at once). */

import { createHash } from 'node:crypto';
import { TELEMETRY_SCHEMA_VERSION, type AgentRef, type ContentEvent, type ContentKind, type ContentToolCall, type StewardEvent } from '../telemetry/events.ts';
import type { HookCtx, Interceptor } from '../telemetry/hooks.ts';
import { messageText, type ProviderMessage } from '../provider/types.ts';
import { REDACT_WINDOW, cutText, redactText, sanitizeText, type ContentInfo, type RedactFn } from './redact.ts';

export interface ContentOptions {
  /** the app's own redaction, after the built-ins (which it cannot turn off); a throw or a non-string drops the item */
  redact?: RedactFn;
  /** content kept in memory until the Console's first answer says whether the project stores content (default 4 MiB) */
  holdBytes?: number;
  /** content waiting in the exporter's queue (default 8 MiB); past it the oldest content item is dropped */
  maxContentBytes?: number;
  /** asked once per run, at its `run.start` (or its first captured call when the exporter does not observe events):
   *  `true` sends no content item of that run (its events still go). A throw or any answer other than `true`/`false`
   *  counts as `true` — fail closed for content — and is logged once (`steward serve` r4 N2b: unstored runs) */
  skip?: (ctx: ContentSkipContext) => boolean;
}

/** `traceId` (beyond the plan's shape): a run started by a tool of a skipped run (agent.spawn) shares its trace, so an
 *  app can skip the whole tree */
export interface ContentSkipContext { runId: string; traceId: string; sessionId?: string; agent?: AgentRef }

/** validates the option at app start (a bad value throws here, never inside a run) */
export function checkContentOptions(o: ContentOptions): void {
  if (o.skip !== undefined && typeof o.skip !== 'function') throw new TypeError('consoleExporter: content.skip must be a function');
}

/** `disabled`: the app did not pass `content`; `unknown`: no answer yet (holding); the rest: the last answer said so */
export type ContentState = 'disabled' | 'unknown' | 'on' | 'off' | 'unsupported';

/** one serialised item on its way to the exporter's queue */
export interface PreparedContent { json: string; bytes: number; runId: string; sessionId?: string }

export const CONTENT_INTERCEPTOR = 'steward.content';
/** the Console's per-item limit on the serialised item (`ITEM_MAX_BYTES`) */
export const CONTENT_ITEM_MAX_BYTES = 65_536;
export const DEFAULT_HOLD_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_CONTENT_BYTES = 8 * 1024 * 1024;
export const RUN_LISTS_MAX = 10_000;
export const SESSION_LISTS_MAX = 1_000;
export const SESSION_HASHES_MAX = 2_000;
const BYTES_MAX = 2_147_483_647;

export interface ContentCaptureStats { held: number; heldBytes: number; dropped: number; errors: number; sanitized: number; skipped: number }

export interface ContentCapture {
  readonly interceptor: Interceptor;
  state(): ContentState;
  /** from every 2xx answer: `on` releases the hold, `off` / `unsupported` discard it and stop capturing */
  setState(next: 'on' | 'off' | 'unsupported'): void;
  /** the exporter's observer: a run's list is forgotten at its `run.end` */
  onEvent(e: StewardEvent): void;
  /** an item of this run / session never reached the Console (dropped, refused): forget the lists, so nothing is skipped later */
  forget(item: { runId: string; sessionId?: string }): void;
  /** runs the deferred capture work now */
  drain(): void;
  /** stops capturing; the hold is counted as dropped */
  close(): void;
  stats(): ContentCaptureStats;
}

interface Snap { role: string; text: string; toolCalls?: ContentToolCall[]; toolCallId?: string }
interface ListRec { hashes: string[]; spanId: string; runId: string }
interface Env { ts: number; projectId: string; traceId: string; spanId: string; runId: string; sessionId?: string; agent?: HookCtx['agent'] }

const snapToolCalls = (m: ProviderMessage): ContentToolCall[] | undefined =>
  m.tool_calls?.length ? m.tool_calls.map((c) => ({ id: String(c.id), name: String(c.function?.name ?? ''), arguments: String(c.function?.arguments ?? '') })) : undefined;

/** D12: images become `[image: <name>]` placeholders (`messageText`); the snapshot holds strings only */
const snapMessage = (m: ProviderMessage): Snap => {
  const toolCalls = snapToolCalls(m);
  return {
    role: String(m.role), text: messageText(m),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    ...(typeof m.tool_call_id === 'string' ? { toolCallId: m.tool_call_id } : {}),
  };
};

const hashOf = (s: Snap): string => createHash('sha256').update(JSON.stringify([s.role, s.text, s.toolCalls ?? null, s.toolCallId ?? null])).digest('hex');

const lruSet = <V>(map: Map<string, V>, key: string, value: V, max: number): void => {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value as string);
};

const byteLen = (s: string): number => Buffer.byteLength(s);
const jsonLen = (s: string): number => Buffer.byteLength(JSON.stringify(s));

/** the longest prefix (by the cut rules) of `s` whose JSON string is at most `allowed` bytes */
function cutToJsonBytes(s: string, allowed: number): string {
  if (jsonLen(s) <= allowed) return s;
  const safe = (n: number): number => (n > 0 && s.charCodeAt(n - 1) >= 0xd800 && s.charCodeAt(n - 1) <= 0xdbff ? n - 1 : n);
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (jsonLen(s.slice(0, safe(mid))) <= allowed) lo = mid; else hi = mid - 1;
  }
  return cutText(s, safe(lo));
}

/** K5: cut `text`, then tool-call arguments longest first, until the serialised item fits; false when it cannot */
export function fitContentItem(ev: ContentEvent, max = CONTENT_ITEM_MAX_BYTES): boolean {
  let size = byteLen(JSON.stringify(ev));
  if (size <= max) return true;
  ev.truncated = true;
  if (ev.text !== '') {
    ev.text = cutToJsonBytes(ev.text, jsonLen(ev.text) - (size - max));
    size = byteLen(JSON.stringify(ev));
  }
  while (size > max) {
    const calls = ev.toolCalls ?? [];
    let pick = -1;
    for (let i = 0; i < calls.length; i++) if (calls[i]!.arguments !== '' && (pick < 0 || calls[i]!.arguments.length > calls[pick]!.arguments.length)) pick = i;
    if (pick < 0) return false;
    const c = calls[pick]!;
    c.arguments = cutToJsonBytes(c.arguments, Math.max(2, jsonLen(c.arguments) - (size - max)));
    size = byteLen(JSON.stringify(ev));
  }
  return true;
}

export function contentCapture(opts: {
  options: ContentOptions;
  /** the exporter's queue (content items go there in order) */
  enqueue: (item: PreparedContent) => void;
  log: (line: string) => void;
  now?: () => number;
}): ContentCapture {
  const appFn = opts.options.redact;
  const holdMax = Math.max(0, Math.floor(opts.options.holdBytes ?? DEFAULT_HOLD_BYTES));
  const now = opts.now ?? Date.now;
  let state: ContentState = 'unknown';
  let closed = false;
  let loggedUnsupported = false;
  const hold: PreparedContent[] = [];
  let holdBytes = 0;
  const st = { dropped: 0, errors: 0, sanitized: 0, skipped: 0 };
  const runLists = new Map<string, ListRec>();
  const sessionLists = new Map<string, ListRec>();
  /** N2b: the `skip` answer per run, asked once and pinned for the whole run (review L5: never in an evictable cache).
   *  Asked at `run.start`, it is released at that run's `run.end`. Asked at a hook (the exporter does not observe events,
   *  so no `run.end` will come), it is kept until the run's deadline has passed (+ 60 s); entries are swept only then,
   *  so a live run's answer is never dropped. */
  const skipFn = opts.options.skip;
  const skipRuns = new Map<string, { answer: boolean; until: number }>();
  let sweepAt = RUN_LISTS_MAX;
  let loggedSkip = false;
  const sweepSkips = (): void => {
    if (skipRuns.size <= sweepAt) return;
    const now = Date.now();
    for (const [id, v] of skipRuns) if (v.until < now) skipRuns.delete(id);
    sweepAt = Math.max(RUN_LISTS_MAX, skipRuns.size * 2); // amortised: the next sweep waits for the map to double
  };
  const skipped = (c: ContentSkipContext & { deadlineAt?: number }): boolean => {
    if (skipFn === undefined) return false;
    const known = skipRuns.get(c.runId);
    if (known !== undefined) return known.answer;
    let answer: boolean;
    try {
      const r: unknown = skipFn({ runId: c.runId, traceId: c.traceId, ...(c.sessionId !== undefined ? { sessionId: c.sessionId } : {}), ...(c.agent !== undefined ? { agent: { ...c.agent } } : {}) });
      if (typeof r !== 'boolean') throw new TypeError('not a boolean');
      answer = r;
    } catch {
      answer = true; // fail closed for content
      if (!loggedSkip) { loggedSkip = true; opts.log('steward console exporter: content.skip threw or did not answer true/false; that run\'s content is not sent'); }
    }
    // at run.start (no deadline on the event): until run.end; at a hook: until the run's deadline has passed
    const until = c.deadlineAt === undefined || !Number.isFinite(c.deadlineAt) ? Number.POSITIVE_INFINITY : c.deadlineAt + 60_000;
    skipRuns.set(c.runId, { answer, until });
    sweepSkips();
    return answer;
  };

  // ------------------------------------------------------------------------------------------ deferred work (K3)
  const pending: Array<() => void> = [];
  let scheduled: ReturnType<typeof setImmediate> | null = null;
  const runPending = (): void => {
    scheduled = null;
    while (pending.length > 0) {
      const task = pending.shift()!;
      try { task(); } catch { st.errors += 1; } // never into a run
    }
  };
  const schedule = (task: () => void): void => {
    pending.push(task);
    if (scheduled === null) { scheduled = setImmediate(runPending); scheduled.unref?.(); }
  };

  const inactive = (): boolean => closed || state === 'off' || state === 'unsupported';

  const forget = (item: { runId: string; sessionId?: string }): void => {
    runLists.delete(item.runId);
    if (item.sessionId !== undefined) sessionLists.delete(item.sessionId);
  };

  /** true when the item is on its way (queued or held); a loss makes the capture forget the item's lists */
  const deliver = (item: PreparedContent): boolean => {
    if (state === 'on') { opts.enqueue(item); return true; }
    if (state !== 'unknown') { st.skipped += 1; forget(item); return false; }
    hold.push(item);
    holdBytes += item.bytes;
    let kept = true;
    while (holdBytes > holdMax && hold.length > 0) {
      const old = hold.shift()!;
      holdBytes -= old.bytes;
      st.dropped += 1;
      if (old === item) kept = false;
      forget(old);
    }
    return kept;
  };

  const envOf = (ctx: HookCtx): Env => ({
    ts: now(), projectId: ctx.projectId, traceId: ctx.traceId, spanId: ctx.spanId, runId: ctx.runId,
    ...(ctx.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
    ...(ctx.agent !== undefined ? { agent: ctx.agent } : {}),
  });

  /** sanitise + redact + cut one item and hand it on; a failed app function drops it (never sent unredacted) */
  const emit = (env: Env, kind: ContentKind, seq: number, f: { role?: string; tool?: string; text: string; toolCalls?: ContentToolCall[]; toolCallId?: string; error?: boolean; prefix?: { count: number; spanId: string; runId: string } }): boolean => {
    if (inactive()) { st.skipped += 1; return false; }
    const info: ContentInfo = { kind, runId: env.runId, spanId: env.spanId, ...(f.role !== undefined ? { role: f.role } : {}), ...(f.tool !== undefined ? { tool: f.tool } : {}) };
    let text: string;
    let redactions = 0;
    let sanitized = 0;
    let truncated = f.text.length > REDACT_WINDOW;
    let bytes = byteLen(f.text);
    let toolCalls: ContentToolCall[] | undefined;
    let toolCallId: string | undefined;
    try {
      const r = redactText(f.text, info, appFn);
      text = r.text; redactions += r.redactions; sanitized += r.sanitized;
      if (f.toolCalls !== undefined) {
        toolCalls = f.toolCalls.map((c) => {
          bytes += byteLen(c.arguments);
          if (c.arguments.length > REDACT_WINDOW) truncated = true;
          const a = redactText(c.arguments, info, appFn);
          redactions += a.redactions; sanitized += a.sanitized;
          const id = sanitizeText(c.id); const name = sanitizeText(c.name);
          sanitized += id.sanitized + name.sanitized;
          return { id: id.text, name: name.text, arguments: a.text };
        });
      }
      if (f.toolCallId !== undefined) { const t = sanitizeText(f.toolCallId); toolCallId = t.text; sanitized += t.sanitized; }
    } catch {
      st.errors += 1;
      forget(env);
      return false;
    }
    const ev: ContentEvent = {
      v: TELEMETRY_SCHEMA_VERSION, type: 'content', ts: env.ts, projectId: env.projectId, traceId: env.traceId, spanId: env.spanId, runId: env.runId,
      ...(env.sessionId !== undefined ? { sessionId: env.sessionId } : {}),
      ...(env.agent !== undefined ? { agent: env.agent } : {}),
      kind, seq,
      ...(f.role !== undefined ? { role: f.role } : {}),
      text,
      ...(toolCalls !== undefined ? { toolCalls } : {}),
      ...(toolCallId !== undefined ? { toolCallId } : {}),
      ...(f.error === true ? { error: true as const } : {}),
      bytes: Math.min(BYTES_MAX, bytes), truncated, redactions, sanitized,
      ...(f.prefix !== undefined ? { prefixCount: f.prefix.count, prefixSpanId: f.prefix.spanId, prefixRunId: f.prefix.runId } : {}),
    };
    if (!fitContentItem(ev)) { st.errors += 1; forget(env); return false; }
    st.sanitized += sanitized;
    const json = JSON.stringify(ev);
    return deliver({ json, bytes: byteLen(json) + 1, runId: env.runId, ...(env.sessionId !== undefined ? { sessionId: env.sessionId } : {}) });
  };

  /** D16: store what is new BY POSITION in the list the provider received */
  const onModelInput = (env: Env, list: Snap[]): void => {
    if (inactive()) { st.skipped += list.length; return; }
    const hashes = list.map(hashOf);
    const prev = runLists.get(env.runId) ?? (env.sessionId !== undefined ? sessionLists.get(env.sessionId) : undefined);
    const store: number[] = [];
    let start = 0;
    if (list[0]?.role === 'system') {
      if (prev?.hashes[0] !== hashes[0]) store.push(0);
      start = 1;
    }
    let i = start;
    if (prev !== undefined) while (i < hashes.length && i < prev.hashes.length && hashes[i] === prev.hashes[i]) i++;
    for (let j = i; j < list.length; j++) store.push(j);
    const skipped = i - (store[0] === 0 && start === 1 ? 1 : 0);
    if (skipped > 0 && prev !== undefined) emit(env, 'model.input.prefix', 0, { text: '', prefix: { count: skipped, spanId: prev.spanId, runId: prev.runId } });
    for (const j of store) {
      const m = list[j]!;
      emit(env, 'model.input', j, { role: m.role, text: m.text, ...(m.toolCalls !== undefined ? { toolCalls: m.toolCalls } : {}), ...(m.toolCallId !== undefined ? { toolCallId: m.toolCallId } : {}) });
    }
    if (inactive()) return;
    const rec: ListRec = { hashes, spanId: env.spanId, runId: env.runId };
    lruSet(runLists, env.runId, rec, RUN_LISTS_MAX);
    if (env.sessionId !== undefined) lruSet(sessionLists, env.sessionId, { ...rec, hashes: hashes.slice(0, SESSION_HASHES_MAX) }, SESSION_LISTS_MAX);
  };

  const interceptor: Interceptor = {
    name: CONTENT_INTERCEPTOR,
    passive: true,
    beforeModelCall(ctx, v) {
      if (inactive() || skipped(ctx)) return { action: 'allow' };
      const env = envOf(ctx);
      const list = v.messages.map(snapMessage);
      schedule(() => onModelInput(env, list));
      return { action: 'allow' };
    },
    afterModelCall(ctx, v) {
      if (inactive() || skipped(ctx)) return { action: 'allow' };
      const env = envOf(ctx);
      const m = snapMessage(v.message);
      schedule(() => {
        const sent = emit(env, 'model.output', 0, { role: m.role, text: m.text, ...(m.toolCalls !== undefined ? { toolCalls: m.toolCalls } : {}) });
        // D16 across runs: the session's list ends with this call's answer, so the next run of the session (whose history
        // repeats that answer) does not store it again; the run's own list does not (its next call stores it as input)
        const rec = env.sessionId !== undefined ? sessionLists.get(env.sessionId) : undefined;
        if (sent && rec !== undefined && rec.spanId === env.spanId && rec.hashes.length < SESSION_HASHES_MAX) rec.hashes.push(hashOf(m));
      });
      return { action: 'allow' };
    },
    beforeToolCall(ctx, v) {
      if (inactive() || skipped(ctx)) return { action: 'allow' };
      const env = envOf(ctx);
      let args: string;
      try { args = JSON.stringify(v.args, null, 2) ?? ''; } catch { st.errors += 1; forget(env); return { action: 'allow' }; } // serialised HERE: the tool may change the object
      const tool = v.tool;
      schedule(() => emit(env, 'tool.args', 0, { tool, text: args }));
      return { action: 'allow' };
    },
    afterToolCall(ctx, v) {
      if (inactive() || skipped(ctx)) return { action: 'allow' };
      const env = envOf(ctx);
      const tool = v.tool; const result = String(v.result); const isError = v.isError === true;
      schedule(() => emit(env, 'tool.result', 0, { tool, text: result, ...(isError ? { error: true } : {}) }));
      return { action: 'allow' };
    },
  };

  const discardAll = (): void => {
    st.skipped += hold.length;
    hold.length = 0;
    holdBytes = 0;
    runLists.clear();
    sessionLists.clear();
  };

  return {
    interceptor,
    state: () => state,
    setState(next) {
      if (next === 'on') {
        state = 'on';
        const out = hold.splice(0);
        holdBytes = 0;
        for (const item of out) opts.enqueue(item);
        return;
      }
      state = next;
      discardAll();
      if (next === 'unsupported' && !loggedUnsupported) {
        loggedUnsupported = true;
        opts.log('steward console exporter: this Console does not store run content (needs Console >= 0.2.0); content capture is off');
      }
    },
    onEvent(e) {
      if (e.type === 'run.start') { skipped({ runId: e.runId, traceId: e.traceId, ...(e.sessionId !== undefined ? { sessionId: e.sessionId } : {}), ...(e.agent !== undefined ? { agent: e.agent } : {}) }); return; }
      if (e.type === 'run.end') { const runId = e.runId; schedule(() => { runLists.delete(runId); skipRuns.delete(runId); }); }
    },
    forget,
    drain() {
      if (scheduled !== null) { clearImmediate(scheduled); scheduled = null; }
      runPending();
    },
    close() {
      closed = true;
      st.dropped += hold.length;
      hold.length = 0;
      holdBytes = 0;
    },
    stats: () => ({ held: hold.length, heldBytes: holdBytes, ...st }),
  };
}
