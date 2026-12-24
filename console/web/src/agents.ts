/** Agents (owner pick A1, sketch agents.js; screen contract §19; plan §6.4, §11.1): the pure parts of the agents
 *  list and the agent page — version labels, the alias pills' cap, the tab and alias in the URL, the "Last run" text
 *  (E1) and the nav's feature check. */
import { ref } from 'vue';
import { ApiProblem } from '@/api/client';
import type { AgentConfig, AgentsResponse } from '@/api/types';
import { rel } from '@/format';
import { EVAL_PAGES } from '@/evals';

/** a version as tables, pills and crumbs show it (§19 conventions): `v7` */
export const vLabel = (n: number): string => `v${n}`;

/** pages about one agent: switching project from them lands on the new project's agents list (§19.1), since the
 *  agent id belongs to the old project */
export const AGENT_PAGES: ReadonlySet<string> = new Set(['agent', 'agent-version']);
/** the project switcher's destination (D7): an agent or a version page lands on the new project's agents list (that agent
 *  or version may not exist there); any other project page keeps its page for the new project */
export function switchTarget(name: string | symbol | null | undefined, params: Record<string, unknown>, id: string): { name: string | symbol | undefined; params: Record<string, unknown> } {
  if (typeof name === 'string' && EVAL_PAGES.has(name)) return { name: 'evals', params: { projectId: id } }; // 8.3, §20.1
  return typeof name === 'string' && AGENT_PAGES.has(name) ? { name: 'agents', params: { projectId: id } } : { name: name ?? undefined, params: { ...params, projectId: id } };
}

/** up to `max` items, then the count of the rest ("+N"): alias pills (3 on the list, 2 on a version row) */
export function capList<T>(items: T[], max: number): { shown: T[]; more: number; rest: T[] } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max), rest: items.slice(max) };
}

export type AgentTab = 'versions' | 'aliases' | 'history';
/** `?tab=` (§19.1): versions by default; anything else falls back to it */
export function tabOf(q: unknown): AgentTab {
  return q === 'aliases' || q === 'history' ? q : 'versions';
}
/** History tab's alias: `?alias=` when the agent has it, else the first alias (§19.1); null when it has none */
export function historyAlias(q: unknown, aliases: { alias: string }[]): string | null {
  if (typeof q === 'string' && aliases.some((a) => a.alias === q)) return q;
  return aliases[0]?.alias ?? null;
}

/** E1 (§19.11): "last run 3 min ago", or "no runs in the last 365 d" (the project's span retention, never "never ran") */
export function lastRunText(lastRunAt: string | null, retentionDays: number, now: number = Date.now()): { text: string; title: string | null; muted: boolean } {
  if (!lastRunAt) return { text: `no runs in the last ${retentionDays} d`, title: null, muted: true };
  const r = rel(lastRunAt, now);
  return { text: `last run ${r.text}`, title: r.title, muted: false };
}

/** the nav's Agents entry (7.3 D3): shown once the agents answer carries `versioned` (a 0.4.x server answers the same
 *  route without it), or the read failed for another reason (the page shows that problem); hidden while unknown */
export function agentsAvailable(data: Pick<AgentsResponse, 'agents'> & { versioned?: unknown } | undefined, error: unknown, onAgentsPage = false): boolean {
  if (data) return Array.isArray(data.versioned);
  // F14: on an agents page itself the entry shows while the answer is unknown (the sketch's loading state draws it)
  return onAgentsPage || (error !== null && error !== undefined);
}

/** a first load that failed with 503 has no last list to keep: the page shows the problem block (with "Retry after
 *  2 s"); a failed refetch over a kept list shows the busy callout (§19.13 item 8) */
export function busyOver<T>(data: T | undefined, error: unknown): ApiProblem | null {
  return data !== undefined && error instanceof ApiProblem && error.status === 503 ? error : null;
}

/** the version this tab just created (§19.3 "created"): the agent page highlights its row (`aria-selected`) */
export const lastCreated = ref<{ pid: string; agentId: string; version: number } | null>(null);

/** E2 "Copy config as JSON" (§19.11): exactly the SDK's `fallback` shape (D11), `{ systemPrompt, model, tools, params }`
 *  in that order, two-space indented; never the note, the hash or any other metadata */
export function configJson(c: AgentConfig): string {
  return JSON.stringify({ systemPrompt: c.systemPrompt, model: c.model, tools: c.tools, params: c.params }, null, 2);
}

/** server `store.ts` ALIAS_RE and the per-agent cap (D15) */
export const ALIAS_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const ALIASES_MAX = 20;

/** the move dialog's first target (§19.7b): an alias on the latest version goes one back (the rollback the sketch
 *  draws, prod v7 → v6); any other goes to the latest (a promotion) */
export function defaultMoveTarget(current: number, latest: number): number {
  return current >= latest ? Math.max(1, current - 1) : latest;
}
/** "Move prod back to v6" (§19.7b, §19.13 item 4): the target is earlier than now and the alias held it before
 *  (the target version's `aliasesHeldBefore`, from the server's move history) */
export function isMoveBack(alias: string, current: number, target: number, heldBefore: readonly string[]): boolean {
  return target < current && heldBefore.includes(alias);
}
/** a note in a version option, cut at 40 characters (code points) with an ellipsis */
export function noteCut(note: string, max = 40): string {
  const cps = [...note];
  return cps.length > max ? `${cps.slice(0, max).join('').trimEnd()}…` : note;
}

/** a run's `agentVersion` (§19.10; a decimal string, `fallback`, any other string the app sent, or null) */
export type RunVersion = { kind: 'none' } | { kind: 'fallback' } | { kind: 'number'; n: number } | { kind: 'text'; text: string };
export function runVersion(v: string | null | undefined): RunVersion {
  if (v === null || v === undefined || v === '') return { kind: 'none' };
  if (v === 'fallback') return { kind: 'fallback' };
  if (/^[1-9][0-9]{0,6}$/.test(v)) return { kind: 'number', n: Number(v) };
  return { kind: 'text', text: v };
}
export const FALLBACK_TITLE = 'The app could not reach the Console at start and used the config it ships';
export const TEXT_VERSION_TITLE = 'Not a Console version number';

/** the runs list's version filter (§19.10): the agent's six newest versions (versions are numbered 1…latest with no
 *  gap, D4), then the URL's version when it is older or not a number; "Fallback config" is the select's own option */
export function versionFilterOptions(latest: number | null, ver: string): string[] {
  const out: string[] = [];
  for (let v = latest ?? 0; v >= 1 && out.length < 6; v--) out.push(String(v));
  if (ver && ver !== 'fallback' && !out.includes(ver)) out.push(ver);
  return out;
}
