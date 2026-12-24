/** Stage 9.4, S5 (screen contract §21.6; sketch reach.js:228-290): the model price form's checks, the import preview's
 *  changed cells, and the import's error alerts. Prices are USD per 1M tokens, 0..1,000,000 (the SDK's
 *  `PRICE_PER_MTOK_MAX`; the server checks again). */
import { ApiProblem } from '@/api/client';
import type { ImportPreview, Pricing } from '@/api/types';
import { num, usd } from '@/format';

export const PRICE_MAX = 1_000_000;
/** the web checks the size before uploading (contract §21.6: "over 32 MB") */
export const IMPORT_MAX_BYTES = 32 * 1024 * 1024;

export const NOTE = 'Prices are per 1M tokens, for every project on this Console. Changes apply to new spans only; stored costs keep the price they were given.';
export const UNPRICED_NOTE = 'OpenTelemetry model calls with no price, from every project. Their cost stays unknown.';
export const UNPRICED_EMPTY = 'Every OpenTelemetry model call in the last 30 days had a price.';

/** one price field: the number, or the drawn message ("Must be 0 or more.", "Not a finite number."); an optional field
 *  may be empty (null) */
export function checkPrice(raw: string, optional: boolean): { value: number | null; error: string | null } {
  const t = raw.trim();
  if (t === '') return optional ? { value: null, error: null } : { value: null, error: 'Not a finite number.' };
  const v = Number(t);
  if (!Number.isFinite(v)) return { value: null, error: 'Not a finite number.' };
  if (v < 0) return { value: null, error: 'Must be 0 or more.' };
  if (v > PRICE_MAX) return { value: null, error: 'Must be 1,000,000 or less.' };
  return { value: v, error: null };
}

/** the "Updated by" cell: the name, "Import ({name})" for a row a LiteLLM import last wrote (sketch reach.js:46) */
export const updatedByText = (label: string, via: 'manual' | 'import', nameOf: (l: string) => string): string => (via === 'import' ? `Import (${nameOf(label)})` : nameOf(label));

/** the form's text for a stored price (empty for an unset cache price) */
export const priceText = (v: number | null | undefined): string => (v === null || v === undefined ? '' : String(v));

/** a preview cell: "$3.00 → $2.50" on a changed field, the new price otherwise */
export function changeCell(from: Pricing, to: Pricing, k: 'inputPerMTok' | 'outputPerMTok'): string {
  return from[k] === to[k] ? usd(to[k])! : `${usd(from[k])} → ${usd(to[k])}`;
}

/** "6.6 MB" (decimal megabytes, one decimal, as drawn) */
export const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;

export interface ImportAlert { title: string; body: string }
export const TOO_BIG: ImportAlert = { title: 'The file is over 32 MB.', body: 'The limit is 32 MB (413 BODY_TOO_LARGE). Remove models you do not use and try again.' };
export const NETWORK: ImportAlert = { title: 'The upload did not reach the Console.', body: 'Check the connection and try again. Nothing was changed.' };

/** the danger alert for a failed check or apply (contract §21.6 "Error alerts"); null = not one of the drawn cases */
export function importAlert(e: unknown): ImportAlert | null {
  if (!(e instanceof ApiProblem)) return NETWORK; // fetch threw: the request did not reach the Console
  if (e.code === 'IMPORT_INVALID') return { title: 'This is not a LiteLLM price file.', body: 'Expected a JSON object of models with input_cost_per_token fields (400 IMPORT_INVALID). Download model_prices_and_context_window.json from the LiteLLM repository.' };
  if (e.status === 413) return TOO_BIG;
  // the model count is not served (§21.11 gap 10): the contract's fallback wording
  if (e.code === 'IMPORT_TOO_MANY') return { title: 'Too many models (max 30,000).', body: 'The file lists more than 30,000 models (400 IMPORT_TOO_MANY). Remove models you do not use and try again.' };
  if (e.code === 'IMPORT_BUSY') return { title: 'Another price import is running.', body: 'Try again in a few seconds. Nothing was changed.' };
  if (e.code === 'IMPORT_FAILED') return { title: 'The file could not be read in time.', body: 'Try again. Nothing was changed.' };
  return null;
}

/** a preview with nothing to write: every model skipped */
export function zeroAlert(p: ImportPreview): ImportAlert | null {
  return p.added === 0 && p.changed === 0 && p.skipped > 0
    ? { title: `The file has 0 usable prices (${num(p.skipped)} skipped).`, body: 'Every model was skipped: names over 200 characters, prices that are not numbers ≥ 0, or reserved names. Nothing was changed.' }
    : null;
}
