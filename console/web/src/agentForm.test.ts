import { describe, expect, it } from 'vitest';
import { ApiProblem } from '@/api/client';
import { buildConfig, codePoints, createRefusal, fieldOfPath, formFrom, utf8Bytes } from './agentForm';

const C7 = { systemPrompt: 'You are the support bot.\nBe brief.', model: 'claude-sonnet-4-5', tools: ['lookup_order', 'search_kb'], params: { temperature: 0.2, locale_fallback: 'en' } };
const P = (code: string, detail: string, body: Record<string, unknown> = {}) => new ApiProblem({ status: code === 'AGENT_LIMIT' || code === 'AGENT_VERSION_UNCHANGED' ? 409 : 400, code, detail, body: { status: 400, code, detail, ...body } });

describe('create-version form (§19.7a)', () => {
  it('prefills from a config (params as JSON text, tools one per line); an empty form has one empty params row', () => {
    const f = formFrom(C7);
    expect(f.tools).toBe('lookup_order\nsearch_kb');
    expect(f.params).toEqual([{ key: 'temperature', value: '0.2' }, { key: 'locale_fallback', value: '"en"' }]);
    expect(f.note).toBe('');
    expect(formFrom(null).params).toEqual([{ key: '', value: '' }]);
  });
  it('builds the config: blank tool lines and empty params rows skipped, values parsed as JSON, note optional', () => {
    const f = { ...formFrom(C7), tools: 'lookup_order\n\n  search_kb  \n', params: [{ key: 'temperature', value: '0.2' }, { key: '', value: '' }, { key: 'stop', value: 'null' }], note: '' };
    const r = buildConfig(f, { first: false });
    expect(r.ok && r.built).toMatchObject({ config: { tools: ['lookup_order', 'search_kb'], params: { temperature: 0.2, stop: null } }, note: null, toolLines: [1, 3], paramRows: [1, 3] });
  });
  it('the copied config never gains the note or metadata; integer-like keys map back to their rows', () => {
    const r = buildConfig({ ...formFrom(C7), params: [{ key: 'b', value: '1' }, { key: '7', value: '2' }] }, { first: false });
    if (!r.ok) throw new Error('unexpected');
    expect(Object.keys(r.built.config)).toEqual(['systemPrompt', 'model', 'tools', 'params']);
    expect(Object.keys(r.built.config.params)).toEqual(['7', 'b']);
    expect(r.built.paramRows).toEqual([2, 1]);
  });
  it('refuses in the browser: a nested or non-JSON value, a duplicate or missing key, a bad or existing agent id', () => {
    const bad = (params: { key: string; value: string }[]) => { const r = buildConfig({ ...formFrom(C7), params }, { first: false }); return r.ok ? null : r.refusal; };
    expect(bad([{ key: 'a', value: '1' }, { key: 'max_output_tokens', value: '{"soft": 800}' }])).toEqual({ title: 'params row 2 (value): not valid', text: 'A value must be a string, a number, true, false or null; nested objects are not allowed.', code: null, fields: [{ kind: 'param', row: 2, part: 'value' }] });
    expect(bad([{ key: 'a', value: 'en' }])!.title).toBe('params row 1 (value): not valid');
    expect(bad([{ key: 'a', value: '1' }, { key: 'a', value: '2' }])!.text).toBe('The same key is on row 1.');
    expect(bad([{ key: '', value: '1' }])!.title).toBe('params row 1 (key): not valid');
    const id = (agentId: string) => { const r = buildConfig({ ...formFrom(null), agentId }, { first: true, existing: new Set(['support-bot']) }); return r.ok ? null : r.refusal; };
    expect(id('Support Bot')!.fields).toEqual([{ kind: 'agentId' }]);
    expect(id('support-bot')!.text).toBe('support-bot already exists. Open it and use "Create version" to add a version.');
    expect(id('new-bot')).toBeNull();
  });
  it('counts the prompt in UTF-8 bytes and the note in code points', () => {
    expect(utf8Bytes('héllo')).toBe(6);
    expect(codePoints('a😀b')).toBe(3);
  });
});

describe('server refusals as drawn (§19.7a table)', () => {
  const ctx = { agentId: 'support-bot', built: { paramRows: [1, 2, 3, 4], toolLines: [1, 2] } };
  it('invalid param value → "params row 2 (value): not valid" + the nested-values sentence + AGENT_VERSION_INVALID', () => {
    expect(createRefusal(P('AGENT_VERSION_INVALID', 'config.params[1]: must be a string, number, boolean or null'), ctx)).toEqual({
      title: 'params row 2 (value): not valid', text: 'A value must be a string, a number, true, false or null; nested objects are not allowed.', code: 'AGENT_VERSION_INVALID', fields: [{ kind: 'param', row: 2, part: 'value' }],
    });
  });
  it('secret → "params row 4 (key): secret found", the class, never the value', () => {
    const r = createRefusal(P('AGENT_VERSION_SECRET', 'a value that looks like a secret; secrets cannot be stored in an agent version: config.params[3] (key) (openai_key)'), ctx)!;
    expect(r).toEqual({ title: 'params row 4 (key): secret found', text: 'This looks like an API key (class: openai_key). The value is not shown or stored. Remove it; the app reads its own credentials.', code: 'AGENT_VERSION_SECRET', fields: [{ kind: 'param', row: 4, part: 'key' }] });
    const two = createRefusal(P('AGENT_VERSION_SECRET', 'a value that looks like a secret; secrets cannot be stored in an agent version: config.systemPrompt (jwt, bearer); note (jwt)'), ctx)!;
    expect(two.title).toBe('system prompt: secret found');
    expect(two.text).toContain('This looks like a secret (class: jwt)');
    expect(two.fields).toEqual([{ kind: 'systemPrompt' }, { kind: 'note' }]);
  });
  it('unchanged → "nothing changed" / "Same as v7 — …"; limit → "limit reached" with the cap; over 64 KiB → the measured size', () => {
    expect(createRefusal(P('AGENT_VERSION_UNCHANGED', 'the config is the same as version 7', { version: 7 }), ctx)).toMatchObject({ title: 'nothing changed', text: 'Same as v7 — nothing to save. Change a field, or close the dialog.' });
    expect(createRefusal(P('AGENT_LIMIT', 'the limit of 1000 versions of this agent is reached', { cap: 'versionsPerAgent', limit: 1000 }), ctx)).toMatchObject({
      title: 'limit reached', text: 'support-bot has 1,000 versions, the limit per agent. (The other limits: 200 agents per project, 256 MiB of config per project.)', code: 'AGENT_LIMIT',
    });
    expect(createRefusal(P('AGENT_LIMIT', 'x', { cap: 'agentsPerProject', limit: 200 }), ctx)!.text).toBe('This project has 200 agents, the limit per project. (The other limits: 1,000 versions per agent, 256 MiB of config per project.)');
    expect(createRefusal(P('AGENT_VERSION_INVALID', 'config: larger than 65536 bytes', { path: 'config', bytes: 66_200, limit: 65_536 }), ctx)).toEqual({
      title: 'not valid', text: 'The config is 66.2 KB; the limit is 64 KiB. The system prompt alone may be up to 32 KiB.', code: 'AGENT_VERSION_INVALID', fields: [],
    });
  });
  it('other paths name their field; other codes are not a form refusal', () => {
    expect(fieldOfPath('config.tools[1]', ctx.built)).toEqual({ label: 'tools line 2', field: { kind: 'tools', line: 2 } });
    expect(createRefusal(P('AGENT_VERSION_INVALID', 'config.model: must not be empty'), ctx)).toMatchObject({ title: 'model: not valid', text: 'Must not be empty.', fields: [{ kind: 'model' }] });
    expect(createRefusal(new ApiProblem({ status: 503, code: 'DB_BUSY' }), ctx)).toBeNull();
  });
});
