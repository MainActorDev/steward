/** Validate first, then write (design §Ingest, E3): every item is checked before any SQL. Failing items are listed by
 *  index and recorded by hash (E34); they never reach the telemetry tables. An item of an unknown type or version is
 *  kept raw, not rejected (design §Event versions). The project of every row is the key's, never the event's.
 *
 *  0.1.1 (plan phase 4, D17): before the project and schema checks every item is walked (`poison.ts`): U+0000 or an
 *  unpaired surrogate in a key or an identity field refuses that item alone (`INVALID_EVENT`); in free text it becomes
 *  U+FFFD and the item is stored (known and unknown types alike), counted in `sanitized`. An item nested too deep to
 *  serialise or walk is refused alone too, instead of failing the whole batch. */

import { createHash } from 'node:crypto';
import { CONTENT_IDENTITY, ContentSchema, type ContentItem } from '../content/schema.ts';
import { hasPoison, sanitizeText, walkItem, type WalkResult } from './poison.ts';
import { ExporterBlock, ITEM_MAX_BYTES, schemaFor, type ExporterStats, type IngestEvent } from './schema.ts';

export type RejectCode = 'PROJECT_MISMATCH' | 'INVALID_EVENT' | 'TOO_LARGE'
  // stage 4.2 (plan §8): per content item
  | 'CONTENT_OFF' | 'CONTENT_UNSUPPORTED' | 'CONTENT_DELETED' | 'REDACTION_FAILED' | 'REDACTION_BUSY' | 'REDACTION_BUDGET';

export interface Rejected { index: number; code: RejectCode; sha256: Buffer }
export interface Unknown { sha256: Buffer; type: string | null; v: number | null; json: string }
export interface Validated {
  valid: IngestEvent[]; unknown: Unknown[]; rejected: Rejected[];
  /** stored items (valid or unknown) in which at least one free-text string was changed to U+FFFD */
  sanitized: number;
}

/** SHA-256 of the item's JSON as received (re-serialised from the parsed body: same bytes for the same item) */
export const itemSha256 = (json: string): Buffer => createHash('sha256').update(json, 'utf8').digest();

/** the hash recorded for an item that cannot be serialised (nested deeper than the stack allows): one row per key */
const UNSERIALISABLE = itemSha256('"steward-console: unserialisable item"');

export function validate(events: readonly unknown[], keyProject: string): Validated {
  const out: Validated = { valid: [], unknown: [], rejected: [], sanitized: 0 };
  events.forEach((e, index) => {
    let json: string;
    try { json = JSON.stringify(e) ?? 'null'; } catch {
      out.rejected.push({ index, code: 'INVALID_EVENT', sha256: UNSERIALISABLE });
      return;
    }
    const reject = (code: RejectCode): void => { out.rejected.push({ index, code, sha256: itemSha256(json) }); };
    if (Buffer.byteLength(json, 'utf8') > ITEM_MAX_BYTES) return reject('TOO_LARGE');
    if (typeof e !== 'object' || e === null || Array.isArray(e) || typeof (e as { type?: unknown }).type !== 'string') return reject('INVALID_EVENT');
    let w: WalkResult;
    try { w = walkItem(e); } catch { return reject('INVALID_EVENT'); }
    if (w.verdict === 'refused') return reject('INVALID_EVENT');
    const item = w.item as { type: string; v?: unknown; projectId?: unknown };
    if (item.projectId !== keyProject) return reject('PROJECT_MISMATCH');
    // stage 4.2 (D11, M5): content belongs in the body's `content` array; inside `events` it is refused, never kept raw
    if (item.type === 'content') return reject('CONTENT_UNSUPPORTED');
    const schema = schemaFor(item.type, item.v);
    if (!schema) {
      const raw = w.verdict === 'sanitized' ? JSON.stringify(item) : json;
      out.unknown.push({ sha256: itemSha256(json), type: sanitizeText(item.type.slice(0, 128)), v: Number.isInteger(item.v) && Math.abs(item.v as number) < 2 ** 31 ? (item.v as number) : null, json: raw });
      if (w.verdict === 'sanitized') out.sanitized++;
      return;
    }
    const r = schema.safeParse(item);
    if (!r.success) return reject('INVALID_EVENT');
    out.valid.push(r.data as IngestEvent);
    if (w.verdict === 'sanitized') out.sanitized++;
  });
  return out;
}

// ------------------------------------------------------------------------------------- the content array (stage 4.2)

export interface ValidContent { index: number; sha256: Buffer; item: ContentItem }
export interface ValidatedContent { valid: ValidContent[]; rejected: Rejected[]; sanitized: number }

const CONTENT_IDENTITY_SET = new Set(CONTENT_IDENTITY);

/** K10: the body's `content` array, item by item, before any SQL: the 64 KiB item check first; something that is not a
 *  content item → INVALID_EVENT; another `v` → CONTENT_UNSUPPORTED (D11, never stored raw); a poisoned identity field or
 *  key → INVALID_EVENT; poisoned free text (`text`, `toolCalls[].arguments`, …) → U+FFFD, counted; the key's project
 *  only (PROJECT_MISMATCH). Indexes are into `content`. */
export function validateContent(items: readonly unknown[], keyProject: string): ValidatedContent {
  const out: ValidatedContent = { valid: [], rejected: [], sanitized: 0 };
  items.forEach((e, index) => {
    let json: string;
    try { json = JSON.stringify(e) ?? 'null'; } catch {
      out.rejected.push({ index, code: 'INVALID_EVENT', sha256: UNSERIALISABLE });
      return;
    }
    const reject = (code: RejectCode): void => { out.rejected.push({ index, code, sha256: itemSha256(json) }); };
    if (Buffer.byteLength(json, 'utf8') > ITEM_MAX_BYTES) return reject('TOO_LARGE');
    if (typeof e !== 'object' || e === null || Array.isArray(e) || (e as { type?: unknown }).type !== 'content') return reject('INVALID_EVENT');
    if ((e as { v?: unknown }).v !== 1) return reject('CONTENT_UNSUPPORTED');
    let w: WalkResult;
    try { w = walkItem(e, CONTENT_IDENTITY_SET); } catch { return reject('INVALID_EVENT'); }
    if (w.verdict === 'refused') return reject('INVALID_EVENT');
    const item = w.item as { projectId?: unknown };
    if (item.projectId !== keyProject) return reject('PROJECT_MISMATCH');
    const r = ContentSchema.safeParse(item);
    if (!r.success) return reject('INVALID_EVENT');
    out.valid.push({ index, sha256: itemSha256(json), item: r.data as ContentItem });
    if (w.verdict === 'sanitized') out.sanitized++;
  });
  return out;
}

/** E6 + D17: the exporter block, or null when it is missing, malformed, or holds U+0000 or an unpaired surrogate in
 *  any key or value (ignored like any malformed block: the events are still stored) */
export function parseExporterBlock(raw: unknown): ExporterStats | null {
  const r = ExporterBlock.safeParse(raw);
  if (!r.success) return null;
  try { if (hasPoison(raw)) return null; } catch { return null; }
  return r.data;
}
