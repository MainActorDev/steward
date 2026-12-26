/** steward serve, review H2: a stored answer is never cut, and every copy of it agrees. The run store redacted through
 *  content capture's 72 KiB window, which cut any answer over 73,728 code units to 69,632 without a word (probe p9).
 *  Stored texts are now redacted whole: the stored answer, the `wait` answer, `GET`, the stored deltas (joined) and the
 *  session's assistant message carry the same text, with every planted key replaced, wherever it sits. */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp } from './helpers/serve-app.ts';
import { REDACT_MARGIN, REDACT_WINDOW } from '../src/console/redact.ts';

afterEach(closeServeApps);

const KEY = (i: number): string => `sk-${String(i).padStart(6, '0')}${'Q'.repeat(34)}`; // 43 chars, api_key class
const MARK = '[REDACTED:api_key]';

/** a text of `n` code units with a key straddling every window edge (W and W − M multiples) and some delta edges */
function planted(n: number, deltaSize: number): { raw: string; want: string; keys: number } {
  const edges = new Set<number>();
  for (let w = REDACT_WINDOW - REDACT_MARGIN; w < n; w += REDACT_WINDOW - REDACT_MARGIN) edges.add(w);
  for (let w = REDACT_WINDOW; w < n; w += REDACT_WINDOW) edges.add(w);
  for (let w = deltaSize; w < n; w += deltaSize * 7) edges.add(w);
  const sorted = [...edges].filter((e) => e > 30 && e + 30 < n).sort((a, b) => a - b);
  let raw = '';
  let want = '';
  let i = 0;
  for (const e of sorted) {
    const start = e - 20; // the key runs across the edge
    if (start <= raw.length + 1) continue;
    // spaces on both sides of every key (the api_key class needs a word boundary before it and stops at one after)
    const fill = ' ' + 'x'.repeat(start - raw.length - 2) + ' ';
    raw += fill + KEY(i); want += fill + MARK; i += 1;
  }
  const tail = ' ' + 'y'.repeat(Math.max(0, n - raw.length - 1));
  raw += tail; want += tail;
  return { raw: raw.slice(0, Math.max(n, raw.length)), want, keys: i };
}

const chunks = (s: string, size: number): string[] => { const out: string[] = []; for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size)); return out; };

describe('review H2: stored answers are redacted whole, never cut', () => {
  for (const n of [REDACT_WINDOW + 1, 1_000_000]) {
    it(`a ${n}-unit answer with keys straddling every window edge: answer, wait, GET, stored deltas and the session message agree`, async () => {
      const deltaSize = 3_000;
      const { raw, want, keys } = planted(n, deltaSize);
      expect(raw.length).toBeGreaterThanOrEqual(n);
      expect(keys).toBeGreaterThan(0);
      const app = await serveApp([{ kind: 'text', deltas: chunks(raw, deltaSize) }]);
      const w = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'long please', mode: 'wait' });
      expect(w.status).toBe(200);
      const run = w.json['run'] as { id: string; sessionId: string; answer: string; redactions: number };
      expect(run.answer.length).toBe(want.length);
      expect(run.answer === want).toBe(true);
      expect(run.redactions).toBeGreaterThanOrEqual(keys);
      const got = (await app.call('GET', `/v1/runs/${run.id}`)).json['run'] as { answer: string };
      expect(got.answer === want).toBe(true);
      const stored = await app.store.getRun(run.id);
      expect(stored?.answer === want).toBe(true);
      // the stored deltas, joined
      const rows = await app.store.readEvents(run.id, 0, 100_000);
      const joined = rows.filter((r) => r.type === 'text.delta').map((r) => (r.data as { delta: string }).delta).join('');
      expect(joined.length).toBe(want.length);
      expect(joined === want).toBe(true);
      // the session's assistant message
      const msgs = await app.sessions.sessionMessages(run.sessionId);
      expect(msgs.at(-1)?.role).toBe('assistant');
      expect(msgs.at(-1)?.content === want).toBe(true);
      expect(JSON.stringify(rows)).not.toContain('Q'.repeat(34));
    });
  }
});
