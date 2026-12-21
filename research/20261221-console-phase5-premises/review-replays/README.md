# Phase 5 plan review — reviewer replays

Review: `reviews/20261221T152000Z-butler-console-v1-phase-5-plan-review.md` (plan r2).

Node 24.24.0 (the image's version) and 24.12.0 (the SDK's version), from nvm. Embedded PostgreSQL 17.12 on 127.0.0.1:55432 with throwaway databases `rv5_p4` and `rv5_p6b`; both were dropped at the end and the server was stopped. Docker is off, so there is no image replay.

## Author probes replayed (scripts in the parent folder, outputs here in `out/`)

| Probe | Command (from the repo root unless noted) | Output |
|---|---|---|
| p1, p2, p3, p8 | `node research/…/pN-*.mjs` on 24.24 and 24.12 | `out/pN-*.v24.24.txt`, `out/pN-*.v24.12.txt` |
| p3b | `node research/…/p3b-https-pin.mjs <dir with a self-signed good.test key.pem/cert.pem>` | `out/p3b-https-pin.v*.txt` |
| p5, p7 | `node --import tsx research/…/pN-*.ts` | `out/p5-*.v*.txt`, `out/p7-*.v*.txt` |
| p4 | `psql -d rv5_p4 -f research/…/p4-mtd-spend.sql` | `out/p4-mtd-spend.txt` |
| p4b | from `console/server`: `PGHOST=127.0.0.1 PGPORT=55432 PGUSER=postgres PGDATABASE=rv5_p4 node research/…/p4b-mtd-concurrent.mjs`, run twice per index variant | `out/p4b-mtd-concurrent.{existing,covering}-index.txt` |
| p6b | `bash review-replays/r3-released-server.sh <repo> <out>` (part 1) | `out/p6b-route.v24.24.txt`, `out/p6b-route-rows.v24.24.txt`, `out/r3-server-0.2.0.log` |

Every replay matches the author's output once ports, timings and random key ids are normalised. The one exception is p4b's existing-index p99, which reads 28–42 ms against the author's 26 ms (review R12).

## New probes

| Script | What it shows | Output |
|---|---|---|
| `r1-sender-isolation-many.mjs` | p8's scheduler with 3 and 5 hanging projects: (c) delays the healthy project by 2 and 4 timeouts; (d) 1 per project with no shared cap → ~0 ms (R3) | `out/r1-*.v24.24.txt` |
| `r2-ssrf-edges.mjs` | (A) p3's list allows `::/96`, SIIT, `64:ff9b:1::/48`, Teredo, `100::/64` (R9); (B) `net.BlockList` maps `::ffff:` to IPv4 rules by itself (R11); (C) `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY` sends CONNECT by name and skips the pinned lookup, while an explicit `https.Agent` does not (R2); (D) `ERR_INVALID_URL` carries the raw URL in enumerable `input` (R10) | `out/r2-*.v24.24.txt`, `out/r2-*.v24.12.txt` |
| `r3-released-server.sh` | released 0.2.0 (from source, logins and jobs off): p6b replay, then 0006 marked applied → 0.2.0 exits `DB_NEWER_THAN_CODE` (R1) | `out/r3-released-server.txt`, `out/r3-server-0.2.0-after-0006.log` |
| `r4-slow-drip.mjs` | `http.request({timeout})` is idle-only: a drip receiver keeps it open 3.9 s past a 1 s "timeout"; `AbortSignal.timeout` ends it at 1 s (R8) | `out/r4-*.v24.24.txt`, `out/r4-*.v24.12.txt` |

Check the files with `shasum -a 256 -c MANIFEST.sha256` from this folder.

## r3 diff check (`out-r3/`)

| Probe | Command | Output |
|---|---|---|
| p9, p10 (author, r3) | `node research/…/p9-sender-r3.mjs`, `node research/…/p10-guard-box-sign-r3.mjs` on 24.24 and 24.12 | `out-r3/p9-*.v*.txt`, `out-r3/p10-*.v*.txt` — match the author apart from timings |
| p11 (author, r3) | `psql -d rv5_r3_p11 -f research/…/p11-retention-period-r3.sql` | `out-r3/p11-retention-period-r3.txt` — identical rows; index build 954 ms (author 1,081) |
| `r5-sender-pool-aad.mjs` (new) | `PGHOST=127.0.0.1 PGPORT=55432 PGUSER=postgres PGDATABASE=rv5_r3_r5 node review-replays/r5-sender-pool-aad.mjs` | `out-r3/r5-*.v*.txt`: (A) holding the row lock during a 5 s send with 16 in flight cuts concurrent ingest from ~400 to 148 requests, and the pool wait rises 0 → ~305 ms (review N1); (B) `created_at` spellings differ: only a ms UTC `to_char` equals node-pg's `toISOString()` (N2) |

Databases `rv5_r3_p11` and `rv5_r3_r5` were left for the owner to drop.
