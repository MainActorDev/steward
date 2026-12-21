/** The A2 content leg (phase-4 plan §14, stage 4.2), run by `bench/a2.ts --content <items per run>` against the same
 *  child Console after the read, ingest and live legs:
 *  - reads: 200 requests each of span content (random spans with content, every 10th the span with the most bytes), run
 *    delete preview and session delete preview, as the member; targets p95 ≤ 300 ms, 0 errors;
 *  - ingest: 200 batches of 200 items of which 40 % are content (≈ 512 KiB per body) at concurrency 4, while two
 *    isolation projects get a catastrophic rule and a crafted item every 100 ms each (H2, N2); targets: the clean
 *    project's ack p99 ≤ 500 ms and 0 of its content refused; the isolation projects' ack p99 ≤ 4 s;
 *  - retention: one run 1 day past the content retention, every batch < 60 s;
 *  - cost (N4): redaction worker ms per MiB of content (built-ins + 20 rules) on a worker in this process, and the budget
 *    headroom it implies at the per-key ceiling (20 requests/s × 1 MiB = 1,200 MiB a minute) against K12's 6–13 ms. */

import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { RedactionScheduler } from '../src/content/scheduler.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';

export interface LegStats { n: number; errors: number; p50: number; p95: number; p99: number; max: number }
export interface ContentLegResult {
  seeded: { items: number; bytes: number };
  routes: Record<string, LegStats>;
  ingest: LegStats & { refused: number; refusedCodes: Record<string, number>; bodyKiB: number };
  isolation: { projects: string[]; ack: LegStats; codes: Record<string, number> };
  retention: { ms: number; deleted: number; batches: number };
  cost: { msPerMiB: number; mibPerMinuteAtCeiling: number; msPerMinuteAtCeiling: number; budgetMs: number };
}

const pct = (xs: number[], p: number): number => { if (xs.length === 0) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
const r1 = (x: number): number => Math.round(x * 10) / 10;
const stats = (ms: number[], errors: number): LegStats => ({ n: ms.length, errors, p50: r1(pct(ms, 50)), p95: r1(pct(ms, 95)), p99: r1(pct(ms, 99)), max: r1(Math.max(0, ...ms)) });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
const hex = (n: number): string => randomBytes(n).toString('hex');
async function inParallel(n: number, total: number, work: (i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < total) await work(next++); }));
}

const RULES = Array.from({ length: 20 }, (_, g) => ({ name: `rule-${g + 1}`, pattern: `ORD-${g + 1}-[0-9]{6}`, flags: '' }));

export interface ContentLegInput {
  pool: Pool; base: string; cookie: string; projects: string[]; keys: { key: string }[];
  requests: number; concurrency: number; batches: number; log: (l: string) => void;
}

export async function runContentLeg(x: ContentLegInput): Promise<ContentLegResult> {
  const { pool, base, cookie, projects } = x;
  const get = (path: string): Promise<Response> => fetch(`${base}${path}`, { headers: { cookie } });
  const seeded = (await pool.query(`SELECT count(*)::int AS n, coalesce(sum(stored_bytes), 0)::int8 AS b FROM content`)).rows[0];

  // reads
  const spans = (await pool.query(`SELECT project_id, span_id FROM content TABLESAMPLE SYSTEM (5) GROUP BY 1, 2 LIMIT 200`)).rows as { project_id: string; span_id: string }[];
  const heaviest = (await pool.query(`SELECT project_id, span_id FROM content GROUP BY 1, 2 ORDER BY sum(stored_bytes) DESC LIMIT 1`)).rows[0] as { project_id: string; span_id: string } | undefined;
  const runs = (await pool.query(`SELECT DISTINCT project_id, run_id FROM content TABLESAMPLE SYSTEM (5) LIMIT 200`)).rows as { project_id: string; run_id: string }[];
  const sessions = (await pool.query(`SELECT DISTINCT project_id, session_id FROM content WHERE session_id IS NOT NULL LIMIT 200`)).rows as { project_id: string; session_id: string }[];
  const ROUTES: Record<string, (i: number) => string | null> = {
    'GET /api/projects/:id/spans/:spanId/content': (i) => { const s = i % 10 === 0 && heaviest ? heaviest : spans.length ? pick(spans) : null; return s ? `/api/projects/${s.project_id}/spans/${s.span_id}/content` : null; },
    'GET /api/projects/:id/runs/:runId/content/delete-preview': () => { const r = runs.length ? pick(runs) : null; return r ? `/api/projects/${r.project_id}/runs/${r.run_id}/content/delete-preview` : null; },
    'GET /api/projects/:id/sessions/:sessionId/content/delete-preview': () => { const s = sessions.length ? pick(sessions) : null; return s ? `/api/projects/${s.project_id}/sessions/${encodeURIComponent(s.session_id)}/content/delete-preview` : null; },
  };
  const routes: Record<string, LegStats> = {};
  for (const [route, path] of Object.entries(ROUTES)) {
    const ms: number[] = []; let errors = 0;
    await inParallel(x.concurrency, x.requests, async (i) => {
      const p = path(i);
      if (p === null) { errors++; return; }
      const t0 = performance.now();
      const r = await get(p);
      await r.arrayBuffer();
      ms.push(performance.now() - t0);
      if (r.status !== 200) errors++;
    });
    routes[route] = stats(ms, errors);
    x.log(`${route}: p95 ${routes[route].p95} ms, errors ${errors}`);
  }

  // isolation projects (H2, N2): a catastrophic rule each, a crafted item every 100 ms
  const iso = ['bench-iso-a', 'bench-iso-b'];
  const isoKeys: string[] = [];
  for (const p of iso) {
    await pool.query(`INSERT INTO projects (id, name, content_enabled, redaction_rules) VALUES ($1, $1, true, $2::jsonb) ON CONFLICT (id) DO UPDATE SET content_enabled = true, redaction_rules = excluded.redaction_rules`,
      [p, JSON.stringify([{ name: `evil-${p}`, pattern: '(x+)+y', flags: '' }])]);
    const g = generateKey();
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', 'ingest', 'bench')`, [g.keyId, p, secretHash(g.secret)]);
    isoKeys.push(g.key);
  }
  const isoAcks: number[] = []; let isoErrors = 0; const isoCodes: Record<string, number> = {};
  const isoPending: Promise<void>[] = [];
  let isoOn = true;
  const isoLoop = (async () => {
    for (let n = 0; isoOn; n++) {
      for (const [k, p] of iso.entries()) {
        const span = hex(8); const run = hex(8);
        const body = JSON.stringify({ events: [{ v: 1, ts: Date.now(), projectId: p, traceId: hex(16), spanId: run, runId: run, type: 'run.start', name: 'agent.run' }],
          content: [{ v: 1, type: 'content', ts: Date.now(), projectId: p, traceId: hex(16), spanId: span, runId: run, kind: 'tool.result', seq: 0, text: `${'x'.repeat(40)}!`, bytes: 41, truncated: false, redactions: 0, sanitized: 0 }] });
        const t0 = performance.now();
        isoPending.push(fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${isoKeys[k]}` }, body }).then(async (r) => {
          const j = (await r.json()) as { contentRejected?: { code: string }[] };
          isoAcks.push(performance.now() - t0);
          if (r.status !== 200) isoErrors++;
          for (const c of j.contentRejected ?? []) isoCodes[c.code] = (isoCodes[c.code] ?? 0) + 1;
        }, () => { isoErrors++; }));
      }
      await sleep(100);
    }
  })();

  // ingest: 120 events + 80 content items per batch, ≈ 512 KiB
  const p0 = projects[0]!;
  const acks: number[] = []; let errors = 0; let refused = 0; let bodyBytes = 0; const refusedCodes: Record<string, number> = {};
  await inParallel(x.concurrency, x.batches, async (b) => {
    const run = hex(8); const trace = hex(16);
    const events = Array.from({ length: 120 }, (_, i) => ({ v: 1, ts: Date.now(), projectId: p0, traceId: trace, spanId: i === 0 ? run : hex(8), runId: run, ...(i === 0 ? {} : { parentSpanId: run }),
      type: i === 0 ? 'run.start' : 'tool.start', name: i === 0 ? 'agent.run' : 'tool', ...(i === 0 ? {} : { hop: 0, tool: 'lookup', argBytes: 10 }) }));
    const content = Array.from({ length: 80 }, (_, i) => {
      const text = `order ORD-${(i % 20) + 1}-${String(100000 + i)} ${randomBytes(4_400).toString('base64')}`;
      return { v: 1, type: 'content', ts: Date.now(), projectId: p0, traceId: trace, spanId: events[1 + (i % 119)]!.spanId, runId: run, kind: 'tool.result', seq: i, text, bytes: text.length, truncated: false, redactions: 0, sanitized: 0 };
    });
    const body = JSON.stringify({ events, content });
    bodyBytes = Buffer.byteLength(body);
    const t0 = performance.now();
    const r = await fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${x.keys[b % x.keys.length]!.key}` }, body });
    const j = (await r.json()) as { rejected?: unknown[]; contentRejected?: { code: string }[] };
    for (const c of j.contentRejected ?? []) refusedCodes[c.code] = (refusedCodes[c.code] ?? 0) + 1;
    const ms = performance.now() - t0;
    acks.push(ms);
    if (r.status !== 200 || (j.rejected?.length ?? 1) !== 0) errors++;
    refused += j.contentRejected?.length ?? 80;
    if (ms < 100) await sleep(100 - ms);
  });
  isoOn = false;
  await isoLoop;
  await Promise.all(isoPending);
  const ingest = { ...stats(acks, errors), refused, refusedCodes, bodyKiB: Math.round(bodyBytes / 1024) };
  x.log(`content ingest: ack p99 ${ingest.p99} ms, errors ${errors}, refused ${refused}; isolation ack p99 ${r1(pct(isoAcks, 99))} ms`);

  // retention one day past the content retention
  const t0 = performance.now();
  const ret = await runRetention(pool, new Date(Date.now() + 86_400_000));
  const retention = { ms: Math.round(performance.now() - t0), deleted: Number((ret.details['deleted'] as Record<string, number>)['content'] ?? 0), batches: Number(ret.details['batches']) };

  // cost: worker ms per MiB (built-ins + 20 rules), one worker, 1 MiB batches of 64 KiB strings
  const sched = new RedactionScheduler({ workers: 1, deadlineMs: 30_000, budgetMs: 60_000, queueMs: 31_000, windowMs: 1 });
  let ms = 0; let mib = 0;
  try {
    for (let k = 0; k < 8; k++) {
      const strings = Array.from({ length: 16 }, (_, i) => `ORD-${(i % 20) + 1}-123456 ${randomBytes(48_000).toString('base64')}`.slice(0, 65_536));
      const r = await sched.submit('cost', RULES, strings);
      if (r.ok && k > 0) { ms += r.workerMs; mib += strings.reduce((s, t) => s + Buffer.byteLength(t), 0) / 1_048_576; } // the first warms the worker
    }
  } finally { await sched.close(); }
  const msPerMiB = r1(ms / Math.max(mib, 1e-9));
  const cost = { msPerMiB, mibPerMinuteAtCeiling: 1_200, msPerMinuteAtCeiling: Math.round(msPerMiB * 1_200), budgetMs: 15_000 };

  return {
    seeded: { items: seeded.n, bytes: Number(seeded.b) }, routes, ingest,
    isolation: { projects: iso, ack: stats(isoAcks, isoErrors), codes: isoCodes }, retention, cost,
  };
}

export function contentTargets(c: ContentLegResult, slack = 1): { name: string; target: string; value: string; met: boolean }[] {
  const lim = (ms: number): number => ms * slack;
  return [
    ...Object.entries(c.routes).map(([route, s]) => ({ name: route, target: `p95 ≤ ${lim(300)} ms, 0 errors`, value: `p95 ${s.p95} ms, ${s.errors} errors`, met: s.p95 <= lim(300) && s.errors === 0 })),
    { name: 'content ingest ack (40 % content)', target: `p99 ≤ ${lim(500)} ms, 0 errors, 0 content refused`, value: `p99 ${c.ingest.p99} ms, ${c.ingest.errors} errors, ${c.ingest.refused} refused`, met: c.ingest.p99 <= lim(500) && c.ingest.errors === 0 && c.ingest.refused === 0 },
    { name: 'isolation projects ack', target: `p99 ≤ ${lim(4_000)} ms`, value: `p99 ${c.isolation.ack.p99} ms`, met: c.isolation.ack.p99 <= lim(4_000) && c.isolation.ack.errors === 0 },
    { name: 'retention (content)', target: 'every batch < 60 s', value: `${c.retention.ms} ms for ${c.retention.batches} batches`, met: c.retention.ms < 60_000 * Math.max(1, c.retention.batches) },
  ];
}

export function contentMarkdown(c: ContentLegResult): string[] {
  return [
    `Content: ${c.seeded.items} seeded items (${Math.round(c.seeded.bytes / 1e6)} MB).`, '',
    '| content route | n | p50 ms | p95 ms | p99 ms | max ms | errors |', '|---|---|---|---|---|---|---|',
    ...Object.entries(c.routes).map(([k, s]) => `| \`${k}\` | ${s.n} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max} | ${s.errors} |`),
    `| ingest ack (${c.ingest.bodyKiB} KiB bodies, 40 % content) | ${c.ingest.n} | ${c.ingest.p50} | ${c.ingest.p95} | ${c.ingest.p99} | ${c.ingest.max} | ${c.ingest.errors} |`,
    `| isolation projects (${c.isolation.projects.join(', ')}) | ${c.isolation.ack.n} | ${c.isolation.ack.p50} | ${c.isolation.ack.p95} | ${c.isolation.ack.p99} | ${c.isolation.ack.max} | ${c.isolation.ack.errors} |`, '',
    `Isolation refusals: ${JSON.stringify(c.isolation.codes)}. Clean content refused: ${c.ingest.refused} ${JSON.stringify(c.ingest.refusedCodes)}. Retention 1 day past: ${c.retention.deleted} content rows in ${c.retention.ms} ms.`,
    `Redaction cost: ${c.cost.msPerMiB} worker ms per MiB (built-ins + 20 rules); at the per-key ceiling (${c.cost.mibPerMinuteAtCeiling} MiB/min) ≈ ${c.cost.msPerMinuteAtCeiling} ms per minute vs the ${c.cost.budgetMs} ms budget (K12 estimate: 6–13 ms per MiB).`, '',
  ];
}
