# Serve contract: `POST /v1/serve/authorize`

`authorize.json` pins the Console side of `steward serve` (Console phase 9, D13, §6.4 of
`plans/20261224T143000Z-butler-console-v1-phase-9-plan.md`): the request, every answer and the cases that answer
`{ "active": false }`. The Console route (stage 9.3) is tested against it, and a later `steward serve` client is built
against it. There is no SDK client yet: its only caller, `steward serve`, gets its own design first.

The model is OAuth 2.0 token introspection (RFC 7662): the caller authenticates itself, an inactive key is an ordinary
answer and not an error, and the answer never says why a key is inactive.

## Who sends what

| Role | Who | Key |
|---|---|---|
| **Caller** | the `steward serve` process of project P | its **own `ingest` key** of P (the key it sends events with), in `Authorization: Bearer` |
| **Checked key** | the end user or app calling `steward serve` | the **`serve` key** it presented, in the body: `{ "key": "stw_…" }` (at most 1,024 bytes) |

## Answers

| Answer | When |
|---|---|
| `200 { active: true, projectId, keyId, budget, keyBudget, limits }` | the checked key is a live `serve` key of the caller's project; `budget` is the same block `GET /v1/budget` answers for that project; `keyBudget` and `limits` are the key's own (below) |
| `200 { active: false }` | **one body for every reason**: unknown key id, wrong secret, malformed key, revoked, a key of scope `ingest` or `evals`, a serve key of another project |
| `400 SERVE_INVALID` | the body is not `{ key: string }` (about the shape only, never about the key) |
| `413 BODY_TOO_LARGE` | the body is over 1,024 bytes |
| `401 KEY_INVALID`, `403 KEY_SCOPE`, `429 RATE_LIMITED` | about the **caller's** key, as on every other `/v1` route |
| `415 UNSUPPORTED_MEDIA_TYPE` | the body is not `application/json`, or has a `Content-Encoding`, as on every other `/v1` route |
| `503 DB_UNAVAILABLE` (or `DB_BUSY`) + `Retry-After` | the Console could not read the key or the budget (stage 9.3); retry after `Retry-After`, do not cache it, and keep the last known answer meanwhile (the fail-open stance below) |

Error answers are problem JSON (RFC 9457) with a `code`; the `code` is the contract, the `detail` text may change.
Like every route, it can also answer `500 INTERNAL` on a Console bug; treat it as a `503`.
Fields other than `key` in the body are ignored. The `budget` block may gain optional fields (it carries `allSpentUsd`
from Console 0.7.0, spend of all apps; `spentUsd` is the spend the hard limit counts); a client ignores fields it does
not know.

## The key's own budget and limits (Console 0.9.0)

From Console 0.9.0 (steward serve stage S4) an active answer also carries two fields about the checked key:

- `keyBudget`: the key's own monthly budget block, with the same fields and the same split as `budget`, counting only
  the spend of runs started with this key. `spentUsd` is what its hard limit counts and `allSpentUsd` is all of it;
  `state` follows the key's own limits (`none` when it has none; a hard limit of `0` is `hard` at any spend: every run
  with the key is refused). While `state` is `hard`, it also carries `refusedUntil`: the start of the next budget month
  (UTC, equal to `periodEnd`), when new runs with the key are allowed again.
- `limits`: the rate limits set on the key, `runsPerMinute` and `concurrentRuns`, each a positive integer. An unset
  limit is absent and serve applies its own default; `{}` means no limit is set on the key.

`steward serve` refuses a new run with `429 BUDGET_EXCEEDED` when `budget` or `keyBudget` is `hard`. An answer without
`keyBudget` comes from a Console before 0.9.0: per-key budgets and limits are off, and serve says so once at startup.

## Cache rules (D13)

The answer carries `Cache-Control: private, max-age=60` (`max-age=5` on `active: false`), but HTTP caches do not reuse
answers to a POST, so the header is only a hint. The rules a client follows are these:

- Cache an `active: true` answer for **at most 60 seconds**. A revoked serve key can therefore keep working for up to
  60 seconds at a `steward serve` process; that is the trade-off RFC 7662 §4 describes between revocation delay and
  load on the server.
- Cache an `active: false` answer for **at most 5 seconds**, so a key created a moment ago works within 5 seconds.
- Key the cache by the **SHA-256 of the presented key**, never by the key itself, and never log either key.
- The `budget` inside a cached answer can be up to 60 seconds old, so a hard limit crossed in that window is seen late.
  This is the same "fail open" stance as the SDK's budget guard: when the Console cannot be reached, the last known
  state stands and calls are allowed.
- Do not cache `400`, `401`, `403`, `413`, `429` or `503` answers as if they were about the checked key: they are about
  the request, the caller or the Console. On a `503`, retry after its `Retry-After` and keep the last known answer
  meanwhile, within the fail-open stance above.

## The change rule

Adding an optional field keeps `v1`; renaming or removing one, or changing its meaning, needs `v2`.
`test/contracts-serve.test.ts` checks the fixture's shape, that its `budget` block passes the SDK's own budget parser,
and that this README states the cache rules.
