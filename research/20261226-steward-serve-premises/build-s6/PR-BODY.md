## steward serve S6 — the image, docs, release (plan §12f)

The last stage of the steward serve plan (`plans/20261225T235403Z-steward-serve-plan.md`). It adds the
`ghcr.io/mainactordev/steward-serve` image with its workflow, the docs, and the release commit for **Steward 0.17.0 and
Console 0.9.0**. Nothing is tagged or published: the owner's steps are in `docs/releasing.md`, "Cutting a release".

### What's in it

- **`serve/Dockerfile`**: three stages, all on `node:24.24.0-bookworm-slim`, pinned by index digest. Dependabot
  watches `/serve`.
  - `pack` runs on the build platform. It does a frozen install, then `pnpm pack`: the tarball npm users get, unpacked.
  - `deps` runs on the target platform. It installs the lockfile's production dependencies with no install script.
    better-sqlite3 13 bundles its linux-x64/arm64 binaries.
  - The runtime image holds the unpacked tarball plus those `node_modules`.
  - The entrypoint is `ENTRYPOINT ["/usr/bin/tini", "--", "node", "/app/dist/bin/steward.js"]` with
    `CMD ["serve", "--config", "/etc/steward/steward-serve.json"]`. The image runs as user `node`, uses `/data` as its
    working directory and volume, listens on `0.0.0.0:8787` (so a key is required), and has a `/healthz` health check.
- **`serve/smoke.sh`** runs on every pull request against the local build, and against the published digest:
  1. Without a key, the image refuses to start (`SERVE_OPEN_BIND`).
  2. With the config and a volume:
     - The process tree is checked: tini runs node on the bin, both as uid 1000.
     - One run against a mock model succeeds.
     - `docker stop -t 45` gives exit 0 and the "stopped" line.
     - After a restart, the run is still there.
  3. With an entry file under `/app/agents/` and a 5 s model call in flight: the stop waits for the run, and the run
     succeeds.
  4. With `STEWARD_SERVE_DRAIN_MS=1000` and a 30 s call: the stop exits 0 and the run is `interrupted` after a restart.
- **`.github/workflows/serve-image.yml`** uses `console-image.yml`'s pinned commits and helper digests, builds amd64 +
  arm64, and gives every job a timeout. No job that publishes reads the Actions cache.
  - Pull requests build both platforms and run the layout check (platforms, `dist/` built once, both SBOMs), then load
    amd64 and run `smoke.sh`. Nothing is pushed.
  - `publish` (main and `vX.Y.Z`) builds from scratch, **pushes by digest only** and attests that digest. A guard
    checks a release tag against `package.json` and `STEWARD_VERSION`.
  - `verify` runs on that untagged digest, on `ubuntu-latest` (amd64) and `ubuntu-24.04-arm` (arm64):
    - the index holds exactly two platforms, each with its SBOM attestation;
    - `gh attestation verify`;
    - this platform's SBOM lists better-sqlite3 and tini;
    - `smoke.sh` on the digest;
    - the image starts as `node`, `dist/` was built on the runner, and SQLite loads.
  - Only then does a tag job run:
    - `tag-main` sets `edge` and `sha-<commit>`;
    - `release` sets `X.Y.Z` and `X.Y` after the owner's approval in the `serve-image` environment, and only once npm
      has the same version.
- **Docs**:
  - `docs/serve.md` gets a section, "The image": run, Compose, configuration, the volume, entry files, MCP servers, and
    stopping with a 45 s grace (Docker's 10 s default cuts the drain short).
  - README: an image pointer, the docs table, and the npm install line with the 0.16.0 Git-tag line removed.
  - ROADMAP: serve moves to Built; the ACP row links serve.
  - CHANGELOG.
- **Release commit**:
  - SDK 0.17.0 in `package.json`, `STEWARD_VERSION` and the README badge.
  - The CHANGELOG release headings `[0.17.0] — 2026-12-28 — Steward 0.17.0` (compatibility) and `[0.9.0] — 2026-12-28
    — Steward Console 0.9.0` (upgrade and rollback); the old SDK history is now `[SDK X.Y.Z]`.
  - Fixes in `docs/console.md`:
    - The tag table's X.Y.Z row said `0.8.1` for `console-v0.9.0`.
    - "SDK tags never publish an image" is no longer true.
    - The rollback now names `DB_NEWER_THAN_CODE`.
  - `docs/releasing.md`: the owner's release checklist.

### Decisions

| Decision | Reason |
|---|---|
| The image runs the built `dist/` from the packed tarball, not `tsx` (§12f said tsx; the S7 record left it to S6) | It is what npm users run. Production images ship no runtime transpiler. The dev dependencies stay out. |
| Dependencies come from the lockfile (`--frozen-lockfile --prod --ignore-scripts`), not `npm install <tgz>` | The image is reproducible and its dependency set is reviewed. This is pnpm's documented Docker recipe, and the Console image does the same. |
| tini is PID 1, from Debian's package | The docker-node best practices, "Handling Kernel Signals": "Node.js was not designed to run as PID 1 … include Tini directly in your Dockerfile". It also reaps orphans left by MCP stdio servers. |
| tini runs without `-g` | serve must drain before its MCP children get a signal; it closes them itself afterwards. |
| The bin runs directly: node on `dist/bin/steward.js`, no npm, npx or shell | This is the PR #83 finding: npm's `sh -c` on Debian keeps SIGTERM from reaching serve. |
| User `node` (uid 1000), not a custom uid | The docker-node best practices, "Non-root User". It gives stdio MCP servers a home for their caches. |
| `FROM` lines are literal `tag@digest` | Dependabot's docker parser reads them and bumps the tag and digest together. The Console image pins only a tag (reported, not changed). |
| `/data` is the working directory; `STEWARD_SERVE_STORAGE` is not set | That variable would silently override the config's `storage`. |
| Entry files go under `/app/agents/` | `/app` is the package root, so `import '@mainactordev/steward'` resolves. Entries with their own dependencies need the user's own image (docs). |
| The tag filter is `v[0-9]+.[0-9]+.[0-9]+` | The same filter as `publish.yml`, so a pre-release tag starts neither workflow. |
| The image builds from the tagged source, not from npm | The image and the npm release don't wait on each other; both come from the same commit. |
| Push by digest, verify on both platforms, then tag; release tags gated (S6 review M2) | docker/build-push-action's push-by-digest recipe and the verify-then-promote practice. Release tags wait in the `serve-image` environment (as npm waits in `npm`) and are refused until npm has the version, so a rejected npm stage leaves no public image tag. |
| `cache-mode: none` and `no-cache` builds in every job that publishes (S6 review M1), here and in `console-image.yml` | zizmor's cache-poisoning remediation and GitHub's `cache-mode` key: a cache that a job on main can write must not reach a released image (the Ultralytics pattern). |
| An SPDX SBOM per platform in the image index (S6 review L2) | Docker's documented SBOM attestation, generated by BuildKit's Syft scanner pinned by digest. GitHub's provenance signs the index digest, which covers the SBOM manifests. |
| `image-check.py` gains `--marker` and `--what` | It is reused for the serve image's `dist/` marker. The default is unchanged. |

### Tests

- New test files: `test/serve-image.test.ts` (22), `test/serve-image-workflow.test.ts` (31) and `test/release.test.ts`
  (11). Extended: the Console's `workflows.test.ts` (24) and `dependabot.test.ts` (2). Each was red first.
- Breaks: 50 for the stage (`breaks-s6.jsonl`) and 27 for the review fixes (`breaks-s6-review.jsonl`), all red.
- **The image, built and run on this Mac** (linux/arm64, native; `docker pull` works here since the review):
  - `serve/smoke.sh` on it: SMOKE OK in 15 s. It covered the no-key refusal, the real `/proc` tree (tini → node,
    uid 1000), a run, the restart on the same volume, a drain that waited 4 s for a run in flight, and a 1 s drain
    leaving the run `interrupted`.
  - The pinned SBOM scanner listed better-sqlite3 and tini (397 packages).
  - The SQLite probe printed `arm64 node … sqlite-ok`.
  - amd64 was not built here (no emulation); CI covers it.
  - The image, the dedicated builder and its cache, and the BuildKit image were removed; the shared build cache was
    untouched.
- Earlier, before Docker could pull, the image's layout was reproduced on macOS and `smoke.sh` was run through a fake
  `docker` (SMOKE OK; drain 0, a 1 s grace and an npm PID 1 each red). The fake-docker run passes again after L1.
- shellcheck 0.12.0 is clean; it found a real `grep -q` pipefail race in `smoke.sh` (fixed in `ace555fa`). actionlint
  1.7.12 is clean except for `cache-mode`, which it doesn't know yet (checksums of both tools verified).
- Final suites: SDK 130 files, 1,638 passed, 1 skipped (Postgres legs on); Console server 153 files, 1,455
  passed; console-web typecheck and build green; the package smoke test on the 0.17.0 tarball 52/52 on Node 24.24.0
  and 24.12.0. They ran one at a time, `--maxWorkers=4`, after the host's load fell below 5.

### What CI must prove (not provable here)

- GitHub accepts `cache-mode: none` (the PR's own run parses the whole file).
- The amd64 image, and the arm64 build under QEMU on the x64 runner, with the SBOM attestations in the OCI layout.
- `smoke.sh` on the `ubuntu-24.04-arm` runner and on amd64, against the pushed digest.
- The push-by-digest index, the attestation, and `imagetools create` keeping the digest when it tags.
- The `serve-image` environment gate and the npm check on the first release. The owner creates the environment
  before tagging.

### S6 review fixes (High 0, Medium 2, Low 3; all fixed on `wt/serve-s6`)

The review is `REVIEW-S6.md` (reviewer's scratch). Each fix was test-first with a break; the breaks are in
`research/…/build-s6/breaks-s6-review.jsonl` (27, all red in the end; one survived at first and the test was
tightened, below).

| id | fix | commit |
|---|---|---|
| M1 | No job that pushes or verifies an image restores the Actions cache: `cache-mode: none` on those jobs and `no-cache: true` builds, in `serve-image.yml` **and `console-image.yml`** (it had the same exposure and publishes Console 0.9.0) | `0a396af2` |
| M2 | `serve-image.yml`: push by digest, then smoke-test that digest on both platforms on native runners, then tag; a release's tags wait for the owner and for npm | `aea634fa` |
| L2 | An SPDX SBOM per platform in the image index (BuildKit, the scanner pinned by digest), checked on pull requests and on the digest | `c89c1ac0` |
| L1 | Every docker and node call in `serve/smoke.sh` has a deadline; an image that never exits fails step 1 in about 2 s | `924b75a9` |
| L3 | CHANGELOG: `[0.17.0]` Steward and `[0.9.0]` Console as two dated headings; the old SDK history labelled `[SDK X.Y.Z]` | `c1383d72` |

**M1: the design and its precedent.**
- **Precedent:** zizmor's `cache-poisoning` audit (the tool that named the Ultralytics pattern) puts "disable caching
  entirely by setting `cache-mode: none` … release workflows should not read from the GitHub Actions cache" first.
- **Enforcement:** GitHub's workflow syntax documents `cache-mode` (documented since 2026-09-10). It is enforced with
  scoped cache tokens, so a job set to `none` can neither restore nor save a cache.
- **Defence in depth:** the BuildKit `gha` cache inputs are removed and `no-cache: true` is set, so the protection
  holds even if the key were ignored.
- **The other options:**
  - A release-only cache scope would still be written by a job that runs project code.
  - Promoting main's verified digest only helps if main's build was itself cache-safe, which this change provides.
    But the tag run would then also need main's run to exist for the commit, which the path filters don't
    guarantee. So the tag run rebuilds from scratch, like `publish.yml`.
- **Kept:** only the pull request build keeps its cache. GitHub scopes a `pull_request` run's writes to its merge
  ref, and that job holds no write permission.
- **Cost:** main and tag builds are now cold.
- **Tooling gap:** actionlint 1.7.12 doesn't know `cache-mode` yet, so that one message is ignored. The PR's own run
  proves GitHub accepts the key (an unknown key would fail the whole file, PR build included).

**M2: the design and its precedent.**
- **Push by digest:** `publish` pushes by digest only (`outputs: type=image,push-by-digest=true,name-canonical=true,
  push=true`, docker/build-push-action's recipe) and attests that digest.
- **Native verify on both platforms:** `verify` is a matrix: `linux/amd64` on `ubuntu-latest` and `linux/arm64` on
  `ubuntu-24.04-arm`. GitHub's docs list it among the standard runners for public repositories, and
  `MainActorDev/steward` is public (checked with the API). Each pulls the digest, runs the same `serve/smoke.sh` (the
  drain and the interrupted run included), checks the SBOM and runs the SQLite probe.
- **Tagging after verify:** `tag-main` (main: `edge`, `sha-<commit>`) and `release` (`X.Y.Z`, `X.Y`) need both, and
  set tags with `docker buildx imagetools create` from the single index. buildx documents this as a carbon copy, and
  each tag is checked to resolve to the digest.
- **Human gate: yes, for releases only.** `release` runs in a new `serve-image` environment with required reviewers,
  as `publish.yml`'s `npm` environment does (GitHub's deployment protection rules). It also refuses to tag until
  `npm view @mainactordev/steward@X.Y.Z version` answers that version (failing closed). A rejected npm stage therefore
  never leaves a public image tag: the runbook rejects both, and the digest stays untagged.
- **No more wait for main's run:** tag runs no longer set `sha-<commit>`, so it never moves and the wait is gone.
- **`console-image.yml` keeps its order. Follow-up, not done:** its verify runs the Compose smoke test with
  PostgreSQL and Caddy. Splitting it into a native arm64 leg plus a gated tag job is not a small change, and Console
  0.9.0, the release with migration 0011, would be its first run.

**L2.** The SBOM uses Docker's documented SBOM attestation, not a second signing action. The index digest, which
GitHub's provenance signs, covers the attestation manifests too. `image-check.py` gains `--sbom` and
`--sbom-packages`; the Console's default is unchanged.

**L1.** A bug in the first test attempt: a synchronous spawn of a hung `smoke.sh` blocked vitest itself, because a
grandchild `sleep` held the spawn open. The final test runs the script under `timeout -k 5 25`, closes the fake
`docker`'s file descriptors and kills it afterwards. The first static check missed `checks() { node …` (break l1c
survived) and was tightened to match after `{`.

**L3.** The file never had compare link references, so none were added (a test pins that). Only the four old SDK
headings changed label (`[SDK 0.8.0]`, `[SDK 0.7.0]`, `[SDK 0.5.0]`, `[SDK 0.5.0-rc]`); their text is untouched.

**The image, built and run here** (`docker pull` works on this host now; load was about 2–5):
- **Build:** one native linux/arm64 build with a dedicated `docker-container` builder (the pinned BuildKit image),
  `--load`. It took about 2 minutes and the image is 383 MB.
- **`serve/smoke.sh` on that image: SMOKE OK in 15 s:**
  - the no-key refusal;
  - the real `/proc` tree (`pid1 1000 /usr/bin/tini -- node /app/dist/bin/steward.js serve --config …`, one child
    `node … ` as uid 1000);
  - a run against the mock model, and a stop with exit 0;
  - the run still there after a restart on the same volume;
  - a drain that waited 4 s for a run in flight, and a 1 s drain that left the run `interrupted`.
- **SBOM:** an OCI-layout build with the pinned SBOM scanner: `image-check.py layout --sbom-packages
  better-sqlite3,tini` → "linux/arm64: SBOM lists better-sqlite3, tini (397 packages)". The only error was the
  expected missing amd64 of a one-platform build.
- **Probe:** `arm64 node linux/arm64 sqlite-ok`.
- **Not run here:** amd64 under emulation.
- **Cleanup:** the image, the builder with its own cache (`docker buildx rm`) and the BuildKit image I pulled were
  removed. The shared build cache was untouched (2.616 GB reclaimable before and after). No containers or volumes
  are left.

**Tests after the fixes:** `serve-image` 22, `serve-image-workflow` 31, `release` 11, the Console's `workflows` 24
and `dependabot` 2. shellcheck 0.12.0 is clean. actionlint 1.7.12 is clean except for `cache-mode`, which it doesn't
know yet.

**Owner steps changed:**
- Create the `serve-image` environment (required reviewers, tag rule `v*`) once.
- On a release, approve it after the npm stage.
- If the npm stage is rejected, reject the image too.

**For CI:**
- GitHub accepts `cache-mode`.
- A push-by-digest multi-platform build with SBOM attestations.
- `imagetools create` keeps the digest.
- The arm64 runner's smoke test.
- The `serve-image` environment gate.
