/** `steward serve` plan §12a / §13d (S1): a tool can fail with a stated code. `ToolError(code, message)` thrown by a
 *  tool keeps its code on the `tool.end` span (the MCP client's `TOOL_UNAVAILABLE` / `TOOL_TIMEOUT`); any other throw
 *  stays `TOOL_THREW`. The model sees `error: <message>` either way. The registry accepts the MCP client's
 *  `<server>__<tool>` names (camelCase tools, server names with a leading digit or capital, D6). */

import { describe, expect, it } from 'vitest';
import { runLoop, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import { TOOL_ERROR_CODE_RE, ToolError, ToolRegistry, type ToolDef } from '../src/tools.ts';

const script = (): ScriptedTurn[] => [
  { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 't', arguments: '{}' } }] },
  { kind: 'assistant', content: 'done' },
];

async function endOf(tool: LoopTool): Promise<{ end: StewardEvent | undefined; obs: string | undefined }> {
  const events: StewardEvent[] = [];
  let obs: string | undefined;
  await runLoop('sys', 'go', {
    provider: new MockProvider(script()), tools: [tool],
    telemetry: createTelemetry({ projectId: 'p', observers: [(e) => { events.push(e); }] }),
    onTool: (e) => { if (e.phase === 'result') obs = e.result; },
  });
  return { end: events.find((e) => e.type === 'tool.end'), obs };
}

describe('ToolError keeps its code on the tool span', () => {
  it('TOOL_UNAVAILABLE from a ToolError; the model sees the message', async () => {
    const { end, obs } = await endOf({ name: 't', description: 'd', parameters: { type: 'object' }, async execute() { throw new ToolError('TOOL_UNAVAILABLE', 'MCP server "docs" is unavailable'); } });
    expect(end).toMatchObject({ status: 'error', errorCode: 'TOOL_UNAVAILABLE' });
    expect(obs).toBe('error: MCP server "docs" is unavailable');
  });
  it('a plain throw stays TOOL_THREW', async () => {
    const { end } = await endOf({ name: 't', description: 'd', parameters: { type: 'object' }, async execute() { throw new Error('x'); } });
    expect(end).toMatchObject({ status: 'error', errorCode: 'TOOL_THREW' });
  });
  it('ToolError is an Error with name and code', () => {
    const e = new ToolError('TOOL_TIMEOUT', 'timed out');
    expect(e).toBeInstanceOf(Error);
    expect([e.name, e.code, e.message]).toEqual(['ToolError', 'TOOL_TIMEOUT', 'timed out']);
  });
});

describe('registry names (MCP server__tool)', () => {
  const def = (name: string): ToolDef => ({ name, description: 'd', parameters: {}, permission: 'read', async execute() { return ''; } });
  it.each(['docs__searchDocs', 'Docs__search', '1srv__x', 'a.b-c', 'plain'])('%s accepted', (n) => {
    expect(() => new ToolRegistry().register(def(n))).not.toThrow();
  });
  it.each(['', '_x', '-x', 'a b', 'a/b', 'é'])('%j refused', (n) => {
    expect(() => new ToolRegistry().register(def(n))).toThrow(/must match/);
  });
});

describe('ToolError codes are validated (review M3: the Console accepts errorCode 1–128 chars)', () => {
  it.each(['', 'lowercase', 'HAS SPACE', '1LEADING_DIGIT', '_LEADING', 'A'.repeat(129), 'TOOL-DASH', 'TOOL.DOT'])('a bad code %j throws at construction', (code) => {
    expect(() => new ToolError(code, 'm')).toThrow(TypeError);
  });
  it.each(['A', 'TOOL_UNAVAILABLE', 'X9_Y', 'A'.repeat(128)])('%j is accepted', (code) => {
    expect(new ToolError(code, 'm').code).toBe(code);
    expect(TOOL_ERROR_CODE_RE.test(code)).toBe(true);
  });
  it('the loop falls back to TOOL_THREW for a code that fails the rule anyway (a subclass overriding it)', async () => {
    class Sneaky extends ToolError { override get code(): string { return 'x'.repeat(200); } }
    const { end } = await endOf({ name: 't', description: 'd', parameters: { type: 'object' }, async execute() { throw new Sneaky('TOOL_X', 'sneaky'); } });
    expect(end).toMatchObject({ status: 'error', errorCode: 'TOOL_THREW' });
  });
});
