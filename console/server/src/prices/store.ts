/** The install-wide model price table (phase-9 plan §6.5, D7, OQ3; stage 9.2). Prices are USD per million tokens,
 *  validated by the routes (finite, 0..PRICE_PER_MTOK_MAX from the SDK subpath) and stored as `numeric`; node-pg reads
 *  `numeric` as text, turned back into numbers here (every stored value came from a finite JS number ≤ 1,000,000,
 *  so the round trip is exact). Priced at ingest, never backfilled: nothing here touches `usage`.
 *
 *  `pricesFor` is the OTLP mapper's read: only the batch's model names, one query, no cache, so a price edit applies
 *  to the next batch (D7: "Changes apply to new spans only"). */

import type { Pool, PoolClient } from 'pg';
import type { Pricing } from '@mainactordev/steward/telemetry/pricing';

type Db = Pool | PoolClient;

export interface PriceRow extends Pricing {
  model: string;
  updatedAt: Date;
  updatedByLabel: string;
}

interface Raw {
  model: string; input_per_mtok: string; output_per_mtok: string; cache_read_per_mtok: string | null; cache_write_per_mtok: string | null;
  updated_at: Date; updated_by_label: string;
}

const COLS = 'model, input_per_mtok::text, output_per_mtok::text, cache_read_per_mtok::text, cache_write_per_mtok::text, updated_at, updated_by_label';

function pricingOf(r: Pick<Raw, 'input_per_mtok' | 'output_per_mtok' | 'cache_read_per_mtok' | 'cache_write_per_mtok'>): Pricing {
  return {
    inputPerMTok: Number(r.input_per_mtok),
    outputPerMTok: Number(r.output_per_mtok),
    ...(r.cache_read_per_mtok !== null ? { cacheReadPerMTok: Number(r.cache_read_per_mtok) } : {}),
    ...(r.cache_write_per_mtok !== null ? { cacheWritePerMTok: Number(r.cache_write_per_mtok) } : {}),
  };
}

const rowOf = (r: Raw): PriceRow => ({ model: r.model, ...pricingOf(r), updatedAt: r.updated_at, updatedByLabel: r.updated_by_label });

/** a keyset page ordered by model name (byte order, `COLLATE "C"`, so the cursor compares the same way) */
export async function listPrices(db: Db, o: { after?: string; limit: number }): Promise<{ items: PriceRow[]; next: string | null }> {
  const r = await db.query<Raw>(
    `SELECT ${COLS} FROM model_prices WHERE ($1::text IS NULL OR model COLLATE "C" > $1) ORDER BY model COLLATE "C" LIMIT $2`,
    [o.after ?? null, o.limit + 1],
  );
  const items = r.rows.slice(0, o.limit).map(rowOf);
  return { items, next: r.rows.length > o.limit ? items.at(-1)!.model : null };
}

export async function countPrices(db: Db): Promise<number> {
  return Number((await db.query<{ n: string }>('SELECT count(*)::text AS n FROM model_prices')).rows[0]!.n);
}

export async function getPrice(db: Db, model: string): Promise<PriceRow | null> {
  const r = await db.query<Raw>(`SELECT ${COLS} FROM model_prices WHERE model = $1`, [model]);
  return r.rows[0] ? rowOf(r.rows[0]) : null;
}

/** the prices of the given model names, for one OTLP batch (a name with no row is absent from the map) */
export async function pricesFor(db: Db, models: readonly string[]): Promise<Map<string, Pricing>> {
  const out = new Map<string, Pricing>();
  if (models.length === 0) return out;
  const r = await db.query<Raw>(`SELECT ${COLS} FROM model_prices WHERE model = ANY($1::text[])`, [[...new Set(models)]]);
  for (const row of r.rows) out.set(row.model, pricingOf(row));
  return out;
}

export interface Actor { userId: string | null; label: string }

/** insert or replace one model's price; returns the previous price (null = added) for the audit row */
export async function setPrice(db: Db, model: string, p: Pricing, by: Actor): Promise<{ from: Pricing | null; to: Pricing }> {
  const prev = await db.query<Raw>(`SELECT ${COLS} FROM model_prices WHERE model = $1 FOR UPDATE`, [model]);
  await db.query(
    `INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok, updated_at, updated_by, updated_by_label)
     VALUES ($1, $2, $3, $4, $5, now(), $6, $7)
     ON CONFLICT (model) DO UPDATE SET input_per_mtok = excluded.input_per_mtok, output_per_mtok = excluded.output_per_mtok,
       cache_read_per_mtok = excluded.cache_read_per_mtok, cache_write_per_mtok = excluded.cache_write_per_mtok,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by, updated_by_label = excluded.updated_by_label`,
    [model, p.inputPerMTok, p.outputPerMTok, p.cacheReadPerMTok ?? null, p.cacheWritePerMTok ?? null, by.userId, by.label],
  );
  return { from: prev.rows[0] ? pricingOf(prev.rows[0]) : null, to: p };
}

/** delete one model's price; returns what it was (null = there was none) */
export async function deletePrice(db: Db, model: string): Promise<Pricing | null> {
  const r = await db.query<Raw>(`DELETE FROM model_prices WHERE model = $1 RETURNING ${COLS}`, [model]);
  return r.rows[0] ? pricingOf(r.rows[0]) : null;
}

const samePricing = (a: Pricing, b: Pricing): boolean =>
  a.inputPerMTok === b.inputPerMTok && a.outputPerMTok === b.outputPerMTok
  && (a.cacheReadPerMTok ?? null) === (b.cacheReadPerMTok ?? null) && (a.cacheWritePerMTok ?? null) === (b.cacheWritePerMTok ?? null);

export interface ImportPreview { added: number; changed: number; unchanged: number }

/** compare a parsed file with the table: what an apply would add, change and leave (§6.5 `?dryRun=1`) */
export async function previewImport(db: Db, table: ReadonlyMap<string, Pricing>): Promise<ImportPreview & { toWrite: string[] }> {
  const have = await pricesFor(db, [...table.keys()]);
  let added = 0, changed = 0, unchanged = 0;
  const toWrite: string[] = [];
  for (const [model, p] of table) {
    const old = have.get(model);
    if (!old) { added++; toWrite.push(model); } else if (!samePricing(old, p)) { changed++; toWrite.push(model); } else unchanged++;
  }
  return { added, changed, unchanged, toWrite };
}

/** apply a parsed file: writes only the added and changed models (the listed models; others stay), in model order
 *  (the lock-order rule for concurrent imports), in batches of 1,000 rows per statement */
export async function applyImport(db: Db, table: ReadonlyMap<string, Pricing>, by: Actor): Promise<ImportPreview> {
  const pre = await previewImport(db, table);
  const models = [...pre.toWrite].sort();
  for (let i = 0; i < models.length; i += 1_000) {
    const part = models.slice(i, i + 1_000);
    const p = part.map((m) => table.get(m)!);
    await db.query(
      `INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok, updated_at, updated_by, updated_by_label)
       SELECT m, i, o, cr, cw, now(), $6, $7 FROM unnest($1::text[], $2::numeric[], $3::numeric[], $4::numeric[], $5::numeric[]) AS t(m, i, o, cr, cw)
       ON CONFLICT (model) DO UPDATE SET input_per_mtok = excluded.input_per_mtok, output_per_mtok = excluded.output_per_mtok,
         cache_read_per_mtok = excluded.cache_read_per_mtok, cache_write_per_mtok = excluded.cache_write_per_mtok,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by, updated_by_label = excluded.updated_by_label`,
      [part, p.map((x) => x.inputPerMTok), p.map((x) => x.outputPerMTok), p.map((x) => x.cacheReadPerMTok ?? null), p.map((x) => x.cacheWritePerMTok ?? null), by.userId, by.label],
    );
  }
  return { added: pre.added, changed: pre.changed, unchanged: pre.unchanged };
}
