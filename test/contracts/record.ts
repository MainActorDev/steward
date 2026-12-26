/** Records the schema-v1 event fixtures under `contracts/events/v1/` (plan 20261216T045901Z-butler-console-v1, §5.7).
 *
 *  Each scenario runs real Steward code (`runLoop`, fan-out, workflows) with `MockProvider` and a `memorySink`, reusing
 *  the setups of `test/telemetry-loop.test.ts` and `test/telemetry-propagation.test.ts`. The raw events are then
 *  normalised so a recording is byte-stable across runs. The normaliser rewrites EXACTLY these fields and no others:
 *  - `traceId` (32 hex) and `spanId` / `parentSpanId` / `runId` (16 hex), and a content item's `prefixSpanId` /
 *    `prefixRunId`: each distinct value → a sequential hex id of the same length, in order of first appearance (one map
 *    per length, so `runId` still equals its run's `spanId`);
 *  - `sessionId`: each distinct value → `sess_<n>`, in order of first appearance (workflow run ids are random);
 *  - `ts` = FIXTURE_T0 + 10 ms × event index; `ms` of an end = its `ts` − its start's `ts`.
 *  `contracts-events.test.ts` checks that every other field is byte-equal between two raw recordings.
 *
 *  The `content` scenario (phase 4 stage 4.1) runs through the real Console exporter with `content: true` and a fake
 *  `fetchImpl` that answers `content: 'on'`; its file is the telemetry events of every post, then the content items of
 *  every post (`type: 'content'`), in post order. Its planted secrets are random, so only their redacted form (and their
 *  byte counts) reach the file. */

import Database from 'better-sqlite3';
import { consoleExporter } from '../../src/console/exporter.ts';
import { agentLoader, allowTools } from '../../src/console/agents.ts';
import { REDACT_WINDOW } from '../../src/console/redact.ts';
import { runLoop, type LoopTool } from '../../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../../src/provider/mock.ts';
import { ProviderError } from '../../src/provider/types.ts';
import { createTelemetry, type TelemetryOptions } from '../../src/telemetry/hooks.ts';
import type { ContentEvent, StewardEvent } from '../../src/telemetry/events.ts';
import { plantedValues, pem, alnum } from '../helpers/planted-secrets.ts';
import { memorySink } from '../../src/telemetry/sinks/sqlite.ts';
import { SqliteStorage } from '../../src/memory/sqlite.ts';
import { spawnTool } from '../../src/orchestrate/supervisor.ts';
import { ToolRegistry } from '../../src/tools.ts';
import { runWorkflow, answerWorkflow, SqliteWorkflowStorage } from '../../src/workflow/run.ts';
import type { WorkflowSpec } from '../../src/workflow/spec.ts';
import type { AgentProfile } from '../../src/profile/profile.ts';

export const FIXTURE_PROJECT = 'contracts';
export const FIXTURE_T0 = 1_767_225_600_000; // 2026-01-01T00:00:00Z
export const SCENARIOS = ['tree', 'priced-unpriced', 'denied', 'errors', 'spawn', 'workflow-pause-resume', 'content', 'agent-version', 'caller'] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** The fields the normaliser may rewrite; every other field must be identical between two raw recordings. */
export const NORMALISED_FIELDS = ['traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'ts', 'ms', 'prefixSpanId', 'prefixRunId'] as const;

const ARG = '{"x":"value"}';
const script = (): ScriptedTurn[] => [
  { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: ARG } }], usage: { promptTokens: 100, completionTokens: 20 } },
  { kind: 'assistant', content: 'done', usage: { promptTokens: 1000, completionTokens: 50, cacheReadTokens: 800 } },
];
const echoTool = (): LoopTool => ({ name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(args) { return `result:${String(args['x'])}`; } });

type Emit = { telemetry: ReturnType<typeof createTelemetry>; events: StewardEvent[] };
function sink(extra: Pick<TelemetryOptions, 'interceptors' | 'prices'> = {}): Emit {
  const m = memorySink();
  return { telemetry: createTelemetry({ projectId: FIXTURE_PROJECT, observers: [m.observe], ...extra }), events: m.events };
}

/** run → model, tool, model (test/telemetry-loop.test.ts:57-80) */
async function tree(): Promise<StewardEvent[]> {
  const s = sink();
  await runLoop('sys', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: s.telemetry, trace: { sessionId: 'sess_conversation', agent: { id: 'writer' } } });
  return s.events;
}

/** one priced run (cache read at its own price) and one unpriced run (test/telemetry-loop.test.ts:88-108) */
async function pricedUnpriced(): Promise<StewardEvent[]> {
  const priced = sink({ prices: { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } } });
  await runLoop('s', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: priced.telemetry });
  const unpriced = sink();
  await runLoop('s', 'hello', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry: unpriced.telemetry });
  return [...priced.events, ...unpriced.events];
}

/** a tool call denied by beforeToolCall, then a model call denied by beforeModelCall (test/telemetry-loop.test.ts:170-179),
 *  then a model call denied by the Console budget guard's code (`BUDGET_EXCEEDED`, Console stage 5.1) with its budget note */
async function denied(): Promise<StewardEvent[]> {
  const tool = sink({ interceptors: [{ name: 'gate', beforeToolCall: () => ({ action: 'deny', reason: 'not today' }) }] });
  await runLoop('s', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: tool.telemetry });
  const model = sink({ interceptors: [{ name: 'quota', beforeModelCall: () => ({ action: 'deny', reason: 'over budget' }) }] });
  await runLoop('s', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: model.telemetry }).catch(() => undefined);
  // the guard's deny note carries the budget it decided on (SDK 0.16.0; the Console's denied-span box)
  const note = { state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2026-02-01T00:00:00.000Z' } as const;
  const budget = sink({ interceptors: [{ name: 'steward.budget', beforeModelCall: () => ({ action: 'deny', reason: 'hard limit reached', code: 'BUDGET_EXCEEDED', budget: note }) }] });
  await runLoop('s', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: budget.telemetry }).catch(() => undefined);
  return [...tool.events, ...model.events, ...budget.events];
}

/** provider error, caller abort, unknown tool + invalid JSON (test/telemetry-loop.test.ts:235-266) */
async function errors(): Promise<StewardEvent[]> {
  const a = sink();
  await runLoop('s', 'hello', { provider: new MockProvider([{ kind: 'error', error: new ProviderError('nope', 'PROVIDER_BAD_REQUEST', 400) }]), tools: [], telemetry: a.telemetry }).catch(() => undefined);
  const b = sink();
  const ac = new AbortController();
  const p = runLoop('s', 'hello', { provider: new MockProvider([{ kind: 'hang', ms: 5_000 }]), tools: [], signal: ac.signal, telemetry: b.telemetry }).catch(() => undefined);
  setTimeout(() => ac.abort(), 5);
  await p;
  const c = sink();
  await runLoop('s', 'hello', {
    provider: new MockProvider([
      { kind: 'assistant', content: null, toolCalls: [{ id: 'u1', type: 'function', function: { name: 'nope', arguments: '{}' } }, { id: 'j1', type: 'function', function: { name: 'echo', arguments: '{bad' } }] },
      { kind: 'assistant', content: 'fine' },
    ]),
    tools: [echoTool()],
    telemetry: c.telemetry,
  });
  return [...a.events, ...b.events, ...c.events];
}

/** agent.spawn with two children in the parent's trace (test/telemetry-propagation.test.ts:28-60) */
async function spawn(): Promise<StewardEvent[]> {
  const storage = SqliteStorage.memory();
  try {
    await storage.createSession({ id: 'parent_1', title: 'supervisor' });
    const s = sink();
    const child: ScriptedTurn[] = [{ kind: 'assistant', content: 'child done' }];
    const tool = spawnTool({ provider: () => new MockProvider(child), storage, tools: [], parentSessionId: 'parent_1', telemetry: s.telemetry });
    const parent = new MockProvider([
      { kind: 'assistant', content: null, toolCalls: [{ id: 's1', type: 'function', function: { name: 'agent.spawn', arguments: JSON.stringify({ goals: [{ goal: 'a', prompt: 'do a' }, { goal: 'b', prompt: 'do b' }] }) } }] },
      { kind: 'assistant', content: 'all done' },
    ]);
    await runLoop('sup', 'go', { provider: parent, tools: [tool], telemetry: s.telemetry, trace: { sessionId: 'parent_1' } });
    return s.events;
  } finally {
    storage.close();
  }
}

/** a workflow paused on a question, answered, resumed: one trace (test/telemetry-propagation.test.ts:61-104) */
async function workflowPauseResume(): Promise<StewardEvent[]> {
  const storage = SqliteStorage.memory();
  try {
    const wf: WorkflowSpec = {
      id: 'wf-t',
      input: (x) => ({ ok: true, value: x }),
      stages: [
        { id: 'plan', profileId: 'planner', pauseOnQuestion: true, input: (x) => ({ ok: true, value: x }), handoff: (o) => ({ plan: String(o) }) },
        { id: 'author', profileId: 'author', input: (x) => ({ ok: true, value: x }) },
      ],
    };
    const registry = new ToolRegistry().register({ name: 'cases.list', description: 'l', parameters: { type: 'object' }, permission: 'read', execute: async () => '[]' });
    const prof = (id: string, sc: ScriptedTurn[]): AgentProfile => ({ id, systemPrompt: id, tools: ['cases.list'], policy: 'read', provider: { kind: 'mock', baseUrl: 'x', apiKey: 'k', model: 'm', mockScript: sc } });
    const s = sink();
    const workflow = new SqliteWorkflowStorage((storage as unknown as { db: Database.Database }).db);
    const question = JSON.stringify({ type: 'question', questions: [{ id: 'q1', text: 'which?' }] });
    const d1 = { storage, workflow, registry, telemetry: s.telemetry, profiles: { planner: prof('planner', [{ kind: 'assistant', content: question }]), author: prof('author', [{ kind: 'assistant', content: 'x' }]) } };
    const first = await runWorkflow(wf, d1, { input: { topic: 't' } });
    await answerWorkflow(d1, first.runId, 'plan', { q1: 'this' });
    const d2 = { ...d1, profiles: { planner: prof('planner', [{ kind: 'assistant', content: 'the plan' }]), author: prof('author', [{ kind: 'assistant', content: 'done' }]) } };
    await runWorkflow(wf, d2, { runId: first.runId });
    return s.events;
  } finally {
    storage.close();
  }
}

/** what the content scenario posted: the raw request bodies, and every planted secret (for the A8 scan) */
export interface ContentRecording { stream: StewardEvent[]; bodies: string[]; planted: string[] }

/** A8 shape (phase 4 §3 done-when 2, SDK half): every D4 class planted in the system prompt, the user message, the
 *  assistant text, tool-call arguments (so also the tool's args) and a tool result; a PEM key straddling the 64 KiB cut;
 *  r5's shape (four PEM keys, then a quoted password split by the window edge); a value only the app's `redact` knows;
 *  a NUL; then a second run of the same session (the session prefix). */
export async function recordContent(): Promise<ContentRecording> {
  const planted: string[] = [];
  // the unterminated PEM key goes last: it is redacted to the end of the text (fail closed), which would hide the
  // values after it from their own classes
  const ordered = () => { const all = plantedValues(); return [...all.filter((v) => !v.name.includes('unterminated')), ...all.filter((v) => v.name.includes('unterminated'))]; };
  const set = (label: string): string => ordered().map((v) => { planted.push(v.secret); return `${label} ${v.name}:\n${v.text}`; }).join('\n'); // each value on its own line (the ENV rule is line-anchored)
  const customer = `customer-${alnum(12)}`;
  planted.push(customer);
  const straddleKey = pem(2400);
  planted.push(straddleKey);
  const pass = alnum(14);
  planted.push(pass);
  const r5 = (): string => {
    const s = `"pass${'word'}": "${pass}"`;
    const head = Array.from({ length: 4 }, () => pem(2400)).join('\n');
    const fillerLen = REDACT_WINDOW - 25 - head.length - 1; // the window edge falls inside the password value
    return `${head}\n${'word '.repeat(Math.ceil(fillerLen / 5)).slice(0, fillerLen)}${s}${' tail'.repeat(2000)}`;
  };
  const bodies: string[] = [];
  const fetchImpl = (async (_u: unknown, init?: { body?: unknown }) => {
    const raw = String(init?.body);
    bodies.push(raw);
    const b = JSON.parse(raw) as { events: unknown[] };
    return new Response(JSON.stringify({ accepted: b.events.length, rejected: [], contentRejected: [], content: 'on' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const exp = consoleExporter({
    url: 'http://console.test/v1/events', key: 'stw_0123456789abcdef_secret', fetchImpl, flushMs: 60_000, log: () => undefined,
    content: { redact: (t) => t.split(customer).join('[REDACTED:rule:customer]') },
  });
  const telemetry = createTelemetry({ projectId: FIXTURE_PROJECT, observers: [exp.observe], interceptors: [...exp.interceptors] });
  const lookup: LoopTool = { name: 'lookup', description: 'lookup', parameters: { type: 'object' }, async execute() { return `found ${customer}:\n${set('result')}`; } };
  const big: LoopTool = { name: 'fetch_big', description: 'big', parameters: { type: 'object' }, async execute() { return `${'word '.repeat((64 * 1024 - 600) / 5)}\n${straddleKey}\n tail`; } };
  const edge: LoopTool = { name: 'fetch_edge', description: 'edge', parameters: { type: 'object' }, async execute() { return r5(); } };
  const call = (id: string, name: string, args: string, content: string | null = null): ScriptedTurn => ({ kind: 'assistant', content, toolCalls: [{ id, type: 'function', function: { name, arguments: args } }] });
  const trace = { sessionId: 'sess_content', agent: { id: 'writer' } };
  const r1 = await runLoop(`You are the billing agent.\n${set('system')}`, `Please check these for ${customer}\u0000.\n${set('user')}`, {
    provider: new MockProvider([
      call('c1', 'lookup', JSON.stringify({ who: customer, query: set('arguments') }), `Looking up.\n${set('assistant')}`),
      call('c2', 'fetch_big', '{}'),
      call('c3', 'fetch_edge', '{}'),
      { kind: 'assistant', content: 'done' },
    ]),
    tools: [lookup, big, edge], telemetry, trace,
  });
  await runLoop('You are the billing agent.', 'thanks', { provider: new MockProvider([{ kind: 'assistant', content: 'you are welcome' }]), tools: [], telemetry, trace, history: r1.messages.slice(1) });
  await exp.close();
  const posts = bodies.map((b) => JSON.parse(b) as { events: StewardEvent[]; content?: ContentEvent[] });
  const stream = [...posts.flatMap((p) => p.events), ...posts.flatMap((p) => p.content ?? [])] as unknown as StewardEvent[];
  return { stream, bodies, planted };
}

/** a run started from an agent loader's snapshot (Console stage 7.1, plan phase 7 §6.1/D13): the real `agentLoader`
 *  reads `writer@prod` → version 3 from an in-process answer (no socket), and the run passes `snap.agentRef` as
 *  `TraceContext.agent`, so every event carries `agent: { id: 'writer', version: '3' }` (the server's A6 reads
 *  `agentVersion: '3'` back on the run and its spans). Run → model, tool, model, like `tree`. */
async function agentVersion(): Promise<StewardEvent[]> {
  const config = { systemPrompt: 'sys', model: 'mock-model', tools: ['echo'], params: {} };
  const fetchImpl: typeof fetch = async () => new Response(JSON.stringify({ agentId: 'writer', alias: 'prod', version: 3, config, createdAt: '2026-01-01T00:00:00.000Z' }), {
    status: 200, headers: { 'content-type': 'application/json', etag: '"fixture-v3"' },
  });
  const loader = agentLoader({ url: 'http://console.invalid', key: 'stw_fixture', agentId: 'writer', alias: 'prod', fetchImpl, log: () => undefined });
  try {
    const snap = await loader.ready();
    const s = sink();
    await runLoop(snap.config.systemPrompt, 'hello', { provider: new MockProvider(script()), tools: allowTools([echoTool()], snap), telemetry: s.telemetry, trace: { sessionId: 'sess_conversation', agent: snap.agentRef } });
    return s.events;
  } finally {
    await loader.close();
  }
}

/** `steward serve` S1 (D14): a serve-key caller's run carries `caller: { keyId }` on every event, and so do the runs it
 *  spawns; a second run of the same telemetry without a caller carries none (present and absent in one file) */
export const FIXTURE_CALLER_KEY_ID = '0123456789abcdef';
async function caller(): Promise<StewardEvent[]> {
  const storage = SqliteStorage.memory();
  try {
    await storage.createSession({ id: 'parent_1', title: 'supervisor' });
    const s = sink();
    const child: ScriptedTurn[] = [{ kind: 'assistant', content: 'child done' }];
    const tool = spawnTool({ provider: () => new MockProvider(child), storage, tools: [], parentSessionId: 'parent_1', telemetry: s.telemetry });
    const parent = new MockProvider([
      { kind: 'assistant', content: null, toolCalls: [{ id: 's1', type: 'function', function: { name: 'agent.spawn', arguments: JSON.stringify({ goals: [{ goal: 'a', prompt: 'do a' }] }) } }] },
      { kind: 'assistant', content: 'all done' },
    ]);
    await runLoop('sup', 'go', { provider: parent, tools: [tool], telemetry: s.telemetry, trace: { sessionId: 'parent_1', caller: { keyId: FIXTURE_CALLER_KEY_ID } } });
    await runLoop('sys', 'hello', { provider: new MockProvider(script()), tools: [echoTool()], telemetry: s.telemetry, trace: { sessionId: 'sess_plain' } });
    return s.events;
  } finally {
    storage.close();
  }
}

const RUNNERS: Record<Scenario, () => Promise<StewardEvent[]>> = {
  tree, 'priced-unpriced': pricedUnpriced, denied, errors, spawn, 'workflow-pause-resume': workflowPauseResume,
  content: async () => (await recordContent()).stream,
  'agent-version': agentVersion,
  caller,
};

/** the raw events of one scenario (ids, session ids and times as the code made them) */
export async function recordRaw(name: Scenario): Promise<StewardEvent[]> {
  // deep copy: the fixtures must not share objects with the sink
  return JSON.parse(JSON.stringify(await RUNNERS[name]())) as StewardEvent[];
}

/** rewrites exactly NORMALISED_FIELDS (see the header) */
export function normalise(events: StewardEvent[]): StewardEvent[] {
  const ids = new Map<string, string>();
  const traces = new Map<string, string>();
  const sessions = new Map<string, string>();
  const id = (v: string): string => { if (!ids.has(v)) ids.set(v, (ids.size + 1).toString(16).padStart(16, '0')); return ids.get(v)!; };
  const trace = (v: string): string => { if (!traces.has(v)) traces.set(v, (traces.size + 1).toString(16).padStart(32, '0')); return traces.get(v)!; };
  const session = (v: string): string => { if (!sessions.has(v)) sessions.set(v, `sess_${sessions.size + 1}`); return sessions.get(v)!; };
  const startTs = new Map<string, number>();
  return events.map((raw, i) => {
    const e = { ...raw } as Record<string, unknown>;
    e['traceId'] = trace(String(e['traceId']));
    e['spanId'] = id(String(e['spanId']));
    if (typeof e['parentSpanId'] === 'string') e['parentSpanId'] = id(e['parentSpanId']);
    e['runId'] = id(String(e['runId']));
    if (typeof e['sessionId'] === 'string') e['sessionId'] = session(e['sessionId']);
    if (typeof e['prefixSpanId'] === 'string') e['prefixSpanId'] = id(e['prefixSpanId']);
    if (typeof e['prefixRunId'] === 'string') e['prefixRunId'] = id(e['prefixRunId']);
    const ts = FIXTURE_T0 + 10 * i;
    e['ts'] = ts;
    const type = String(e['type']);
    if (type.endsWith('.start')) startTs.set(String(e['spanId']), ts);
    else if (typeof e['ms'] === 'number') e['ms'] = ts - (startTs.get(String(e['spanId'])) ?? ts);
    return e as unknown as StewardEvent;
  });
}

/** removes NORMALISED_FIELDS, for the "every other field is byte-equal" check */
export function withoutNormalisedFields(events: StewardEvent[]): string {
  return events.map((e) => JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !(NORMALISED_FIELDS as readonly string[]).includes(k))))).join('\n');
}

export interface FixtureSummary {
  events: number;
  byType: Record<string, number>;
  spans: number;
  spansByKind: Record<string, number>;
  usageRows: number;
  pricedRows: number;
  unpricedRows: number;
  costUsd: number;
  roots: number;
  orphans: number;
  /** content scenarios only: the content items (never counted above) */
  content?: { items: number; byKind: Record<string, number>; truncated: number; redactions: number; sanitized: number };
}

/** What a store that keys spans by span id and usage by the model span must hold after ingesting the fixture.
 *  Folded here independently of any Console code: spans = distinct span ids; a span's kind is its type's prefix;
 *  usage rows = `model.end` events that carry `usage`; priced = their `cost.priced`; cost = the sum of priced `usd`. */
export function summarise(all: StewardEvent[]): FixtureSummary {
  const isContent = (e: unknown): boolean => (e as { type: string }).type === 'content';
  const events = all.filter((e) => !isContent(e));
  const items = all.filter(isContent) as unknown as ContentEvent[];
  const byType: Record<string, number> = {};
  const spans = new Map<string, { kind: string; parent: string | undefined }>();
  let usageRows = 0; let pricedRows = 0; let costUsd = 0;
  for (const e of events) {
    byType[e.type] = (byType[e.type] ?? 0) + 1;
    const kind = e.type.split('.')[0]!;
    const prev = spans.get(e.spanId);
    spans.set(e.spanId, { kind, parent: prev?.parent ?? e.parentSpanId });
    if (e.type === 'model.end' && e.usage) {
      usageRows += 1;
      if (e.cost?.priced && typeof e.cost.usd === 'number') { pricedRows += 1; costUsd += e.cost.usd; }
    }
  }
  const spansByKind: Record<string, number> = {};
  for (const s of spans.values()) spansByKind[s.kind] = (spansByKind[s.kind] ?? 0) + 1;
  const parents = [...spans.values()].map((s) => s.parent);
  return {
    events: events.length,
    byType: Object.fromEntries(Object.entries(byType).sort(([a], [b]) => a.localeCompare(b))),
    spans: spans.size,
    spansByKind: Object.fromEntries(Object.entries(spansByKind).sort(([a], [b]) => a.localeCompare(b))),
    usageRows,
    pricedRows,
    unpricedRows: usageRows - pricedRows,
    costUsd: Math.round(costUsd * 1e9) / 1e9,
    roots: parents.filter((p) => p === undefined).length,
    orphans: parents.filter((p) => p !== undefined && !spans.has(p)).length,
    ...(items.length > 0 ? { content: summariseContent(items) } : {}),
  };
}

function summariseContent(items: ContentEvent[]): NonNullable<FixtureSummary['content']> {
  const byKind: Record<string, number> = {};
  for (const i of items) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
  return {
    items: items.length,
    byKind: Object.fromEntries(Object.entries(byKind).sort(([a], [b]) => a.localeCompare(b))),
    truncated: items.filter((i) => i.truncated).length,
    redactions: items.reduce((n, i) => n + i.redactions, 0),
    sanitized: items.reduce((n, i) => n + i.sanitized, 0),
  };
}

export const toJsonl = (events: StewardEvent[]): string => events.map((e) => JSON.stringify(e)).join('\n') + '\n';
export const fromJsonl = (text: string): StewardEvent[] => text.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as StewardEvent);
