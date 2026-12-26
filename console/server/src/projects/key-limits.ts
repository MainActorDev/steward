/** A serve key's limits and budget (steward serve plan §12d, §11 rows 5–11; screen contract §22.4; stage S4).
 *
 *  `parseKeyLimits` checks the `PATCH /api/projects/:id/keys/:keyId` body BEFORE any SQL: every field is a number or
 *  `null` (absent = unchanged). Money (`budgetSoftUsd`, `budgetHardUsd`) is 0 … `USD_MAX`, kept as numeric text with at
 *  most 6 decimals (a `$0` hard limit refuses every run: the owner's S4 decision 4); rates (`runsPerMinute`,
 *  `concurrentRuns`) are whole numbers 1 … 1,000,000. Each bad field is named with its rule in `fields` of a
 *  `400 VALIDATION` with fixed text (never the values, §13d). The soft-above-hard check runs again on the merged values
 *  inside the route's transaction (a partial save against the stored limits). The CHECK of migration 0011 is a
 *  backstop for server-made shapes and never fires from a request.
 *
 *  `withKeyState` adds `budgetState` and `refusedUntil` to key answers: the project budget's state function with the
 *  key's own limits over its month spend (`budget/key-spend.ts`); `null` for ingest and evals keys. */

import type { Pool, PoolClient } from 'pg';
import { keyBudgetBlock, readKeysSpend } from '../budget/key-spend.ts';
import { USD_MAX, type BudgetState } from '../budget/spend.ts';
import { ProblemWith } from '../http/problem.ts';
import type { ProjectKey } from './keys.ts';

export const MONEY_FIELDS = ['budgetSoftUsd', 'budgetHardUsd'] as const;
export const RATE_FIELDS = ['runsPerMinute', 'concurrentRuns'] as const;
export const LIMIT_FIELDS = [...MONEY_FIELDS, ...RATE_FIELDS] as const;
export type LimitField = (typeof LIMIT_FIELDS)[number];
/** the top of a rate limit: far above any one process's capacity, inside PostgreSQL's integer */
export const RATE_MAX = 1_000_000;

export type FieldRule = 'above_hard' | 'min_0' | 'min_1' | 'whole_number' | 'max' | 'max_6_decimals' | 'not_a_number' | 'unknown';

/** the stored shape: money as numeric text, rates as integers; null = no limit */
export interface KeyLimitsRow { budgetSoftUsd: string | null; budgetHardUsd: string | null; runsPerMinute: number | null; concurrentRuns: number | null }
export type KeyLimitsPatch = Partial<KeyLimitsRow>;

const FIELDS_DETAIL = 'check the fields named in fields';
export const ONLY_SERVE_DETAIL = 'only serve keys have limits';
const invalid = (fields: Partial<Record<string, FieldRule>>, detail = FIELDS_DETAIL): ProblemWith => new ProblemWith(400, 'VALIDATION', detail, { fields });
export const onlyServeKeys = (): ProblemWith => invalid({}, ONLY_SERVE_DETAIL);

/** money as numeric text with at most 6 decimals (the ack's precision), never through float arithmetic past toFixed */
const moneyText = (v: number): string => v.toFixed(6).replace(/\.?0+$/, '') || '0';

/** review S4 L1: an amount finer than a micro-dollar is refused, never rounded (1e-7 would become a $0 limit, which
 *  refuses every run; 0.1234567 would be rounded up). The double nearest a 6-decimal amount survives toFixed(6). */
export const hasAtMost6Decimals = (v: number): boolean => Number(v.toFixed(6)) === v;

/** the body → the fields it changes; throws `400 VALIDATION` naming every bad field */
export function parseKeyLimits(body: unknown): KeyLimitsPatch {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalid({}, 'the body must be an object');
  const b = body as Record<string, unknown>;
  const fields: Partial<Record<string, FieldRule>> = {};
  const out: KeyLimitsPatch = {};
  for (const k of Object.keys(b)) if (!(LIMIT_FIELDS as readonly string[]).includes(k)) fields[k] = 'unknown';
  for (const k of MONEY_FIELDS) {
    if (!Object.hasOwn(b, k)) continue;
    const v = b[k];
    if (v === null) { out[k] = null; continue; }
    if (typeof v !== 'number' || !Number.isFinite(v)) fields[k] = 'not_a_number';
    else if (v < 0) fields[k] = 'min_0';
    else if (v > USD_MAX) fields[k] = 'max';
    else if (!hasAtMost6Decimals(v)) fields[k] = 'max_6_decimals';
    else out[k] = moneyText(v);
  }
  for (const k of RATE_FIELDS) {
    if (!Object.hasOwn(b, k)) continue;
    const v = b[k];
    if (v === null) { out[k] = null; continue; }
    if (typeof v !== 'number' || !Number.isFinite(v)) fields[k] = 'not_a_number';
    else if (!Number.isInteger(v)) fields[k] = 'whole_number';
    else if (v < 1) fields[k] = 'min_1';
    else if (v > RATE_MAX) fields[k] = 'max';
    else out[k] = v;
  }
  if (fields['budgetSoftUsd'] === undefined && fields['budgetHardUsd'] === undefined) softAboveHard(out, fields);
  if (Object.keys(fields).length > 0) throw invalid(fields);
  if (Object.keys(b).length === 0) throw invalid({}, `send at least one of ${LIMIT_FIELDS.join(', ')}`);
  return out;
}

function softAboveHard(l: KeyLimitsPatch, fields: Partial<Record<string, FieldRule>>): void {
  const s = l.budgetSoftUsd;
  const h = l.budgetHardUsd;
  // numeric text with ≤ 6 decimals and ≤ USD_MAX: exact as a double
  if (s != null && h != null && Number(s) > Number(h)) fields['budgetSoftUsd'] = 'above_hard';
}

/** the stored limits with the patch applied; throws `400 VALIDATION` when the merged soft limit is above the hard one */
export function mergeKeyLimits(old: KeyLimitsRow, patch: KeyLimitsPatch): KeyLimitsRow {
  const next: KeyLimitsRow = { ...old };
  for (const k of LIMIT_FIELDS) if (Object.hasOwn(patch, k)) (next as unknown as Record<string, unknown>)[k] = patch[k];
  const fields: Partial<Record<string, FieldRule>> = {};
  softAboveHard(next, fields);
  if (Object.keys(fields).length > 0) throw invalid(fields);
  return next;
}

export interface KeyState { budgetState: BudgetState | null; refusedUntil: string | null; spentUsd: number | null; allSpentUsd: number | null }

/** adds `budgetState`, `refusedUntil` and the month spend (one spend read for the project's serve keys, none without) */
export async function withKeyState<K extends ProjectKey>(db: Pick<Pool | PoolClient, 'query'>, projectId: string, keys: K[]): Promise<(K & KeyState)[]> {
  const spend = keys.some((k) => k.scope === 'serve') ? await readKeysSpend(db, projectId) : new Map();
  return keys.map((k) => {
    const s = k.scope === 'serve' ? spend.get(k.id) : undefined;
    if (!s) return { ...k, budgetState: k.scope === 'serve' ? 'none' : null, refusedUntil: null, spentUsd: k.scope === 'serve' ? 0 : null, allSpentUsd: k.scope === 'serve' ? 0 : null };
    const b = keyBudgetBlock(s);
    return { ...k, budgetState: b.state, refusedUntil: b.refusedUntil ?? null, spentUsd: b.spentUsd, allSpentUsd: b.allSpentUsd };
  });
}
