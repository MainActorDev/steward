import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProblem } from '@/api/client';
import { createAgentVersion, fetchAgent, fetchAgentVersion, fetchAliasMoves, fetchRuns, keys, moveAlias } from '@/api/queries';
import { agentsAvailable, busyOver, capList, historyAlias, lastRunText, switchTarget, tabOf, vLabel } from './agents';

const NOW = Date.parse('2026-12-23T12:00:00Z');

describe('agents helpers (§19)', () => {
  it('labels versions v7 and caps pill lists with a +N count', () => {
    expect(vLabel(7)).toBe('v7');
    expect(capList(['prod', 'staging', 'canary', 'qa'], 3)).toEqual({ shown: ['prod', 'staging', 'canary'], more: 1, rest: ['qa'] });
    expect(capList(['prod'], 2)).toEqual({ shown: ['prod'], more: 0, rest: [] });
  });
  it('reads the tab from ?tab= (versions by default) and the History alias (?alias= when it exists, else the first)', () => {
    expect(tabOf(undefined)).toBe('versions');
    expect(tabOf('aliases')).toBe('aliases');
    expect(tabOf('history')).toBe('history');
    expect(tabOf('<x>')).toBe('versions');
    const al = [{ alias: 'prod' }, { alias: 'staging' }];
    expect(historyAlias('staging', al)).toBe('staging');
    expect(historyAlias(undefined, al)).toBe('prod');
    expect(historyAlias('ghost', al)).toBe('prod');
    expect(historyAlias(undefined, [])).toBeNull();
  });
  it('E1: "last run 3 min ago" or "no runs in the last N d" from the span retention, never "never ran"', () => {
    expect(lastRunText(new Date(NOW - 3 * 60_000).toISOString(), 365, NOW)).toMatchObject({ text: 'last run 3 min ago', muted: false });
    expect(lastRunText(null, 365, NOW)).toEqual({ text: 'no runs in the last 365 d', title: null, muted: true });
    expect(lastRunText(null, 30, NOW).text).toBe('no runs in the last 30 d');
  });
  it('nav feature: shown when the agents answer carries versioned or the read failed; hidden while unknown and on a 0.4.x answer', () => {
    expect(agentsAvailable({ agents: [], versioned: [] }, null)).toBe(true);
    expect(agentsAvailable({ agents: ['support-bot'] }, null)).toBe(false);
    expect(agentsAvailable(undefined, null)).toBe(false);
    expect(agentsAvailable(undefined, new ApiProblem({ status: 500, code: 'INTERNAL' }))).toBe(true);
    // F14: on an agents page the entry shows while the answer is loading (the sketch's loading state); a 0.4.x answer still hides it
    expect(agentsAvailable(undefined, null, true)).toBe(true);
    expect(agentsAvailable({ agents: ['support-bot'] }, null, true)).toBe(false);
  });
  it('busy: a 503 over a kept answer is the callout; a first-load 503 (no answer) is not', () => {
    const e = new ApiProblem({ status: 503, code: 'DB_BUSY', retryAfter: 2 });
    expect(busyOver({ x: 1 }, e)).toBe(e);
    expect(busyOver(undefined, e)).toBeNull();
    expect(busyOver({ x: 1 }, new ApiProblem({ status: 500, code: 'INTERNAL' }))).toBeNull();
  });
});

describe('agents client (§6.4 as built in 7.2)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const stub = (body: unknown = {}) => {
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', f);
    return () => (f.mock.calls as unknown as [string, RequestInit][]).map(([u, i]) => ({ url: u, method: i.method ?? 'GET', body: i.body }));
  };
  it('reads the agent (paged by ?before=), a version, and an alias history (paged by ?cursor=), ids encoded', async () => {
    const calls = stub();
    await fetchAgent('support-bot', 'support-bot');
    await fetchAgent('support-bot', 'triage', '263');
    await fetchAgentVersion('p 1', 'a.b', 7);
    await fetchAliasMoves('support-bot', 'support-bot', 'prod');
    await fetchAliasMoves('support-bot', 'support-bot', 'prod', 'c/1');
    expect(calls().map((c) => c.url)).toEqual([
      '/api/projects/support-bot/agents/support-bot',
      '/api/projects/support-bot/agents/triage?before=263',
      '/api/projects/p%201/agents/a.b/versions/7',
      '/api/projects/support-bot/agents/support-bot/aliases/prod/moves',
      '/api/projects/support-bot/agents/support-bot/aliases/prod/moves?cursor=c%2F1',
    ]);
  });
  it('creates a version (POST config + note) and moves an alias (PUT version + expectedVersion, null for a new alias)', async () => {
    const calls = stub({ version: 8 });
    const config = { systemPrompt: 'Hi', model: 'm', tools: ['lookup_order'], params: { temperature: 0.2 } };
    await createAgentVersion('support-bot', 'support-bot', { config, note: 'n' });
    await moveAlias('support-bot', 'support-bot', 'prod', 6, 7);
    await moveAlias('support-bot', 'support-bot', 'canary', 7, null);
    const c = calls();
    expect(c[0]).toMatchObject({ method: 'POST', url: '/api/projects/support-bot/agents/support-bot/versions' });
    expect(JSON.parse(String(c[0]!.body))).toEqual({ config, note: 'n' });
    expect(c[1]).toMatchObject({ method: 'PUT', url: '/api/projects/support-bot/agents/support-bot/aliases/prod' });
    expect(JSON.parse(String(c[1]!.body))).toEqual({ version: 6, expectedVersion: 7 });
    expect(JSON.parse(String(c[2]!.body))).toEqual({ version: 7, expectedVersion: null });
  });
  it('query keys start with the read name and the project (the live view invalidates by project)', () => {
    expect(keys.agent('p', 'a')).toEqual(['agent', 'p', 'a', null]);
    expect(keys.agentVersion('p', 'a', 7)).toEqual(['agent-version', 'p', 'a', 7]);
    expect(keys.aliasMoves('p', 'a', 'prod')).toEqual(['alias-moves', 'p', 'a', 'prod', null]);
  });
});

// breaks round E-W9 / E-W18 were green: these hold the two rules on their own (not only through the page that calls them)
describe('run filters and the project switch (7.3 breaks round)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('fetchRuns sends agentVersion only with an agent (D16)', async () => {
    const urls: URL[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(new URL(u, 'http://console.test')); return new Response(JSON.stringify({ runs: [], running: [], runningTotal: 0, next: null, prev: null }), { status: 200, headers: { 'content-type': 'application/json' } }); }));
    await fetchRuns('p', { status: [], agent: '', ver: '3', q: '', caller: '' }, null);
    await fetchRuns('p', { status: [], agent: 'refund-agent', ver: '3', q: '', caller: '' }, null);
    expect(urls.map((u) => u.searchParams.get('agentVersion'))).toEqual([null, '3']);
  });
  it('switching project from an agent or a version lands on the agents list; other pages keep their page (D7)', () => {
    expect(switchTarget('agent', { projectId: 'a', agentId: 'support-bot' }, 'b')).toEqual({ name: 'agents', params: { projectId: 'b' } });
    expect(switchTarget('agent-version', { projectId: 'a', agentId: 'support-bot', version: '7' }, 'b')).toEqual({ name: 'agents', params: { projectId: 'b' } });
    expect(switchTarget('runs', { projectId: 'a' }, 'b')).toEqual({ name: 'runs', params: { projectId: 'b' } });
  });
});
