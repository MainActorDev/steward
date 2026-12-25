#!/usr/bin/env python3
"""Writes the 9.4 break-round mutation list (build-9.4/mutations.json) and checks every anchor occurs exactly once and
every covering test file exists. Run from the repo root. The runner is build-9.3/run-breaks.py."""
import json, os, sys

S = 'console/server'
W = 'console/web'


def m(id, file, find, replace, tests, cwd=S, timeout=300):
    return dict(id=id, cwd=cwd, file=file, find=find, replace=replace, tests=tests, timeout=timeout)


muts = [
    # --- A1: server read additions (gaps 2, 3, 13, 14, 15)
    m('a1-invalid-includes-mismatch', 'src/otlp/write.ts', "rejectedInvalid: m.rejected.filter((r) => r.code !== 'PROJECT_MISMATCH').length,", "rejectedInvalid: m.rejected.length,", ['test/otlp-stats.test.ts', 'test/otlp-daily.test.ts']),
    m('a1-daily-mismatch-not-summed', 'src/otlp/daily.ts', "rejected_mismatch = d.rejected_mismatch + excluded.rejected_mismatch,", "rejected_mismatch = excluded.rejected_mismatch,", ['test/otlp-daily.test.ts', 'test/otlp-stats.test.ts']),
    m('a1-project-drops-install-total', 'src/otlp/stats.ts', "    installToday: num(w.install),\n    serviceNames", "    installToday: 0,\n    serviceNames", ['test/otlp-stats.test.ts']),
    m('a1-sweep-lastpass-counts-swapped', 'src/otlp/sweep.ts', "lastPass = { repointed: r.spans, stillWaiting: r.waiting };", "lastPass = { repointed: r.waiting, stillWaiting: r.spans };", ['test/otlp-root-race.test.ts', 'test/read-system.test.ts']),
    m('a1-sweep-waiting-includes-purging', 'src/otlp/sweep.ts', "\n      AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = s.project_id)`)).rows[0]!.n);", "`)).rows[0]!.n);", ['test/otlp-root-race.test.ts', 'test/read-system.test.ts']),
    m('a1-rows-left-no-greatest', 'src/read/system.ts', "greatest(0, q.queued_rows - q.purged_rows) AS left", "q.queued_rows - q.purged_rows AS left", ['test/project-deleting.test.ts', 'test/read-system.test.ts']),
    m('a1-retrying-on-vacuum-denied', 'src/read/system.ts', "retrying: x.last_error !== null && x.last_error !== 'EPURGE_VACUUM_DENIED',", "retrying: x.last_error !== null,", ['test/project-deleting.test.ts', 'test/project-purge-cursor.test.ts']),
    m('a1-queue-stores-zero-rows', 'src/projects/routes.ts', "await queueProjectDelete(c, p.id, purgeRows);", "await queueProjectDelete(c, p.id, 0);", ['test/project-deleting.test.ts']),
    m('a1-purge-row-no-name', 'src/read/system.ts', "projects: r.rows.map((x) => ({ projectId: x.project_id, name: x.name,", "projects: r.rows.map((x) => ({ projectId: x.project_id, name: x.project_id,", ['test/project-deleting.test.ts', 'test/read-system.test.ts', 'test/project-deleting-name.test.ts']),
    # --- A2: unpriced list, preview, run source, trace total, loss counts
    m('a2-unpriced-includes-budgeted', 'src/prices/store.ts', "WHERE u.cost_usd IS NULL AND NOT u.budgeted AND u.received_at", "WHERE u.cost_usd IS NULL AND u.received_at", ['test/prices-unpriced.test.ts']),
    m('a2-unpriced-ignores-provider-price', 'src/prices/store.ts', "WHERE p.model = u.model OR p.model = u.provider || '/' || u.model)", "WHERE p.model = u.model)", ['test/prices-unpriced.test.ts']),
    m('a2-unpriced-keeps-purging', 'src/prices/store.ts', "\n     AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = u.project_id)\n   GROUP BY u.model", "\n   GROUP BY u.model", ['test/prices-unpriced.test.ts']),
    m('a2-unpriced-30-days-to-90', 'src/prices/store.ts', "u.received_at > $1::timestamptz - interval '30 days'", "u.received_at > $1::timestamptz - interval '90 days'", ['test/prices-unpriced.test.ts']),
    m('a2-preview-not-capped', 'src/prices/store.ts', "changes: changes.slice(0, PREVIEW_CHANGES_MAX) };", "changes };", ['test/prices-unpriced.test.ts', 'test/prices-routes.test.ts']),
    m('a2-preview-not-sorted', 'src/prices/store.ts', "  changes.sort((a, b) => Buffer.compare(Buffer.from(a.model), Buffer.from(b.model)));\n", "", ['test/prices-unpriced.test.ts', 'test/prices-routes.test.ts']),
    m('a2-run-source-always-steward', 'src/read/runs.ts', "CASE WHEN s.attrs->>'source' = 'otlp' THEN 'otlp' ELSE 'steward' END AS source,", "'steward' AS source,", ['test/otlp-reads.test.ts']),
    m('a2-service-name-for-steward-runs', 'src/read/runs.ts', "CASE WHEN s.attrs->>'source' = 'otlp' AND jsonb_typeof(s.attrs->'service.name') = 'string' THEN s.attrs->>'service.name' END AS service_name", "CASE WHEN jsonb_typeof(s.attrs->'service.name') = 'string' THEN s.attrs->>'service.name' END AS service_name", ['test/otlp-reads.test.ts']),
    m('a2-span-total-capped', 'src/read/trace.ts', "const spanTotal = counts.rows.reduce((a, c) => a + num(c.spans), 0);", "const spanTotal = Math.min(5_000, counts.rows.reduce((a, c) => a + num(c.spans), 0));", ['test/read-trace.test.ts', 'test/otlp-reads.test.ts']),
    m('a2-loss-on-steward-spans', 'src/read/trace.ts', "if (attrs?.['source'] !== 'otlp' || typeof o !== 'object' || o === null) return {};", "if (typeof o !== 'object' || o === null) return { otlp: { droppedAttributes: 0, truncatedValues: 0, nestedTooDeep: 0 } };", ['test/otlp-reads.test.ts', 'test/read-trace.test.ts']),
    m('a2-service-names-oldest-first', 'src/otlp/stats.ts', "GROUP BY 1 ORDER BY max(s.started_at) DESC, 1 LIMIT 3", "GROUP BY 1 ORDER BY max(s.started_at) ASC, 1 LIMIT 3", ['test/otlp-stats.test.ts', 'test/otlp-reads.test.ts']),
    # --- C/D server
    m('c-unpriced-model-last-name', 'src/read/runs.ts', "min(model COLLATE \"C\") FILTER (WHERE NOT priced) AS unpriced_model", "max(model COLLATE \"C\") FILTER (WHERE NOT priced) AS unpriced_model", ['test/subtree.test.ts', 'test/otlp-reads.test.ts']),
    m('c-error-run-groups-not-split', 'src/read/errors.ts', "${r.error_code === null ? 'null' : ''}\\u0000${r.otlp}`;", "${r.error_code === null ? 'null' : ''}`;", ['test/otlp-errors.test.ts', 'test/read-errors.test.ts']),
    m('d-import-writes-manual', 'src/prices/store.ts', "SELECT m, i, o, cr, cw, now(), $6, $7, 'import' FROM unnest", "SELECT m, i, o, cr, cw, now(), $6, $7, 'manual' FROM unnest", ['test/prices-routes.test.ts']),
    m('d-set-keeps-import', 'src/prices/store.ts', "updated_by_label = excluded.updated_by_label, updated_via = 'manual'`,", "updated_by_label = excluded.updated_by_label`,", ['test/prices-routes.test.ts']),
    m('d-waiting-cost-all-usage', 'src/otlp/stats.ts', "SELECT project_id, sum(cost_usd) AS usd FROM usage WHERE run_id LIKE 'otlp:%' GROUP BY project_id`;", "SELECT project_id, sum(cost_usd) AS usd FROM usage WHERE run_id IS NOT NULL GROUP BY project_id`;", ['test/otlp-waiting-plan.test.ts', 'test/read-system.test.ts', 'test/otlp-stats.test.ts']),
]

bad = []
for x in muts:
    t = open(os.path.join(x['cwd'], x['file'])).read()
    n = t.count(x['find'])
    if n != 1:
        bad.append((x['id'], n))
    for tf in x['tests']:
        if not os.path.exists(os.path.join(x['cwd'], tf)):
            bad.append((x['id'], 'missing ' + tf))
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mutations.json')
json.dump(muts, open(out, 'w'), indent=1)
print(len(muts), 'mutations;', 'problems:', bad)
sys.exit(1 if bad else 0)
