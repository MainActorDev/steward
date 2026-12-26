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
    if (last === 'partial') return { kind: 'text', deltas: ['partial ', 'text '], midGate: new Promise<void>(() => {}), midGateAt: 1 };
    if (last === 'hold') return { kind: 'text', deltas: ['partial ', 'never'], midGate: new Promise<void>(() => {}) };
    if (last === 'fail') return { kind: 'error', code: 'PROVIDER_BAD_REQUEST', message: 'upstream detail' };
    if (last === 'hang') return { kind: 'hang' };
    if (last === 'later') return { kind: 'text', deltas: ['done'], gate: g.promise };
    return { kind: 'text', deltas: ['Hel', 'lo'] };
  }, { openaiRoutes: true, holdMaxMs: 300, limits: { burst: 100, runsPerMinute: 600 } });
  const norm = normaliser();
  const out: Record<string, Exchange> = {};
  // the exchange as a promise: a stream's text is read alongside the client, so a stream cut by a side call can end
  let current: Promise<Exchange> | null = null;
  // the official client, its exchanges recorded as they went over the wire
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const res = await fetch(input, init);
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) as unknown : undefined;
    const isSse = (res.headers.get('content-type') ?? '').startsWith('text/event-stream');
    current = res.clone().text().then((text): Exchange => ({
      request: { method: init?.method ?? 'GET', path: norm.walk(url.pathname + url.search) as string, ...(body !== undefined ? { body: norm.walk(body) } : {}) },
      response: { status: res.status, ...(isSse
        ? { events: text.split('\n\n').filter((b) => b.includes('data: ')).map((b) => norm.walk(JSON.parse(b.slice(b.indexOf('data: ') + 6).split('\n')[0]!))) }
        : { body: text === '' ? null : norm.walk(JSON.parse(text)) }) },
    }));
    return res;
  };
  const c = new OpenAI({ apiKey: 'a', baseURL: `${app.base}/v1`, maxRetries: 0, fetch: fetcher });
  // side calls that must not overwrite the exchange being recorded
  const side = new OpenAI({ apiKey: 'a', baseURL: `${app.base}/v1`, maxRetries: 0 });
  const stored = async (id: string): Promise<string> => (await app.store.readEvents(id, 0, 100)).filter((e) => e.type === 'text.delta').map((e) => String((e.data as { delta?: unknown }).delta ?? '')).join('');
  const rec = async <T>(name: string, p: Promise<T>): Promise<T | null> => {
    let v: T | null = null;
    try { v = await p; } catch { /* an error answer is an exchange too */ }
    if (v !== null && typeof (v as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function') for await (const _ of v as AsyncIterable<unknown>) { /* drain */ }
    out[name] = await current!;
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
  // review M1: a cancel keeps the output so far (a background response, and a plain stream)
  const part = await side.responses.create({ model: 'support', input: 'partial', background: true });
  await until(async () => (await stored(part.id)) === 'partial text ');
  await rec('response-cancel-partial', c.responses.cancel(part.id));
  {
    let sent = false;
    let text = '';
    const p = rec('response-stream-cancelled', (async () => {
      const s = await c.responses.create({ model: 'support', input: 'partial', stream: true });
      for await (const e of s) {
        const ev = e as { type: string; delta?: string; response?: { id: string } };
        if (ev.type === 'response.created') text = ev.response!.id;
        if (ev.type === 'response.output_text.delta' && !sent && ev.delta === 'text ') {
          sent = true;
          await until(async () => (await stored(text)) === 'partial text ');
          await side.responses.cancel(text);
        }
      }
      return null;
    })());
    await p;
  }
  await rec('error-model-not-found', c.responses.create({ model: 'nope', input: 'x' }));
  await rec('error-unknown-parameter', c.responses.create({ model: 'support', input: 'x', frobnicate: 1 } as never));
  await rec('error-unsupported-parameter', c.responses.create({ model: 'support', input: 'x', temperature: 0.2 }));
  await rec('error-previous-response-not-found', c.responses.create({ model: 'support', input: 'x', previous_response_id: 'run_00000000000000000000000000' }));
  const conv = await rec('conversation-create', c.conversations.create({ items: [{ type: 'message', role: 'user', content: 'seed' }], metadata: { topic: 'billing' } }));
  const inConv = await rec('conversation-response', c.responses.create({ model: 'support', input: 'in it', conversation: conv!.id }));
  await rec('conversation-items', c.conversations.items.list(conv!.id, { order: 'asc' }));
  await rec('conversation-update', c.conversations.update(conv!.id, { metadata: { topic: 'refunds' } }));
  // S3 review M6: the routes serve added, and the answer for an OpenAI route it doesn't offer
  await rec('conversation-items-create', c.conversations.items.create(conv!.id, { items: [{ type: 'message', role: 'user', content: 'added' }] }));
  await rec('response-delete', c.responses.delete(inConv!.id));
  await rec('conversation-delete', c.conversations.delete(conv!.id));
  await rec('error-unsupported-endpoint', c.chat.completions.create({ model: 'support', messages: [{ role: 'user', content: 'x' }] }));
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
    // only the refusals answer an error status (a 429 from the test's own limits would record a wrong contract)
    expect(Object.entries(fixtures).filter(([, f]) => f.response.status >= 400).map(([n]) => n).sort())
      .toEqual(['error-model-not-found', 'error-previous-response-not-found', 'error-unknown-parameter', 'error-unsupported-endpoint', 'error-unsupported-parameter']);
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
