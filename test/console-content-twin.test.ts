/** Console stage 4.1 (plan 20261219T000000Z-butler-console-v1-phase-4, §3 done-when 1, 11.2-4, L1): off means off.
 *  The same scripted runs with no `content` option and with `content: true` (a fake Console answering `content: 'on'`)
 *  must give equal `LoopResult`s (zero `wallMs`), equal `onEvent` / `onTool` sequences, an equal `StewardEvent` stream in
 *  a `memorySink`, equal `telemetry.stats()`, equal exporter stats except the `content*` fields, and an equal flattened
 *  sequence of the non-content events of all posts, normalised by the contract recorder's rules
 *  (`test/contracts/record.ts`). The capture is passive and its items never go through `telemetry.emit`. */

import { describe, expect, it } from 'vitest';
import { consoleExporter, type ConsoleExporterOptions, type ConsoleExporterStats } from '../src/console/exporter.ts';
import { runLoop, type LoopResult, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { ProviderError } from '../src/provider/types.ts';
import { createTelemetry, type Interceptor } from '../src/telemetry/hooks.ts';
import type { ContentEvent, StewardEvent } from '../src/telemetry/events.ts';
import { memorySink } from '../src/telemetry/sinks/sqlite.ts';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { spawnTool } from '../src/orchestrate/supervisor.ts';
import { normalise } from './contracts/record.ts';

interface Post { events: StewardEvent[]; content: ContentEvent[] }

function fake(answer: 'on' | 'off') {
  const posts: Post[] = [];
  const fetchImpl = (async (_u: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { events: StewardEvent[]; content?: ContentEvent[] };
    posts.push({ events: body.events, content: body.content ?? [] });
    return new Response(JSON.stringify({ accepted: body.events.length, rejected: [], contentRejected: [], content: answer }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { posts, fetchImpl };
}

const toolCall = (id: string, name: string, args: string): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id, type: 'function', function: { name, arguments: args } }] });
const echo = (): LoopTool => ({ name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(a) { a['x'] = 'changed by the tool'; return `result:${String(a['y'])}`; } });

/** the app's own interceptors: one that modifies (adds a note) and one that denies a tool */
const appInterceptors = (): Interceptor[] => [
  { name: 'app.tag', beforeModelCall: (_c, v) => ({ action: 'modify', value: { messages: v.messages, tools: v.tools } }) },
  { name: 'app.gate', beforeToolCall: (_c, v) => (v.tool === 'forbidden' ? { action: 'deny', reason: 'not today' } : { action: 'allow' }) },
];

type Mode = 'none' | 'on' | 'off';
const zeroWall = (r: LoopResult) => ({ ...r, wallMs: 0 });

async function runScenarios(mode: Mode) {
  const fc = fake(mode === 'off' ? 'off' : 'on');
  const opts: ConsoleExporterOptions = { url: 'http://console.test/v1/events', key: 'k', fetchImpl: fc.fetchImpl, flushMs: 60_000, log: () => undefined, ...(mode !== 'none' ? { content: true as const } : {}) };
  const exp = consoleExporter(opts);
  const mem = memorySink();
  const telemetry = createTelemetry({ projectId: 'p', observers: [mem.observe, exp.observe], interceptors: [...appInterceptors(), ...exp.interceptors] });
  const onEvent: unknown[] = [];
  const onTool: unknown[] = [];
  const hooks = { onEvent: (e: unknown) => onEvent.push(e), onTool: (e: unknown) => onTool.push(e) };
  const results: unknown[] = [];
  const storage = SqliteStorage.memory();
  try {
    // a tool run in a session, a tool that changes its args, a denied tool, an unknown tool
    const r1 = await runLoop('sys', 'hello', {
      provider: new MockProvider([toolCall('c1', 'echo', '{"y":"v1"}'), toolCall('c2', 'forbidden', '{}'), toolCall('c3', 'nope', '{bad'), { kind: 'assistant', content: 'done' }]),
      tools: [echo(), { ...echo(), name: 'forbidden' }], telemetry, trace: { sessionId: 'sess_a', agent: { id: 'writer' } }, ...hooks,
    });
    results.push(zeroWall(r1));
    // the same session again with the first run's transcript as history
    results.push(zeroWall(await runLoop('sys', 'again', { provider: new MockProvider([{ kind: 'assistant', content: 'two' }]), tools: [], telemetry, history: r1.messages.slice(1), trace: { sessionId: 'sess_a' }, ...hooks })));
    // a provider error
    results.push(await runLoop('s', 'x', { provider: new MockProvider([{ kind: 'error', error: new ProviderError('nope', 'PROVIDER_BAD_REQUEST', 400) }]), tools: [], telemetry, ...hooks }).then(zeroWall, (e: unknown) => String(e)));
    // a spawn with two children
    await storage.createSession({ id: 'parent_1', title: 'p' });
    const spawn = spawnTool({ provider: () => new MockProvider([{ kind: 'assistant', content: 'child done' }]), storage, tools: [], parentSessionId: 'parent_1', telemetry });
    const sup = await runLoop('sup', 'go', { provider: new MockProvider([toolCall('s1', 'agent.spawn', JSON.stringify({ goals: [{ goal: 'a', prompt: 'do a' }, { goal: 'b', prompt: 'do b' }] })), { kind: 'assistant', content: 'all done' }]), tools: [spawn], telemetry, trace: { sessionId: 'parent_1' }, ...hooks });
    results.push({ answer: sup.answer, hops: sup.hops, stopReason: sup.stopReason, tokens: sup.tokens }); // the spawn result names random child sessions
  } finally {
    storage.close();
  }
  await exp.close();
  const stats = exp.stats();
  const notContent = Object.fromEntries(Object.entries(stats).filter(([k]) => !k.startsWith('content'))) as Partial<ConsoleExporterStats>;
  return {
    results, onEvent, onTool,
    stream: normalise(mem.events.map((e) => JSON.parse(JSON.stringify(e)) as StewardEvent)),
    telemetryStats: telemetry.stats(),
    exporterStats: notContent,
    posted: normalise(fc.posts.flatMap((p) => p.events)),
    contentPosted: fc.posts.flatMap((p) => p.content),
    interceptors: exp.interceptors.length,
    stats,
  };
}

describe('off means off (§3 done-when 1)', () => {
  it('no content option vs content: true (Console says on): equal results, hooks, streams, stats and posted events', async () => {
    const off = await runScenarios('none');
    const on = await runScenarios('on');
    expect(on.contentPosted.length).toBeGreaterThan(10); // the twin did capture
    expect(on.results).toEqual(off.results);
    expect(on.onEvent).toEqual(off.onEvent);
    expect(on.onTool).toEqual(off.onTool);
    expect(on.stream).toEqual(off.stream);
    expect(on.stream.some((e) => (e as { type: string }).type === 'content')).toBe(false);
    expect(on.telemetryStats).toEqual(off.telemetryStats);
    expect(on.exporterStats).toEqual(off.exporterStats);
    expect(on.posted).toEqual(off.posted);
    expect(off.contentPosted).toEqual([]);
    expect(off.interceptors).toBe(0);
    expect(on.interceptors).toBe(1);
    expect(off.stats).toMatchObject({ contentState: 'disabled', contentSent: 0, contentHeld: 0, contentQueued: 0 });
  });

  it("content: true with a Console that says 'off': no content item is ever posted, and the runs are the same", async () => {
    const none = await runScenarios('none');
    const off = await runScenarios('off');
    expect(off.contentPosted).toEqual([]);
    expect(off.stats).toMatchObject({ contentState: 'off', contentSent: 0, contentQueued: 0, contentHeld: 0 });
    expect(off.results).toEqual(none.results);
    expect(off.posted).toEqual(none.posted);
  });
});
