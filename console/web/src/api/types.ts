/** Response types. The read API's come from the server's `./read-schemas` subpath as `z.infer` aliases, `import type`
 *  only (nothing of the server is bundled, plan L6); the phase-1 account routes have no exported schema, so their
 *  shapes are written here from `console/server/src/accounts/*` and `src/projects/*`. */
import type {
  AgentsResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemResponse, TraceResponse, UsageResponse, UsageSums,
} from '@mainactordev/steward-console-server/read-schemas';

export type {
  AgentsResponse, ContentDeleteCounts, ContentItemRow, ContentPreview, ContentResponse, DeletePreviewResponse, ProjectContentPreview, RuleTestResponse, ErrorGroup, ErrorsResponse, KeyHealth, KeysResponse, LiveRunsEvent, ProjectsResponse, RunRow, RunsResponse,
  SessionResponse, SessionRow, SessionsResponse, SpanRow, SystemResponse, TraceResponse, UsageResponse, UsageSums,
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

/** stage 5.2 `src/webhooks/routes.ts` + `src/budget/spend.ts` (the §6.3 block): `GET /api/projects/:id/budget` */
export type BudgetState = 'none' | 'ok' | 'soft' | 'hard';
export interface BudgetBlock { state: BudgetState; spentUsd: number; softUsd: number | null; hardUsd: number | null; periodStart: string; periodEnd: string }
/** delivery status of a webhook message (`webhook_deliveries.status`) */
export type DeliveryStatus = 'pending' | 'sending' | 'delivered' | 'failed' | 'refused';
export interface BudgetAlert {
  threshold: 'soft' | 'hard'; limitUsd: number; spentUsd: number; crossedAt: string;
  /** contract §18.2 names it; the 5.2 server does not send it yet (absent = unknown, null = no webhook message) */
  delivery?: DeliveryStatus | null;
}
export interface BudgetResponse { budget: BudgetBlock; calls: number; unpricedCalls: number; alerts: BudgetAlert[] }
/** `PATCH /api/projects/:id/budget` body (null clears a limit) and answer */
export interface BudgetLimits { softUsd: number | null; hardUsd: number | null }
