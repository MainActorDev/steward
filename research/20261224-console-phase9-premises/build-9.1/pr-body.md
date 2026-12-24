## Steward 0.15.0 — reach subpaths, the LiteLLM parser, `isCostUsd` and the serve contract (phase 9, stage 9.1)

Plan: `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §12 (stage 9.1), §6.2, §5.1 D7/D13, §6.5 V13, OQ6 (c). The first commit adds the approved plan, its review and the research.

SDK-only stage that prepares Console 0.7.0 (OpenTelemetry receiver, model prices, serve keys). **No loop, exporter or event change**; `contracts/events/v1` is untouched, so no Console server suite run is needed.

### What changes
- **New subpaths** (the Console server reaches the SDK only through subpaths):
  - `@mainactordev/steward/telemetry/pricing`: `costOf`, `normalizeUsage`, `pricingFor`, `parseLiteLLMPrices`, `LiteLLMImportError`, `LITELLM_MAX_MODELS`, `LITELLM_MODEL_NAME_MAX`, `PRICE_PER_MTOK_MAX`; types `PriceTable`, `Pricing`, `LiteLLMPrices`, `LiteLLMImportCode`.
  - `@mainactordev/steward/telemetry/otel-names`: `OTEL`, `OPERATION`.
  - Both are erasable TS that plain `node` loads, hand out the same objects as the package index, and import nothing at run time outside their own files.
- **`isCostUsd`** on the existing `./telemetry/events` subpath: the event wire's cost rule (finite number ≥ 0), identical to the Console's `/v1/events` schema on the r3-q1 table (13 values). It has no upper bound. The 1,000,000 USD bound on a kept OTLP cost belongs to the 9.2 mapper.
- **`parseLiteLLMPrices(json)`** is a pure parser (no registry, no `node:fs`) that returns `{ table: ReadonlyMap, skipped }`.
  - **Entries it skips:**
    - the names `__proto__`, `constructor` and `prototype`, and LiteLLM's documentation entry `sample_spec` (priced 0 in the real file);
    - empty names, names with control characters, and names over 200 code points;
    - prices that are not finite numbers ≥ 0, or that are over 1,000,000 USD per million tokens;
    - entries with a cache price that is present but invalid.
  - **Files it refuses as a whole:** more than 30,000 entries (about 4× today's real file, 7,774 entries / 6.3 MiB; the 9.2 import route takes up to 32 MiB) (`IMPORT_TOO_MANY`, before any entry is read), or a file that is not a JSON object (`IMPORT_INVALID`).
  - `importLiteLLMPrices` (the `steward-prices` CLI) now reads files through it.
- **`contracts/serve/v1/`**: the `POST /v1/serve/authorize` contract (request, every answer, the seven `active: false` cases) and its README with the client cache rules: positive answers ≤ 60 s, negative ≤ 5 s, keyed by SHA-256 of the key, budget staleness stated next to the fail-open stance.
- **`BudgetBlock.allSpentUsd`** (optional, OQ6 c): left out when unreadable, and the block stays usable.
- **Docs and version:** `docs/telemetry.md`, `docs/console.md` "Reach (SDK 0.15.0)", the README docs map, a CHANGELOG `[Unreleased]` entry, and version 0.15.0.

### Verification
- **New tests:**
  - `test/subpath-pricing.test.ts`: 25 tests.
  - `test/prices-litellm.test.ts`: 49 tests, including a synthetic LiteLLM-shaped file (`test/fixtures/litellm-sample.json`: 21 invented `example-*` entries in the real file's layout; nothing copied from LiteLLM's file) with its 13 kept and 8 skipped pinned. The real file (7,774 entries; 5,321 kept, 2,453 skipped) was a scratch probe only.
  - `test/contracts-serve.test.ts`: 17 tests.
  - The r3-q1, r4-a (1) and r3-q6 (b) value tables are tests.
- **The stage's files plus their neighbours** (8 files, 129 tests) are green on Node 24.12.0 and on 24.24.0.
- **Full `pnpm check` on Node 24.12.0** (`--maxWorkers=2`): tsc is clean; 81 test files, 948 passed and 6 skipped (after the cap follow-up). The skips are the env-gated Postgres storage leg and the live-model eval test, as on `main`.
- **Deliberate breaks: 44/44 red** (2 added by the cap follow-up). Each mutation was restored in a `finally` and hash-checked, and counted red on failed tests or failed files. The list is in `research/20261224-console-phase9-premises/build-9.1/mutations.json`, the results in `break-results.json`.
  - The set covers §12's four breaks plus one or more per new rule: same-object exports, the import walk, erasability, `isCostUsd`, each parser refusal, the bound, the prototype guard, the early 30,001-model refusal, the budget field, and the fixture's and README's rules.
  - **One mutation stayed green at first:** a wrapper of the parser on the subpath. The test now also pins those exports to the parser module's own objects, and the re-run is red.

### Deviations (accepted by the owner)
`src/console/budget.ts` changed for OQ6 (c); the tests are in three files; the index exports the new names; the CLI's importer reads through the parser; the serve README sits in `v1/`. Each one, with its reason, is in the plan's "Implementation record (9.1)".

### Release
Merge order 9.1 → 9.2 → 9.3 → 9.4. Tag `v0.15.0` on the merge commit after `console-v0.7.0` (phase release order).
