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
