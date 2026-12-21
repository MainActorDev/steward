# Stage 5.2 build progress (Console server: budgets and alerts)

Branch `console/5.2-server-budget`, built on `console/5.1-sdk-budget`. Not pushed.

## Chunk plan

- **A:** migration 0006 + console_settings + secret box + budget query + ack block + GET /v1/budget + D16 retention change, with Done-when tests 1, 2, 13, 19, 20 and the box parts of 5/21.
- **B:** alert evaluation + webhook sender (claim/send/record), SSRF guard, signing, retries, jobs-off behaviour, test-webhook route; Done-when 3, 4, 6, 7, 12, 15, 16, 17, 18, 23, 24.
- **C:** `secrets rotate` CLI + console_settings key id, /api routes + roles matrix, delete preview, key-health 'last budget check' column, leak checks, bench; Done-when 5, 8, 9, 10, 11, 14, 21, 22.
- **D:** break round.
- **E:** docs, plan implementation record, PR body.

## Chunk A steps

- [ ] A1 migration 0006 (+ migrate test on a 0.2.0-shaped database with data) — DW 1
- [ ] A2 config: `STEWARD_CONSOLE_SECRET_KEY` / `_PREVIOUS` (list ≤ 4), invalid key refuses start without echo; missing = webhooks off
- [ ] A3 secret box `src/webhooks/box.ts` (seal/open, `webhookAad()`, `CREATED_US_SQL`, kid) — box parts of DW 5/21
- [ ] A4 budget query `src/budget/spend.ts` (spend + period in one statement, 6-dp rounding) — DW 20
- [ ] A5 ack block + `GET /v1/budget` + D15 — DW 2, 13
- [ ] A6 retention floor for usage (D16/N3) — DW 19
- [ ] A7 end-of-chunk gates; numbers below

## Decisions

(added per step)

## Commits

(added per step)

## Gate numbers

(end of chunk)
