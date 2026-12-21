/** Poison check (plan phase 4, D17, stage 4.0b): PostgreSQL refuses U+0000 in `text` (22021) and `\u0000` or an
 *  unpaired surrogate in `jsonb` (22P05, 22P02). One such string anywhere in a batch used to fail the whole batch with
 *  503 on every retry, and the exporter retries forever, so every event behind it stalled. Every item is therefore
 *  walked before any SQL — every key and every string value, at any depth:
 *  - a hit in a KEY, or in an IDENTITY field (below), refuses that item alone (`INVALID_EVENT`): those values are
 *    matched exactly (session ids, agent ids, model names in usage, tool names in span labels), so rewriting them
 *    could merge distinct values;
 *  - a hit in any other string value (free text: `decisions[].*`, `stopReason`, extra attribute values, an unknown
 *    type's values) is sanitised: each U+0000 and each unpaired surrogate becomes U+FFFD, and the event is stored with
 *    its usage and cost (counted in the ingest metrics as `sanitized`).
 *  The walk is a pure function over parsed JSON; nothing here touches the database. */

/** D17's identity fields (top-level names of an event; anything under `agent` or `served` counts too). A test ties
 *  this list to the write path's matched columns (`test/ingest-poison-identity.test.ts`). */
export const IDENTITY_FIELDS: readonly string[] = [
  'type', 'v',
  'traceId', 'spanId', 'parentSpanId', 'runId', 'projectId',
  'sessionId', 'agent', 'served',
  'name', 'tool', 'invocationId', 'workflowId', 'requestedModel', 'status', 'errorCode',
];
const IDENTITY = new Set(IDENTITY_FIELDS);

/** U+0000 or any surrogate code unit: the cheap pre-check (most strings hold neither) */
const SUSPECT = /[\u0000\uD800-\uDFFF]/;
/** U+0000, a high surrogate not followed by a low one, or a low surrogate not preceded by a high one */
const POISON = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const POISON_ALL = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** true when the string holds U+0000 or an unpaired surrogate (a paired surrogate, e.g. an emoji, is fine) */
export const isPoisoned = (s: string): boolean => SUSPECT.test(s) && POISON.test(s);

/** each U+0000 and each unpaired surrogate replaced with U+FFFD */
export const sanitizeText = (s: string): string => (isPoisoned(s) ? s.replace(POISON_ALL, '\uFFFD') : s);

export type WalkResult =
  | { verdict: 'clean'; item: unknown }
  | { verdict: 'sanitized'; item: unknown; strings: number }
  | { verdict: 'refused' };

class Refused { }
const REFUSED = new Refused();

/** returns `v` itself when nothing in it changed (copy on write), throws REFUSED on a poisoned key or identity value */
function walk(v: unknown, identity: boolean, count: { n: number }): unknown {
  if (typeof v === 'string') {
    if (!isPoisoned(v)) return v;
    if (identity) throw REFUSED;
    count.n++;
    return v.replace(POISON_ALL, '\uFFFD');
  }
  if (Array.isArray(v)) {
    let out: unknown[] | null = null;
    for (let i = 0; i < v.length; i++) {
      const x = walk(v[i], identity, count);
      if (x !== v[i]) { out ??= v.slice(); out[i] = x; }
    }
    return out ?? v;
  }
  if (v !== null && typeof v === 'object') {
    let out: Record<string, unknown> | null = null;
    for (const k of Object.keys(v)) {
      if (isPoisoned(k)) throw REFUSED;
      const was = (v as Record<string, unknown>)[k];
      const x = walk(was, identity, count);
      if (x !== was) { out ??= { ...(v as Record<string, unknown>) }; out[k] = x; }
    }
    return out ?? v;
  }
  return v;
}

/** The walk over one parsed item (an event object): `refused` when a key anywhere or an identity field's value holds
 *  U+0000 or an unpaired surrogate; else `sanitized` with a copy whose free-text strings are cleaned (and how many
 *  strings changed), or `clean` with the item itself. */
export function walkItem(item: unknown, identity: ReadonlySet<string> = IDENTITY): WalkResult {
  const count = { n: 0 };
  try {
    let out: unknown;
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      let copy: Record<string, unknown> | null = null;
      for (const k of Object.keys(item)) {
        if (isPoisoned(k)) throw REFUSED;
        const was = (item as Record<string, unknown>)[k];
        const x = walk(was, identity.has(k), count);
        if (x !== was) { copy ??= { ...(item as Record<string, unknown>) }; copy[k] = x; }
      }
      out = copy ?? item;
    } else {
      out = walk(item, false, count);
    }
    return count.n > 0 ? { verdict: 'sanitized', item: out, strings: count.n } : { verdict: 'clean', item: out };
  } catch (err) {
    if (err === REFUSED) return { verdict: 'refused' };
    throw err;
  }
}

/** true when any key or string value at any depth holds U+0000 or an unpaired surrogate (the exporter block) */
export function hasPoison(v: unknown): boolean {
  if (typeof v === 'string') return isPoisoned(v);
  if (Array.isArray(v)) return v.some(hasPoison);
  if (v !== null && typeof v === 'object') return Object.entries(v).some(([k, x]) => isPoisoned(k) || hasPoison(x));
  return false;
}
