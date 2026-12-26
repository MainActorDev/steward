/** Stage 7.3 agents screens (owner pick A1; sketch agents.js) for the vision pairs and G5: every agents answer stubbed
 *  with the sketch's own sample data (agents.js:20-110: support-bot v1–v7 with its prompts, prod/staging moves,
 *  refund-agent v1–v3, triage 312 versions, order-status v1, the E1 last runs), times relative to the stub's clock, so
 *  the pairs compare like for like. The answers have the 7.2 server's shapes (read/schemas.ts). */
import type { Page, Route } from '@playwright/test';
import { READS, transform } from './states.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = (ms: number): string => new Date(ms).toISOString();
const ANA = 'Ana Lima <ana@example.org>', RUI = 'Rui Costa <rui@example.org>', CHEN = 'Chen Wei <chen@example.org>';
type Cfg = { systemPrompt: string; model: string; tools: string[]; params: Record<string, string | number | boolean | null> };
type V = { v: number; by: string; at: number; note: string | null; sha: string; c: Cfg };
type Move = { from: number | null; to: number; by: string; at: number };
interface Agent { id: string; versions: V[]; moves: Record<string, Move[]> }

const P7 = ['You are the support assistant for Acme Outdoor.', "Answer in the customer's language. Keep answers under 120 words.", '', '## Refunds', 'Refunds are allowed within 30 days of delivery.',
  'Look up the order with lookup_order before you promise anything.', 'Never issue a refund yourself; hand off to refund-agent.', '', '## Tone', 'Be direct and kind. No emoji.',
  'If the customer is angry, acknowledge it once, then solve the problem.', '', '## Escalation', 'Escalate to a person when the order is over $500 or the customer asks for one.'].join('\n');
const P6 = P7.replace("Answer in the customer's language. Keep answers under 120 words.", 'Answer in English. Keep answers short.')
  .replace('Look up the order with lookup_order before you promise anything.\n', '')
  .replace('If the customer is angry, acknowledge it once, then solve the problem.', 'If the customer is angry, apologise.');
const P3 = P6.replace('## Tone', '## Tone\nGreet the customer by first name.');
const P4 = P3.replace('Greet the customer by first name.', 'Greet the customer warmly, by first name, and thank them for writing.');
const FAQ = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => `${tag}-${i + 1} ok.`).join('\n');
const P1 = `You are the support assistant for Acme Outdoor.\n\n## Full returns FAQ\n${FAQ(2050, 'Old')}`;
const P2 = `You are the support assistant for Acme Outdoor.\n\n## Full returns FAQ (rewritten)\n${FAQ(2140, 'New')}`;
const cfg = (systemPrompt: string, tools: string[], params: Cfg['params'], model = 'claude-sonnet-4-5'): Cfg => ({ systemPrompt, model, tools, params });
const T6 = ['search_kb', 'create_ticket', 'handoff'];

/** the sketch's agents in a state (agents.js AGENTS(); times as offsets before now) */
export function agentsData(state: string): Agent[] {
  const sb: Agent = {
    id: 'support-bot',
    versions: [
      { v: 1, by: ANA, at: 27 * DAY, note: 'First import from the old bot', sha: '0c4e91a2', c: cfg(P1, ['search_kb'], { temperature: 0.5 }) },
      { v: 2, by: RUI, at: 20 * DAY + 2 * HOUR, note: 'Rewrite the FAQ section', sha: '7d21f0b9', c: cfg(P2, ['search_kb'], { temperature: 0.5 }) },
      { v: 3, by: ANA, at: 13 * DAY + 5 * HOUR, note: 'Move the FAQ into the search_kb tool', sha: 'a93be6c1', c: cfg(P3, T6, { temperature: 0.3, max_output_tokens: 800 }) },
      { v: 4, by: RUI, at: 9 * DAY, note: 'Try a warmer greeting', sha: '4f0d2a77', c: cfg(P4, T6, { temperature: 0.3, max_output_tokens: 800 }) },
      { v: 5, by: ANA, at: 8 * DAY + 3 * HOUR, note: 'Revert v4: the greeting confused repeat customers', sha: 'a93be6c1', c: cfg(P3, T6, { temperature: 0.3, max_output_tokens: 800 }) },
      { v: 6, by: ANA, at: 6 * DAY + 1 * HOUR, note: 'Drop the greeting line; shorter answers', sha: 'e2b71c05', c: cfg(P6, T6, { temperature: 0.3, max_output_tokens: 800 }) },
      { v: 7, by: ANA, at: 2 * HOUR + 10 * MIN, note: "Answer in the customer's language; look up the order first", sha: '9b4c11de', c: cfg(P7, [...T6, 'lookup_order'], { temperature: 0.2, max_output_tokens: 800, locale_fallback: 'en' }) },
    ],
    moves: {
      prod: [{ from: 6, to: 7, by: ANA, at: 2 * HOUR }, { from: 7, to: 6, by: RUI, at: DAY + 4 * HOUR }, { from: 6, to: 7, by: ANA, at: DAY + 6 * HOUR }, { from: 5, to: 6, by: ANA, at: 6 * DAY },
        { from: 3, to: 5, by: ANA, at: 8 * DAY + 2 * HOUR }, { from: 2, to: 3, by: RUI, at: 13 * DAY }, { from: 1, to: 2, by: ANA, at: 20 * DAY }, { from: null, to: 1, by: ANA, at: 27 * DAY }],
      staging: [{ from: 6, to: 7, by: ANA, at: 2 * HOUR + 8 * MIN }, { from: 4, to: 6, by: ANA, at: 6 * DAY + 1 * HOUR }, { from: 3, to: 4, by: RUI, at: 9 * DAY }, { from: null, to: 3, by: RUI, at: 13 * DAY + 4 * HOUR }],
    },
  };
  if (state === 'ag-created') sb.versions.push({ v: 8, by: ANA, at: 2_000, note: 'Escalate orders over $300', sha: '1d6e2f90', c: cfg(P7.replace('over $500', 'over $300'), [...T6, 'lookup_order'], { temperature: 0.2, max_output_tokens: 800, locale_fallback: 'en' }) });
  if (state === 'ag-moved') sb.moves['prod']!.unshift({ from: 7, to: 6, by: ANA, at: 1_000 });
  if (state === 'ag-alias-limit') for (let i = 1; i <= 18; i++) sb.moves[`exp-${String(i).padStart(2, '0')}`] = [{ from: null, to: 5 + (i % 3), by: RUI, at: (20 + i) * HOUR }];
  const ra: Agent = {
    id: 'refund-agent',
    versions: [
      { v: 1, by: RUI, at: 16 * DAY, note: 'First version', sha: '51aa0e3f', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.', ['lookup_order', 'issue_refund'], { temperature: 0 }) },
      { v: 2, by: RUI, at: 5 * DAY, note: 'Ask for a reason before refunding', sha: '0e7c4d12', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.\nAsk for a reason first.', ['lookup_order', 'issue_refund'], { temperature: 0 }) },
      { v: 3, by: ANA, at: 3 * HOUR + 20 * MIN, note: 'Summarise long threads first', sha: 'c4f9e810', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.\nAsk for a reason first.\nSummarise long threads with summarizer first.', ['lookup_order', 'issue_refund', 'send_email'], { temperature: 0 }) },
    ],
    moves: { prod: [{ from: 2, to: 3, by: ANA, at: 3 * HOUR }, { from: 1, to: 2, by: RUI, at: 5 * DAY }, { from: null, to: 1, by: RUI, at: 16 * DAY }], staging: [{ from: 2, to: 3, by: ANA, at: 3 * HOUR + 15 * MIN }, { from: null, to: 2, by: RUI, at: 5 * DAY }] },
  };
  const tr: Agent = {
    id: 'triage',
    versions: Array.from({ length: 312 }, (_, i) => { const v = i + 1; return { v, by: v % 3 ? RUI : ANA, at: (312 - v) * 2 * HOUR + 40 * MIN, note: v === 312 ? 'Route billing questions to refund-agent' : `Nightly tuning #${v}`, sha: ((v * 2654435761) >>> 0).toString(16).padStart(8, '0'), c: cfg(`Route each message to one queue.\nTuning ${v}.`, ['route'], { temperature: 0 }, 'gpt-4.1-mini') }; }),
    moves: { prod: [{ from: 310, to: 311, by: RUI, at: HOUR + 50 * MIN }, { from: null, to: 1, by: RUI, at: 26 * DAY }], staging: [{ from: 311, to: 312, by: RUI, at: 40 * MIN }, { from: null, to: 1, by: RUI, at: 26 * DAY }] },
  };
  const os: Agent = { id: 'order-status', versions: [{ v: 1, by: CHEN, at: 4 * HOUR + 30 * MIN, note: null, sha: '77e0a5b4', c: cfg('You answer "where is my order" questions.', [], {}, 'gpt-4.1-mini') }], moves: {} };
  return [sb, ra, tr, os];
}
/** E1: the sketch's last run per version (agents.js:109) */
const LASTRUN: Record<string, Record<number, number>> = { 'support-bot': { 7: 3 * MIN, 6: 2 * HOUR + MIN, 5: 6 * DAY, 4: 6 * DAY + HOUR, 3: 8 * DAY + 2 * HOUR, 2: 13 * DAY, 1: 20 * DAY }, 'refund-agent': { 3: MIN, 2: 3 * HOUR + 2 * MIN, 1: 5 * DAY }, triage: { 312: 47_000, 311: 2 * MIN } };
const lastRunOf = (aid: string, v: number): number | null => LASTRUN[aid]?.[v] ?? (aid === 'triage' ? (312 - v - 1) * 2 * HOUR + 41 * MIN : null);
const bytesOf = (c: Cfg): number => new TextEncoder().encode(JSON.stringify({ systemPrompt: c.systemPrompt, model: c.model, tools: c.tools, params: c.params })).length;
const sha64 = (s: string): string => s.padEnd(64, '0');

function answers(state: string, now: number) {
  const agents = agentsData(state);
  const at = (ms: number): string => iso(now - ms);
  const aliasesOf = (a: Agent) => Object.entries(a.moves).map(([alias, m]) => ({ alias, version: m[0]!.to, movedAt: at(m[0]!.at), movedBy: m[0]!.by })).sort((x, y) => (x.alias < y.alias ? -1 : 1));
  const latest = (a: Agent): V => a.versions[a.versions.length - 1]!;
  const versioned = agents.map((a) => {
    const l = latest(a);
    let lastAt = l.at, lastBy = l.by;
    for (const m of Object.values(a.moves)) if (m[0]!.at < lastAt) { lastAt = m[0]!.at; lastBy = m[0]!.by; }
    return { agentId: a.id, latestVersion: l.v, createdAt: at(a.versions[0]!.at), latestCreatedAt: at(l.at), latestCreatedBy: l.by, lastChangeAt: at(lastAt), lastChangeBy: lastBy, aliases: aliasesOf(a) };
  }).sort((x, y) => (x.lastChangeAt < y.lastChangeAt ? 1 : -1));
  // 8.3 E8 (sketch evals.js:416-431, shot evals-e1-agent): support-replies' newest run on main per version — v7, v6, v5
  // pass, v3 fail, v4/v2/v1 none
  const E8: Record<number, [string, number, number]> = { 7: ['pass', 0.93, 125 * MIN], 6: ['pass', 0.92, 4 * DAY], 5: ['pass', 0.92, 7 * DAY], 3: ['fail', 0.84, 9 * DAY] };
  const lastEvalsOf = (a: Agent, v: number) => (a.id === 'support-bot' && E8[v] ? [{ suite: 'support-replies', ref: 'refs/heads/main', runId: `00000000-0000-4000-8000-00000000000${v}`, verdict: E8[v]![0], passRate: E8[v]![1], receivedAt: at(E8[v]![2]) }] : []);
  const row = (a: Agent, x: V) => ({ version: x.v, note: x.note, bytes: bytesOf(x.c), configSha256: sha64(x.sha), createdAt: at(x.at), createdBy: x.by, aliases: aliasesOf(a).filter((y) => y.version === x.v).map((y) => y.alias), lastRunAt: lastRunOf(a.id, x.v) === null ? null : at(lastRunOf(a.id, x.v)!), lastEvals: lastEvalsOf(a, x.v) });
  const agent = (a: Agent, before: number | null) => {
    const desc = a.versions.slice().reverse().filter((x) => before === null || x.v < before);
    const page = desc.slice(0, 50);
    return { agentId: a.id, latestVersion: latest(a).v, createdAt: at(a.versions[0]!.at), latestCreatedAt: at(latest(a).at), latestCreatedBy: latest(a).by, spanRetentionDays: 365, aliases: aliasesOf(a), versions: page.map((x) => row(a, x)), total: a.versions.length, next: desc.length > 50 ? String(page[page.length - 1]!.v) : null };
  };
  const version = (a: Agent, x: V) => {
    const r = row(a, x);
    const heldBefore = Object.entries(a.moves).filter(([, m]) => m[0]!.to !== x.v && m.some((y) => y.to === x.v)).map(([k]) => k).sort();
    return { agentId: a.id, version: x.v, config: x.c, configSha256: r.configSha256, bytes: r.bytes, note: x.note, createdAt: r.createdAt, createdBy: x.by, aliases: r.aliases, aliasesHeldBefore: heldBefore, lastRunAt: r.lastRunAt, spanRetentionDays: 365, latestVersion: latest(a).v, lastEvals: r.lastEvals };
  };
  const moves = (a: Agent, alias: string) => {
    const m = a.moves[alias] ?? [];
    const out = m.map((x, i) => ({ id: String(m.length - i), from: x.from, to: x.to, by: x.by, at: at(x.at), movedBack: x.from !== null && x.to < x.from && m.slice(i + 1).some((y) => y.to === x.to) })); // as the 7.2 server (F5 fix)
    return { total: out.length, moves: out, next: null };
  };
  return { agents, versioned, agent, version, moves };
}

const json = (body: unknown, status = 200) => ({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', body: JSON.stringify(body) });
const prob = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) => json({ type: 'about:blank', title: code, status, code, detail, requestId: 'req-7a31c2', ...extra }, status);
const AG = /^\/api\/projects\/[^/]+\/agents(?:\/([^/]+)(?:\/(versions|aliases)(?:\/([^/]+)(?:\/(moves))?)?)?)?$/;

export type AgState = 'normal' | 'empty' | 'loading' | 'error' | 'ag-created' | 'ag-move-race' | 'ag-moved' | 'ag-alias-limit'
  | 'ag-create-invalid' | 'ag-create-secret' | 'ag-create-unchanged' | 'ag-create-limit' | 'ag-create-big';

/** every agents read and write, as the sketch's state draws them */
export const agentStubs = (st: AgState) => async (p: Page): Promise<void> => {
  let created = false;
  let raced = false;
  await p.route((u) => AG.test(u.pathname), async (r: Route) => {
    const now = Date.now();
    const u = new URL(r.request().url());
    const [, aid, kind, sub, mv] = AG.exec(u.pathname)!;
    const method = r.request().method();
    if (st === 'loading') return; // never answers
    if (st === 'error') return r.fulfill(prob(500, 'INTERNAL', 'The Console answered with an error.'));
    const A = answers(st === 'ag-created' && !created ? 'normal' : st, now);
    if (!aid) {
      return r.fulfill(json({ agents: ['support-bot', 'refund-agent', 'triage'], versioned: st === 'empty' ? [] : A.versioned }));
    }
    const a = A.agents.find((x) => x.id === decodeURIComponent(aid));
    if (method === 'POST' && kind === 'versions') {
      const errs: Partial<Record<AgState, ReturnType<typeof prob>>> = {
        'ag-create-secret': prob(400, 'AGENT_VERSION_SECRET', 'a value that looks like a secret; secrets cannot be stored in an agent version: config.params[3] (key) (openai_key)'),
        'ag-create-unchanged': prob(409, 'AGENT_VERSION_UNCHANGED', 'the config is the same as version 7', { version: 7 }),
        'ag-create-limit': prob(409, 'AGENT_LIMIT', 'the limit of 1000 versions of this agent is reached', { cap: 'versionsPerAgent', limit: 1000 }),
        'ag-create-big': prob(400, 'AGENT_VERSION_INVALID', 'config: larger than 65536 bytes', { path: 'config', bytes: 66_200, limit: 65_536 }),
        'ag-create-invalid': prob(400, 'AGENT_VERSION_INVALID', 'config.params[1]: must be a string, number, boolean or null'),
      };
      const e = errs[st];
      if (e) return r.fulfill(e);
      created = true;
      return r.fulfill(json({ version: (a?.versions.length ?? 0) + 1 }, 201));
    }
    if (method === 'PUT' && kind === 'aliases') {
      const body = JSON.parse(r.request().postData() ?? '{}') as { version: number; expectedVersion: number | null };
      if (st === 'ag-move-race' && !raced) { raced = true; return r.fulfill(prob(409, 'ALIAS_MOVED', 'the alias was moved meanwhile; reload and try again', { current: 5, by: RUI, at: iso(now - 4_000) })); }
      if (st === 'ag-alias-limit' && body.expectedVersion === null) return r.fulfill(prob(409, 'AGENT_LIMIT', 'the limit of 20 aliases on this agent is reached', { cap: 'aliasesPerAgent', limit: 20 }));
      return r.fulfill(json({ alias: decodeURIComponent(sub!), version: body.version, moved: true, from: body.expectedVersion }));
    }
    if (!a) return r.fulfill(prob(404, 'AGENT_NOT_FOUND', 'no such agent in this project'));
    if (!kind) return r.fulfill(json(A.agent(a, u.searchParams.get('before') ? Number(u.searchParams.get('before')) : null)));
    if (kind === 'versions') {
      const x = a.versions.find((y) => String(y.v) === sub);
      return r.fulfill(x ? json(A.version(a, x)) : prob(404, 'VERSION_NOT_FOUND', 'no such version of this agent', { latestVersion: a.versions.length }));
    }
    if (kind === 'aliases' && mv) return r.fulfill(json(A.moves(a, decodeURIComponent(sub!))));
    return r.fulfill(prob(404, 'NOT_FOUND', 'no route'));
  });
};

/** the sketch's run versions (agents.js:114-120): refund-agent runs carry v3 (last 3 h), older v2, the 10th the fallback
 *  config; triage v312 (last 40 min) or v311; the featured run v3 */
export const versionOf = (r: Record<string, unknown>, i: number, now: number): string | null => {
  if (r['agentId'] === 'refund-agent') return i === 9 ? 'fallback' : Date.parse(String(r['startedAt'])) > now - 3 * HOUR ? '3' : '2';
  if (r['agentId'] === 'triage') return Date.parse(String(r['startedAt'])) > now - 40 * MIN ? '312' : '311';
  return null;
};
export const runVersionStubs = async (p: Page): Promise<void> => {
  // the seeded runs carry no version, so the real server would answer `agentVersion=3` with nothing: ask it without the
  // version, stamp the sketch's versions, then filter here as the server does (vision F6)
  await p.route((u) => /^\/api\/projects\/[^/]+\/runs$/.test(u.pathname), async (route) => {
    if (route.request().method() !== 'GET') { await route.fallback(); return; }
    const u = new URL(route.request().url());
    const want = u.searchParams.get('agentVersion');
    u.searchParams.delete('agentVersion');
    const b = (await (await route.fetch({ url: u.toString() })).json()) as { runs: Record<string, unknown>[]; running: Record<string, unknown>[] | null };
    const now = Date.now();
    const keep = (r: Record<string, unknown>): boolean => !want || r['agentVersion'] === want;
    await route.fulfill({ json: { ...b, runs: b.runs.map((r, i) => ({ ...r, agentVersion: versionOf(r, i, now) })).filter(keep), running: b.running?.map((r) => ({ ...r, agentVersion: versionOf(r, -1, now) })).filter(keep) ?? null } });
  });
};
export const traceVersionStub = (v: string | null) => async (p: Page): Promise<void> => {
  await transform(p, READS.trace, (b: { run: Record<string, unknown>; spans: Record<string, unknown>[] }) => ({ ...b, run: { ...b.run, agentVersion: v }, spans: b.spans.map((s) => ({ ...s, agentVersion: v })) }));
};
