"""r4 edits to the phase-5 plan (N1–N5 of the review's "Diff check (r3)"); applied once."""
import sys
p = sys.argv[1]
s = open(p).read()

def rep(a, b):
    global s
    assert s.count(a) == 1, (a[:70], s.count(a))
    s = s.replace(a, b)

def row(prefix, new):
    global s
    lines = s.split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (prefix, len(hits)); lines[hits[0]] = new; s = '\n'.join(lines)

rep("- Status: **r3 — fixes every finding (R1–R18) of the independent review `reviews/20261221T152000Z-butler-console-v1-phase-5-plan-review.md` (verdict on r2: changes required, 1 High, 9 Medium, 8 Low). Awaiting re-review.**",
    "- Status: **r4 — fixes R1–R18 (r3) and N1–N5 of the review's \"Diff check (r3)\" (verdict on r3: approve with notes, 1 Medium, 4 Low). Final author pass; the owner verifies.**")
rep("(probes `p1`–`p11`, `p3b`, `p6b`, outputs", "(probes `p1`–`p12`, `p3b`, `p6b`, outputs")
rep("| r3 | 2026-12-21 |", "| r4 | 2026-12-21 | N1–N5 (see \"Changes in r4\"); probe p12 (sender claim/send/record vs ingest pool wait, lease re-claim, AAD spelling) |\n| r3 | 2026-12-21 |")

# premises: p12
rep("| Review replays (`review-replays/out/r1`–`r4`)",
    "| p12 — r4 sender claim/send/record and AAD spelling (`p12-sender-claim-aad-r4.v24.24.txt`, `.v24.12.txt`; PG 17.12, node-pg pool max 20 / 2 s wait as `db/pool.ts`) | 16 hanging receivers (2 s deadline) + 12 concurrent ingest transactions for 6 s: **baseline 480 ingests, pool wait p99 9–15 ms; lock held during the send (break) 184 ingests, wait p50/p99 302–303 / 315–316 ms; claim → send with no connection → record 480 ingests, wait p99 3 ms**; no `DB_BUSY` at this load. A row whose lease expired is claimed again, same id (at-least-once). `created_at` spellings: `toISOString()` drops microseconds, `::text` follows the session time zone, epoch microseconds from SQL are equal in UTC and Asia/Jakarta sessions | yes (D10, D7) |\n| Review replays (`review-replays/out/r1`–`r4`)")

# D7 (N2)
rep("with AAD `project_webhooks:<project_id>:<column>:<projects.created_at ISO>`",
    "with AAD `project_webhooks:<project_id>:<column>:<created_us>`, where `created_us` is the project's `created_at` as **epoch microseconds selected in SQL** (`(extract(epoch FROM created_at) * 1000000)::bigint::text`, one exported SQL fragment) and the AAD is built by **one function** `webhookAad()` in `src/webhooks/box.ts`, imported by the server and the `rotate` CLI (N2, p12: lossless and the same in every session time zone, unlike `toISOString()` or `::text`)")

# D8 (N5, N4)
rep("(3) run `secrets rotate` (it refuses with `ROTATE_SERVER_KEY_MISMATCH` if `/readyz` reports a different current key id than its own env);",
    "(3) run `secrets rotate` (it refuses with `ROTATE_SERVER_KEY_MISMATCH` if the key id the running server recorded differs from its own env's current key id);")
rep("`rotate` is idempotent, prints counts only and exits non-zero on any unknown key id. |",
    "`rotate` is idempotent, prints counts only and exits non-zero on any unknown key id. **Where the server's key id is read (N5):** a one-row table `console_settings (singleton boolean PK CHECK (singleton), current_key_id text, key_id_set_at timestamptz)` that each instance updates at start; `/readyz` is unchanged. Picked over an admin-only System API field because the CLI has `DATABASE_URL` but no session (it would need a new CLI login path), and the database is already where it re-seals the boxes; the id (8 hex of SHA-256 of the key) is then readable only by DB users and admins (System page shows `set`, not the id). An instance that starts with a current key id different from the row's, and the row's id not in its own `…_PREVIOUS` list, logs one warning and the System page shows \"instances disagree on the secret key\". |")

# D10 (N1)
rep("**(b)** (R6): the sender is its own loop on the jobs leader, woken in-process by the alert insert when this instance leads, otherwise polling due rows every ~1 s with `FOR UPDATE SKIP LOCKED`; restart resumes from `webhook_deliveries`.",
    "**(b)** (R6): the sender is its own loop on the jobs leader, woken in-process by the alert insert when this instance leads, otherwise polling every ~1 s; restart resumes from `webhook_deliveries`. **Claim → send → record (N1, p12)**: (1) a short transaction picks due rows (`pending` and `next_attempt_at <= now()`, or `sending` with `lease_until < now()`) `FOR UPDATE SKIP LOCKED`, at most one per project and up to the free slots of the cap 16, sets `status = 'sending'`, `lease_until = now() + 30 s`, `attempt = attempt + 1`, and commits; (2) the HTTP send runs with **no DB connection or row lock held**; (3) one short statement records the result (`delivered` / `failed` / `pending` with the next `next_attempt_at`) `WHERE id = $1 AND status = 'sending'`. The wake and the poll both go through step (1), so one row is never sent twice at once; a crashed or replaced leader's rows come back when their lease expires. **Delivery is at-least-once** with the same `webhook-id` on every resend; `docs/console.md` tells receivers to dedupe on `webhook-id` (the Standard Webhooks guidance).")

# D16 (N3)
rep("**(a)**: the two settings stay independent, and it is one SQL change in the `usage` class of `jobs/retention.ts` (cutoff = `least(now − days, start of UTC month)`).",
    "**(a), only for projects with a limit set (N3)**: cutoff = `CASE WHEN budget_soft_usd IS NOT NULL OR budget_hard_usd IS NOT NULL THEN least(now − days, start of UTC month) ELSE now − days END`, one SQL change in the `usage` class of `jobs/retention.ts`. A project without limits keeps its exact retention promise (phase 3); a budget set mid-month may find earlier rows of the month already deleted, which the budget page notes (\"spend since <oldest kept row>\").")
rep("The project settings page notes \"usage from the current month is kept until the month ends\". |",
    "The project settings page notes \"usage from the current month is kept until the month ends\" **only while a limit is set**. |")

# §7 (N1, N5)
rep("status text CHECK IN ('pending','delivered','failed','refused'), http_status int NULL, error_class text NULL, next_attempt_at timestamptz NULL,",
    "status text CHECK IN ('pending','sending','delivered','failed','refused'), lease_until timestamptz NULL, http_status int NULL, error_class text NULL, next_attempt_at timestamptz NULL,")
rep("- `CREATE INDEX usage_received_cost ON usage",
    "- `console_settings` one-row table (`singleton boolean PRIMARY KEY CHECK (singleton)`, `current_key_id text NULL`, `key_id_set_at timestamptz NULL`) for the server's current secret key id (D8, N5).\n- `CREATE INDEX usage_received_cost ON usage")

# 5.2 Done-when
rep("(5) secret box + rotate: round trip, wrong project AAD, unknown key id, rotate twice idempotent, exit code on unknown key id;",
    "(5) secret box + rotate: round trip, wrong project AAD, unknown key id, rotate twice idempotent, exit code on unknown key id; boxes re-sealed by `rotate` open in the running server and the reverse, and the server and the CLI build byte-equal AAD for the same row, incl. a `created_at` with non-zero microseconds and a session time zone other than UTC (N2);")
rep("(19) R4: a project with 1-day usage retention and spend spread over the month keeps its full month-to-date spend after a retention run;",
    "(19) R4/N3: a project with 1-day usage retention **and a limit set** keeps its full month-to-date spend after a retention run; a project with 1-day retention and **no limit** keeps only the last day (plain cutoff);")
rep("(22) R17: `rotate` with a server running another current key id → `ROTATE_SERVER_KEY_MISMATCH`;",
    "(22) R17/N5: `rotate` with a server that recorded another current key id in `console_settings` → `ROTATE_SERVER_KEY_MISMATCH`; `/readyz` answers exactly as in 0.2.0 (no key id);")
rep("(23) R10: §15 leak test with an unparsable token URL and URLs failing DNS and TLS.",
    "(23) R10: §15 leak test with an unparsable token URL and URLs failing DNS and TLS; (24) N1: 16 hanging receivers while ingest runs at the A2 concurrency → ingest pool-wait p99 and `DB_BUSY` count not worse than the same run without webhooks (logged, compared in the PR), and `pg_stat_activity` shows no `idle in transaction` sender connection during the sends; a leader killed mid-send → the row is re-sent after its lease with the same `webhook-id`.")
# 5.2 breaks
rep("AAD without column or `created_at` (R14);",
    "AAD without column or `created_at` (R14); the CLI formats `created_at` with `toISOString()` instead of the shared fragment (N2: the microseconds test goes red); the month floor applied to projects without limits (N3); the sender keeps its claim transaction (and connection) open during the HTTP send (N1: the `idle in transaction` check and the pool-wait comparison go red; p12: wait p99 3 → 315 ms); the record statement without `AND status = 'sending'` (a re-claimed row is recorded twice); `…_PREVIOUS` read as a single key (the dump from before the second rotation no longer opens) and `rotate` skipping the server key-id check (N4); `rotate` reading the key id from `/readyz` (N5: the `/readyz` shape test goes red);")

# §15 at-least-once
rep("- **URL errors (R10, p10):**",
    "- **Receiver guidance (N1):** delivery is at-least-once; receivers must verify the signature, check the timestamp tolerance and dedupe on `webhook-id`. `docs/console.md` gives a 10-line verifier (from p2) that does all three.\n- **URL errors (R10, p10):**")

# §20
rep("15. R18: 401/403 leave the guard's last-known state unchanged.",
    "15. R18: 401/403 leave the guard's last-known state unchanged.\n16. N1: webhooks are delivered at-least-once (same `webhook-id`); the sender never holds a DB connection during a send.\n17. N3: the current-month retention floor applies only to projects with a budget.\n18. N5: the server's key id lives in `console_settings`, not on `/readyz`.")

# Changes in r4 + fourth self-review pass
table = """## Changes in r4 (review \"Diff check (r3)\")

| Finding | Sev | Fix | Test / break / probe |
|---|---|---|---|
| N1 | Medium | D10: claim (short tx, `sending`, 30 s lease) → send with no connection → record (short statement); expired leases re-claimed; at-least-once with the same `webhook-id`, receiver guidance in §15 and the docs; §7 adds `sending` and `lease_until` | p12 (held lock 184 ingests, wait p99 315 ms; claim/send/record 480, 3 ms = baseline); 5.2 DW (24); breaks: connection held during send, record without the `sending` guard |
| N2 | Low | D7: `created_at` as epoch microseconds from one SQL fragment; one `webhookAad()` used by server and CLI | p12 C (equal in UTC and Asia/Jakarta sessions; `toISOString()` loses µs); 5.2 DW (5); break: CLI uses `toISOString()` |
| N3 | Low | D16: month floor only when a limit is set; settings note only then | 5.2 DW (19) both cases; break: floor for every project |
| N4 | Low | breaks added for the PREVIOUS list and the key-id check | 5.2 breaks |
| N5 | Low | D8: key id in a one-row `console_settings` table written at start; `/readyz` unchanged; System page shows `set`, not the id | 5.2 DW (22); break: `rotate` reads `/readyz` |

"""
rep("## Self-review (author's pass on r1)", table + "## Self-review (author's pass on r1)")
s += """
### Fourth pass (r4)

| # | Sev | Finding | Fix |
|---|---|---|---|
| S26 | Medium | r3 sized the sender's sockets (D14) but not its DB connections; the cap of 16 against a request pool of 20 was the real limit (N1) | D10 claim/send/record; p12 shows ingest at baseline with 16 hanging receivers |
| S27 | Low | \"`created_at` ISO\" named a value, not a spelling (N2) | one SQL fragment + one function |
| S28 | Low | D16 changed a phase-3 retention promise for every project to serve budgets (N3) | scoped to projects with a limit |
| S29 | Low | `/readyz` would have changed its public contract for a CLI check (N5) | `console_settings` row |

Re-run of the self-review on r4: every R and N has a fix and a Done-when test, and every code-guarding one a break; new claims have probe output on Node 24.24 and 24.12 and PG 17.12; owner questions unchanged (three); §20 has 18 items; no new dependencies.
"""
rep("Still open after r3:", "Still open after r4 (unchanged from r3):")
open(p, 'w').write(s)
print('ok')
