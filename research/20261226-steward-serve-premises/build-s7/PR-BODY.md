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
- 455 files, 1.06 MB: `dist/`, `src/` and the three bins' sources (every source map resolves), `grammars/`, README,
  LICENSE, package.json. No tests, plans, research, sketches, `console/` or `demo/`.

The repo itself keeps `exports`/`bin`/`main` at `src/`: the Console server, its tests, its e2e setup and its image
import SDK subpaths from source through `tsx`, and git-tag users keep today's layout (pnpm's documented
`publishConfig` override). Publishing the directory is refused by `prepublishOnly`; the workflow publishes the tarball.

### Proof, as a consumer gets it

`scripts/package-smoke.ts <tarball>`: a throwaway project (its own `package.json`, checked before any install) installs
the tarball with npm (a copy, no links), then: every shipped map's sources present, subpath imports from plain `node`,
an unexported path refused, both tree-sitter grammars found and parsing, a strict TypeScript consumer against the built
declarations (`skipLibCheck` off; NodeNext and Bundler), and the published bin: `npm exec -- steward serve agents.js`,
`npx @mainactordev/steward serve agents.ts` (Node's type stripping, no `tsx`) and a full-TS entry under
`NODE_OPTIONS='--import tsx'`, each answering `/healthz`, a native run against a MockProvider and a run through the TS
serve client, then stopping on SIGTERM; the full-TS entry without a loader is refused with `SERVE_ENTRY_INVALID`.

It also runs **the README's quickstarts verbatim**, read from README.md (blocks marked `<!-- smoke:… -->`): `mkdir
my-agent && cd my-agent`, `npm init -y`, `npm pkg set type=module`, `npm install` (the tarball), `node app.ts` printing
the README's own line, both files type-checked strictly, then the serve block (`export STEWARD_SERVE_KEY=…`,
`npx @mainactordev/steward serve ./agents.ts`) and its curl. **52/52 on Node 24.12.0 and 24.24.0** (outputs in
`build-s7/`).

### CI

- `check.yml` → new `package` job (Node 24.12.0 and 24.24.0): install, `pnpm pack`, the smoke test. Never publishes.
- `publish.yml` (new): only a `vX.Y.Z` tag starts it; `permissions: {}` at the top; every action pinned by commit.
  - `build` (`contents: read`): guard (tag = `package.json` = `STEWARD_VERSION`, commit on `main`), install,
    typecheck, `pnpm pack`, the smoke test on Node 24.24.0, upload the tarball + its sha256.
  - `smoke-minimum` (`contents: read`): the same tarball, sha256 checked, through the smoke test on Node 24.12.0.
  - `publish` (environment `npm`, `id-token: write` only): download, check the sha256 against `build`'s job output,
    set up Node 24.24.0, print the auth path, pick the dist-tag (`latest`, or `latest-0.Y` / `latest-X` for a backport below
    `latest`), `npm stage publish <tarball> --provenance --access public --ignore-scripts --tag <dist-tag>`. No checkout, install or project code while the OIDC token can be minted (a test asserts it).
    A maintainer approves the staged version with 2FA; the run summary prints the tarball's SHASUM to compare.
  - Auth: trusted publishing (OIDC) by default, no token in reach. The first publish (npm can't set a trusted
    publisher before the package exists) runs only when the `npm` environment's variable `NPM_BOOTSTRAP` is `true`,
    with a stage-only granular token in `NPM_TOKEN`, refuses once the package has a released version, and stops on any
    registry error other than npm's E404 (fails closed).
- pnpm is pinned everywhere by `packageManager: pnpm@10.34.10`.

### Releasing: the owner's runbook

The full runbook, with what npm's docs say (quoted, with URLs and dates), is
[`docs/releasing.md`](../../../docs/releasing.md). In order:

1. Claim the npm scope: create the npm organization `mainactordev` (the registry has no user or org of that name
   today) unless your npm user is `mainactordev`.
2. Turn on 2FA on your npm account.
3. GitHub → Settings → Environments → New environment `npm`: **Required reviewers** (the maintainers, Prevent
   self-review), Deployment branches and tags → Selected branches and tags → tag rule `v*`.
4. GitHub → Settings → Rules → Rulesets → New tag ruleset `release tags`: Active, bypass Repository admin, target
   `v*`, Restrict creations, updates and deletions, Block force pushes.
5. npmjs.com → Access Tokens → Generate New Token: 7 days, **Read and write (stage only)**, only `@mainactordev`, no
   organizations, Bypass 2FA unticked.
6. GitHub environment `npm`: secret `NPM_TOKEN` = the token, variable `NPM_BOOTSTRAP` = `true`.
7. Tag `v0.17.0`, approve the deployment; the log says `npm auth: bootstrap token …` and the version is staged.
8. npmjs.com → Staged Packages → the SHASUM equals the run summary's → Approve (2FA).
9. Close the bootstrap: delete `NPM_TOKEN` and `NPM_BOOTSTRAP`, delete the npm token, then the package's Settings →
   Publishing access → **Require two-factor authentication and disallow tokens**.
10. Every later release: within 2 days before the tag (an unused configuration expires), add the trusted publisher
    (package Settings → Trusted Publisher → GitHub Actions: `MainActorDev`, `steward`, `publish.yml`, environment
    `npm`; leave npm publish unticked, so stage only); then tag, approve the deployment and approve the staged version
    with 2FA. Later releases: only the tag and the two approvals. Approve each staged version the same day (npm's docs
    don't say whether a pending stage counts toward a new trusted publisher's 2-day window).

### Changes beyond the brief (recorded in the plan's S7 record)

- `@types/better-sqlite3` moves to `dependencies`: the built declarations use its types, and a strict consumer failed
  without it (TS7016). The TypeScript handbook's publishing rule; a test pins it for every package the declarations
  import. Lockfile: that 6-line move only.
- `src/package-root.ts`: the bin's Node gate and the swift grammar read files from the package root found by name, not
  fixed `../../` paths that miss in `dist/` (from npm, `steward serve` would have failed at startup).
- `docs/serve.md` said the bin runs entries under `tsx`; the published bin runs plain Node (erasable TS works; full TS
  under `--import tsx`). Fixed and proven by the smoke test.

### Review S7 fixes (High 2, Medium 2, Low 4)

| id | fix | commit |
|---|---|---|
| H1 | `publish.yml` split: build and both smoke legs without the OIDC token; the `publish` job downloads, verifies the sha256 and stages, running no project code (asserted by a test) | `441cdd4d` |
| H2 | npm's docs checked (quoted with URLs and dates in `docs/releasing.md` and the plan's S7 record); staged publishing on Node 24.24.0 (npm 11.21.3; 24.12.0's npm 11.6.2 has no `stage`); the owner's runbook | `441cdd4d`, `f58472dc`, `dc2bac85` |
| M1 | the token path only when `NPM_BOOTSTRAP` is `true`, only before a released version exists (a placeholder `0.0.0-stage` from a rejected first stage doesn't count), the run prints the auth path; the runbook ends with "Require two-factor authentication and disallow tokens" | `441cdd4d`, `f58472dc` |
| M2 | README: `npm init -y`, `npm pkg set type=module`; the smoke test runs the README quickstarts verbatim, serve entry included; consumer dirs must be their own npm project before any install | `205b6d5c` |
| L1 | `npx @mainactordev/steward serve` everywhere; a test forbids a bare `npx steward` in docs, workflows and the smoke script | `205b6d5c` |
| L2 | the bins' sources ship, so every source map resolves (checked over all 180 maps) | `b50e1342` |
| L3 | `packageManager: pnpm@10.34.10`; no `pnpm/action-setup` sets its own version | `f27fd8b3` |
| L4 | required reviewers on `npm` and a `v*` tag ruleset in the runbook (owner settings) | `dc2bac85` |

### Review S7 diff check fixes (3 new: Medium 1, Low 2)

| id | fix | commit |
|---|---|---|
| N1 | `npx --no -- steward-eval …` in docs/console.md and the Console's empty-evals CI snippet (and its Copy command): npm's npm-exec docs, "When standard input is not a TTY or a CI environment is detected, --yes is assumed", and `--no` declines the install, so a CI job without the SDK fails instead of running a stranger's `steward-eval` with the Console key. A test bans any downloadable bare `npx steward`/`steward-*` in docs, README, workflows, console/web source, bin/ and the smoke script. G5: the Linux `ev-list-empty-1280-light.png` and `ev-list-empty-375-light.png` baselines are deleted for CI to re-capture; the darwin pair re-minted | `ba6a9018` |
| N2 | the bootstrap check fails closed: only npm's E404 means "not on npm" | `8147e519` |
| N3 | a backport below `latest` is staged with `--tag latest-0.Y` / `latest-X` (npm's own `latest-6` convention); runbook lines for backports and for approving the stage the same day | `5fa993b5` |

**CI note:** the `console-web` job will report G5 `ev-list-empty` 1280 and 375 as skipped with the capture attached
(no Linux baseline); commit those two captures as the new baselines after a look.

### CI fix: the package jobs hung (run 52115875754)

On Linux, `npx`/`npm exec` run the bin as `sh -c '…'`, and Debian/Ubuntu's dash forks that command (Debian patch 0004;
macOS' `sh` execs it). npm forwards SIGTERM to its child only (`@npmcli/run-script` signal-manager): the shell died,
npm re-raised the signal on itself (exit `null`), and serve never got it. It lived on as an orphan holding the smoke
script's pipes, so the script never exited. Reproduced on macOS with a script shell that forks like Debian's dash.

- **Product:** under Docker, Kubernetes or systemd with `KillMode=process`, `npx … serve` therefore stops without
  draining. docs/serve.md "Stopping" and the README now say a supervisor runs the bin itself
  (`./node_modules/.bin/steward serve ./agents.ts`, `exec` in an entrypoint, Docker `CMD` exec form). This follows the
  Node.js Docker image's guide. Terminals (Ctrl-C signals the whole group) and systemd's default are fine.
- **Smoke test:**
  - Servers start in their own process groups, and the npm legs run under the Debian-like shell.
  - The npm legs are stopped by signalling the whole group; the server must drain, and nothing may be left.
  - The bin itself and the README's production command must exit 0 on SIGTERM to their own pid.
  - Every group is killed in `finally`, the script exits after the summary, and a 12-minute watchdog backs that up.
- **CI:** `timeout-minutes` 15 on `package`, `build` and `smoke-minimum`; 10 on `publish`.
- **Commits:** `db1946f3`, `4ba00f39`, `e499e8ea`. Details, including what is verified and what isn't, are in the
  plan's S7 record.

### Tests

- New: `package-root.test.ts`, `package-manifest.test.ts` (incl. building the declarations and the docs' npx scan),
  `publish-workflow.test.ts` (incl. running the auth-mode step against a stand-in npm), `scripts/package-smoke.ts`
  (41 checks per Node).
- Review fixes: 22 more breaks, all red; diff-check fixes: 3 more, all red (`build-s7/breaks-review.jsonl`).
- Breaks: 16/16 red; three of them (the old `../../package.json` read, the old grammar path, the bin without its
  shebang) only by the smoke test: the unit tests, run from source, stay green.
- Final suites: see the plan's S7 record (SDK with its Postgres legs, Console server against Postgres, console-web
  typecheck and build, the strict consumer check of `src/`).
- The Console image wasn't built locally (Docker's registry proxy fails DNS here); the `console` CI job builds it. S7
  doesn't touch the Dockerfile.
