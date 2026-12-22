/** `/v1/approvals` (phase-6 plan §6.3, D4–D6, D9–D11, D19), registered INSIDE the `/v1` scope so key auth, the
 *  per-key bucket (shared with ingest) and the media-type hook run first (p5). The project is always the key's, never
 *  the body's; another project's id and a malformed id both answer 404 (V9: a non-uuid never reaches SQL, where it
 *  would be a 22P02 → 500 with the value in the PostgreSQL log).
 *  - `POST /v1/approvals`: validate (field names only in errors), refuse U+0000 / lone surrogates in matched fields,
 *    sanitise the args text; a resend of the same call answers the existing row without redacting again (D5), a
 *    different call on the same span → 409 `APPROVAL_CONFLICT`; otherwise the args go through the Console's redaction
 *    scheduler (built-ins + the project's rules, OQ1 (a): whatever the content switch) and are stored only after it
 *    answered; a refusal → 503 with the scheduler's code (the SDK retries until expiry, D9); args over 64 KiB → 413.
 *  - `GET /v1/approvals/:id?wait=0..25`: the row's state (D10 `expired`), `decision` once a person decided; writes
 *    `last_polled_at` (≤ once per 10 s). Chunk B parks it in the waiter registry; until then it answers at once.
 *  - `DELETE /v1/approvals/:id[?reason=too_late]`: cancel (D11) or the too-late report (D19); `reason` is an enum —
 *    any other value, empty included, → 400 `APPROVAL_INVALID` and nothing changes (W3). */

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { HttpProblem } from '../http/problem.ts';
import { isPoisoned, sanitizeText } from '../ingest/poison.ts';
import type { RedactionScheduler } from '../content/scheduler.ts';
import { recut } from '../content/redact.ts';
import { contentSettings, recordBusy } from '../content/write.ts';
import {
  APPROVAL_ARGS_MAX_BYTES, argsSha256, cancelApproval, createApproval, findBySpan, readApproval, reportTooLate, sameCall, v1Answer,
} from './store.ts';

export const APPROVAL_POLL_MAX_WAIT_S = 25;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));

const CreateBody = z.object({
  spanId: hex(16),
  runId: hex(16),
  traceId: hex(32),
  sessionId: z.string().min(1).max(256).optional(),
  tool: z.string().min(1).max(256),
  args: z.string(),
  argsRedactions: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  argsTruncated: z.boolean(),
  expiresInMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

/** a 400 naming the fields only (never a value: the args are content) */
function invalid(fields: readonly string[]): HttpProblem {
  return new HttpProblem(400, 'APPROVAL_INVALID', `invalid field(s): ${[...new Set(fields)].join(', ')}`);
}

function parseBody(body: unknown): z.output<typeof CreateBody> {
  const r = CreateBody.safeParse(body ?? {});
  if (!r.success) throw invalid(r.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'body')));
  return r.data;
}

const notFound = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such approval');

/** V9: a malformed id is a 404 like another project's id, before any SQL */
function approvalId(params: unknown): string {
  const id = (params as { id?: unknown }).id;
  if (typeof id !== 'string' || !UUID.test(id)) throw notFound();
  return id.toLowerCase();
}

export interface ApprovalsV1Deps {
  pool: Pool;
  scheduler: RedactionScheduler;
  now: () => Date;
  /** a row changed (created, cancelled, expired on read, reported too late): chunk C publishes the SSE event */
  onChange?: (projectId: string) => void;
}

export function approvalsV1Routes(v1: FastifyInstance, deps: ApprovalsV1Deps): void {
  const changed = (projectId: string): void => { deps.onChange?.(projectId); };

  v1.post('/approvals', async (req, reply) => {
    const projectId = req.ingestKey!.projectId;
    const b = parseBody(req.body);
    // matched fields are refused, free text sanitised (Console pitfall "poison items"; V8)
    const poisoned = (['sessionId', 'tool'] as const).filter((k) => b[k] !== undefined && isPoisoned(b[k]!));
    if (poisoned.length > 0) throw invalid(poisoned);
    const sdkArgs = sanitizeText(b.args);
    if (Buffer.byteLength(sdkArgs, 'utf8') > APPROVAL_ARGS_MAX_BYTES) throw new HttpProblem(413, 'APPROVAL_INVALID', `args: larger than ${APPROVAL_ARGS_MAX_BYTES} bytes`);
    const call = { tool: b.tool, runId: b.runId, argsSha256: argsSha256(sdkArgs) };

    // D5: a resend (lost answer) finds its row without spending redaction time again
    const existing = await findBySpan(deps.pool, projectId, b.spanId);
    if (existing) {
      if (!sameCall(existing, call)) throw new HttpProblem(409, 'APPROVAL_CONFLICT', 'this tool span already has an approval for a different call');
      return reply.code(200).send(answer(existing));
    }

    // D9: the Console's pass (built-ins + project rules) before anything is stored; a refusal stores nothing
    const { rules } = await contentSettings(deps.pool, projectId);
    const r = await deps.scheduler.submit(projectId, rules, [sdkArgs]);
    if (!r.ok) {
      if (r.code === 'REDACTION_FAILED') {
        await deps.pool.query(`UPDATE projects SET redaction_failed_at = $2, redaction_failed_rule = $3 WHERE id = $1`, [projectId, deps.now(), r.rule]);
      } else if (r.code === 'REDACTION_BUSY') {
        await recordBusy(deps.pool, r.blame ?? [null], deps.now());
      }
      req.log.warn({ projectId, code: r.code }, 'approval args not redacted; create refused');
      throw new HttpProblem(503, r.code, 'the approval args could not be redacted now; retry', { 'retry-after': '2' });
    }
    const cut = recut(r.strings[0]!, [], APPROVAL_ARGS_MAX_BYTES);
    const out = await createApproval(deps.pool, {
      projectId, spanId: b.spanId, runId: b.runId, traceId: b.traceId, sessionId: b.sessionId ?? null, tool: b.tool,
      args: cut.text, argsSha256: call.argsSha256, argsRedactions: b.argsRedactions + r.redactions[0]!, argsTruncated: b.argsTruncated || cut.cut,
      expiresInMs: b.expiresInMs,
    });
    // a concurrent create of a different call on the same span won the insert
    if (!out.created && !sameCall(out.row, call)) throw new HttpProblem(409, 'APPROVAL_CONFLICT', 'this tool span already has an approval for a different call');
    if (out.created) changed(projectId);
    return reply.code(out.created ? 201 : 200).send(answer(out.row));
  });

  v1.get('/approvals/:id', async (req) => {
    const projectId = req.ingestKey!.projectId;
    const id = approvalId(req.params);
    const q = req.query as Record<string, unknown>;
    if (q['wait'] !== undefined) {
      const w = q['wait'];
      if (typeof w !== 'string' || !/^\d{1,2}$/.test(w) || Number(w) > APPROVAL_POLL_MAX_WAIT_S) throw invalid(['wait']);
    }
    const r = await readApproval(deps.pool, projectId, id, { touch: true });
    if (!r) throw notFound();
    if (r.changed) changed(projectId);
    return v1Answer(r.row);
  });

  v1.delete('/approvals/:id', async (req) => {
    const projectId = req.ingestKey!.projectId;
    const id = approvalId(req.params);
    const q = req.query as Record<string, unknown>;
    // W3: an enum; an unknown value never falls through to the cancel branch
    const tooLate = Object.hasOwn(q, 'reason');
    if (tooLate && q['reason'] !== 'too_late') throw invalid(['reason']);
    const r = tooLate ? await reportTooLate(deps.pool, projectId, id) : await cancelApproval(deps.pool, projectId, id);
    if (!r) throw notFound();
    if (r.changed) changed(projectId);
    return { state: r.state };
  });
}

/** the create answer: id, state, expiresAt (§6.3) */
function answer(row: Parameters<typeof v1Answer>[0]): { id: string; state: string; expiresAt: string } {
  return { id: row.id, state: row.state, expiresAt: row.expiresAt.toISOString() };
}
