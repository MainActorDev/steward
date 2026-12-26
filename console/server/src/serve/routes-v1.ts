/** `POST /v1/serve/authorize` (phase-9 plan §6.4, D13, §5.1 D13, D14; contract `contracts/serve/v1/`; stage 9.3).
 *
 *  OAuth 2.0 token introspection (RFC 7662) for serve keys: the CALLER is a project's `steward serve` process,
 *  authenticated by the `/v1` scope's hooks with its own `ingest` key (key auth → the caller key's bucket → media type,
 *  all before the body is read); the CHECKED key is the `serve` key one of its own callers presented, in the body
 *  `{ key }` (at most 1,024 bytes, `413 BODY_TOO_LARGE` above; any other shape `400 SERVE_INVALID`; other fields
 *  ignored).
 *
 *  The answer is `200 { active: true, projectId, keyId, budget }` only when the checked key is a live `serve` key of
 *  the caller's project; every other case (unknown id, wrong secret, malformed, revoked, scope `ingest` or `evals`, a
 *  serve key of another project) is the one body `{ active: false }`. Every checked key takes ONE path (§6.4 rule):
 *  one primary-key lookup (a malformed key looks up an id no key can have), one constant-time compare (against the
 *  row's hash or the dummy hash), one combined boolean, no early exit. `budget` is `GET /v1/budget`'s block, from the
 *  same function. From Console 0.9.0 (steward serve S4, §6.5) the active answer also carries `keyBudget` (the key's own
 *  month block from `budget/key-spend.ts`, with `refusedUntil` while hard) and `limits` (only the limits set on the
 *  key), read after the one-path check in one statement; a failed read is `503 DB_UNAVAILABLE` like the budget's, never
 *  an active answer without them. `Cache-Control: private, max-age=60` on active, `max-age=5` on inactive (a hint only: the contract
 *  README holds the cache rules). An active key's `last_used_at` is stamped at most once a minute (the released
 *  throttle of `last_budget_check_at`), so the keys table can say when a serve key was last checked; nothing is
 *  written for an inactive key. The log line carries the caller key id and `active`, never either key. */

import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { keyBudgetBlock, readKeySpend, type KeyBudgetBlock, type KeyLimits } from '../budget/key-spend.ts';
import { readBudgetBlock, type BudgetDeps } from '../budget/routes.ts';
import type { BudgetBlock } from '../budget/spend.ts';
import { HttpProblem } from '../http/problem.ts';
import { DUMMY_HASH } from '../ingest/key-auth.ts';
import { parseKey, secretMatches } from '../projects/keys.ts';

/** the contract's `requestMaxBytes` (`contracts/serve/v1/authorize.json`) */
export const SERVE_BODY_LIMIT = 1024;

/** the contract's `SERVE_INVALID` detail, word for word */
export const SERVE_INVALID_DETAIL = 'the body must be { key: string } of at most 1024 bytes';
export const serveInvalid = (): HttpProblem => new HttpProblem(400, 'SERVE_INVALID', SERVE_INVALID_DETAIL);

/** looked up for a malformed checked key: not 16 lower-case hex digits, so no key row can have it (`KEY_RE`) */
export const NO_SUCH_KEY_ID = 'no-such-key-id!!';

export const CACHE_ACTIVE = 'private, max-age=60';
export const CACHE_INACTIVE = 'private, max-age=5';

export type ServeCheck = { active: true; keyId: string } | { active: false };

/** test seams: the query and the compare (the one-path test counts both per case) */
export interface CheckDeps {
  db: Pick<Pool | PoolClient, 'query'>;
  compare?: (stored: Buffer, secret: string) => boolean;
}

/** the §6.4 one-path check of a presented key against the caller's project */
export async function checkServeKey(deps: CheckDeps, callerProjectId: string, presented: string): Promise<ServeCheck> {
  const parsed = parseKey(presented);
  const id = parsed?.keyId ?? NO_SUCH_KEY_ID;
  const r = await deps.db.query<{ project_id: string; secret_sha256: Buffer; scope: string; revoked_at: Date | null }>(
    'SELECT project_id, secret_sha256, scope, revoked_at FROM project_keys WHERE id = $1', [id]);
  const row = r.rows[0];
  const secretOk = (deps.compare ?? secretMatches)(row?.secret_sha256 ?? DUMMY_HASH, parsed?.secret ?? '');
  const wellFormed = parsed !== null;
  const found = row !== undefined;
  const live = row?.revoked_at === null;
  const isServe = row?.scope === 'serve';
  const sameProject = row?.project_id === callerProjectId;
  // one combined boolean: every part is computed above whatever the others are
  const active = wellFormed && found && secretOk && live && isServe && sameProject;
  return active ? { active: true, keyId: id } : { active: false };
}

export interface ServeV1Deps { pool: Pool; budget: Omit<BudgetDeps, 'pool'> }

export type AuthorizeAnswer = { active: true; projectId: string; keyId: string; budget: BudgetBlock; keyBudget: KeyBudgetBlock; limits: KeyLimits } | { active: false };

const keyReadFailed = (): HttpProblem => new HttpProblem(503, 'DB_UNAVAILABLE', 'the budget could not be read; retry', { 'retry-after': '1' });

export function serveV1Routes(v1: FastifyInstance, deps: ServeV1Deps): void {
  v1.register(async (s) => {
    // the body is read as text under the route's own limit; a parse failure is the contract's 400 with fixed text
    // (V8's JSON.parse message quotes the input, which may hold a key)
    s.removeContentTypeParser('application/json');
    s.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: SERVE_BODY_LIMIT }, (_req, body, done) => {
      try {
        done(null, JSON.parse(body as string));
      } catch {
        done(serveInvalid(), undefined);
      }
    });

    s.post('/serve/authorize', { bodyLimit: SERVE_BODY_LIMIT, config: { keyScope: 'ingest' } }, async (req, reply): Promise<AuthorizeAnswer> => {
      const body = req.body as unknown;
      if (typeof body !== 'object' || body === null || Array.isArray(body) || !Object.hasOwn(body, 'key')) throw serveInvalid();
      const presented = (body as { key: unknown }).key;
      if (typeof presented !== 'string') throw serveInvalid();

      const caller = req.ingestKey!;
      const check = await checkServeKey({ db: deps.pool }, caller.projectId, presented);
      req.log.info({ keyId: caller.id, active: check.active }, 'serve key checked');
      if (!check.active) {
        reply.header('cache-control', CACHE_INACTIVE);
        return { active: false };
      }
      const budget = await readBudgetBlock({ pool: deps.pool, ...deps.budget }, caller.projectId, req.log, caller.id);
      const ks = await readKeySpend(deps.pool, caller.projectId, check.keyId).catch((err: unknown) => {
        deps.budget.metrics.record(0, false);
        req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: caller.id }, 'key budget query failed');
        throw keyReadFailed();
      });
      if (!ks) throw keyReadFailed();
      // the keys table's "last checked" for a serve key; at most one write per key per minute, never fails the check
      await deps.pool.query(`UPDATE project_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, [check.keyId])
        .catch((err: unknown) => req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: caller.id }, 'serve key last use not recorded'));
      reply.header('cache-control', CACHE_ACTIVE);
      return { active: true, projectId: caller.projectId, keyId: check.keyId, budget, keyBudget: keyBudgetBlock(ks), limits: ks.limits };
    });
  });
}
