/** Response types. The read API's come from the server's `./read-schemas` subpath as `z.infer` aliases, `import type`
 *  only (nothing of the server is bundled, plan L6); the phase-1 account routes have no exported schema, so their
 *  shapes are written here from `console/server/src/accounts/*` and `src/projects/*`. */
import type {
  ApprovalRow, ApprovalState, ApprovalsResponse, AgentsResponse, BudgetResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, DeliveriesResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemResponse, TraceResponse, UsageResponse, UsageSums, WebhookResponse,
} from '@mainactordev/steward-console-server/read-schemas';

export type {
  ApprovalRow, ApprovalState, ApprovalsResponse, AgentsResponse, BudgetResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, DeliveriesResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemResponse, TraceResponse, UsageResponse, UsageSums, WebhookResponse,
};
export type ProjectRow = ProjectsResponse['projects'][number];
export type KeyRow = KeysResponse['keys'][number];

export type Role = 'admin' | 'member';

/** `src/accounts/users.ts` publicUser */
export interface User { id: string; email: string; name: string; role: Role; disabled: boolean; active: boolean; createdAt: string }

/** `GET /api/auth/me` */
export interface Me {
  logins: boolean;
  actor: { kind: 'user' | 'local'; label: string; role: Role };
  user: User | null;
}

/** `src/projects/projects.ts` Project */
export interface Project {
  id: string; name: string; retentionSpansDays: number; retentionUsageDays: number | null; createdAt: string; updatedAt: string;
  /** stage 4.2 (K15, D20; additive): run content */
  contentEnabled: boolean; retentionContentDays: number; redactionRules: RedactionRule[];
  redactionFailedAt: string | null; redactionFailedRule: string | null;
}
/** one project redaction rule (K13): flags '' or 'i' */
export interface RedactionRule { name: string; pattern: string; flags: '' | 'i' }

/** `POST /api/projects/:id/keys` → 201 */
export interface CreatedKey { key: Omit<KeyRow, 'health'>; secret: string }

/** `POST /api/users` → 201, `POST /api/users/:id/invite` */
export interface Invite { url: string; expiresAt: string }

/** `GET /api/audit` */
export interface AuditEntry {
  id: string; at: string; actorLabel: string; action: string; targetType: string | null; targetId: string | null;
  detail: Record<string, unknown> | null;
}
export interface AuditPage { entries: AuditEntry[]; next: string | null }

/** budgets and webhooks (5.2 routes, schemas in the server's read-schemas since 5.3) */
export type BudgetBlock = BudgetResponse['budget'];
export type BudgetState = BudgetBlock['state'];
export type BudgetAlert = BudgetResponse['alerts'][number];
/** delivery status of a webhook message (`webhook_deliveries.status`) */
export type DeliveryStatus = NonNullable<BudgetAlert['delivery']>['status'];
export type Webhook = NonNullable<WebhookResponse['webhook']>;
/** 6.2 webhook events (OQ2 = c) */
export type WebhookEvent = Webhook['events'][number];
export type DeliveryRow = DeliveriesResponse['deliveries'][number];
/** `PATCH /api/projects/:id/budget` body (null clears a limit) and answer */
export interface BudgetLimits { softUsd: number | null; hardUsd: number | null }
/** `PUT /api/projects/:id/webhook` (the secret once) and `POST …/webhook/secret` */
export interface WebhookSaved { host: string; secret: string }
export interface WebhookSecret { secret: string }
/** `POST …/webhook/test` → 202 */
export interface WebhookTestQueued { deliveryId: string; host: string }

/** Agents (stage 7.2 routes, `console/server/src/agents/routes-api.ts`; screen contract §19). The list rides on the
 *  released agents answer as `versioned`; the agent, version and alias-moves answers have no exported schema yet, so
 *  their shapes are written here from the routes (7.3 D1). Versions are numbers on `/api`, actor labels the stored
 *  label ("Ana Lima <ana@…>"). */
export type VersionedAgent = NonNullable<AgentsResponse['versioned']>[number];
export interface AgentAlias { alias: string; version: number; movedAt: string; movedBy: string }
/** a version as the agent answer lists it (no config) */
export interface AgentVersionRow {
  version: number; note: string | null; bytes: number; configSha256: string; createdAt: string; createdBy: string;
  /** the aliases pointing at this version now */
  aliases: string[];
  /** E1: the newest run span on this version inside the project's span retention, else null */
  lastRunAt: string | null;
}
/** `GET /api/projects/:id/agents/:agentId?before=&limit=` — newest first, 50 per page; `next` is the next `before` */
export interface AgentResponse {
  agentId: string; latestVersion: number | null; createdAt: string; latestCreatedAt: string | null; latestCreatedBy: string | null;
  spanRetentionDays: number; aliases: AgentAlias[]; versions: AgentVersionRow[]; total: number; next: string | null;
}
/** the SDK's config shape (also its `fallback`, D11) */
export interface AgentConfig { systemPrompt: string; model: string; tools: string[]; params: Record<string, string | number | boolean | null> }
/** `GET /api/projects/:id/agents/:agentId/versions/:version` */
export interface AgentVersionResponse {
  agentId: string; version: number; config: AgentConfig; configSha256: string; bytes: number; note: string | null;
  createdAt: string; createdBy: string; aliases: string[];
  /** aliases that pointed at this version before and point elsewhere now ("Move prod back to v6") */
  aliasesHeldBefore: string[];
  lastRunAt: string | null; spanRetentionDays: number; latestVersion: number | null;
}
/** one move of an alias; `from` null = the alias was created; `movedBack` = it held `to` at an earlier move */
export interface AliasMove { id: string; from: number | null; to: number; by: string; at: string; movedBack: boolean }
/** `GET …/aliases/:alias/moves?cursor=` — newest first, 50 per page */
export interface AliasMovesResponse { moves: AliasMove[]; next: string | null }
/** `POST …/versions` → 201 */
export interface CreatedVersion { version: number }
/** `PUT …/aliases/:alias` → 200 (`moved: false` when it already pointed there) */
export interface MovedAlias { alias: string; version: number; moved: boolean; from: number | null }
