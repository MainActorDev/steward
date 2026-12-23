/** Server state shared by the shell and the pages (TanStack Query keys and fetchers). */
import { QueryClient } from '@tanstack/vue-query';
import { ApiProblem, api } from './client';
import type {
  AgentConfig, AgentResponse, AgentVersionResponse, AgentsResponse, AliasMovesResponse, ApprovalRow, CreatedVersion, MovedAlias, ApprovalsResponse, AuditPage, BudgetLimits, BudgetResponse, DeliveriesResponse, WebhookEvent, WebhookResponse, WebhookSaved, WebhookSecret, WebhookTestQueued, ContentPreview, ContentResponse, DeletePreviewResponse, ErrorsResponse, KeysResponse, Me, Project, ProjectContentPreview, ProjectsResponse, RunsResponse, SessionResponse,
  SessionsResponse, SystemResponse, TraceResponse, UsageResponse, User,
} from './types';

export const keys = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  keys: (id: string) => ['keys', id] as const,
  deletePreview: (id: string) => ['delete-preview', id] as const,
  users: ['users'] as const,
  audit: (before: string | null) => ['audit', before] as const,
  // the monitoring reads (stage 3.3): each key starts with the read's name and the project id, so the live view can
  // invalidate one project's lists (src/live/useLive.ts)
  runs: (pid: string, f: RunFilters, cursor: string | null) => ['runs', pid, f, cursor] as const,
  agents: (pid: string) => ['agents', pid] as const,
  trace: (pid: string, runId: string) => ['trace', pid, runId] as const,
  sessions: (pid: string, cursor: string | null) => ['sessions', pid, cursor] as const,
  session: (pid: string, sid: string) => ['session', pid, sid] as const,
  errors: (pid: string) => ['errors', pid] as const,
  usage: (pid: string, range: UsageRange) => ['usage', pid, range] as const,
  system: ['system'] as const,
  // budgets (5.3): the month-to-date block, also the nav's feature check (nav.ts)
  budget: (pid: string) => ['budget', pid] as const,
  webhook: (pid: string) => ['webhook', pid] as const,
  deliveries: (pid: string) => ['deliveries', pid] as const,
  // run content (4.3): a span's items by cursor page, and the delete previews (run, session, project)
  content: (pid: string, spanId: string) => ['content', pid, spanId] as const,
  // approvals (6.3): the inbox (`pending`, also the nav badge's count) and the history pages (`decided`, by cursor)
  approvals: (pid: string, state: 'pending' | 'decided', cursor: string | null = null) => ['approvals', pid, state, cursor] as const,
  // agents (7.3): the agent answer by versions page (`before`), one version, an alias's moves by cursor page
  agent: (pid: string, agentId: string, before: string | null = null) => ['agent', pid, agentId, before] as const,
  agentVersion: (pid: string, agentId: string, version: number) => ['agent-version', pid, agentId, version] as const,
  aliasMoves: (pid: string, agentId: string, alias: string, cursor: string | null = null) => ['alias-moves', pid, agentId, alias, cursor] as const,
  contentPreview: (pid: string, scope: 'run' | 'session' | 'project', id: string) => ['content-preview', pid, scope, id] as const,
};

/** the Runs filters as the URL carries them (contract §0: filters live in the URL) */
/** `ver` (7.3, contract §19.10): a version number or `fallback`; sent as `agentVersion` and only with `agent` (D16) */
export interface RunFilters { status: string[]; agent: string; ver: string; q: string }
export type UsageRange = '7d' | '30d' | '90d';

const pidPath = (pid: string): string => `/api/projects/${encodeURIComponent(pid)}`;
const qs = (o: Record<string, string | null | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const fetchMe = (): Promise<Me> => api<Me>('/api/auth/me', { sessionExpected: false });
export const fetchProjects = (): Promise<ProjectsResponse> => api<ProjectsResponse>('/api/projects');
export const fetchProject = (id: string): Promise<{ project: Project }> => api(`/api/projects/${encodeURIComponent(id)}`);
export const fetchKeys = (id: string): Promise<KeysResponse> => api<KeysResponse>(`/api/projects/${encodeURIComponent(id)}/keys`);
export const fetchDeletePreview = (id: string): Promise<DeletePreviewResponse> => api<DeletePreviewResponse>(`/api/projects/${encodeURIComponent(id)}/delete-preview`);
export const fetchUsers = (): Promise<{ users: User[] }> => api('/api/users');
export const fetchAudit = (before: string | null): Promise<AuditPage> => api<AuditPage>(`/api/audit?limit=50${before ? `&before=${encodeURIComponent(before)}` : ''}`);
export const fetchRuns = (pid: string, f: RunFilters, cursor: string | null): Promise<RunsResponse> =>
  api<RunsResponse>(`${pidPath(pid)}/runs${qs({ status: f.status.join(','), agent: f.agent, agentVersion: f.agent ? f.ver : '', q: f.q, cursor })}`);
export const fetchAgents = (pid: string): Promise<AgentsResponse> => api<AgentsResponse>(`${pidPath(pid)}/agents`);
export const fetchTrace = (pid: string, runId: string): Promise<TraceResponse> => api<TraceResponse>(`${pidPath(pid)}/runs/${encodeURIComponent(runId)}/trace`);
export const fetchSessions = (pid: string, cursor: string | null): Promise<SessionsResponse> => api<SessionsResponse>(`${pidPath(pid)}/sessions${qs({ cursor })}`);
export const fetchSession = (pid: string, sid: string): Promise<SessionResponse> => api<SessionResponse>(`${pidPath(pid)}/sessions/${encodeURIComponent(sid)}`);
export const fetchErrors = (pid: string): Promise<ErrorsResponse> => api<ErrorsResponse>(`${pidPath(pid)}/errors`);
export const fetchUsage = (pid: string, range: UsageRange): Promise<UsageResponse> => api<UsageResponse>(`${pidPath(pid)}/usage${qs({ range })}`);
export const fetchSpanContent = (pid: string, spanId: string, cursor: string | null): Promise<ContentResponse> =>
  api<ContentResponse>(`${pidPath(pid)}/spans/${encodeURIComponent(spanId)}/content${qs({ cursor })}`);
export const fetchRunContentPreview = (pid: string, runId: string): Promise<ContentPreview> => api<ContentPreview>(`${pidPath(pid)}/runs/${encodeURIComponent(runId)}/content/delete-preview`);
export const fetchSessionContentPreview = (pid: string, sid: string): Promise<ContentPreview> => api<ContentPreview>(`${pidPath(pid)}/sessions/${encodeURIComponent(sid)}/content/delete-preview`);
export const fetchProjectContentPreview = (pid: string): Promise<ProjectContentPreview> => api<ProjectContentPreview>(`${pidPath(pid)}/content/delete-preview`);
export const fetchBudget = (pid: string): Promise<BudgetResponse> => api<BudgetResponse>(`${pidPath(pid)}/budget`);
export const patchBudget = (pid: string, limits: BudgetLimits): Promise<BudgetLimits> => api<BudgetLimits>(`${pidPath(pid)}/budget`, { method: 'PATCH', body: limits });
export const fetchWebhook = (pid: string): Promise<WebhookResponse> => api<WebhookResponse>(`${pidPath(pid)}/webhook`);
export const putWebhook = (pid: string, url: string): Promise<WebhookSaved> => api<WebhookSaved>(`${pidPath(pid)}/webhook`, { method: 'PUT', body: { url } });
/** 6.3: `PUT …/webhook` with `{ events }` only: changes the selection, never the URL or the signing secret (no secret answered) */
export const putWebhookEvents = (pid: string, events: WebhookEvent[]): Promise<{ host: string; events: WebhookEvent[] }> => api(`${pidPath(pid)}/webhook`, { method: 'PUT', body: { events } });
export const deleteWebhook = (pid: string): Promise<void> => api<void>(`${pidPath(pid)}/webhook`, { method: 'DELETE' });
export const rotateWebhookSecret = (pid: string): Promise<WebhookSecret> => api<WebhookSecret>(`${pidPath(pid)}/webhook/secret`, { method: 'POST' });
export const testWebhook = (pid: string): Promise<WebhookTestQueued> => api<WebhookTestQueued>(`${pidPath(pid)}/webhook/test`, { method: 'POST' });
export const fetchDeliveries = (pid: string, before: string | null): Promise<DeliveriesResponse> => api<DeliveriesResponse>(`${pidPath(pid)}/webhook/deliveries${qs({ before })}`);
export const fetchApprovals = (pid: string, state: 'pending' | 'decided', cursor: string | null = null): Promise<ApprovalsResponse> =>
  api<ApprovalsResponse>(`${pidPath(pid)}/approvals${qs({ state, cursor })}`);
/** `POST …/approvals/:id/decision` (admin) → the decided row; 409 / 400 as `ApiProblem` (plan §6.4) */
export interface DecisionBody { decision: 'approve' | 'deny' | 'edit'; reason?: string; args?: Record<string, unknown> }
export const decideApproval = (pid: string, id: string, body: DecisionBody): Promise<ApprovalRow> =>
  api<ApprovalRow>(`${pidPath(pid)}/approvals/${encodeURIComponent(id)}/decision`, { method: 'POST', body });
const agentPath = (pid: string, agentId: string): string => `${pidPath(pid)}/agents/${encodeURIComponent(agentId)}`;
/** 7.3: the agent with a page of its versions, newest first (`before` = the previous page's `next`) */
export const fetchAgent = (pid: string, agentId: string, before: string | null = null): Promise<AgentResponse> => api<AgentResponse>(`${agentPath(pid, agentId)}${qs({ before })}`);
export const fetchAgentVersion = (pid: string, agentId: string, version: number): Promise<AgentVersionResponse> => api<AgentVersionResponse>(`${agentPath(pid, agentId)}/versions/${version}`);
export const fetchAliasMoves = (pid: string, agentId: string, alias: string, cursor: string | null = null): Promise<AliasMovesResponse> =>
  api<AliasMovesResponse>(`${agentPath(pid, agentId)}/aliases/${encodeURIComponent(alias)}/moves${qs({ cursor })}`);
/** `POST …/versions` (admin) → 201 `{ version }`; creates the agent on first use */
export const createAgentVersion = (pid: string, agentId: string, body: { config: AgentConfig; note?: string }): Promise<CreatedVersion> =>
  api<CreatedVersion>(`${agentPath(pid, agentId)}/versions`, { method: 'POST', body });
/** `PUT …/aliases/:alias` (admin): `expectedVersion` is the version the person saw (null = a new alias); 409 ALIAS_MOVED on a race */
export const moveAlias = (pid: string, agentId: string, alias: string, version: number, expectedVersion: number | null): Promise<MovedAlias> =>
  api<MovedAlias>(`${agentPath(pid, agentId)}/aliases/${encodeURIComponent(alias)}`, { method: 'PUT', body: { version, expectedVersion } });
export const fetchSystem = (): Promise<SystemResponse> => api<SystemResponse>('/api/system');

/** 4xx never retries; 503 (`DB_BUSY`, `DB_UNAVAILABLE`) retries twice after `Retry-After` (plan §10.3) */
export function shouldRetry(failureCount: number, err: unknown): boolean {
  return err instanceof ApiProblem && err.status === 503 && failureCount < 2;
}
export function retryDelay(_attempt: number, err: unknown): number {
  return err instanceof ApiProblem && err.retryAfter !== null ? err.retryAfter * 1000 : 2000;
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, retryDelay, refetchOnWindowFocus: true, staleTime: 5_000 },
      mutations: { retry: false },
    },
  });
}
