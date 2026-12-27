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
- **`.github/workflows/serve-image.yml`** mirrors `console-image.yml`. It uses the same pinned commits and helper
  digests, builds amd64 + arm64, and gives every job a timeout.
  - Pull requests build both platforms and run the layout check, then load amd64 and run `smoke.sh`. Nothing is pushed.
  - `main` publishes `edge` and `sha-`.
  - `vX.Y.Z` publishes `X.Y.Z` and `X.Y`. A guard checks the tag against `package.json` and `STEWARD_VERSION`, and the
    run waits for main's run of the same commit.
  - Every published image gets a build-provenance attestation.
  - `verify` works on the pushed digest:
    - the index holds exactly two platforms, and every tag resolves to the digest;
    - `gh attestation verify`;
    - `smoke.sh` on the digest;
    - each platform starts as `node`, dist/ was built on the runner, and SQLite loads.
- **Docs**:
  - `docs/serve.md` gets a section, "The image": run, Compose, configuration, the volume, entry files, MCP servers, and
    stopping with a 45 s grace (Docker's 10 s default cuts the drain short).
  - README: an image pointer, the docs table, and the npm install line with the 0.16.0 Git-tag line removed.
  - ROADMAP: serve moves to Built; the ACP row links serve.
  - CHANGELOG.
- **Release commit**:
  - SDK 0.17.0 in `package.json`, `STEWARD_VERSION` and the README badge.
  - The CHANGELOG release section `[0.9.0] — 2026-12-28 — Steward Console 0.9.0 and Steward 0.17.0`, with compatibility
    and rollback notes.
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
| `image-check.py` gains `--marker` and `--what` | It is reused for the serve image's `dist/` marker. The default is unchanged. |

### Tests

- New test files: `test/serve-image.test.ts` (20), `test/serve-image-workflow.test.ts` (21) and `test/release.test.ts`
  (8). Extended: the Console's `workflows.test.ts` (+1) and `dependabot.test.ts`. Each was red first.
- Breaks: 50 deliberate breaks, all red: 46 in vitest, 3 in the smoke script through the fake `docker`, and 1 on the docs' JSON config (`breaks-s6.jsonl`).
- No Docker here: `docker pull` fails with "proxyconnect … lookup http.docker.internal … connection refused".
  - The image's layout was reproduced on macOS by running the Dockerfile's commands, and `serve/smoke.sh` ran against it
    through a fake `docker` that runs the layout as host processes: SMOKE OK.
  - Drain 0, a 1 s grace and an npm PID 1 each turned it red.
  - This checks the script's logic and serve's behaviour, not the image itself. CI checks the image.
- actionlint 1.7.12 and shellcheck 0.12.0 (checksums verified) are clean. shellcheck found a real `grep -q` pipefail
  race in `smoke.sh`, fixed in `ace555fa`.
- Final suites: SDK 130 files, 1,638 passed, 1 skipped (Postgres legs on); Console server 153 files, 1,455
  passed; console-web typecheck and build green; the package smoke test on the 0.17.0 tarball 52/52 on Node 24.24.0
  and 24.12.0. They ran one at a time, `--maxWorkers=4`, after the host's load fell below 5.

### What CI must prove (not provable here)

- The image builds for both platforms, with arm64 under QEMU.
- `tini`'s Debian package installs.
- The `/proc` process tree in the running container.
- `docker stop` on a real container exits 0 within the grace.
- better-sqlite3's bundled prebuild loads on glibc arm64 and amd64.
- The GHCR push, the attestation, and `verify` on the digest.
