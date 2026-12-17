/** Validate first, then write (design §Ingest, E3): every item is checked before any SQL. Failing items are listed by
 *  index and recorded by hash (E34); they never reach the telemetry tables. An item of an unknown type or version is
 *  kept raw, not rejected (design §Event versions). The project of every row is the key's, never the event's. */

import { createHash } from 'node:crypto';
import { ITEM_MAX_BYTES, schemaFor, type IngestEvent } from './schema.ts';

export type RejectCode = 'PROJECT_MISMATCH' | 'INVALID_EVENT' | 'TOO_LARGE';

export interface Rejected { index: number; code: RejectCode; sha256: Buffer }
export interface Unknown { sha256: Buffer; type: string | null; v: number | null; json: string }
export interface Validated { valid: IngestEvent[]; unknown: Unknown[]; rejected: Rejected[] }

/** SHA-256 of the item's JSON as received (re-serialised from the parsed body: same bytes for the same item) */
export const itemSha256 = (json: string): Buffer => createHash('sha256').update(json, 'utf8').digest();

export function validate(events: readonly unknown[], keyProject: string): Validated {
  const out: Validated = { valid: [], unknown: [], rejected: [] };
  events.forEach((e, index) => {
    const json = JSON.stringify(e) ?? 'null';
    const reject = (code: RejectCode): void => { out.rejected.push({ index, code, sha256: itemSha256(json) }); };
    if (Buffer.byteLength(json, 'utf8') > ITEM_MAX_BYTES) return reject('TOO_LARGE');
    if (typeof e !== 'object' || e === null || Array.isArray(e) || typeof (e as { type?: unknown }).type !== 'string') return reject('INVALID_EVENT');
    const item = e as { type: string; v?: unknown; projectId?: unknown };
    if (item.projectId !== keyProject) return reject('PROJECT_MISMATCH');
    const schema = schemaFor(item.type, item.v);
    if (!schema) {
      out.unknown.push({ sha256: itemSha256(json), type: item.type.slice(0, 128), v: Number.isInteger(item.v) && Math.abs(item.v as number) < 2 ** 31 ? (item.v as number) : null, json });
      return;
    }
    const r = schema.safeParse(e);
    if (!r.success) return reject('INVALID_EVENT');
    out.valid.push(r.data as IngestEvent);
  });
  return out;
}
