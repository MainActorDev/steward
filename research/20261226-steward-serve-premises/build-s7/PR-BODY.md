## steward serve S7 — the SDK on npm (publish-ready; nothing published)

Plan `plans/20261225T235403Z-steward-serve-plan.md`, OQ3 (a) (approved: publish the SDK to npm as stage S7 before
S6's release) and §16 (`fastify` in `dependencies`, `openai` JS dev-only). No tag, no publish, no npm credentials used.
Version unchanged (0.16.0); proposed first npm release: **0.17.0**, the serve release (S6's tag).

### What ships

`pnpm pack` builds `dist/` (`tsc -p tsconfig.build.json`: JS + `.d.ts` + declaration and source maps, `.ts` specifiers
rewritten) and writes a tarball whose `exports`, `main`, `types` and `bin` point there (`publishConfig`):

- the ten subpaths `.`, `telemetry/events`, `telemetry/codes`, `telemetry/hooks`, `telemetry/pricing`,
  `telemetry/otel-names`, `console/redact`, `console/eval-contract`, `net/address-guard`, `serve/client`, plus
  `./package.json`; types before default in every entry;
- bins `steward` (serve), `steward-eval`, `steward-prices` (`steward-mcp` stays a repo tool: it serves `demo/`);
- 452 files, 1.06 MB: `dist/`, `src/` (the maps point into it), `grammars/`, README, LICENSE, package.json. No tests,
  plans, research, sketches, `console/` or `demo/`.

The repo itself keeps `exports`/`bin`/`main` at `src/`: the Console server, its tests, its e2e setup and its image
import SDK subpaths from source through `tsx`, and git-tag users keep today's layout (pnpm's documented
`publishConfig` override). Publishing the directory is refused by `prepublishOnly`; the workflow publishes the tarball.

### Proof, as a consumer gets it

`scripts/package-smoke.ts <tarball>`: a throwaway project installs the tarball with npm (a copy, no links), then:
subpath imports from plain `node`, an unexported path refused, both tree-sitter grammars found and parsing, a strict
TypeScript consumer against the built declarations (`skipLibCheck` off; NodeNext and Bundler), and the published bin:
`npx steward serve agents.js`, `npx @mainactordev/steward serve agents.ts` (Node's type stripping, no `tsx`) and a
full-TS entry under `NODE_OPTIONS='--import tsx'`, each answering `/healthz`, a native run against a MockProvider and a
run through the TS serve client, then stopping on SIGTERM; the full-TS entry without a loader is refused with
`SERVE_ENTRY_INVALID`. **29/29 on Node 24.12.0 and 24.24.0** (outputs in `build-s7/`). The README's quickstart snippet
runs as written with `node app.ts` on both.

### CI

- `check.yml` → new `package` job (Node 24.12.0 and 24.24.0): install, `pnpm pack`, the smoke test. Never publishes.
- `publish.yml` (new): only a `vX.Y.Z` tag starts it. `permissions: {}` at the top; the job reads the repo and mints
  the OIDC token (`id-token: write`); environment `npm`; every action pinned by commit; a guard (tag = `package.json` =
  `STEWARD_VERSION`, commit on `main`), install, typecheck, pack, the smoke test, then
  `npm publish <tarball> --provenance --access public` (trusted publishing by OIDC; `NPM_TOKEN` as fallback).

### Before the first release (owner)

Create the repository environment `npm` (a required reviewer is optional), then either set the package's trusted
publisher on npmjs.com (repository `MainActorDev/steward`, workflow `publish.yml`, environment `npm`) or, if npm needs
the package to exist first, put an automation token in that environment's `NPM_TOKEN` secret for the first publish,
then switch to trusted publishing and delete the secret.

### Changes beyond the brief (recorded in the plan's S7 record)

- `@types/better-sqlite3` moves to `dependencies`: the built declarations use its types, and a strict consumer failed
  without it (TS7016). The TypeScript handbook's publishing rule; a test pins it for every package the declarations
  import. Lockfile: that 6-line move only.
- `src/package-root.ts`: the bin's Node gate and the swift grammar read files from the package root found by name, not
  fixed `../../` paths that miss in `dist/` (from npm, `steward serve` would have failed at startup).
- `docs/serve.md` said the bin runs entries under `tsx`; the published bin runs plain Node (erasable TS works; full TS
  under `--import tsx`). Fixed and proven by the smoke test.

### Tests

- New: `package-root.test.ts`, `package-manifest.test.ts` (incl. building the declarations), `publish-workflow.test.ts`,
  `scripts/package-smoke.ts` (29 checks per Node).
- Breaks: 16/16 red; three of them (the old `../../package.json` read, the old grammar path, the bin without its
  shebang) only by the smoke test: the unit tests, run from source, stay green.
- Final suites: see the plan's S7 record (SDK with its Postgres legs, Console server against Postgres, console-web
  typecheck and build, the strict consumer check of `src/`).
- The Console image wasn't built locally (Docker's registry proxy fails DNS here); the `console` CI job builds it. S7
  doesn't touch the Dockerfile.
