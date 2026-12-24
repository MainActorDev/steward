/** The keys table's "Ingest health" cell (sketch admin.js:34-35 on the server's KeyHealth, plan P23 / §10.7 row 31):
 *  revoked → "—"; dropped events and a flagged clock skew (|skew| > 5 min seen in the last 24 h, either sign) → one
 *  warning pill; otherwise "ok · N rejected · SDK x", plus "skew last seen <date>" (muted) for an old skew. */
import type { KeyRow, SystemResponse } from './api/types';
import { num } from './format';

export type HealthCell = { kind: 'none' } | { kind: 'warn'; text: string } | { kind: 'ok'; text: string };

export function healthCell(k: Pick<KeyRow, 'revokedAt' | 'health'>): HealthCell {
  if (k.revokedAt) return { kind: 'none' };
  const h = k.health;
  const warn: string[] = [];
  if (h.dropped) warn.push(`${num(h.dropped)} dropped`);
  if (h.skewFlagged && h.skewMs !== null) warn.push(`clock ${Math.round(Math.abs(h.skewMs) / 60_000)} min off`);
  // 4.3 (sketch content.js:353): content items this key sent that were refused in the last 24 h
  const refused = Object.values(h.contentRefused24h ?? {}).reduce((a, n) => a + n, 0);
  if (refused) warn.push(`${num(refused)} content items refused`);
  if (warn.length) return { kind: 'warn', text: warn.join(' · ') };
  const parts = ['ok', `${num(h.rejected)} rejected`];
  if (h.sdkVersion) parts.push(`SDK ${h.sdkVersion}`);
  if (!h.skewFlagged && h.skewMs !== null && Math.abs(h.skewMs) > 300_000 && h.skewSeenAt) parts.push(`skew last seen ${h.skewSeenAt.slice(0, 10)}`);
  return { kind: 'ok', text: parts.join(' · ') };
}

/** `created_by_label` without its email (`Ana Lima <ana@…>` → `Ana Lima`), as the sketch draws it (admin.js:36) */
export function nameOnly(label: string): string { return label.replace(/ <.*>$/, ''); }

/** stage 9.3: the System keys list also carries `serve` keys (ingest-health fields null, own `lastCheckedAt`); the
 *  released ingest-health table takes ingest and evals rows only until stage 9.4 draws serve rows (S2/S6) */
export type IngestKeyRow = Extract<SystemResponse['keys'][number], { scope: 'ingest' | 'evals' }>;
export const isIngestKey = (k: SystemResponse['keys'][number]): k is IngestKeyRow => k.scope !== 'serve';
