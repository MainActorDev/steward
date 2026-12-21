/** REVIEW MODEL ONLY (scratch copy, not the repo): a stand-in for the plan's `src/console/redact.ts` (K4), written in
 *  erasable TypeScript and importing a sibling `.ts` module, so the worker-loading paths can be tested. */
import type { StewardEvent } from '../telemetry/events.ts';
import { TELEMETRY_SCHEMA_VERSION } from '../telemetry/events.ts';

export type RedactClass = 'api_key' | 'card';
export interface Redacted { text: string; redactions: number }
export const SCHEMA_SEEN: number = TELEMETRY_SCHEMA_VERSION;
export type _Unused = StewardEvent;

const API_KEY = /(?<![A-Za-z0-9_-])sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g;

export function redactBuiltins(text: string): Redacted {
  let n = 0;
  const out = text.replace(API_KEY, () => { n++; return '[REDACTED:api_key]'; });
  return { text: out, redactions: n };
}
