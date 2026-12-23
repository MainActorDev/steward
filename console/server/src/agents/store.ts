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
