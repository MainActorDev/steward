/** Response types. The read API's come from the server's `./read-schemas` subpath as `z.infer` aliases, `import type`
 *  only (nothing of the server is bundled, plan L6); the phase-1 account routes have no exported schema, so their
 *  shapes are written here from `console/server/src/accounts/*` and `src/projects/*`. */
import type {
  ApprovalRow, ApprovalState, ApprovalsResponse, AgentsResponse, BudgetResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, DeliveriesResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectOtlp, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemKey, SystemResponse, TraceResponse, UsageByCallerResponse, UsageResponse, UsageSums, WebhookResponse,
} from '@mainactordev/steward-console-server/read-schemas';
// steward serve's 429 codes (the Edit limits hints name them; review S5 L2)
export type { ServeBusyCode, ServeRateCode } from '@mainactordev/steward-console-server/read-schemas';

export type {
  ApprovalRow, ApprovalState, ApprovalsResponse, AgentsResponse, BudgetResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, DeliveriesResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectOtlp, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemKey, SystemResponse, TraceResponse, UsageByCallerResponse, UsageResponse, UsageSums, WebhookResponse,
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

/** Agents (stage 7.2 routes; screen contract §19): every answer's type comes from the server's response schemas
 *  (`read/schemas.ts`, which the server tests parse each answer with; 7.3 D1 closed). The list rides on the agents
 *  answer as `versioned`. Versions are numbers on `/api`; actor labels are the stored label ("Ana Lima <ana@…>"). */
import type {
  AgentAliasRow, AgentConfig, AgentResponse, AgentVersionResponse, AgentVersionRow, AliasMove, AliasMovedProblem, AliasMovesResponse,
  CreateVersionResponse, MoveAliasResponse,
} from '@mainactordev/steward-console-server/read-schemas';

export type { AgentConfig, AgentResponse, AgentVersionResponse, AgentVersionRow, AliasMove, AliasMovedProblem, AliasMovesResponse };
export type VersionedAgent = NonNullable<AgentsResponse['versioned']>[number];
export type AgentAlias = AgentAliasRow;
/** `POST …/versions` → 201 */
export type CreatedVersion = CreateVersionResponse;
/** `PUT …/aliases/:alias` → 200 (`moved: false` when it already pointed there) */
export type MovedAlias = MoveAliasResponse;

/** Evals (stage 8.3, owner pick E1; screen contract §20): every answer's type comes from the server's response schemas
 *  (`read/schemas.ts`, which the server's eval read and gate tests parse each answer with). */
import type {
  EvalBaseline, EvalCaseHistoryResponse, EvalCaseRow, EvalCasesResponse, EvalGate, EvalGateSaved, EvalGateTestResponse, EvalRunResponse, EvalRunRow,
  EvalRunsResponse, EvalSuiteDeletePreview, EvalSuiteDeleted, EvalSuiteResponse, EvalSuitesResponse, EvalTrendBucket, EvalTrendPoint, GateChangedProblem,
  GateInvalidProblem,
} from '@mainactordev/steward-console-server/read-schemas';

export type {
  EvalBaseline, EvalCaseHistoryResponse, EvalCaseRow, EvalCasesResponse, EvalGate, EvalGateSaved, EvalGateTestResponse, EvalRunResponse, EvalRunRow,
  EvalRunsResponse, EvalSuiteDeletePreview, EvalSuiteDeleted, EvalSuiteResponse, EvalSuitesResponse, EvalTrendBucket, EvalTrendPoint, GateChangedProblem,
  GateInvalidProblem,
};
export type EvalSuiteRow = EvalSuitesResponse['suites'][number];
export type EvalVerdict = EvalRunRow['verdict'];
export type EvalVersionRow = EvalSuiteResponse['versions'][number];
export type EvalCaseHistoryRow = EvalCaseHistoryResponse['runs'][number];

/** 9.4 S5: `src/prices/routes.ts` (no exported schema). Prices are USD per 1M tokens; a cache price is null when unset. */
export interface Pricing { inputPerMTok: number; outputPerMTok: number; cacheReadPerMTok: number | null; cacheWritePerMTok: number | null }
/** `updatedVia`: 'import' when a LiteLLM import last wrote the row ("Updated by" reads "Import ({name})") */
export interface ModelPrice extends Pricing { model: string; updatedAt: string; updatedBy: string | null; updatedVia: 'manual' | 'import' }
export interface PricesPage { items: ModelPrice[]; next: string | null; total: number }
/** X3 (§21.11 gap 1): OpenTelemetry model calls of the last 30 days with no price, top 100 by calls */
export interface UnpricedModel { model: string; calls: number; tokens: number; lastSeen: string }
export interface UnpricedResponse { items: UnpricedModel[]; total: number }
/** the import's dry run (`?dryRun=1`); `changes` = the first 200 changed models by name (§21.11 gap 9) */
export interface ImportPreview { added: number; changed: number; unchanged: number; skipped: number; applied: boolean; changes?: { model: string; from: Pricing; to: Pricing }[] }
