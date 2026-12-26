/** steward serve S3 chunk F (plan D20, §12c "the TS client round-trips every fixture"): `@mainactordev/steward/serve/client`
 *  against a replay server (real HTTP, port 0) that answers each recorded fixture of `contracts/run-api/v1/`. For every
 *  native fixture the client must send exactly the recorded request (method, path with query, JSON body, the recorded
 *  headers) and give back exactly the recorded answer: the unwrapped JSON, a `ServeApiError` carrying the problem body
 *  for an error status, or the SSE events. The OpenAI fixtures (`openai/`) round-trip the same way through the
 *  official `openai` client. Every fixture file must be covered. */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import OpenAI from 'openai';
import { serveClient, ServeApiError, type ServeEvent } from '@mainactordev/steward/serve/client';

const DIR = fileURLToPath(new URL('../contracts/run-api/v1/', import.meta.url));
const OAI = `${DIR}openai/`;

interface Block { retry?: string; id?: string; event?: string; data?: unknown }
interface NativeFixture { request: { method: string; path: string; headers?: Record<string, string>; body?: unknown }; response: { status: number; headers?: Record<string, string>; body: unknown } }
interface OpenAIFixture { request: { method: string; path: string; body?: unknown }; response: { status: number; body?: unknown; events?: unknown[] } }
interface Seen { method: string; path: string; headers: http.IncomingHttpHeaders; body: unknown }

let srv: http.Server;
let base = '';
let answer: (res: http.ServerResponse) => void = (res) => { res.writeHead(500).end(); };
const seen: Seen[] = [];

beforeAll(async () => {
  srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: raw === '' ? undefined : JSON.parse(raw) as unknown });
      answer(res);
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => { srv.closeAllConnections(); srv.close(r); }); });

const sseText = (blocks: Block[]): string => blocks.map((b) => Object.entries(b)
  .map(([k, v]) => `${k}: ${k === 'data' ? JSON.stringify(v) : String(v)}`).join('\n') + '\n\n').join('');

/** the events a WHATWG event-stream reader dispatches for these blocks (an id applies from its block on) */
function expectedEvents(blocks: Block[]): ServeEvent[] {
  let last: string | null = null;
  const out: ServeEvent[] = [];
  for (const b of blocks) {
    if (b.id !== undefined) last = b.id;
    if (b.data !== undefined) out.push({ event: b.event ?? 'message', data: b.data, id: last });
  }
  return out;
}

function replay(f: NativeFixture): void {
  answer = (res) => {
    const headers = { ...(f.response.headers ?? {}) };
    if (f.response.status === 204) { res.writeHead(204, headers).end(); return; }
    if ((headers['content-type'] ?? '').startsWith('text/event-stream')) { res.writeHead(f.response.status, headers).end(sseText(f.response.body as Block[])); return; }
    res.writeHead(f.response.status, { 'content-type': 'application/json; charset=utf-8', ...headers }).end(JSON.stringify(f.response.body));
  };
}

async function collect(it: AsyncIterable<ServeEvent>): Promise<ServeEvent[]> { const out: ServeEvent[] = []; for await (const e of it) out.push(e); return out; }
async function failure(p: Promise<unknown>): Promise<ServeApiError> {
  try { await p; } catch (e) { if (e instanceof ServeApiError) return e; throw e; }
  throw new Error('no error');
}

const client = () => serveClient({ baseUrl: base, apiKey: 'k-test' });
const idOf = (path: string, i: number): string => path.split('?')[0]!.split('/')[i]!;
const queryOf = (path: string): URLSearchParams => new URLSearchParams(path.split('?')[1] ?? '');

/** one typed client call per fixture: the request it sends must equal the recorded one */
const NATIVE: Record<string, (f: NativeFixture) => Promise<unknown>> = {
  'agents-list': () => client().listAgents(),
  'session-create': (f) => client().createSession(f.request.body as { agent: string }),
  'session-get': (f) => client().getSession(idOf(f.request.path, 3)),
  'session-delete': (f) => client().deleteSession(idOf(f.request.path, 3)),
  'session-messages': (f) => client().sessionMessages(idOf(f.request.path, 3)),
  'sessions-list': (f) => client().listSessions({ limit: Number(queryOf(f.request.path).get('limit')) }),
  'session-run-wait': (f) => client().runInSession(idOf(f.request.path, 3), f.request.body as { input: string; mode: 'wait' }),
  'run-background': (f) => client().createRun(f.request.body as { agent: string; input: string; mode: 'background' }),
  'run-wait-202': (f) => client().createRun(f.request.body as { agent: string; input: string; mode: 'wait' }),
  'run-wait-stateless': (f) => client().createRun(f.request.body as { agent: string; input: string; mode: 'wait' }),
  'idempotency-first': (f) => client().createRun(f.request.body as { agent: string; input: string; mode: 'wait' }, { idempotencyKey: f.request.headers!['idempotency-key']! }),
  'idempotency-mismatch': (f) => client().createRun(f.request.body as { agent: string; input: string; mode: 'wait' }, { idempotencyKey: f.request.headers!['idempotency-key']! }),
  'validation': (f) => client().createRun(f.request.body as never),
  'run-get': (f) => client().getRun(idOf(f.request.path, 3)),
  'not-found-other-caller': (f) => client().getRun(idOf(f.request.path, 3)),
  'run-wait-get': (f) => client().waitRun(idOf(f.request.path, 3), { timeoutMs: Number(queryOf(f.request.path).get('timeoutMs')) }),
  'run-cancel': (f) => client().cancelRun(idOf(f.request.path, 3)),
  'run-cancel-finished': (f) => client().cancelRun(idOf(f.request.path, 3)),
  'run-resume-finished': (f) => client().resumeRun(idOf(f.request.path, 3)),
  'run-stream': (f) => collect(client().streamRun(f.request.body as { agent: string; input: string })),
  'run-events-rejoin': (f) => collect(client().runEvents(idOf(f.request.path, 3), { lastEventId: f.request.headers!['last-event-id']! })),
};

/** what the client gives back for the recorded answer */
function expected(name: string, f: NativeFixture): unknown {
  const b = f.response.body as Record<string, unknown> | null;
  const h = f.response.headers ?? {};
  if (Array.isArray(b)) return expectedEvents(b as Block[]);
  if (f.response.status === 204) return undefined;
  if (name === 'run-get') return b!['run']; // getRun answers the run itself
  if (b !== null && 'run' in b) {
    return { run: b['run'], httpStatus: f.response.status, ...(h['location'] !== undefined ? { location: h['location'] } : {}), ...(h['retry-after'] !== undefined ? { retryAfterS: Number(h['retry-after']) } : {}) };
  }
  if (b !== null && 'session' in b) return b['session'];
  if (b !== null && 'agents' in b) return b['agents'];
  if (b !== null && 'messages' in b) return b['messages'];
  if (name === 'sessions-list') return b;
  throw new Error(`no expectation for ${name}`);
}

describe('the TS client round-trips every native fixture', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

  it('every fixture has a client call', () => {
    expect(files).toEqual(Object.keys(NATIVE).sort());
  });

  for (const name of Object.keys(NATIVE).sort()) {
    it(name, async () => {
      const f = JSON.parse(readFileSync(`${DIR}${name}.json`, 'utf8')) as NativeFixture;
      replay(f);
      seen.length = 0;
      const call = NATIVE[name]!(f);
      if (f.response.status >= 400) {
        const e = await failure(call);
        expect([e.status, e.problem]).toEqual([f.response.status, f.response.body]);
        expect(e.code).toBe((f.response.body as { code: string }).code);
        if (f.response.headers?.['retry-after'] !== undefined) expect(e.retryAfterS).toBe(Number(f.response.headers['retry-after']));
      } else {
        expect(await call).toEqual(expected(name, f));
      }
      expect(seen).toHaveLength(1);
      const r = seen[0]!;
      expect([r.method, r.path, r.body]).toEqual([f.request.method, f.request.path, f.request.body ?? undefined]);
      for (const [k, v] of Object.entries(f.request.headers ?? {})) expect(r.headers[k], k).toBe(v);
      expect(r.headers.authorization).toBe('Bearer k-test');
      if (f.request.body !== undefined) expect(r.headers['content-type']).toBe('application/json');
    });
  }
});

describe('the official openai client round-trips every OpenAI fixture', () => {
  const files = readdirSync(OAI).filter((f) => f.endsWith('.json')).sort();
  const c = () => new OpenAI({ apiKey: 'k-test', baseURL: `${base}/v1`, maxRetries: 0 });

  function call(f: OpenAIFixture): Promise<unknown> {
    const [path, q] = f.request.path.split('?') as [string, string | undefined];
    const p = path.split('/');
    const body = (f.request.body ?? {}) as Record<string, unknown>;
    if (path === '/v1/models') return c().models.list().then((pg) => ({ object: 'list', data: pg.data }));
    if (path === '/v1/responses') {
      return body['stream'] === true
        ? c().responses.create(body as never).then(async (s) => { const ev: unknown[] = []; for await (const e of s as unknown as AsyncIterable<unknown>) ev.push(e); return ev; })
        : c().responses.create(body as never);
    }
    if (p[2] === 'responses' && p[4] === 'cancel') return c().responses.cancel(p[3]!);
    // the client's responses.delete resolves to nothing: read the answer it got
    if (p[2] === 'responses' && f.request.method === 'DELETE') return c().responses.delete(p[3]!).asResponse().then((r) => r.json());
    if (path === '/v1/chat/completions') return c().chat.completions.create(body as never);
    if (p[2] === 'conversations' && p[4] === 'items' && f.request.method === 'POST') return c().conversations.items.create(p[3]!, body as never);
    if (p[2] === 'conversations' && f.request.method === 'DELETE') return c().conversations.delete(p[3]!);
    if (p[2] === 'responses') return c().responses.retrieve(p[3]!);
    if (path === '/v1/conversations') return c().conversations.create(body as never);
    if (p[2] === 'conversations' && p[4] === 'items') {
      const params = Object.fromEntries(new URLSearchParams(q ?? ''));
      return c().conversations.items.list(p[3]!, params as never).then((pg) => pg.data);
    }
    if (p[2] === 'conversations' && f.request.method === 'POST') return c().conversations.update(p[3]!, body as never);
    throw new Error(`no client call for ${f.request.method} ${path}`);
  }

  for (const file of files) {
    it(file.slice(0, -5), async () => {
      const f = JSON.parse(readFileSync(`${OAI}${file}`, 'utf8')) as OpenAIFixture;
      answer = (res) => {
        if (f.response.events) {
          res.writeHead(f.response.status, { 'content-type': 'text/event-stream' })
            .end(f.response.events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
          return;
        }
        res.writeHead(f.response.status, { 'content-type': 'application/json' }).end(JSON.stringify(f.response.body));
      };
      seen.length = 0;
      let got: unknown;
      try { got = await call(f); } catch (e) { got = e; }
      const body = f.response.body as Record<string, unknown> | undefined;
      if (f.response.status >= 400) {
        expect(got).toBeInstanceOf(OpenAI.APIError);
        expect([(got as InstanceType<typeof OpenAI.APIError>).status, (got as { error: unknown }).error]).toEqual([f.response.status, body!['error']]);
      } else if (f.response.events) {
        expect(got).toEqual(f.response.events);
      } else if (Array.isArray(got)) {
        expect(got).toEqual(body!['data']);
      } else {
        expect(got).toMatchObject(body!);
      }
      expect(seen).toHaveLength(1);
      const r = seen[0]!;
      expect([r.method, r.path, r.body]).toEqual([f.request.method, f.request.path, f.request.body]);
    });
  }
});

describe('the client against a real server', () => {
  it('wait, stream, re-join after a drop with lastEventId, sessions and cancel, as the run API answers them', async () => {
    const { serveApp, closeServeApps } = await import('./helpers/serve-app.ts');
    try {
      const app = await serveApp((_n, msgs) => (String(msgs.at(-1)?.content) === 'wait for me' ? { kind: 'hang' } : { kind: 'text', deltas: ['Hel', 'lo'] }));
      const c = serveClient({ baseUrl: app.base, apiKey: 'a' });
      const w = await c.createRun({ agent: 'support', input: 'hi', mode: 'wait' }, { idempotencyKey: 'k-live' });
      expect([w.httpStatus, w.run.status, w.run.answer]).toEqual([200, 'succeeded', 'Hello']);
      expect((await c.createRun({ agent: 'support', input: 'hi', mode: 'wait' }, { idempotencyKey: 'k-live' })).run.id).toBe(w.run.id);
      const ev = await collect(c.streamRun({ agent: 'support', input: 'hi' }));
      expect(ev.filter((e) => e.event === 'text.delta').map((e) => (e.data as { delta: string }).delta).join('')).toBe('Hello');
      const end = ev.at(-1)!;
      expect(end.event).toBe('run.end');
      const runId = (ev[0]!.data as { runId: string }).runId;
      const firstId = ev.find((e) => e.id !== null)!.id!;
      const again = await collect(c.runEvents(runId, { lastEventId: firstId }));
      expect(again.at(-1)!.event).toBe('run.end');
      expect(again.every((e) => Number(e.id) > Number(firstId))).toBe(true);
      const s = await c.createSession({ agent: 'support' });
      const bg = await c.runInSession(s.id, { input: 'wait for me', mode: 'background' });
      expect(bg.httpStatus).toBe(202);
      const cancelled = await c.cancelRun(bg.run.id);
      expect(cancelled.run.id).toBe(bg.run.id);
      expect((await c.waitRun(bg.run.id, { timeoutMs: 5_000 })).run.status).toBe('cancelled');
      expect((await c.listSessions({ limit: 10 })).sessions.map((x) => x.id)).toContain(s.id);
      const e = await failure(serveClient({ baseUrl: app.base, apiKey: 'b' }).getRun(w.run.id));
      expect([e.status, e.code]).toEqual([404, 'NOT_FOUND']);
      expect((await c.openapi())['openapi']).toMatch(/^3\./);
    } finally { await closeServeApps(); }
  });
});

describe('the client module', () => {
  it('is erasable TypeScript with no runtime imports: plain node loads it from the package subpath', async () => {
    const src = readFileSync(fileURLToPath(new URL('../src/serve/client.ts', import.meta.url)), 'utf8');
    expect(src.match(/^import (?!type )/gm) ?? []).toEqual([]);
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./serve/client']).toBe('./src/serve/client.ts');
    const url = pathToFileURL(fileURLToPath(new URL('../src/serve/client.ts', import.meta.url))).href;
    const out = await new Promise<string>((ok, no) => execFile(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(url)}).then((m) => console.log(Object.keys(m).sort().join(',')))`], (e, so) => (e ? no(e) : ok(so))));
    expect(out.trim()).toBe('ServeApiError,serveClient');
  });

  it('an error body that is not problem JSON still throws ServeApiError with the status, code UNKNOWN', async () => {
    answer = (res) => { res.writeHead(502, { 'content-type': 'text/html' }).end('<html>bad gateway</html>'); };
    const e = await failure(client().getRun('run_00000000000000000000000001'));
    expect([e.status, e.code, e.problem]).toEqual([502, 'UNKNOWN', null]);
  });

  it('ids are path-encoded; a trailing slash on baseUrl is fine', async () => {
    replay({ request: { method: 'GET', path: '' }, response: { status: 200, body: { run: { id: 'x' } } } });
    seen.length = 0;
    await serveClient({ baseUrl: `${base}/`, apiKey: 'k' }).getRun('a/b?c');
    expect(seen[0]!.path).toBe('/v1/runs/a%2Fb%3Fc');
  });
});
