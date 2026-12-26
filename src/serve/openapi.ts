/** steward serve — the native run API's OpenAPI 3.1 document (plan §6.2), served at `GET /v1/openapi.json` without
 *  auth. It is a static, generic constant: no agent, tool, model or any other entry-file value is ever put in it, so
 *  serving it unauthenticated tells a caller nothing about the deployment beyond the API itself.
 *
 *  `matchOperation` and `validateAgainst` check a response against it (the contract tests use them on real responses);
 *  the validator covers the JSON Schema subset this document uses: `$ref`, `type` (incl. `null`), `enum`, `required`,
 *  `properties`, `additionalProperties: false`, `items`. */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ 'application/json': { schema } });
const problem = { description: 'A problem (fixed text per code, plan §13d)', content: { 'application/problem+json': { schema: ref('Problem') } } };
const runEnvelope = (description: string) => ({ description, content: json(ref('RunEnvelope')) });
const idParam = (name: string) => ({ name, in: 'path', required: true, schema: { type: 'string' } });

const createRunResponses = {
  200: {
    description: '`wait`: the run ended within `waitMs` (or an unstored run ended); `stream`: server-sent events',
    content: { ...json(ref('RunEnvelope')), 'text/event-stream': { schema: ref('SseEvents') } },
  },
  202: runEnvelope('`background`, or a stored `wait` still running at `waitMs` (Location + Retry-After)'),
  default: problem,
};

export const RUN_API_OPENAPI = Object.freeze({
  openapi: '3.1.0',
  info: { title: 'steward serve run API', version: 'v1', description: 'Native run API of steward serve (sessions, runs, events).' },
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    schemas: {
      Problem: {
        type: 'object', required: ['type', 'title', 'status', 'code', 'detail'], additionalProperties: false,
        properties: { type: { type: 'string' }, title: { type: 'string' }, status: { type: 'integer' }, code: { type: 'string' }, detail: { type: 'string' } },
      },
      Usage: {
        type: 'object', required: ['input', 'cacheRead', 'cacheWrite', 'output'], additionalProperties: false,
        properties: { input: { type: 'integer' }, cacheRead: { type: 'integer' }, cacheWrite: { type: 'integer' }, output: { type: 'integer' } },
      },
      Run: {
        type: 'object', required: ['id', 'sessionId', 'agent', 'status', 'stored', 'createdAt'], additionalProperties: false,
        properties: {
          id: { type: 'string' }, sessionId: { type: ['string', 'null'] }, agent: { type: 'string' }, agentVersion: { type: 'string' },
          status: { type: 'string', enum: ['queued', 'running', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'interrupted'] },
          stored: { type: 'boolean' }, createdAt: { type: 'string' }, startedAt: { type: 'string' }, endedAt: { type: 'string' },
          stopReason: { type: 'string' }, answer: { type: 'string' }, redactions: { type: 'integer' },
          error: { type: 'object', required: ['code', 'message'], additionalProperties: false, properties: { code: { type: 'string' }, message: { type: 'string' } } },
          usage: ref('Usage'),
          cost: { type: 'object', required: ['usd', 'priced'], additionalProperties: false, properties: { usd: { type: ['number', 'null'] }, priced: { type: 'boolean' } } },
          hops: { type: 'integer' },
          metadata: { type: 'object' },
        },
      },
      RunEnvelope: { type: 'object', required: ['run'], additionalProperties: false, properties: { run: ref('Run') } },
      Session: {
        type: 'object', required: ['id', 'createdAt'], additionalProperties: false,
        properties: { id: { type: 'string' }, agent: { type: 'string' }, createdAt: { type: 'string' } },
      },
      SessionEnvelope: { type: 'object', required: ['session'], additionalProperties: false, properties: { session: ref('Session') } },
      SessionPage: {
        type: 'object', required: ['sessions', 'total', 'nextCursor'], additionalProperties: false,
        properties: { sessions: { type: 'array', items: ref('Session') }, total: { type: 'integer' }, nextCursor: { type: ['string', 'null'] } },
      },
      Messages: {
        type: 'object', required: ['messages'], additionalProperties: false,
        properties: {
          messages: {
            type: 'array',
            items: { type: 'object', required: ['role', 'content', 'createdAt'], additionalProperties: false, properties: { role: { type: 'string', enum: ['user', 'assistant'] }, content: { type: 'string' }, createdAt: { type: 'string' } } },
          },
        },
      },
      AgentList: {
        type: 'object', required: ['agents'], additionalProperties: false,
        properties: {
          agents: {
            type: 'array',
            items: { type: 'object', required: ['name', 'source'], additionalProperties: false, properties: { name: { type: 'string' }, description: { type: 'string' }, source: { type: 'string', enum: ['code', 'console'] }, version: { type: 'string' }, fallback: { type: 'boolean', enum: [true] }, refusedVersion: { type: 'string' } } },
          },
        },
      },
      /** an SSE body read as blocks: `retry`, `id` (stored-row boundaries only), `event`, `data` (JSON) */
      SseEvents: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, properties: { retry: { type: 'string' }, id: { type: 'string' }, event: { type: 'string' }, data: {} } },
      },
      RunBody: {
        type: 'object', required: ['input', 'mode'], additionalProperties: false,
        properties: {
          agent: { type: 'string' }, input: { type: 'string' }, mode: { type: 'string', enum: ['wait', 'stream', 'background'] },
          waitMs: { type: 'integer' }, store: { type: 'boolean' }, metadata: { type: 'object' },
        },
      },
    },
  },
  security: [{ bearer: [] }],
  paths: {
    '/v1/agents': { get: { summary: 'The agents this server serves', responses: { 200: { description: 'agents', content: json(ref('AgentList')) }, default: problem } } },
    '/v1/sessions': {
      get: {
        summary: "The caller's sessions, newest first",
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }, { name: 'cursor', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'a page', content: json(ref('SessionPage')) }, default: problem },
      },
      post: { summary: 'Create a session', requestBody: { content: json({ type: 'object', required: ['agent'], properties: { agent: { type: 'string' }, metadata: { type: 'object' } } }) }, responses: { 201: { description: 'created', content: json(ref('SessionEnvelope')) }, default: problem } },
    },
    '/v1/sessions/{id}': {
      parameters: [idParam('id')],
      get: { summary: 'A session of the caller', responses: { 200: { description: 'the session', content: json(ref('SessionEnvelope')) }, default: problem } },
      delete: { summary: 'End a session (409 RUN_ACTIVE while a run is active)', responses: { 204: { description: 'ended' }, default: problem } },
    },
    '/v1/sessions/{id}/messages': { parameters: [idParam('id')], get: { summary: 'User and assistant messages', responses: { 200: { description: 'messages', content: json(ref('Messages')) }, default: problem } } },
    '/v1/sessions/{id}/runs': { parameters: [idParam('id')], post: { summary: 'Run a turn in the session', requestBody: { content: json(ref('RunBody')) }, responses: createRunResponses } },
    '/v1/runs': { post: { summary: 'A stateless run in a new session', requestBody: { content: json(ref('RunBody')) }, responses: createRunResponses } },
    '/v1/runs/{id}': { parameters: [idParam('id')], get: { summary: 'A run of the caller', responses: { 200: runEnvelope('the run'), default: problem } } },
    '/v1/runs/{id}/wait': {
      parameters: [idParam('id'), { name: 'timeoutMs', in: 'query', schema: { type: 'integer' } }],
      get: { summary: 'Hold until the run ends or timeoutMs (max 55 s), then the current state', responses: { 200: runEnvelope('the run'), default: problem } },
    },
    '/v1/runs/{id}/events': {
      parameters: [idParam('id'), { name: 'after', in: 'query', schema: { type: 'integer' } }],
      get: { summary: 'Join the run: stored events after Last-Event-ID or ?after=, then live', responses: { 200: { description: 'server-sent events', content: { 'text/event-stream': { schema: ref('SseEvents') } } }, default: problem } },
    },
    '/v1/runs/{id}/cancel': { parameters: [idParam('id')], post: { summary: 'Cancel (idempotent; 409 RUN_FINISHED once finished)', responses: { 202: runEnvelope('cancelling or cancelled'), default: problem } } },
    '/v1/runs/{id}/resume': { parameters: [idParam('id')], post: { summary: 'Continue an interrupted stored run', responses: { 202: runEnvelope('resumed'), default: problem } } },
    '/v1/openapi.json': { get: { summary: 'This document (no auth)', security: [], responses: { 200: { description: 'OpenAPI 3.1', content: json({ type: 'object' }) } } } },
  },
});

export interface Operation { method: string; path: string; responses: Record<string, { content?: Record<string, { schema: unknown }> }> }

/** the operation of `method` + a concrete path (query ignored), or null */
export function matchOperation(method: string, rawPath: string): Operation | null {
  const path = rawPath.split('?')[0]!;
  for (const [tpl, item] of Object.entries(RUN_API_OPENAPI.paths) as Array<[string, Record<string, unknown>]>) {
    const re = new RegExp(`^${tpl.replace(/\{[^}]+\}/g, '[^/]+').replace(/\./g, '\\.')}$`);
    if (!re.test(path)) continue;
    const op = item[method.toLowerCase()] as { responses: Operation['responses'] } | undefined;
    if (op) return { method: method.toUpperCase(), path: tpl, responses: op.responses };
  }
  return null;
}

/** the problems of `body` against the schema of `status` (or `default`) and `contentType`; [] when it matches */
export function validateAgainst(op: Operation, status: number, contentType: string, body: unknown): string[] {
  const resp = op.responses[String(status)] ?? op.responses['default'];
  if (resp === undefined) return [`${op.method} ${op.path}: no response ${status}`];
  if (resp.content === undefined) return body === null ? [] : [`${status}: expected no body`];
  const media = Object.keys(resp.content).find((m) => contentType.startsWith(m));
  if (media === undefined) return [`${status}: content-type ${contentType} not in ${Object.keys(resp.content).join(', ')}`];
  return validate(resp.content[media]!.schema, body, '$');
}

function resolve(schema: unknown): Record<string, unknown> {
  const s = schema as Record<string, unknown>;
  if (typeof s['$ref'] === 'string') {
    const name = s['$ref'].replace('#/components/schemas/', '');
    return (RUN_API_OPENAPI.components.schemas as Record<string, Record<string, unknown>>)[name]!;
  }
  return s;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function validate(schema: unknown, v: unknown, at: string): string[] {
  const s = resolve(schema);
  const errs: string[] = [];
  if (s['type'] !== undefined) {
    const want = Array.isArray(s['type']) ? s['type'] as string[] : [s['type'] as string];
    const got = typeOf(v);
    if (!want.includes(got) && !(got === 'integer' && want.includes('number'))) return [`${at}: ${got}, want ${want.join('|')}`];
  }
  if (Array.isArray(s['enum']) && !(s['enum'] as unknown[]).includes(v)) errs.push(`${at}: ${JSON.stringify(v)} not in enum`);
  if (typeOf(v) === 'object') {
    const o = v as Record<string, unknown>;
    const props = (s['properties'] ?? {}) as Record<string, unknown>;
    for (const r of (s['required'] ?? []) as string[]) if (!(r in o)) errs.push(`${at}.${r}: required`);
    for (const [k, x] of Object.entries(o)) {
      if (k in props) errs.push(...validate(props[k], x, `${at}.${k}`));
      else if (s['additionalProperties'] === false) errs.push(`${at}.${k}: not in the schema`);
    }
  }
  if (typeOf(v) === 'array' && s['items'] !== undefined) (v as unknown[]).forEach((x, i) => { errs.push(...validate(s['items'], x, `${at}[${i}]`)); });
  return errs;
}
