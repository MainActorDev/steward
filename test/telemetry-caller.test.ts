/** `steward serve` S1 (D14): the optional `caller: { keyId }` block. `trace.caller` stamps it on every event of the run
 *  (and of the runs that run starts); it is stamped only for a well-formed key id (16 lowercase hex), never for a
 *  missing, empty or malformed one, so an event never claims a caller it cannot name. */

import { describe, expect, it } from 'vitest';
import { runLoop, type LoopTool } from '../src/loop.ts';
import { MockProvider } from '../src/provider/mock.ts';
import { CALLER_KEY_ID_RE, RunTrace, createTelemetry, type TraceContext } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

const echo: LoopTool = { name: 'echo', description: 'e', parameters: { type: 'object' }, async execute() { return 'ok'; } };
async function eventsOf(trace: TraceContext): Promise<StewardEvent[]> {
  const events: StewardEvent[] = [];
  await runLoop('sys', 'go', {
    provider: new MockProvider([{ kind: 'assistant', content: null, toolCalls: [{ id: 'c', type: 'function', function: { name: 'echo', arguments: '{}' } }] }, { kind: 'assistant', content: 'done' }]),
    tools: [echo], telemetry: createTelemetry({ projectId: 'p', observers: [(e) => { events.push(e); }] }), trace,
  });
  return events;
}

describe('trace.caller', () => {
  it('stamps caller on every event of the run', async () => {
    const events = await eventsOf({ caller: { keyId: '0123456789abcdef' } });
    expect(events.length).toBeGreaterThan(4);
    expect(events.every((e) => e.caller?.keyId === '0123456789abcdef')).toBe(true);
  });

  it.each([undefined, {}, { keyId: '' }, { keyId: 'ABCDEF0123456789' }, { keyId: '0123' }, { keyId: 7 }, 'nope'])('no caller is stamped for %j', async (caller) => {
    const events = await eventsOf({ ...(caller !== undefined ? { caller: caller as unknown as { keyId: string } } : {}) });
    expect(events.some((e) => 'caller' in e)).toBe(false);
  });

  it('a child trace inherits the caller (a spawned run is charged to the same key); the stamped object is a copy', () => {
    const src = { keyId: '0123456789abcdef' };
    const rt = new RunTrace(createTelemetry({ projectId: 'p' }), { caller: src });
    src.keyId = 'ffffffffffffffff';
    expect(rt.envelope('a'.repeat(16)).caller).toEqual({ keyId: '0123456789abcdef' });
    expect(rt.child().caller).toEqual({ keyId: '0123456789abcdef' });
    expect(CALLER_KEY_ID_RE.test('0123456789abcdef')).toBe(true);
  });
});
