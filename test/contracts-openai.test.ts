/** steward serve S3 chunk D (plan §6.3, §6.2a adapter row, r5 N5, §16): the OpenAI adapter's contract. Each scenario
 *  drives the adapter with the official `openai` client against a real server on port 0; the client's real exchange
 *  (its request body and the server's answer, an SSE answer as its events) is the fixture under
 *  `contracts/run-api/v1/openai/<name>.json`. Record with `STEWARD_RECORD_CONTRACTS=1`; a normal run compares them.
 *  Every Response, stream event, error body and conversation in them passes a strict check of OpenAI's types (the
 *  enums of the openai 7.x `.d.ts`: a value outside OpenAI's enum, such as `incomplete_details.reason: 'max_hold'`,
 *  fails); CI also runs them through the pinned Python client's `model_validate` (validate_fixtures.py). */

import { describe, expect, it, afterAll } from 'vitest';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

const DIR = fileURLToPath(new URL('../contracts/run-api/v1/openai/', import.meta.url));
const RECORD = process.env['STEWARD_RECORD_CONTRACTS'] === '1';
afterAll(closeServeApps);

interface Exchange { request: { method: string; path: string; body?: unknown }; response: { status: number; body?: unknown; events?: unknown[] } }

/** ids → sequential placeholders, unix times → 0 (byte-stable recordings) */
function normaliser() {
  const ids = new Map<string, string>();
  const n: Record<string, number> = {};
  const id = (raw: string, kind: string): string => {
    // output items keep OpenAI's msg_ prefix with 26 places; session message ids (msg_ + 12) keep theirs
    if (!ids.has(raw)) { n[kind] = (n[kind] ?? 0) + 1; ids.set(raw, `${kind === 'item' ? 'msg' : kind}_${String(n[kind]).padStart(kind === 'msg' ? 12 : 26, '0')}`); }
    return ids.get(raw)!;
  };
  const str = (s: string): string => s
    .replace(/\b(run|sess)_[0-9a-z]{26}\b/g, (m) => id(m, m.slice(0, m.indexOf('_'))))
    .replace(/\bmsg_[0-9a-z]{26}\b/g, (m) => id(m, 'item'))
    .replace(/\bmsg_[0-9a-f-]{12}\b/g, (m) => id(m, 'msg'));
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return str(v);
    if (typeof v === 'number' && (key === 'created_at' || key === 'completed_at')) return 0;
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return { walk };
}

// ---- a strict check of OpenAI's types (openai 7.82.1 `resources/responses/responses.d.ts`, `conversations.d.ts`)
const RESPONSE_STATUS = ['completed', 'failed', 'in_progress', 'cancelled', 'queued', 'incomplete'];
const INCOMPLETE_REASON = ['max_output_tokens', 'max_messages', 'content_filter', 'steered', 'reasoning_deadline_exceeded'];
const ERROR_CODE = ['server_error', 'rate_limit_exceeded', 'invalid_prompt'];
const STREAM_EVENTS = ['response.created', 'response.in_progress', 'response.output_item.added', 'response.content_part.added', 'response.output_text.delta',
  'response.output_text.done', 'response.content_part.done', 'response.output_item.done', 'response.completed', 'response.failed', 'response.incomplete'];

export function strictResponse(r: Record<string, unknown>, where: string): string[] {
  const bad: string[] = [];
  const need = (c: boolean, what: string): void => { if (!c) bad.push(`${where}: ${what}`); };
  need(r['object'] === 'response', 'object');
  need(typeof r['id'] === 'string', 'id');
  need(typeof r['created_at'] === 'number', 'created_at');
  need(RESPONSE_STATUS.includes(String(r['status'])), `status ${String(r['status'])}`);
  const inc = r['incomplete_details'] as { reason?: unknown } | null;
  need(inc === null || (typeof inc === 'object' && (inc.reason === undefined || inc.reason === null || INCOMPLETE_REASON.includes(String(inc.reason)))), `incomplete_details.reason ${JSON.stringify(inc)}`);
  const err = r['error'] as { code?: unknown; message?: unknown } | null;
  need(err === null || (typeof err === 'object' && ERROR_CODE.includes(String(err.code)) && typeof err.message === 'string'), `error ${JSON.stringify(err)}`);
  need(Array.isArray(r['output']), 'output');
  for (const it of (r['output'] as Array<Record<string, unknown>>) ?? []) {
    need(it['type'] === 'message' && it['role'] === 'assistant' && ['in_progress', 'completed', 'incomplete'].includes(String(it['status'])), `output item ${JSON.stringify(it).slice(0, 80)}`);
    for (const p of (it['content'] as Array<Record<string, unknown>>) ?? []) need(p['type'] === 'output_text' && typeof p['text'] === 'string' && Array.isArray(p['annotations']), 'output_text part');
  }
  const u = r['usage'] as Record<string, unknown> | null | undefined;
  const ind = u?.['input_tokens_details'] as Record<string, unknown> | undefined;
  const outd = u?.['output_tokens_details'] as Record<string, unknown> | undefined;
  need(u === null || u === undefined || (['input_tokens', 'output_tokens', 'total_tokens'].every((k) => Number.isInteger(u[k]))
    && Number.isInteger(ind?.['cached_tokens']) && Number.isInteger(ind?.['cache_write_tokens']) && Number.isInteger(outd?.['reasoning_tokens'])), `usage ${JSON.stringify(u)}`);
  return bad;
}

function strictEvent(e: Record<string, unknown>, where: string): string[] {
  const bad: string[] = [];
  if (!STREAM_EVENTS.includes(String(e['type']))) bad.push(`${where}: event type ${String(e['type'])}`);
  if (!Number.isInteger(e['sequence_number'])) bad.push(`${where}: sequence_number`);
  if (e['response'] !== undefined) bad.push(...strictResponse(e['response'] as Record<string, unknown>, `${where}.response`));
  return bad;
}

async function scenarios(): Promise<Record<string, Exchange>> {
  const g = gate();
  const app = await serveApp((_n, messages) => {
    const last = String(messages.at(-1)?.content ?? '');
    if (last === 'hold') return { kind: 'text', deltas: ['partial ', 'never'], midGate: new Promise<void>(() => {}) };
    if (last === 'fail') return { kind: 'error', code: 'PROVIDER_BAD_REQUEST', message: 'upstream detail' };
    if (last === 'hang') return { kind: 'hang' };
    if (last === 'later') return { kind: 'text', deltas: ['done'], gate: g.promise };
    return { kind: 'text', deltas: ['Hel', 'lo'] };
  }, { openaiRoutes: true, holdMaxMs: 300 });
  const norm = normaliser();
  const out: Record<string, Exchange> = {};
  let current: Exchange | null = null;
  // the official client, its exchanges recorded as they went over the wire
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const res = await fetch(input, init);
    const text = await res.clone().text();
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) as unknown : undefined;
    const isSse = (res.headers.get('content-type') ?? '').startsWith('text/event-stream');
    current = {
      request: { method: init?.method ?? 'GET', path: norm.walk(url.pathname + url.search) as string, ...(body !== undefined ? { body: norm.walk(body) } : {}) },
      response: { status: res.status, ...(isSse
        ? { events: text.split('\n\n').filter((b) => b.includes('data: ')).map((b) => norm.walk(JSON.parse(b.slice(b.indexOf('data: ') + 6).split('\n')[0]!))) }
        : { body: text === '' ? null : norm.walk(JSON.parse(text)) }) },
    };
    return res;
  };
  const c = new OpenAI({ apiKey: 'a', baseURL: `${app.base}/v1`, maxRetries: 0, fetch: fetcher });
  const rec = async <T>(name: string, p: Promise<T>): Promise<T | null> => {
    let v: T | null = null;
    try { v = await p; } catch { /* an error answer is an exchange too */ }
    if (v !== null && typeof (v as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function') for await (const _ of v as AsyncIterable<unknown>) { /* drain */ }
    out[name] = current!;
    return v;
  };
  await rec('models-list', c.models.list());
  const done = await rec('response-completed', c.responses.create({ model: 'support', input: 'hi', metadata: { ticket: 'T-1' } }));
  await rec('response-incomplete-max-hold', c.responses.create({ model: 'support', input: 'hold' }));
  await rec('response-failed', c.responses.create({ model: 'support', input: 'fail' }));
  const bg = await rec('response-background', c.responses.create({ model: 'support', input: 'later', background: true }));
  await rec('response-retrieve-in-progress', c.responses.retrieve(bg!.id));
  g.open();
  await until(() => !app.m.isLive(bg!.id));
  await rec('response-retrieve-completed', c.responses.retrieve(bg!.id));
  const hang = await c.responses.create({ model: 'support', input: 'hang', background: true });
  await rec('response-cancel', c.responses.cancel(hang.id));
  await rec('response-continued', c.responses.create({ model: 'support', input: 'more', previous_response_id: done!.id }));
  await rec('response-stream', c.responses.create({ model: 'support', input: 'hi', stream: true }));
  await rec('response-stream-background', c.responses.create({ model: 'support', input: 'hi', background: true, stream: true }));
  await rec('response-stream-failed', c.responses.create({ model: 'support', input: 'fail', stream: true }));
  await rec('error-model-not-found', c.responses.create({ model: 'nope', input: 'x' }));
  await rec('error-unsupported-parameter', c.responses.create({ model: 'support', input: 'x', temperature: 0.2 }));
  await rec('error-previous-response-not-found', c.responses.create({ model: 'support', input: 'x', previous_response_id: 'run_00000000000000000000000000' }));
  const conv = await rec('conversation-create', c.conversations.create({ items: [{ type: 'message', role: 'user', content: 'seed' }], metadata: { topic: 'billing' } }));
  await rec('conversation-response', c.responses.create({ model: 'support', input: 'in it', conversation: conv!.id }));
  await rec('conversation-items', c.conversations.items.list(conv!.id, { order: 'asc' }));
  await rec('conversation-update', c.conversations.update(conv!.id, { metadata: { topic: 'refunds' } }));
  return out;
}

describe('contracts/run-api/v1/openai', () => {
  let fixtures: Record<string, Exchange> = {};
  it('the official client\'s exchanges match the recorded fixtures', async () => {
    fixtures = await scenarios();
    if (RECORD) {
      mkdirSync(DIR, { recursive: true });
      for (const [name, f] of Object.entries(fixtures)) writeFileSync(`${DIR}${name}.json`, `${JSON.stringify(f, null, 2)}\n`);
    }
    const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    expect(files).toEqual(Object.keys(fixtures).map((n) => `${n}.json`).sort());
    for (const [name, f] of Object.entries(fixtures)) expect(JSON.parse(readFileSync(`${DIR}${name}.json`, 'utf8')), name).toEqual(f);
  });

  it('every Response, stream event, error and conversation in the fixtures passes the strict check of OpenAI\'s types', () => {
    const bad: string[] = [];
    for (const [name, f] of Object.entries(fixtures)) {
      const b = f.response.body as Record<string, unknown> | null | undefined;
      if (f.response.events) f.response.events.forEach((e, i) => bad.push(...strictEvent(e as Record<string, unknown>, `${name}[${i}]`)));
      else if (b && b['object'] === 'response') bad.push(...strictResponse(b, name));
      else if (b && b['error'] !== undefined) {
        const e = b['error'] as Record<string, unknown>;
        if (!(typeof e['message'] === 'string' && typeof e['type'] === 'string' && 'param' in e && typeof e['code'] === 'string')) bad.push(`${name}: error body`);
      } else if (b && b['object'] === 'conversation') {
        if (!(typeof b['id'] === 'string' && Number.isInteger(b['created_at']) && typeof b['metadata'] === 'object')) bad.push(`${name}: conversation`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the Python validation\'s pins agree: CI job, script usage line (openai and pydantic exact versions)', () => {
    const ci = readFileSync(fileURLToPath(new URL('../.github/workflows/check.yml', import.meta.url)), 'utf8');
    const py = readFileSync(`${DIR}validate_fixtures.py`, 'utf8');
    const pins = (s: string): string[] => [...s.matchAll(/\b(openai|pydantic)==(\d+\.\d+\.\d+)/g)].map((m) => m[0]);
    expect(pins(ci)).toEqual(['openai==3.76.1', 'openai==3.76.1', 'pydantic==2.14.4']);
    expect(pins(py)).toEqual(['openai==3.76.1', 'pydantic==2.14.4']);
  });

  it('the hold cut: incomplete, reason null (inside OpenAI\'s enum), steward.stopReason max_hold, the output so far', () => {
    const r = fixtures['response-incomplete-max-hold']!.response.body as Record<string, any>;
    expect([r['status'], r['incomplete_details'], r['steward']]).toEqual(['incomplete', { reason: null }, { stopReason: 'max_hold' }]);
    expect(r['output'][0].content[0].text).toBe('partial ');
    // the strict check is what catches a value outside the enum (the §12c break)
    expect(strictResponse({ ...r, incomplete_details: { reason: 'max_hold' } }, 'probe')).toEqual(['probe: incomplete_details.reason {"reason":"max_hold"}']);
  });
});
