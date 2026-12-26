/** Project keys (E20): `stw_<16 hex key id>_<43-char base64url secret>` (32 random bytes), parsed ONLY with the fixed
 *  regex below (the secret's alphabet holds `_` and `-`, so a `split('_')` parser refuses about half of all keys).
 *  Stored: the key id and the SHA-256 of the secret, compared in constant time. Shown once. 1.4's key auth reuses
 *  `parseKey` and `secretMatches`. */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { usd } from '../budget/spend.ts';
import { contentRefusedSql, keyHealth, type KeyHealth } from '../read/key-health.ts';

export const KEY_RE = /^stw_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

export interface ParsedKey { keyId: string; secret: string }

export function parseKey(raw: string): ParsedKey | null {
  const m = KEY_RE.exec(raw);
  return m ? { keyId: m[1]!, secret: m[2]! } : null;
}

export function secretHash(secret: string): Buffer { return createHash('sha256').update(secret, 'utf8').digest(); }

/** constant-time comparison of the full 32-byte hash */
export function secretMatches(stored: Buffer, secret: string): boolean {
  const h = secretHash(secret);
  return stored.length === h.length && timingSafeEqual(stored, h);
}

export function generateKey(): { keyId: string; secret: string; key: string } {
  const keyId = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return { keyId, secret, key: `stw_${keyId}_${secret}` };
}

/** phase-8 D14: `ingest` posts telemetry (every released `/v1` route); `evals` posts eval runs and nothing else.
 *  phase-9 D13/D14: `serve` is the key a caller of `steward serve` presents to it; it authenticates NO route itself
 *  (every `/v1` route and `/otlp` refuse it with `403 KEY_SCOPE`), the project's `steward serve` checks it with
 *  `POST /v1/serve/authorize` using its own `ingest` key. */
export const KEY_SCOPES = ['ingest', 'evals', 'serve'] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];
/** the scopes a route may name (`config.keyScope`): a `serve` key is never a route's caller (D14) */
export type RouteKeyScope = Exclude<KeyScope, 'serve'>;

export interface ProjectKey {
  id: string; projectId: string; label: string; scope: KeyScope; createdBy: string;
  createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null;
  /** steward serve S4 (migration 0011): a serve key's monthly budget (USD) and rate limits; null = no limit, always
   *  null for ingest and evals keys */
  budgetSoftUsd: number | null; budgetHardUsd: number | null; runsPerMinute: number | null; concurrentRuns: number | null;
}

const COLS = 'id, project_id, label, scope, created_by_label, created_at, last_used_at, revoked_at, budget_soft_usd::text AS budget_soft_usd, budget_hard_usd::text AS budget_hard_usd, runs_per_minute, concurrent_runs';
const money = (v: unknown): number | null => (v === null ? null : usd(v as string));
const toKey = (r: Record<string, unknown>): ProjectKey => ({
  id: r['id'] as string, projectId: r['project_id'] as string, label: r['label'] as string, scope: r['scope'] as KeyScope,
  createdBy: r['created_by_label'] as string, createdAt: r['created_at'] as Date, lastUsedAt: r['last_used_at'] as Date | null, revokedAt: r['revoked_at'] as Date | null,
  budgetSoftUsd: money(r['budget_soft_usd']), budgetHardUsd: money(r['budget_hard_usd']),
  runsPerMinute: r['runs_per_minute'] as number | null, concurrentRuns: r['concurrent_runs'] as number | null,
});

export async function insertKey(c: PoolClient, projectId: string, label: string, by: { userId: string | null; label: string }, now: Date, scope: KeyScope = 'ingest'): Promise<{ key: ProjectKey; secret: string }> {
  const g = generateKey();
  const r = await c.query(
    `INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by, created_by_label, created_at) VALUES ($1, $2, $3, $4, $8, $5, $6, $7) RETURNING ${COLS}`,
    [g.keyId, projectId, secretHash(g.secret), label, by.userId, by.label, now, scope],
  );
  return { key: toKey(r.rows[0]), secret: g.key };
}

export async function listKeys(db: Pool | PoolClient, projectId: string): Promise<ProjectKey[]> {
  return (await db.query(`SELECT ${COLS} FROM project_keys WHERE project_id = $1 ORDER BY created_at, id`, [projectId])).rows.map(toKey);
}

/** the keys list with each key's ingest health (phase-3 plan P23) */
export async function listKeysWithHealth(db: Pool | PoolClient, projectId: string, now: Date): Promise<(ProjectKey & { health: KeyHealth })[]> {
  const r = await db.query(`SELECT ${COLS}, exporter_stats, rejected_total, skew_ms, skew_seen_at, last_budget_check_at, ${contentRefusedSql('$2')} FROM project_keys k WHERE project_id = $1 ORDER BY created_at, id`, [projectId, now]);
  return r.rows.map((x) => ({ ...toKey(x), health: keyHealth(x, now) }));
}

/** sets `revoked_at` once; returns the key (null when it is not this project's) and whether this call revoked it */
/** a key of the project, locked for an edit (`FOR UPDATE`): the stored limits as text, so an edit compares exactly */
export async function lockKey(c: PoolClient, projectId: string, keyId: string): Promise<{ key: ProjectKey; limits: { budgetSoftUsd: string | null; budgetHardUsd: string | null; runsPerMinute: number | null; concurrentRuns: number | null } } | null> {
  const r = await c.query(`SELECT ${COLS} FROM project_keys WHERE project_id = $1 AND id = $2 FOR UPDATE`, [projectId, keyId]);
  const row = r.rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    key: toKey(row),
    limits: { budgetSoftUsd: row['budget_soft_usd'] as string | null, budgetHardUsd: row['budget_hard_usd'] as string | null, runsPerMinute: row['runs_per_minute'] as number | null, concurrentRuns: row['concurrent_runs'] as number | null },
  };
}

/** stores a serve key's limits (money as numeric text) and returns the key */
export async function updateKeyLimits(c: PoolClient, projectId: string, keyId: string, l: { budgetSoftUsd: string | null; budgetHardUsd: string | null; runsPerMinute: number | null; concurrentRuns: number | null }): Promise<ProjectKey> {
  const r = await c.query(`UPDATE project_keys SET budget_soft_usd = $3::numeric, budget_hard_usd = $4::numeric, runs_per_minute = $5, concurrent_runs = $6
    WHERE project_id = $1 AND id = $2 RETURNING ${COLS}`, [projectId, keyId, l.budgetSoftUsd, l.budgetHardUsd, l.runsPerMinute, l.concurrentRuns]);
  return toKey(r.rows[0]);
}

export async function revokeKey(c: PoolClient, projectId: string, keyId: string, now: Date): Promise<{ key: ProjectKey; changed: boolean } | null> {
  const r = await c.query(`UPDATE project_keys SET revoked_at = $3 WHERE project_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING ${COLS}`, [projectId, keyId, now]);
  if (r.rows[0]) return { key: toKey(r.rows[0]), changed: true };
  const k = await c.query(`SELECT ${COLS} FROM project_keys WHERE project_id = $1 AND id = $2`, [projectId, keyId]);
  return k.rows[0] ? { key: toKey(k.rows[0]), changed: false } : null;
}
