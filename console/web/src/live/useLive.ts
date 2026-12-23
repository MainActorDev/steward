/** What the live view refreshes (phase-3 plan P26, §11.3): a `runs` event names run ids per project (null = "refetch
 *  that project's lists"); this tab refetches only the queries of those projects that it holds — page 1 of the Runs
 *  list and its running group (never an older page: the list would jump under the reader), the agents, every open
 *  trace that holds one of the named runs, the sessions and errors, usage, and the project and key lists. `hello`
 *  (a new or re-opened stream: events may have been missed) refetches everything visible. The connection state feeds
 *  the live line (blocks.js:113-115). */
import type { Query, QueryClient } from '@tanstack/vue-query';
import { notifyUnauthorized } from '@/api/client';
import type { TraceResponse } from '@/api/types';
import { startLive, type LiveClient, type LiveEvent } from './client';
import { liveState } from './state';

/** does a `runs` event for `pid` (ids, or null = everything) touch this query? Pure; unit-tested. */
export function touches(queryKey: readonly unknown[], data: unknown, pid: string, ids: readonly string[] | null): boolean {
  const [name, qpid, a, b] = queryKey;
  if (name === 'projects' || name === 'system') return true;
  if (qpid !== pid) return false;
  switch (name) {
    case 'runs': return b === null; // page 1 (with any filters) and its running group
    case 'sessions': return a === null;
    case 'trace': {
      if (ids === null) return true;
      if (typeof a === 'string' && ids.includes(a)) return true;
      const spans = (data as TraceResponse | undefined)?.spans ?? [];
      return spans.some((s) => ids.includes(s.runId));
    }
    case 'agents': case 'session': case 'errors': case 'usage': case 'keys': return true;
    default: return false;
  }
}

/** does an `approvals` event for `pid` touch this query? The inbox, History's first page (never an older page), the
 *  project's open traces (a tool span's `approval` field) and System (its long-poll counts). Pure; unit-tested. */
export function approvalsTouch(queryKey: readonly unknown[], pid: string): boolean {
  const [name, qpid, state, cursor] = queryKey;
  if (name === 'system') return true;
  if (qpid !== pid) return false;
  if (name === 'approvals') return state === 'pending' || cursor === null;
  return name === 'trace';
}

/** the invalidation for one live event */
export async function applyLiveEvent(qc: QueryClient, e: LiveEvent): Promise<void> {
  if (e.type === 'signed-out') { notifyUnauthorized(); return; }
  if (e.type === 'hello') { await qc.invalidateQueries(); return; }
  if (e.type === 'approvals') {
    const pids = Object.keys(e.projects);
    await qc.invalidateQueries({ predicate: (q: Query) => pids.some((pid) => approvalsTouch(q.queryKey, pid)) });
    return;
  }
  const projects = Object.entries(e.projects);
  await qc.invalidateQueries({ predicate: (q: Query) => projects.some(([pid, ids]) => touches(q.queryKey, q.state.data, pid, ids)) });
}

let client: LiveClient | null = null;

/** starts the browser-wide live client once (the shell calls it when the session is known) */
export function startAppLive(qc: QueryClient): LiveClient {
  if (client) return client;
  client = startLive({ onEvent: (e) => { void applyLiveEvent(qc, e); }, onState: (s) => { liveState.value = s; } });
  return client;
}

export function stopAppLive(): void { client?.stop(); client = null; }

/** the "Reconnect" button: ask the leader to try now */
export function reconnectLive(): void { client?.reconnect(); }

