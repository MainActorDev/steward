"""r3 edits to the phase-5 plan (applied once; kept with the evidence so the change is reproducible)."""
import re, sys
p = sys.argv[1]
s = open(p).read()

def rep(a, b):
    global s
    assert s.count(a) == 1, (a[:70], s.count(a))
    s = s.replace(a, b)

def row(prefix, new):
    """replace the whole table row starting with prefix"""
    global s
    lines = s.split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (prefix, len(hits)); lines[hits[0]] = new; s = '\n'.join(lines)

rep("- Status: **r2 — complete draft, self-reviewed twice; not yet independently reviewed.**",
    "- Status: **r3 — fixes every finding (R1–R18) of the independent review `reviews/20261221T152000Z-butler-console-v1-phase-5-plan-review.md` (verdict on r2: changes required, 1 High, 9 Medium, 8 Low). Awaiting re-review.**")
rep("(probes `p1`–`p8`, `p3b`, `p6b`, outputs", "(probes `p1`–`p11`, `p3b`, `p6b`, outputs")
rep("| r2 | 2026-12-21 |", "| r3 | 2026-12-21 | review fix pass: R1–R18 (see \"Changes in r3\"); probes p9 (sender shape), p10 (address guard, URL errors, box AAD, retry signing), p11 (retention floor, period clock, index build) |\n| r2 | 2026-12-21 |")

# premises table
rep("refuses loopback, RFC 1918, CGNAT, link-local/metadata (`169.254.169.254`), `0.0.0.0`, `::`, `::1`, ULA, `fe80::/10`, NAT64 and 6to4 forms of them, and IPv4-mapped IPv6 in both spellings;",
    "refuses loopback, RFC 1918, CGNAT, link-local/metadata (`169.254.169.254`), `0.0.0.0`, `::`, `::1`, ULA, `fe80::/10`, well-known NAT64 and 6to4 forms of them, and IPv4-mapped IPv6 in both spellings (**incomplete**: the review's r2 found `::/96`, `::ffff:0:0:0/96`, `64:ff9b:1::/48`, `2001::/32`, `100::/64` allowed — fixed in r3 by p10's allow-list);")
rep("| p4 — month-to-date spend on PostgreSQL 17.12",
    "| p9 — r3 sender shape (`p9-sender-r3.v24.24.txt`, `.v24.12.txt`; deadline scaled 1:10) | **Isolation** (1 in flight per project, pool cap 16): healthy project's first delivery at 1–7 ms with 1, 2, 3, 5 and 15 hanging receivers; 504 ms (one deadline) with 17 (above the cap); the break \"shared cap 2\" gives 502 / 503 / 1,004 / 3,512 / 4,005 ms. **Total deadline**: a receiver dripping 1 byte / 100 ms keeps an idle-`timeout` request open 3,028 ms; `AbortSignal.timeout(500)` ends it at 501 ms. **Env proxy**: with `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=<recorder>` and an explicit `new https.Agent({ keepAlive: false })`, the pinned lookup is called once and the proxy sees nothing | yes (D9, D14 → (d)) |\n"
    "| p10 — r3 address guard, URL errors, box AAD, retry signing (`p10-guard-box-sign-r3.v24.24.txt`, `.v24.12.txt`, identical) | IPv6 allow-list (`2000::/3` only, minus `64:ff9b::/96`, `64:ff9b:1::/48`, `2001::/32`, `2001:db8::/32`, `2002::/16`) refuses all 5 forms the review found plus `::1`, `::`, ULA, link-local, multicast, and every `::ffff:` form (mapped public addresses too, by construction); public `2606:4700:4700::1111`, `2a00:1450:…` allowed. `new URL(bad)` puts the raw URL in an enumerable `input` (in `JSON.stringify`, not in `String(e)` or `stack`); the planned check answers a reason class with no token. AAD with column + project `created_at`: swapped columns and a re-created project are refused. Retry signing: attempt 3 at +6 min refused with the first attempt's timestamp, accepted with a fresh one and the same `webhook-id` | yes (D6, D7, D9, §15) |\n"
    "| p11 — retention floor, period clock, index build (`p11-retention-period-r3.txt`, PG 17.12) | 1-day usage retention with one call per hour: month-to-date spend 4.96 → **0.24** with the 0.2.0 cutoff; stays **4.96** with `least(now − days, start of UTC month)`; `period` and spend boundary agree on both sides of `2027-01-01T00:00Z` in one statement; the covering index builds on 1.1 M rows in 1.08 s | yes (D16, D17, §8) |\n"
    "| Review replays (`review-replays/out/r1`–`r4`) | r3: Console 0.2.0 refuses to start on a database with 0006 (`DB_NEWER_THAN_CODE`); r2 C: the default global agent obeys `NODE_USE_ENV_PROXY` and skips the pin; r4: idle vs total timeout | yes (§17, D9) |\n"
    "| p4 — month-to-date spend on PostgreSQL 17.12")

# done-when A13 item
rep("2. **A13** (5.2): webhook URLs resolving to private, loopback, link-local, metadata and IPv4-mapped addresses,",
    "2. **A13** (5.2): webhook URLs resolving to private, loopback, link-local, metadata and IPv4-mapped addresses, and the IPv6 spellings `::127.0.0.1`, `::ffff:0:7f00:1`, `64:ff9b::a9fe:a9fe`, `64:ff9b:1::a9fe:a9fe`, `2001::1`, `2002:7f00:1::`, `100::1`; the whole send under `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=<recorder>` (recorder sees nothing);")

# D5 (R7)
rep("(b) acks + `GET /v1/budget` at the first model call of a run when the state is older than 60 s, or `hard`, or past `periodEnd`;",
    "(b) acks + `GET /v1/budget` at the first model call of a run when the state is `unknown` (never checked, incl. a fresh process — R7), older than 60 s, `hard`, or past `periodEnd`;")
# D14 (R3)
row("| D14 |", "| D14 | One project's webhook receiver is slow or hangs | (a) one shared queue; (b) pool 2, ≤ 1 in flight per project; (c) (b) + a reserved worker; (d) ≤ 1 in flight per project and a pool cap above the realistic project count (16) | **(d)** (review R3, p9): a hanging receiver only ever holds its own slot. With 1–15 hanging receivers a healthy project's first delivery leaves at once (1–7 ms in the model); (c) degraded to 2 and 4 timeouts with 3 and 5 hanging (review r1). Above the cap (17 hanging) a healthy delivery waits one deadline (5 s) — stated, and the System page shows the in-flight count. 16 sockets at most is nothing on 6 vCPU. Alert evaluation never waits for a send. |")
# D6 (R5)
row("| D6 |", "| D6 | Webhook signing | Standard Webhooks v1 (HMAC-SHA256); custom | **Standard Webhooks v1** (p2): `webhook-id` = `msg_<delivery id>`, one per message, the same on every attempt; `webhook-timestamp` (unix **seconds**) and `webhook-signature` `v1,<base64>` are computed **at each attempt** (spec: \"the timestamp of the attempt is updated\"; p10: a reused timestamp at +6 min is refused by a 5-minute verifier, a fresh one passes); secret `whsec_` + 32 random bytes base64; signed content `id.timestamp.body`; the body is the same bytes on every attempt (stored once). |")
# D7 (R14)
row("| D7 |", "| D7 | Secret box format | `v1.<kid>.<iv>.<ct>.<tag>` text; separate columns | **Text box** (p1) with AAD `project_webhooks:<project_id>:<column>:<projects.created_at ISO>` so a box swapped between `url_box` and `secret_box`, moved to another project, or restored under a re-created project with the same id fails (p10, R14); `authTagLength: 16` set explicitly; `kid` = first 8 hex of SHA-256 of the key. |")
# D8 (R17)
row("| D8 |", "| D8 | Key rotation | (a) `STEWARD_CONSOLE_SECRET_KEY` + one `…_PREVIOUS`, `steward-console secrets rotate`; (b) a key table in the DB; (c) as (a) with `…_PREVIOUS` a comma-separated list (≤ 4 keys) | **(c)** (R17): the key never lives in the database or its dumps, and two rotations inside the backup-keep window still leave older dumps readable. Fixed order (runbook + `rotate` checks it): (1) set the new key as current and the old one(s) in `…_PREVIOUS`; (2) restart the Console; (3) run `secrets rotate` (it refuses with `ROTATE_SERVER_KEY_MISMATCH` if `/readyz` reports a different current key id than its own env); (4) keep each old key in `…_PREVIOUS` for `STEWARD_CONSOLE_BACKUP_KEEP` days. `rotate` is idempotent, prints counts only and exits non-zero on any unknown key id. |")
# D9 (R2, R8, R9, R11)
row("| D9 |", "| D9 | SSRF guard and sender | (a) `fetch` with `redirect:'manual'`; (b) `node:https.request` with a pinned `lookup` | **(b)** (p3, p3b, p9): `fetch` cannot pin the checked address. Steps: parse with `URL` inside the route's own `try` (R10); `https:` only; `dns.lookup(host, { all: true })`; refuse if **any** answer is blocked; **one mechanism, `net.BlockList`** (R11): the IPv4 list (which `BlockList` also applies to every `::ffff:` spelling) and, for IPv6, allow only `2000::/3` minus `64:ff9b::/96`, `64:ff9b:1::/48`, `2001::/32`, `2001:db8::/32`, `2002::/16` (R9, p10; anything outside global unicast, incl. `::/96`, `::ffff:0:0:0/96`, `100::/64`, every mapped form, is refused by construction); connect with a `lookup` returning the checked address; **always an explicit `new https.Agent({ keepAlive: false })`, never `globalAgent`**, so `NODE_USE_ENV_PROXY`/`HTTPS_PROXY` cannot route around the pin (R2, p9; proxy support would be a separate decision with the guard in the proxy); TLS verifies the host name (p3b); no redirect following; **total deadline `signal: AbortSignal.timeout(5000)`** covering DNS, connect, TLS, headers and the body read (R8, p9: the idle `timeout` option let a drip receiver hold 3 s past a 0.5 s limit); body read capped at 4 KiB, never stored. Checked on save **and** on every send. |")
# D10 (R6)
row("| D10 |", "| D10 | Retries and the sender loop | (a) the 60 s job tick; (b) its own loop on the jobs leader | **3 attempts** (0, ~5 s, ~5 min, ±20 % jitter); `410` disables (audited); `429`/`5xx`/timeout retry; other `4xx` and `3xx` fail. **(b)** (R6): the sender is its own loop on the jobs leader, woken in-process by the alert insert when this instance leads, otherwise polling due rows every ~1 s with `FOR UPDATE SKIP LOCKED`; restart resumes from `webhook_deliveries`. With `STEWARD_CONSOLE_JOBS=off` on every instance **no webhook is sent** (alerts are still recorded and shown); the System page says so. |")
# new decisions D16-D18 after D15 row
lines = s.split('\n'); i = [k for k, l in enumerate(lines) if l.startswith('| D15 |')][0]
lines.insert(i + 1, "| D16 | Usage retention vs month-to-date spend (R4) | (a) retention never deletes `usage` rows from the current UTC month; (b) refuse a budget on a project with `retention_usage_days < 32` and vice versa | **(a)**: the two settings stay independent, and it is one SQL change in the `usage` class of `jobs/retention.ts` (cutoff = `least(now − days, start of UTC month)`). p11: 1-day retention took month-to-date spend from 4.96 to 0.24 under the 0.2.0 cutoff and kept 4.96 under (a). The project settings page notes \"usage from the current month is kept until the month ends\". |")
lines.insert(i + 2, "| D17 | Index for the budget query (R12) | (a) existing index, bench gate; (b) covering index `usage (project_id, received_at) INCLUDE (cost_usd, priced)` in 0006 | **(b)**: expand-only, halves p99 (author and reviewer both measured 18 ms vs 26–42 ms), builds in ~1 s on 1.1 M rows (p11, the owner's yearly volume), so the migration's lock is short; the upgrade note states it. |")
lines.insert(i + 3, "| D18 | Rollback to 0.2 (R1) | (a) rollback = 0.2.0 image + pre-migration dump; (b) make 0.2 tolerate 0006 (a 0.2.1 patch whose migrator accepts a known list of forward migrations) | **(a)**: the released migrator refuses a newer database by design (`DB_NEWER_THAN_CODE`, review r3), and that refusal is the protection against old code writing into a schema it does not know. A 0.2.1 that ignores 0006 would run without budgets, webhooks or the retention floor (D16) and so would silently delete current-month usage — worse than an honest refusal. Not doing (b) is recorded here. |")
s = '\n'.join(lines)

# 6.2 (R18)
rep("Every 2xx ack and every `GET /v1/budget` answer replaces the state; errors, timeouts and non-2xx leave it unchanged (fail open on last known, C11).",
    "Every 2xx ack and every `GET /v1/budget` answer replaces the state; errors, timeouts and non-2xx leave it unchanged (fail open on last known, C11). **This includes 401/403** (R18): a revoked key or a deleted project leaves last-known `hard` blocking until `periodEnd` and last-known `ok` allowing; `stats().authFailing` already says why, and `docs/console.md` states it.")
# 6.4 test payload (R16)
rep("A test payload type `budget.test` only if the owner accepts the \"Send test\" extra (§20).",
    "A test payload type `budget.test` (same envelope, `data.test: true`) only if the owner accepts the \"Send test\" extra (OQ2); it never creates an alert row.")
# §7 (R5, R12, R13)
rep("`webhook_deliveries (id uuid PK,", "`webhook_deliveries` — **one row per message** (R5): `id` is the message id (`webhook-id` = `msg_<id>`), `attempt` and `next_attempt_at` are updated in place, the log shows \"attempt n/3\"; `body jsonb` stored once and re-signed per attempt; columns: `(id uuid PK,")
rep("- No new index on `usage` (D3 reverse condition).",
    "- `CREATE INDEX usage_received_cost ON usage (project_id, received_at) INCLUDE (cost_usd, priced)` (D17); the old `usage_received` stays (retention, charts).\n- Only if the owner accepts the \"last budget check\" extra (R13): `project_keys.last_budget_check_at timestamptz NULL`, written at most once per minute per key.")
# §8 period (R15)
rep("After the ingest transaction commits: compute month-to-date spend (D3);",
    "After the ingest transaction commits: compute month-to-date spend **and the period in one statement** (`date_trunc('month', now() AT TIME ZONE 'UTC')::date` returned with the sum; R15, p11), so `budget_alerts.period` and the spend boundary share PostgreSQL's clock and never JavaScript's;")
# §8b (R13, R6)
rep("Dismissible per browser for the current period only (stored with the period, so next month's crossing shows again).",
    "Not dismissible unless the owner accepts the \"dismiss for this month\" extra (R13).")
rep("**Key health** (`read/key-health.ts`, per key on the project's keys list and `/api/system`): adds \"last budget check\"",
    "- \"Webhook sender\": `running on this instance` / `jobs off on every instance — no webhooks are sent` (R6) / in-flight count of the cap 16 (D14).\n\n**Key health — only if the owner accepts the extra (R13)** (`read/key-health.ts`): adds \"last budget check\"")
rep("(`GET /v1/budget` time per key, from the same `last_used_at` path, no new write per ack)",
    "(`project_keys.last_budget_check_at`, written at most once per minute per key, §7)")
# §10 (R16)
rep("| `GET /api/projects/:id/webhook/deliveries` (cursor pages) | session | member |",
    "| `GET /api/projects/:id/webhook/deliveries` (cursor pages) | session | member |\n| `POST /api/projects/:id/webhook/test` — only if OQ2 is yes (R16) | session | admin, audited `webhook_tested` (host only), 1 per 10 s per project (`429` otherwise), same guard, pool and delivery log, type `budget.test`, never an alert row |")
# §11.1 (R13)
rep("| 1 | Nav: \"Budgets\" under the project (replaces the \"Later\" item) | default, active, with a warn/danger dot when soft/hard is crossed |",
    "| 1 | Nav: \"Budgets\" under the project (replaces the \"Later\" item) | default, active; *extra:* a warn/danger dot when soft/hard is crossed |")
rep("| 12 | Project banners (§8b) | soft (dismissible), hard (not dismissible), on the runs list page as the reference place |",
    "| 12 | Project banners (§8b) | soft, hard, on the runs list page as the reference place; *extra:* soft dismissed for this month |")
rep("**Extras needing the owner's explicit yes** (not built without it, whatever variant is picked): **\"Send test webhook\"** (OQ2);",
    "**Extras needing the owner's explicit yes** (not built without it, whatever variant is picked), each a separate yes/no in the pick message: **\"Send test webhook\"** (OQ2, route R16); **nav warn/danger dot**; **dismiss the soft banner for this month**; **\"last budget check\" on key health** (needs §7's optional column) (R13);")

# §12 5.1 (R7, R18)
rep("GET at run start under D5's three conditions,", "GET at run start under D5's conditions incl. `unknown` (a new exporter with a fake Console at `hard` → the first model call is denied `BUDGET_EXCEEDED`; the fake unreachable → allowed; R7), 401 → state unchanged (R18),")
rep("`unsupported` treated as `hard`;", "`unsupported` treated as `hard`; no GET while `unknown` (R7 test red); 401 resets the state (R18 test red);")
# §13 5.2 Done-when and breaks
rep("(12) D14: two hanging receivers (= pool size) and a third project's delivery leaves within 10 s;",
    "(12) D14 (R3): 15 hanging receivers (cap − 1) plus a healthy project → the healthy delivery leaves within 1 s; 17 (cap + 1) → within one deadline (≤ 6 s);")
rep("(14) the new tables appear in the project delete preview.",
    "(14) the new tables appear in the project delete preview; (15) R2: the send under `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=<recorder>` → recorder sees nothing, pinned address used; (16) R8: a drip receiver → `error_class: timeout` at ≈ 5 s; (17) R5: injected clock, attempt 3 at +6 min verified by p2's 5-minute verifier, `webhook-id` equal across attempts; (18) R6: the first attempt leaves < 2 s after the crossing ingest; jobs off on the only instance → delivery stays `pending` and the System row says so; (19) R4: a project with 1-day usage retention and spend spread over the month keeps its full month-to-date spend after a retention run; (20) R15: a SQL-pinned boundary (`SET` a fixed `now()` via a transaction-start trick or a clock function) files a 23:59:59.999 crossing in December; (21) R14: swapped box columns and a re-created project id refused; (22) R17: `rotate` with a server running another current key id → `ROTATE_SERVER_KEY_MISMATCH`; two rotations inside the keep window, a dump from before the first opens with the list; (23) R10: §15 leak test with an unparsable token URL and URLs failing DNS and TLS.")
rep("Month boundary in session time zone;", "Month boundary in session time zone; period computed in JS (R15);")
rep("mapped-IPv6 unmapping removed;", "IPv6 answers checked only against an IPv6 list without the `2000::/3` allow rule (R9/R11); `dns.lookup` with `all: false` (first address only; the mixed public/private test goes red); re-check on send removed (save-time only); default `globalAgent` instead of an explicit agent (R2); the idle `timeout` option instead of `AbortSignal.timeout` (R8); URL parse error rethrown or logged (R10); timestamp reused across attempts (R5); sender only on the 60 s job tick (R6); plain retention cutoff for `usage` (R4); AAD without column or `created_at` (R14);")
rep("sender pool without the reserved worker (D14 test must go red; p8 shows the per-project cap alone stays slow)",
    "a shared cap of 2 instead of 1-per-project with cap 16 (D14 test goes red; p9: 3,512 ms with 15 hanging)")
# §14 bench (R12)
rep("and the budget query's own p99 ≤ 30 ms at 10 concurrent ingests (p4: 26 ms on a laptop). Reverse condition: miss → covering index (D3).",
    "The budget query's p99 at 10 concurrent ingests is **logged, not gated** (the Console pitfalls: latency gates on a shared laptop are noise; the reviewer measured 28–42 ms on the existing index); with D17's covering index both runs measured 18 ms. The gated safety properties are separate tests: the ack carries `budget` and includes the batch's own spend, and D15's failure path.")
# §15 (R10, R17)
rep("- **Server log:** request logging already omits bodies;",
    "- **URL errors (R10, p10):** `new URL(bad)` throws with the whole URL in an enumerable `input`, which pino's error serializer prints. The route parses inside its own `try` and answers `400 WEBHOOK_URL_REFUSED` with a reason class (`unparsable`, `not_https`, `blocked_address`, `dns`, `tls`) — never the error object, never rethrown, never logged; the sender stores `error_class` only. Leak test plants an unparsable URL with a token, one failing DNS and one failing TLS, then greps the server log, the problem answer, the audit row and `webhook_deliveries`.\n- **Server log:** request logging already omits bodies;")
rep("After `secrets rotate`, keep `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS` set until every dump older than the rotation is pruned",
    "Rotation follows D8's order (set keys → restart → `rotate` → keep old keys). Keep each old key in the `STEWARD_CONSOLE_SECRET_KEY_PREVIOUS` list until every dump older than its rotation is pruned")
# §17 (R1)
i0 = s.index("## 17. Migration, compatibility and rollout\n"); i1 = s.index("## 18. UI journeys")
s = s[:i0] + """## 17. Migration, compatibility and rollout
Expand-only migration 0006 (new tables, two nullable columns, the covering index D17 — about 1 s on a year of the owner's usage, p11). Compatibility of **clients** runs both ways (§6.5), so the merge order is free; the release order follows the Console pitfalls: `console-v0.3.0` first (tag, image, anonymous pull, attestation, Release), then the SDK tag `v0.11.0` on its merge commit, the two Releases linking each other. No 0.2.x patch release (p6b: 0.2.0 stores the new deny fields).

**Rollback (R1, D18).** Console 0.2.0 **refuses to start** on a database that holds 0006 (`DB_NEWER_THAN_CODE`, review r3). The only rollback is the 0.2.0 image **plus the pre-migration dump** 0.3.0 takes before migrating. That path loses every budget limit, webhook, alert row and delivery, **and all telemetry ingested since the upgrade**. With it, SDK 0.11 apps see 0.2's acks without `budget` and `GET /v1/budget` 404 → `unsupported` → allow (an app that had a last-known `hard` keeps it only until its next successful answer). The 0.3.0 Release notes, `docs/console.md`'s upgrade section and the runbook say exactly this; the upgrade note recommends a manual `pg_dump` right before upgrading in addition to the automatic one. No new test: the released migrator already refuses.

""" + s[i1:]
# §20
rep("7. D14: webhook sends in a pool of 2, at most 1 in flight per project, one worker reserved for projects whose last attempt did not fail.",
    "7. D14 (R3): at most 1 send in flight per project, pool cap 16; above 16 hanging receivers a healthy delivery waits one 5 s deadline.")
rep("10. Release order `console-v0.3.0` then `v0.11.0`; no 0.2.x patch release (p6b).",
    "10. Release order `console-v0.3.0` then `v0.11.0`; no 0.2.x patch release (p6b).\n11. D18 (R1): rollback = 0.2.0 image + pre-migration dump, losing budget config, webhooks and telemetry since the upgrade; 0.2 is not made tolerant of 0006.\n12. D16 (R4): usage retention never deletes current-month rows.\n13. D17 (R12): covering index in 0006; the budget-query latency is logged, not gated.\n14. D8 (R17): `…_PREVIOUS` is a list; rotation order fixed.\n15. R18: 401/403 leave the guard's last-known state unchanged.")
open(p, 'w').write(s)
print('ok')
