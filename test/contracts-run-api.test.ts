/** steward serve S2 (plan §6.2, §12b done-when "every row of §6.2 has a fixture"): the native run API's contract.
 *  Each scenario runs against a real server on port 0 (scripted model, no Console); its normalised request/response
 *  pair is the fixture under `contracts/run-api/v1/<name>.json`, and every fixture's body must match the schema the
 *  OpenAPI document (`GET /v1/openapi.json`) names for that operation and status. Record with
 *  `STEWARD_RECORD_CONTRACTS=1`; a normal run compares byte for byte. The served document is static and generic: no
 *  agent, tool or other entry-file name in it. */

import { describe, expect, it, afterAll } from 'vitest';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { RUN_API_OPENAPI, matchOperation, validateAgainst } from '../src/serve/openapi.ts';
import { ToolRegistry } from '../src/tools.ts';
import { gate } from './helpers/serve-provider.ts';

const DIR = fileURLToPath(new URL('../contracts/run-api/v1/', import.meta.url));
const RECORD = process.env['STEWARD_RECORD_CONTRACTS'] === '1';
afterAll(closeServeApps);

interface Fixture { request: { method: string; path: string; body?: unknown; headers?: Record<string, string> }; response: { status: number; headers: Record<string, string>; body: unknown } }

/** ids → sequential placeholders, times → fixed values (byte-stable recordings) */
function normaliser() {
  const ids = new Map<string, string>();
  const n = { run: 0, sess: 0 };
  const id = (raw: string): string => {
    if (!ids.has(raw)) { const k = raw.startsWith('run_') ? 'run' : 'sess'; n[k] += 1; ids.set(raw, `${k}_${String(n[k]).padStart(26, '0')}`); }
    return ids.get(raw)!;
  };
  const str = (s: string): string => s
    .replace(/\b(run|sess)_[0-9a-z]{26}\b/g, (m) => id(m))
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '2026-01-01T00:00:00.000Z');
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return key === 'nextCursor' ? '<cursor>' : str(v);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'at' ? 0 : walk(x, k)]));
    return v;
  };
  return { str, walk };
}

const KEEP_HEADERS = ['content-type', 'location', 'retry-after', 'cache-control'];

async function scenarios(): Promise<Record<string, Fixture>> {
  const tools = new ToolRegistry().register({ name: 'lookup_order', description: 'x', parameters: { type: 'object' }, permission: 'read', execute: async () => 'ok' });
  const g = gate();
  const app = await serveApp((n) => (n === 3 ? { kind: 'hang' } : n === 4 ? { kind: 'text', deltas: ['later'], gate: g.promise } : { kind: 'text', deltas: ['Hel', 'lo'] }), { tools, agentRoutes: true, agent: { tools: ['lookup_order'], description: 'Helps with orders.' } });
  const norm = normaliser();
  const out: Record<string, Fixture> = {};
  const rec = async (name: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, who: 'a' | 'b' = 'a'): Promise<Record<string, any>> => {
    const r = await app.call(method, path, who, body, headers);
    const h: Record<string, string> = {};
    for (const k of KEEP_HEADERS) { const v = r.headers.get(k); if (v !== null) h[k] = norm.str(v); }
    const parsed = r.text.startsWith('{') ? JSON.parse(r.text) as unknown : r.text === '' ? null : r.text;
    out[name] = {
      request: { method, path: norm.str(path), ...(body !== undefined ? { body: norm.walk(body) } : {}), ...(Object.keys(headers).length ? { headers } : {}) },
      response: { status: r.status, headers: h, body: typeof parsed === 'string' ? sseNormal(parsed, norm) : norm.walk(parsed) },
    };
    return r.json ?? {};
  };
  await rec('agents-list', 'GET', '/v1/agents');
  const s = await rec('session-create', 'POST', '/v1/sessions', { agent: 'support' });
  const sid = s['session'].id as string;
  await rec('session-get', 'GET', `/v1/sessions/${sid}`);
  const w = await rec('session-run-wait', 'POST', `/v1/sessions/${sid}/runs`, { input: 'hi', mode: 'wait' });
  await rec('session-messages', 'GET', `/v1/sessions/${sid}/messages`);
  await rec('sessions-list', 'GET', '/v1/sessions?limit=1');
  await rec('run-get', 'GET', `/v1/runs/${w['run'].id}`);
  await rec('run-wait-get', 'GET', `/v1/runs/${w['run'].id}/wait?timeoutMs=10`);
  const st = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'hi', mode: 'stream' });
  const runId = /"runId":"(run_[0-9a-z]{26})"/.exec(st.text)![1]!;
  out['run-stream'] = { request: { method: 'POST', path: '/v1/runs', body: { agent: 'support', input: 'hi', mode: 'stream' } }, response: { status: st.status, headers: { 'content-type': st.headers.get('content-type')! }, body: sseNormal(st.text, norm) } };
  await rec('run-events-rejoin', 'GET', `/v1/runs/${runId}/events`, undefined, { 'last-event-id': '1' });
  await rec('run-wait-stateless', 'POST', '/v1/runs', { agent: 'support', input: 'hi', mode: 'wait', store: false });
  const bg = await rec('run-background', 'POST', '/v1/runs', { agent: 'support', input: 'hi', mode: 'background' }); // the 4th model call hangs
  await until(async () => (await app.call('GET', `/v1/runs/${bg['run'].id}`)).json['run'].status === 'running');
  await rec('run-cancel', 'POST', `/v1/runs/${bg['run'].id}/cancel`);
  await rec('run-cancel-finished', 'POST', `/v1/runs/${w['run'].id}/cancel`);
  await rec('run-resume-finished', 'POST', `/v1/runs/${w['run'].id}/resume`);
  const held = await rec('run-wait-202', 'POST', '/v1/runs', { agent: 'support', input: 'hi', mode: 'wait', waitMs: 20 });
  g.open();
  await app.m.waitFor(held['run'].id, 5_000);
  await rec('not-found-other-caller', 'GET', `/v1/runs/${w['run'].id}`, undefined, {}, 'b');
  await rec('validation', 'POST', '/v1/runs', { agent: 'support', input: 1, mode: 'wait' });
  await rec('idempotency-first', 'POST', '/v1/runs', { agent: 'support', input: 'k', mode: 'wait' }, { 'idempotency-key': 'k-1' });
  await rec('idempotency-mismatch', 'POST', '/v1/runs', { agent: 'support', input: 'other', mode: 'wait' }, { 'idempotency-key': 'k-1' });
  await rec('session-delete', 'DELETE', `/v1/sessions/${sid}`);
  return out;
}

/** an SSE body as its events (`id`, `event`, `data`), normalised */
function sseNormal(text: string, norm: ReturnType<typeof normaliser>): unknown {
  if (!text.startsWith('retry:')) return text;
  return text.split('\n\n').filter((b) => b.trim() !== '' && !b.startsWith(':')).map((b) => {
    const o: Record<string, unknown> = {};
    for (const line of b.split('\n')) {
      const i = line.indexOf(': ');
      const k = line.slice(0, i); const v = line.slice(i + 2);
      o[k] = k === 'data' ? norm.walk(JSON.parse(v)) : v;
    }
    return o;
  });
}

describe('contracts/run-api/v1', () => {
  let fixtures: Record<string, Fixture> = {};
  it('the scenarios match the recorded fixtures byte for byte', async () => {
    fixtures = await scenarios();
    if (RECORD) {
      mkdirSync(DIR, { recursive: true });
      for (const [name, f] of Object.entries(fixtures)) writeFileSync(`${DIR}${name}.json`, `${JSON.stringify(f, null, 2)}\n`);
    }
    const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    expect(files).toEqual(Object.keys(fixtures).map((n) => `${n}.json`).sort());
    for (const [name, f] of Object.entries(fixtures)) expect(JSON.parse(readFileSync(`${DIR}${name}.json`, 'utf8')), name).toEqual(f);
  });

  it('every fixture matches the OpenAPI operation and response schema for its status', () => {
    for (const [name, f] of Object.entries(fixtures)) {
      const op = matchOperation(f.request.method, f.request.path);
      expect(op, `${name}: no operation for ${f.request.method} ${f.request.path}`).not.toBeNull();
      const errors = validateAgainst(op!, f.response.status, f.response.headers['content-type'] ?? '', f.response.body);
      expect(errors, name).toEqual([]);
    }
  });

  it('every OpenAPI operation has at least one fixture (except resume of an interrupted run and the health routes)', () => {
    const covered = new Set(Object.values(fixtures).map((f) => { const op = matchOperation(f.request.method, f.request.path); return op ? `${op.method} ${op.path}` : ''; }));
    const methods = new Set(['get', 'post', 'delete']);
    const ops = Object.entries(RUN_API_OPENAPI.paths).flatMap(([p, item]) => Object.keys(item).filter((m) => methods.has(m)).map((m) => `${m.toUpperCase()} ${p}`));
    expect(ops.filter((o) => !covered.has(o)).sort()).toEqual(['GET /v1/openapi.json'].sort());
  });

  it('GET /v1/openapi.json: no auth, static and generic — no agent or tool name of the entry file in it', async () => {
    const tools = new ToolRegistry().register({ name: 'secret_tool_PLANTED', description: 'x', parameters: { type: 'object' }, permission: 'read', execute: async () => 'ok' });
    const app = await serveApp([{ kind: 'text', deltas: ['x'] }], { tools, agent: { tools: ['secret_tool_PLANTED'], description: 'PLANTED description' }, agents: { agent_name_PLANTED: { systemPrompt: 'PLANTED prompt', model: 'PLANTED-model' } } });
    const r = await fetch(`${app.base}/v1/openapi.json`);
    expect([r.status, r.headers.get('content-type')]).toEqual([200, 'application/json; charset=utf-8']);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual(RUN_API_OPENAPI);
    for (const s of ['PLANTED', 'support', 'scripted-model']) expect(text).not.toContain(s);
  });
});
