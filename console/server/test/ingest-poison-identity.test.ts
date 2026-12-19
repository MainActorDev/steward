/** Stage 4.0b (plan phase 4 §10b.2-2a, D17): the identity list in `ingest/poison.ts` is tied to the write path. The
 *  test drives the real `writeBatch` with a recording client: for every string field an event can carry, a variant
 *  holds only that field (marked) and every other string field removed, so a field read through a fallback
 *  (`served.model ?? requestedModel`, `served.provider ?? served.kind`) shows up too. Every field whose marker reaches a
 *  matched column of `spans` or `usage` (any parameter that is not the `attrs` jsonb) must be an identity field; the
 *  list may hold only those plus the five named below, each matched exactly outside a column of its own. So a new
 *  matched column cannot be added without its field being refused when poisoned. */

import { describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { IDENTITY_FIELDS } from '../src/ingest/poison.ts';
import type { IngestEvent } from '../src/ingest/schema.ts';
import { writeBatch } from '../src/ingest/write.ts';

/** identity fields that have no column of their own, and why each is matched exactly */
const MATCHED_OUTSIDE_COLUMNS: Record<string, string> = {
  projectId: 'compared with the key\'s project (PROJECT_MISMATCH)',
  v: 'selects the schema together with `type`',
  tool: 'the tool span\'s label (`read/sql.ts` spanLabel, `attrs->>\'tool\'`)',
  invocationId: 'the tool call id the span detail shows and phase 4 content joins on',
  workflowId: 'names the workflow a run belongs to',
};

/** every string leaf an event can carry today: the envelope, every known type's fields, and free text */
const RICH: Record<string, unknown> = {
  v: 1, ts: 1_800_000_000_000, projectId: 'pa', traceId: 't', spanId: 's', parentSpanId: 'ps', runId: 'r', sessionId: 'se',
  agent: { id: 'ai', version: 'av' }, type: 'model.end', name: 'n', status: 'ok', errorCode: 'E', ms: 1, hop: 0, hops: 1,
  requestedModel: 'rm', served: { model: 'sm', kind: 'sk', modelId: 'smi', provider: 'sp' },
  usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 }, cost: { usd: 0.5, priced: true },
  tool: 'tl', invocationId: 'ii', argBytes: 1, resultBytes: 1, workflowId: 'wf',
  stopReason: 'sr', decisions: [{ hook: 'h', action: 'allow', reason: 'why' }], extraField: 'x',
};

/** paths of the string leaves ("served.model", "decisions.0.reason") */
function stringPaths(o: unknown, at: string[] = []): string[][] {
  if (typeof o === 'string') return [at];
  if (Array.isArray(o)) return o.flatMap((x, i) => stringPaths(x, [...at, String(i)]));
  if (o !== null && typeof o === 'object') return Object.entries(o).flatMap(([k, x]) => stringPaths(x, [...at, k]));
  return [];
}

/** a deep copy of RICH holding only the string at `keep` (set to `value`); every other string leaf removed */
function only(keep: string[], value: string): Record<string, unknown> {
  const strip = (o: unknown, at: string[]): unknown => {
    if (typeof o === 'string') return at.join('.') === keep.join('.') ? value : undefined;
    if (Array.isArray(o)) return o.map((x, i) => strip(x, [...at, String(i)]));
    if (o !== null && typeof o === 'object') {
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, strip(x, [...at, k])]).filter(([, x]) => x !== undefined));
    }
    return o;
  };
  const e = strip(RICH, []) as Record<string, unknown>;
  e['type'] ??= 'model.end'; // the write path needs a type; a marked type keeps its `.end` suffix
  return e;
}

interface Recorded { sql: string; params: unknown[] }
function recordingClient(): { client: PoolClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const client = { query: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return { rows: [], rowCount: 0 }; } };
  return { client: client as unknown as PoolClient, calls };
}

/** the values of every parameter that feeds a matched column of spans or usage (all but the jsonb `attrs`) */
function columnValues(calls: Recorded[]): string[] {
  const out: string[] = [];
  for (const c of calls) {
    if (!/INSERT INTO (spans|usage)\b/.test(c.sql)) continue;
    const casts = new Map([...c.sql.matchAll(/\$(\d+)::(\w+)/g)].map((m) => [Number(m[1]), m[2]!]));
    c.params.forEach((p, i) => {
      if (casts.get(i + 1) === 'jsonb') return;
      for (const x of Array.isArray(p) ? p : [p]) if (typeof x === 'string') out.push(x);
    });
  }
  return out;
}

describe('the identity list is tied to the write path (2a)', () => {
  it('every field that reaches a matched column is an identity field, and the list holds nothing else but the five named', async () => {
    const inColumns = new Set<string>();
    const paths = stringPaths(RICH);
    expect(paths.length).toBeGreaterThan(20);
    for (const path of paths) {
      const marker = `MARK${path.join('_')}MARK`;
      const ev = only(path, path.join('.') === 'type' ? `${marker}.end` : marker);
      const { client, calls } = recordingClient();
      await writeBatch(client, { id: 'k', projectId: 'pa' }, { valid: [ev as IngestEvent], unknown: [], rejected: [], exporter: null, now: new Date(1_800_000_000_000) });
      if (columnValues(calls).some((v) => v.includes(marker))) inColumns.add(path[0]!);
    }
    // sanity: the probe sees the columns it must see
    for (const f of ['spanId', 'traceId', 'runId', 'sessionId', 'agent', 'name', 'status', 'errorCode', 'served', 'requestedModel', 'type']) expect(inColumns, f).toContain(f);
    const notIdentity = [...inColumns].filter((f) => !IDENTITY_FIELDS.includes(f));
    expect(notIdentity, 'fields stored in a matched column but missing from IDENTITY_FIELDS').toEqual([]);
    const extra = IDENTITY_FIELDS.filter((f) => !inColumns.has(f)).sort();
    expect(extra, 'identity fields without a matched column must be named (with the reason) in MATCHED_OUTSIDE_COLUMNS').toEqual(Object.keys(MATCHED_OUTSIDE_COLUMNS).sort());
  });

  it('free-text fields never reach a matched column', async () => {
    for (const path of [['stopReason'], ['decisions', '0', 'reason'], ['extraField']]) {
      const marker = `MARK${path.join('_')}MARK`;
      const { client, calls } = recordingClient();
      await writeBatch(client, { id: 'k', projectId: 'pa' }, { valid: [only(path, marker) as IngestEvent], unknown: [], rejected: [], exporter: null, now: new Date() });
      expect(columnValues(calls).some((v) => v.includes(marker)), path.join('.')).toBe(false);
      expect(calls.some((c) => JSON.stringify(c.params).includes(marker)), `${path.join('.')} is stored in attrs`).toBe(true);
    }
  });
});
