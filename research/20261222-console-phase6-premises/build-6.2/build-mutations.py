#!/usr/bin/env python3
"""Builds mutations.json for the stage 6.2 break round: the chunk B, C and D spot-break lists (read from break-b/c/d.py,
not copied), the chunk A list, and the plan §13 breaks no spot list had. Each entry: id, name, the Done-when item it
breaks, `edits` [{file, find, replace}] (each `find` must match exactly once), covering `tests`.
Run: python3 build-mutations.py  (writes mutations.json next to this file)."""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
S = 'console/server/'

# Done-when item per spot-break name (plan §13)
DW = {
  'D18 registered after the first read (also: cap checked after a query)': '3, 4', 'no preClose answer': '15',
  'no per-project cap': '3', 'registry keyed by approval id alone': '20', 'closed client re-reads with touch': '12',
  'waiter not removed on close': '4', 'second poll parks beside the first': '4', 'cancel does not wake the poll': '4',
  'poll timer not capped at the expiry': '6',
  'history filtered on decided_at only (unread expired rows missing)': 'A-cond', 'decision UPDATE without state = pending': '5',
  'decision without expires_at > now() (p6 1b)': '6', 'wake before the commit': '4', 'edit allowed on redacted or cut args': '7',
  'edited args not checked for secrets': '7', 'edited args sent to SQL unchecked for U+0000 / lone surrogates': '7',
  'publisher ignores readable() for the approvals event': '10', 'trace read without the approvals join': '17',
  'approvals queried once per tool span': '17', 'appGone from last_polled_at alone': '12', 'members may decide': '8',
  'a repeat by the same admin answers 409': '5',
  'the alert writer ignores events (the released join, p10)': '19', 'an approval delivery queued for a {budget}-only webhook': '18',
  'an approval delivery queued for a disabled webhook': '18', 'a resent create queues a second delivery': '18',
  'args in the approval.requested body': '18', 'empty events accepted by the route (left to the CHECK)': '19',
  'unknown event names accepted by the route': '19', 'the test button filtered by events': '19',
  'CHECK without cardinality(events) >= 1': '19', 'the sender is not woken after a queued approval message': '18',
  'saving the URL again resets the events': '19', 'inbox total counts the page, not every pending row': 'D-add',
}


def spot(tag):
    t = (HERE / f'break-{tag}.py').read_text()
    start = t.index('FILES =')
    end = t.index('\n]\n', t.index('M = [')) + 3
    ns = {}
    exec(t[start:end], ns)  # only the constant and list definitions
    out = []
    for i, (name, edits) in enumerate(ns['M'], 1):
        out.append({'id': f'{tag.upper()}{i}', 'name': name, 'dw': DW.get(name, '?'),
                    'edits': [{'file': S + e[0], 'find': e[1], 'replace': e[2]} for e in edits],
                    'tests': ns['FILES'].split()})
    return out


R = 'src/approvals/routes-v1.ts'
ST = 'src/approvals/store.ts'
API = 'src/approvals/routes-api.ts'
V1T = ['test/approvals-v1.test.ts', 'test/approvals-store.test.ts']
APIT = ['test/approvals-api.test.ts']


def e(file, find, replace):
    return {'file': S + file, 'find': find, 'replace': replace}


A = [
  ('no DELETE exemption in the media-type hook', '2', [e('src/ingest/hooks.ts', "req.method === 'HEAD' || req.method === 'DELETE') return;", "req.method === 'HEAD') return;")], V1T),
  ('uuid not checked in the route (500 on a malformed id)', '8', [e(R, "if (typeof id !== 'string' || !UUID.test(id)) throw notFound();", "if (typeof id !== 'string') throw notFound();")], V1T),
  ('an unknown `reason` treated as a plain cancel', '21', [e(R, "const tooLate = Object.hasOwn(q, 'reason');\n    if (tooLate && q['reason'] !== 'too_late') throw invalid(['reason']);", "const tooLate = q['reason'] === 'too_late';")], V1T),
  ('`DO NOTHING` create (+ re-select)', '2', [e(ST, "ON CONFLICT (project_id, span_id) DO UPDATE SET project_id = EXCLUDED.project_id", "ON CONFLICT (project_id, span_id) DO NOTHING")], V1T),
  ('expiry clamp removed', '6', [e(ST, "least(greatest($11::bigint, ${APPROVAL_MIN_EXPIRES_MS}), ${APPROVAL_MAX_EXPIRES_MS})", "$11::bigint")], V1T),
]

E = [
  ('client held for the wait (p2 break)', '3', [
    e(R, "    const w = deps.waiters.park(projectId, id);\n    w.arm(waitS * 1000);", "    const w = deps.waiters.park(projectId, id);\n    w.arm(waitS * 1000);\n    const held = await deps.pool.connect();"),
    e(R, "    } finally {\n      w.end('closed');", "    } finally {\n      held.release();\n      w.end('closed');")],
    ['test/approvals-waiters.test.ts']),
  ('route registered outside the `/v1` scope', '2', [
    e('src/app.ts', "    approvalsV1Routes(v1, { pool, scheduler: redaction, now, waiters, onChange: approvalChanged, publicUrl: config.publicUrl, wakeSender: () => sender?.wake() });\n  }, { prefix: '/v1' });",
      "  }, { prefix: '/v1' });\n  void app.register(async (s) => { approvalsV1Routes(s, { pool, scheduler: redaction, now, waiters, onChange: approvalChanged, publicUrl: config.publicUrl, wakeSender: () => sender?.wake() }); }, { prefix: '/v1' });")],
    V1T),
  ('audit outside the transaction', '5', [
    e(API, "      const row = toRow(r.rows[0]);\n      await audit(c, actor, {", "      const row = toRow(r.rows[0]);\n      void pool.connect().then(async (ac) => { try { await audit(ac, actor, {"),
    e(API, "hasReason: reason !== null },\n      });\n      return row;", "hasReason: reason !== null },\n      }); } catch { /* lost */ } finally { ac.release(); } });\n      return row;")],
    APIT),
  ('expiry from the app clock, not the database (client `expiresAt`)', '6', [
    e(ST, "               now() + least(greatest($11::bigint", "               coalesce($12::timestamptz, now()) + least(greatest($11::bigint")],
    V1T),
  ('args stored before the scheduler (the SDK text)', '7', [e(R, "      args: cut.text, argsSha256", "      args: sdkArgs, argsSha256")], V1T),
  ('the read not scoped to the key\'s project', '8, 20', [e(ST, "`SELECT ${COLS} FROM approvals WHERE id = $1 AND project_id = $2`, [id, projectId]);\n  return r.rows[0] ? { row: toRow(r.rows[0]), changed } : null;",
    "`SELECT ${COLS} FROM approvals WHERE id = $1 AND $2::text IS NOT NULL`, [id, projectId]);\n  return r.rows[0] ? { row: toRow(r.rows[0]), changed } : null;")],
    V1T + ['test/approvals-waiters.test.ts']),
  ('decision route excluded from the CSRF hook', '8', [e('src/app.ts', "    checkCsrf(req.method, req.headers, publicOrigin);", "    if (!req.url.includes('/approvals/')) checkCsrf(req.method, req.headers, publicOrigin);")], APIT),
  ('retention flat 30 days (ignores content retention)', '9', [e('src/jobs/retention.ts', "CASE WHEN p.content_enabled THEN least(30, p.retention_content_days) ELSE 30 END", "30")], ['test/approvals-retention.test.ts']),
  ('approval routes counted in the ingest metrics', '11', [e('src/ingest/metrics.ts', "if (req.routeOptions.url !== '/v1/events') return;", "if (!req.routeOptions.url?.startsWith('/v1/')) return;")], ['test/approvals-system.test.ts']),
  ('`too_late` report ignored', '16', [e(ST, "state IN ('approved', 'edited') AND outcome IS NULL RETURNING state", "false RETURNING state")], V1T + ['test/a9-approvals.test.ts']),
  ('`too_late` report overwriting the decision', '16', [e(ST, "UPDATE approvals SET outcome = 'too_late'\n", "UPDATE approvals SET outcome = 'too_late', state = 'denied'\n")], V1T + ['test/a9-approvals.test.ts']),
  ('the too-late report not published on SSE', '21', [e(R, "    if (r.changed) changed(projectId, id); // a cancel answers", "    if (r.changed && !tooLate) changed(projectId, id); // a cancel answers")], APIT),
]

# the owner-side code review (after chunk E): an edit repeat compared as JSON text, which jsonb's key order breaks
R1 = [('edit repeat compared as text (jsonb reorders keys: the winner\'s own double click → 409)', '5',
       [e(API, "isDeepStrictEqual(r.editedArgs, edited)", "JSON.stringify(r.editedArgs) === JSON.stringify(edited)")], APIT),
      # the first CI run: a poll could park after the close began, and a 503 left an idle keep-alive socket behind
      ('a poll parks after the close began', '15', [e('src/approvals/waiters.ts', "    if (this.closing) throw new ShuttingDown();\n", "")], ['test/approvals-waiters.test.ts']),
      ('the shutdown answer keeps the socket alive', '15', [e('src/approvals/waiters.ts', ", connection: 'close' });", " });")], ['test/approvals-waiters.test.ts'])]

muts = [{'id': f'A{i}', 'name': n, 'dw': dw, 'edits': ed, 'tests': ts} for i, (n, dw, ed, ts) in enumerate(A, 1)]
for tag in 'bcd':
    muts += spot(tag)
muts += [{'id': f'E{i}', 'name': n, 'dw': dw, 'edits': ed, 'tests': ts} for i, (n, dw, ed, ts) in enumerate(E, 1)]
muts += [{'id': f'R{i}', 'name': n, 'dw': dw, 'edits': ed, 'tests': ts} for i, (n, dw, ed, ts) in enumerate(R1, 1)]
(HERE / 'mutations.json').write_text(json.dumps({'stage': '6.2', 'note': 'chunk A list, the chunk B–D spot lists (from break-b/c/d.py) and the plan §13 breaks no spot list had (E*). Run by run-breaks.py.', 'mutations': muts}, indent=1, ensure_ascii=False) + '\n')
print(len(muts), 'mutations')
