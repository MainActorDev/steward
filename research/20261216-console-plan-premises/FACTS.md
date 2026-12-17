# Facts read for the Console plan (2026-12-17)

## Node: async crypto.argon2 blocked the event loop before 24.16.0
Source: `gh api repos/nodejs/node/contents/doc/changelogs/CHANGELOG_V24.md` (fetched 2026-12-17), lines matching argon2:

```
* \[[`9897208686`](https://github.com/nodejs/node/commit/9897208686)] - **crypto**: derive Argon2 without worker threads (Filip Skokan) [#66237](https://github.com/nodejs/node/pull/66237)
* \[[`c2c53a18e5`](https://github.com/nodejs/node/commit/c2c53a18e5)] - **crypto**: fix Argon2 validation errors (Filip Skokan) [#64852](https://github.com/nodejs/node/pull/64852)
* \[[`ba27e72ff8`](https://github.com/nodejs/node/commit/ba27e72ff8)] - **crypto**: fix Argon2 bypassing FIPS mode (Filip Skokan) [#64776](https://github.com/nodejs/node/pull/64776)
* \[[`676467fa9f`](https://github.com/nodejs/node/commit/676467fa9f)] - **benchmark**: trim down the argon2 sets (Filip Skokan) [#64218](https://github.com/nodejs/node/pull/64218)
* \[[`7bb6dab70c`](https://github.com/nodejs/node/commit/7bb6dab70c)] - **doc,crypto**: mark argon2 and encap/decap as stable (Filip Skokan) [#63924](https://github.com/nodejs/node/pull/63924)
## 2026-05-21, Version 24.16.0 'Krypton' (LTS), @aduh95
* \[[`28a78747fc`](https://github.com/nodejs/node/commit/28a78747fc)] - **crypto**: remove Argon2 KDF derivation from its job setup (Filip Skokan) [#62863](https://github.com/nodejs/node/pull/62863)
* \[[`169b5ea2ed`](https://github.com/nodejs/node/commit/169b5ea2ed)] - **doc**: fix Argon2 parameter bounds (Tobias Nießen) [#62868](https://github.com/nodejs/node/pull/62868)
## 2025-12-10, Version 24.12.0 'Krypton' (LTS), @targos
* \[[`b1d28785b2`](https://github.com/nodejs/node/commit/b1d28785b2)] - **(SEMVER-MINOR)** **crypto**: add Argon2 Web Cryptography algorithms (Filip Skokan) [#59544](https://github.com/nodejs/node/pull/59544)
* \[[`b1d28785b2`](https://github.com/nodejs/node/commit/b1d28785b2)] - **(SEMVER-MINOR)** **crypto**: add Argon2 Web Cryptography algorithms (Filip Skokan) [#59544](https://github.com/nodejs/node/pull/59544)
* \[[`d3afc63c44`](https://github.com/nodejs/node/commit/d3afc63c44)] - **(SEMVER-MINOR)** **crypto**: add argon2() and argon2Sync() methods (Ranieri Althoff) [#50353](https://github.com/nodejs/node/pull/50353)
* \[[`d3afc63c44`](https://github.com/nodejs/node/commit/d3afc63c44)] - **(SEMVER-MINOR)** **crypto**: add argon2() and argon2Sync() methods (Ranieri Althoff) [#50353](https://github.com/nodejs/node/pull/50353)
```
- PR nodejs/node#62863 "crypto: remove Argon2 KDF derivation from its job setup" (merged 2026-04-25, labels confirmed-bug,
  backported-to-v24.x; fixes issue #62861): the async API derived the key in the job constructor, i.e. on the main thread.
  It ships in **24.16.0** (changelog line above, section "2026-05-21, Version 24.16.0").
- Measured here (out/argon2-loop-probe.*.txt, out/argon2.node*.txt): Node 24.12.0 blocks the loop for the whole hash;
  24.20.0, 24.24.0 and 26.5.0 do not.
- Node 24.24.0 used for the 24.24 runs: official darwin-arm64 tarball, `a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14  node-v24.24.0-darwin-arm64.tar.gz` (checked with shasum -c
  against nodejs.org/dist/v24.24.0/SHASUMS256.txt), extracted in the scratch dir only.

## Steward repo pins (main @ 3595d42)
- `.github/workflows/check.yml`: pnpm 10, `node-version: 24.12.0`, no Postgres service; runs `pnpm check` (root only).
- `git log -S24.12.0 -- .github/workflows/check.yml` → only `065b69b` (stage 0 skeleton): no recorded reason for 24.12.0.
- `package.json`: no `engines`, no `packageManager`; fastify ^5.0.0 (lock 5.12.5, devDependency), pg ^8.23.0 (lock 8.23.0),
  zod ^4.6.5 (lock 4.6.5), vitest ^3.0.0 (lock 3.2.7), tsx ^4.19.0 (lock 4.23.15), @fastify/static ^10.1.5.

## PostgreSQL 17 used by the prototypes
Docker's daemon was down and Homebrew's postgresql@17 is not installed (`brew info postgresql@17` → "Not installed";
/opt/homebrew/opt/libpq is 18.4 client tools only). The server binaries came from the npm package
`@embedded-postgres/darwin-arm64@17.12.0-beta.19` (npm pack into the scratch dir, never into the project),
tarball sha256 `5a435d53feed0859e9bb6eac0fef14da83cbd1a14e665a77921de8dd62f2b2ed`. `postgres --version` → 17.12. initdb into scratch, 127.0.0.1 on a random port, trust auth,
stopped and deleted afterwards. pg_dump/pg_restore were libpq 18.4 (newer than the server: allowed); the Console image
ships the 17 client (design, Operations).

## lionidas-web (read-only reference, Lionparcel/lionidas @ d2019e33)
- `server/src/db/migrate.ts:26-27,45-46`: one pg_advisory_xact_lock for the whole run; each migration in a nested tx.
- `server/src/db/backup.ts:15-46` (pg_dump gets PG* env vars, never a URL on the command line: a password holding `@`
  broke every backup), `:84-98` (write `.part`, rename on success), `:109-117` (password scrubbed from errors).
- `server/src/accounts/rate-limit.ts` (in-memory sliding window), `sessions.ts:6-8` (7-day TTL, touch at most once a
  minute), `setup.ts:36-52` (claim in one tx so one of two racing claims wins), `audit.ts:182-200` (single writer,
  actor label kept).
- `deploy/server.Dockerfile:5-7,29-41` (Node 24.12.0 image; PGDG `postgresql-client-${PG_MAJOR}`), `:53` non-root user,
  `:56-57` HEALTHCHECK; `deploy/Caddyfile:13-19` (reverse_proxy with read/write timeouts 0 for long-lived responses).
- `.github/workflows/check.yml:21-29`: pnpm 11.24.0, node 24.12.0 ("24.20 crashes vitest workers on arm64 runners"),
  `ikalnytskyi/action-setup-postgres@325155bfd7807b2a21ac9c2c7bb9b9a6eacc44df # v9` (puts pg_dump on PATH).
- `web/package.json`: vue ^3.5.42, vue-router 4.6.4, reka-ui 2.11.0, tailwindcss 4.3.3, @tailwindcss/vite 4.3.3,
  @lucide/vue 1.56.0, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 3.7.0, vite ^6.4.3,
  @vitejs/plugin-vue ^5.2.4, vue-tsc ^2.2.12, vitest ^3.2.7, happy-dom ^20.14.5, oxlint ^1.80.0.

## @fastify/cookie 11.1.5 (npm pack into scratch)
`index.js:219` `fastify: '5.x'`; dependencies `cookie ^2.0.0`, `fastify-plugin ^6.0.0`; README: `secure` default false,
recommends the `__Host-` prefix.

## Image tags and pnpm (checked 2026-12-17)
`curl https://hub.docker.com/v2/repositories/library/<repo>/tags/<tag>` → HTTP 200 for `postgres:17.12`,
`postgres:17.12-bookworm`, `caddy:2.11.9`, `caddy:2.11`, `node:24.24.0-bookworm-slim`. `npm view pnpm@10 version` → 10.34.10.
`ikalnytskyi/action-setup-postgres@325155bfd7807b2a21ac9c2c7bb9b9a6eacc44df` action.yml: `postgres-version` accepts
15, 16, 17, 18; installs `postgresql-<v>` from PGDG on Linux and adds its bindir (pg_dump/pg_restore) to PATH; outputs
`connection-uri`; default user/password `postgres`/`postgres`.

## Added in plan r2 (2026-12-17, after review r1)

### Node 24.16.0 and 24.20.0 measured (review R18)
- Node 24.16.0: official darwin-arm64 tarball, sha256 `39189dab4eeb15706c424af0ac08a3044c9e48f7db12a7d77f6b7aafc7dd5df6`
  (checked with `shasum -c` against nodejs.org/dist/v24.16.0/SHASUMS256.txt), scratch only.
- `out/argon2-loop-probe.node24.16.txt` (3 rounds) and `out/argon2.node24.16.none.txt`: async ×8 max loop gap 8–18 ms,
  GREEN 7/7, hash p50 16.6 ms. `out/argon2.node24.20.none.txt`: GREEN 7/7, p50 16.3 ms. So the first fixed release
  (24.16.0) is measured, not only read from the changelog. Later Argon2 entries (#64852 validation errors, 24.20.0;
  #66237 "derive Argon2 without worker threads", 24.23.0) do not change the floor: 24.20 and 24.24 are green too.

### @fastify/cookie 11.1.6 (review R17)
- `npm view @fastify/cookie@11.1.6 peerDependencies dependencies --json` → no peerDependencies;
  dependencies `cookie ^2.0.0`, `fastify-plugin ^6.0.0`.
- `npm pack @fastify/cookie@11.1.6` (tarball sha256 `91c13fba3fef156fcdccda3c5ed631d0d751aec4fec36cc483e2ec2938636de1`):
  `index.js:223` `fastify: '5.x'` (the fastify-plugin version check).
- `pnpm-lock.yaml` holds `cookie@0.7.2` and `cookie@1.1.1` only (lines 843/847), so `cookie@2.x` arrives with it as a
  new transitive package.

### Dependabot ecosystems (review R5)
- `github/docs` `content/code-security/reference/supply-chain-security/dependabot-options-reference.md`
  (last commit `a3bdd10f`, 2026-11-25), ecosystem table: `docker` (Dockerfiles), `docker-compose` (v2, v3),
  `github-actions`, and pnpm lockfiles under `npm` (pnpm v7–v10; v11/v12 behind a feature flag).

### better-sqlite3 ships prebuilt binaries (review R10)
- `out/native-build.txt`, `out/native-build.prebuilds.txt`: a scratch copy of the repo's manifests + `src/`,
  `pnpm@10.34.10 install --frozen-lockfile --ignore-scripts` → exit 0; `better-sqlite3@13.0.3` has no
  `build/Release` binary but carries `prebuilds/{linux-x64,linux-arm64,linuxmusl-*,darwin-*,win32-*}.node` inside the
  package, and opened a database. tsx ran the E13 subpath imports (`telemetry/hooks.ts`, `telemetry/events.ts`).
  So the image needs no compiler, and `--ignore-scripts` (no install script runs at all) is safe for the Console.

### Postgres role and restore check as a non-superuser (review R4, R8, R16)
- Cluster for these runs: the same embedded PostgreSQL 17.12, initdb with `--auth-host=scram-sha-256` (so the
  `PGPASSWORD` path of pg_dump/pg_restore is really used, with a password holding `@ & : /`).
- `out/role-restore.none.run1-mixed-case-name.txt`: the first run failed because the scratch database name
  `steward_restore_check_20261217T030000Z` was folded to lower case by `CREATE DATABASE` while pg_restore asked for
  the mixed-case name. The plan names restore-check databases with digits only.

## Added in plan r3 (2026-12-17, after the r2 re-review)

- `pg-connection-string` 2.14.0 is the copy `pg` 8.23.0 resolves (`createRequire(require.resolve('pg'))`); it parses
  `postgres://steward_console:p@ss&word:/x@postgres:5432/steward` silently as host `ss&word`, database
  `x@postgres:5432/steward`, password `p` (`out/db-url.no-check.txt`), confirming review N3.
- Under `scram-sha-256` a login with a role that does not exist answers **28P01** (the same as a wrong password; the
  server does not reveal which); a missing database answers **3D000** (`out/pgcodes.txt`). With `trust` auth a missing
  role is 28000. The Console's boot retry therefore retries 28P01, 28000 and 3D000 as well as connection errors.
- A server started with `listen_addresses=''` answers `pg_isready` on its unix socket (exit 0) and gives "no response"
  on `-h 127.0.0.1` (exit 2) (`out/isready.txt`).
- `INSERT … ON CONFLICT … DO UPDATE … RETURNING (xmax = 0) AS inserted` on PostgreSQL 17.12 reports `true` only for
  newly inserted rows (`out/rej-dedupe.none.txt`: the total equals the distinct rejected items over 4 posts and 30
  concurrent rounds; counting `rowCount` instead over-counts, `out/rej-dedupe.upsert-counts-all.txt`).
