/** Agent versions and aliases: the read side used by `GET /v1/agents/:agentId/aliases/:alias` (phase-7 plan §6.3,
 *  D8, D9). Stage 7.2 chunk B adds the writes (create version, move alias) with the §6.4 statement orders.
 *
 *  D8 — the strong ETag of an alias's `/v1` representation is the first 32 hex characters of
 *  `sha256("r1:" + version + ":" + config_sha256)`, where `config_sha256` is the hash of the canonical config text
 *  computed before the version's insert (D18; never recomputed from the stored `jsonb`). Every move copies it onto the
 *  alias row (`agent_aliases.etag`) in the same statement, so the 304 path is one primary-key lookup with no join and
 *  no `config`. **`r1` is the representation tag: any change to the 200 body's fields bumps `r1`; any per-move field
 *  in the body must enter the hash** (today's body has none, so an alias moved A → B → A answers its original ETag). */

import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

/** D9 path patterns, checked in the handler (a miss is a 404 with no SQL); ingest accepts agent ids up to 128 */
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const ALIAS_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** D8's representation tag; see the module comment before changing the `/v1` body */
export const ETAG_REPRESENTATION = 'r1';

export function aliasEtag(version: number, configSha256: string): string {
  return createHash('sha256').update(`${ETAG_REPRESENTATION}:${version}:${configSha256}`).digest('hex').slice(0, 32);
}

type Q = Pick<Pool | PoolClient, 'query'>;

/** the 304 path: one primary-key lookup on `agent_aliases`; never selects `config` and joins nothing */
export const ALIAS_HEAD_SQL = 'SELECT version, etag FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3';

export interface AliasHead { version: number; etag: string }

export async function readAliasHead(q: Q, projectId: string, agentId: string, alias: string): Promise<AliasHead | null> {
  const r = await q.query<AliasHead>(ALIAS_HEAD_SQL, [projectId, agentId, alias]);
  return r.rows[0] ?? null;
}

export async function agentExists(q: Q, projectId: string, agentId: string): Promise<boolean> {
  const r = await q.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId]);
  return r.rowCount === 1;
}

export interface VersionConfigRow { config: unknown; createdAt: Date }

/** the 200 path: one version row by its full key (versions are immutable, so it matches the head read's ETag) */
export async function readVersionConfig(q: Q, projectId: string, agentId: string, version: number): Promise<VersionConfigRow | null> {
  const r = await q.query<{ config: unknown; created_at: Date }>(
    'SELECT config, created_at FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [projectId, agentId, version]);
  const row = r.rows[0];
  return row ? { config: row.config, createdAt: row.created_at } : null;
}

/** RFC 9110 §13.1.2: `If-None-Match` uses the weak comparison; `*` matches any current representation; a list matches
 *  when any member does. `etag` is the bare 32-hex value (no quotes). */
export function ifNoneMatchHits(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  for (const raw of header.split(',')) {
    const t = raw.trim();
    if (t === '*') return true;
    const opaque = t.startsWith('W/') ? t.slice(2) : t;
    if (opaque === `"${etag}"`) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Writes (phase-7 plan §6.4, D4, D5, D15, D20, D21). Both run in one transaction whose first statement is
// `SET LOCAL log_parameter_max_length_on_error = 0` (D20: an operator may raise the setting; a failing write must not
// log its bind parameters, which carry the config). Every statement uses `$n` parameters, never inlined values.

/** D15 caps (not configurable) */
export const AGENT_CAPS = Object.freeze({ agentsPerProject: 200, versionsPerAgent: 1_000, aliasesPerAgent: 20, configBytesPerProject: 256 * 1024 * 1024 });

/** D15 advisory key namespace: `hashtextextended('agents:' || project_id, 0)`, taken FIRST in a version create. The
 *  released advisory keys are the per-run tombstone locks `hashtextextended(projectId || '/' || runId, 0)`
 *  (content/tombstones.ts) and the fixed keys ADMINS_LOCK_KEY 0x53544144 (accounts/users.ts), MIGRATION_LOCK_KEY
 *  0x53544557 (db/migrate.ts) and JOBS_LOCK_KEY 0x53544a42 (jobs/leader.ts, a session lock). The `agents:` prefix holds
 *  a colon, which project ids (`^[a-z0-9][a-z0-9_-]{0,63}$`) cannot, so the input never equals a `projectId/runId`
 *  input; a 64-bit hash collision would only make two unrelated transactions wait briefly. Ingest, reads, alias moves,
 *  project delete and the jobs never take this lock. */
export const AGENTS_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended('agents:' || $1, 0))`;
export const NO_BIND_LOGGING_SQL = 'SET LOCAL log_parameter_max_length_on_error = 0';

export type CreateOutcome =
  | { kind: 'created'; version: number }
  | { kind: 'unchanged'; version: number }
  | { kind: 'limit'; cap: keyof typeof AGENT_CAPS; limit: number };

export interface NewVersion {
  projectId: string; agentId: string; canonical: string; sha256: string; bytes: number; note: string | null;
  createdByUserId: string | null; createdByLabel: string;
}

/** §6.4 create order (r4 W4): (1) SET LOCAL; (2) the per-project advisory lock; (3) the 200-agents cap (only for a new
 *  agent) and the 256 MiB byte cap; (4) the agents row upsert, then the counter `UPDATE … RETURNING` (locks the agent
 *  row; a later rollback undoes the bump, so a refused create leaves no gap, D4); (5) the 1,000-versions cap and the
 *  "unchanged" check against the newest version's stored hash (D18; after the counter lock, V8); (6) the insert.
 *  The caller writes the audit row in the same transaction after a `created` outcome. */
export async function createVersion(c: PoolClient, v: NewVersion): Promise<CreateOutcome> {
  await c.query(NO_BIND_LOGGING_SQL);
  await c.query(AGENTS_LOCK_SQL, [v.projectId]);
  const exists = (await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [v.projectId, v.agentId])).rowCount === 1;
  if (!exists) {
    const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM agents WHERE project_id = $1', [v.projectId])).rows[0]!.n;
    if (n >= AGENT_CAPS.agentsPerProject) return { kind: 'limit', cap: 'agentsPerProject', limit: AGENT_CAPS.agentsPerProject };
  }
  const used = Number((await c.query<{ b: string }>('SELECT coalesce(sum(config_bytes), 0)::bigint::text AS b FROM agent_versions WHERE project_id = $1', [v.projectId])).rows[0]!.b);
  if (used + v.bytes > AGENT_CAPS.configBytesPerProject) return { kind: 'limit', cap: 'configBytesPerProject', limit: AGENT_CAPS.configBytesPerProject };
  await c.query('INSERT INTO agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [v.projectId, v.agentId]);
  const version = (await c.query<{ version: number }>(
    'UPDATE agents SET next_version = next_version + 1 WHERE project_id = $1 AND agent_id = $2 RETURNING next_version - 1 AS version', [v.projectId, v.agentId])).rows[0]!.version;
  if (version > AGENT_CAPS.versionsPerAgent) return { kind: 'limit', cap: 'versionsPerAgent', limit: AGENT_CAPS.versionsPerAgent };
  if (version > 1) {
    const newest = (await c.query<{ config_sha256: string }>(
      'SELECT config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [v.projectId, v.agentId, version - 1])).rows[0];
    if (newest?.config_sha256 === v.sha256) return { kind: 'unchanged', version: version - 1 };
  }
  await c.query(
    `INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, note, created_by_user_id, created_by_label)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)`,
    [v.projectId, v.agentId, version, v.canonical, v.sha256, v.bytes, v.note, v.createdByUserId, v.createdByLabel]);
  return { kind: 'created', version };
}

export type MoveOutcome =
  | { kind: 'moved'; from: number | null; to: number }
  | { kind: 'same'; version: number }
  | { kind: 'conflict'; current: number | null; by: string | null; at: Date | null }
  | { kind: 'agent_not_found' }
  | { kind: 'version_not_found' }
  | { kind: 'limit'; limit: number };

export interface AliasMove { projectId: string; agentId: string; alias: string; version: number; expectedVersion: number | null; byLabel: string }

/** §6.4 move order (r4 W1): (1) SET LOCAL; (2) the agents row `FOR UPDATE` — before any insert that needs the agents
 *  FK check (that check takes `FOR KEY SHARE` on the same row, so "insert first, lock after" deadlocks two concurrent
 *  first moves, rv-p13); the target version's stored hash (a plain read); (3) does the alias exist; (4) only when it
 *  does not: the 20-aliases cap; (5) the one-statement upsert for a new alias (D5) or the conditional
 *  `UPDATE … WHERE version = $expected` for an existing one, each setting `etag` (D8) in the same statement; then the
 *  history row. The caller writes the audit row in the same transaction after a `moved` outcome. */
export async function moveAlias(c: PoolClient, m: AliasMove): Promise<MoveOutcome> {
  await c.query(NO_BIND_LOGGING_SQL);
  const agent = await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2 FOR UPDATE', [m.projectId, m.agentId]);
  if (agent.rowCount !== 1) return { kind: 'agent_not_found' };
  const target = (await c.query<{ config_sha256: string }>(
    'SELECT config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [m.projectId, m.agentId, m.version])).rows[0];
  if (!target) return { kind: 'version_not_found' };
  const etag = aliasEtag(m.version, target.config_sha256);
  const cur = (await c.query<{ version: number; updated_at: Date; updated_by_label: string }>(
    'SELECT version, updated_at, updated_by_label FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3', [m.projectId, m.agentId, m.alias])).rows[0];
  let from: number | null;
  if (cur) {
    if (cur.version === m.version) return { kind: 'same', version: cur.version };
    if (m.expectedVersion !== cur.version) return { kind: 'conflict', current: cur.version, by: cur.updated_by_label, at: cur.updated_at };
    const u = await c.query(
      `UPDATE agent_aliases SET version = $4, etag = $5, updated_at = now(), updated_by_label = $6
        WHERE project_id = $1 AND agent_id = $2 AND alias = $3 AND version = $7`,
      [m.projectId, m.agentId, m.alias, m.version, etag, m.byLabel, m.expectedVersion]);
    // the agents row lock serialises moves, so this cannot miss; if it ever does, the mover is told, not the log
    if (u.rowCount !== 1) return { kind: 'conflict', current: null, by: null, at: null };
    from = cur.version;
  } else {
    const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM agent_aliases WHERE project_id = $1 AND agent_id = $2', [m.projectId, m.agentId])).rows[0]!.n;
    if (n >= AGENT_CAPS.aliasesPerAgent) return { kind: 'limit', limit: AGENT_CAPS.aliasesPerAgent };
    // the client believed the alias existed (expected a version); nothing to move from
    if (m.expectedVersion !== null) return { kind: 'conflict', current: null, by: null, at: null };
    // D5: the always-returns-a-row form; `created` is false only if the row appeared meanwhile (not under the lock)
    const r = (await c.query<{ version: number; created: boolean; updated_at: Date; updated_by_label: string }>(
      `INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (project_id, agent_id, alias) DO UPDATE SET version = agent_aliases.version
       RETURNING version, (xmax = 0) AS created, updated_at, updated_by_label`,
      [m.projectId, m.agentId, m.alias, m.version, etag, m.byLabel])).rows[0]!;
    if (!r.created) return r.version === m.version ? { kind: 'same', version: r.version } : { kind: 'conflict', current: r.version, by: r.updated_by_label, at: r.updated_at };
    from = null;
  }
  await c.query(
    'INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) VALUES ($1, $2, $3, $4, $5, $6)',
    [m.projectId, m.agentId, m.alias, from, m.version, m.byLabel]);
  return { kind: 'moved', from, to: m.version };
}
