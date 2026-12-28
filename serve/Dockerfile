# The steward serve image (serve plan §12f, S6). Build from the repo root:
#   docker build -f serve/Dockerfile -t steward-serve:local .
# Published for linux/amd64 and linux/arm64 as ghcr.io/mainactordev/steward-serve by
# .github/workflows/serve-image.yml. Run it with a JSON config (docs/serve.md, "The image"):
#   docker run -p 8787:8787 -e STEWARD_SERVE_KEY=… -e PROVIDER_KEY=… \
#     -v ./steward-serve.json:/etc/steward/steward-serve.json:ro -v steward-serve-data:/data ghcr.io/mainactordev/steward-serve:X.Y.Z
#
# What runs is the package npm users get: `pnpm pack` builds the tarball (tsc to dist/, publishConfig points exports
# and bins at it) and the image runs its dist/ on plain Node, no tsx. Its dependencies are the production set of the
# repo's lockfile (frozen), installed for the target platform with no install script run (better-sqlite3 13 has none:
# its package carries prebuilt linux-x64 and linux-arm64 binaries). Every stage is one base, a literal tag@digest line
# (the index digest read from Docker Hub 2026-12-27), so Dependabot bumps tag and digest together.
#
# Signals (PR #83): tini is PID 1 and runs node on the bin directly: no npm, npx or `sh -c` between the runtime and
# serve, so `docker stop` (SIGTERM) reaches serve, which drains (STEWARD_SERVE_DRAIN_MS, 30 s) and exits 0. Give the
# container a stop timeout above the drain (`docker stop -t 45`, Compose `stop_grace_period: 45s`, Kubernetes
# `terminationGracePeriodSeconds: 45`). tini also reaps orphaned grandchildren of MCP stdio servers; it signals serve
# only (no -g): serve closes its MCP servers itself after the drain.

# ---- pack: the published tarball, built once on the runner's platform (tsc output is the same for every target) -----
FROM --platform=$BUILDPLATFORM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS pack
RUN npm install -g pnpm@10.34.10
WORKDIR /src
# Manifests first, so the install layer stays cached until a dependency changes. Every workspace package's manifest
# is needed for the frozen lockfile check, even the ones the filter leaves out.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.build.json ./
COPY demo/ui/package.json demo/ui/
COPY console/server/package.json console/server/
COPY console/web/package.json console/web/
# tsc needs the dev dependencies (typescript, @types/*), not their install scripts
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward"
COPY src src
COPY grammars grammars
COPY bin/steward.ts bin/steward-eval.ts bin/steward-prices.ts bin/
COPY README.md LICENSE ./
# prepack runs the build; the tarball is unpacked into /pkg (the package root, publishConfig applied)
RUN pnpm pack --pack-destination /out \
 && mkdir /pkg && tar -xzf /out/mainactordev-steward-*.tgz -C /pkg --strip-components=1 \
 && node -p 'process.platform + "/" + process.arch' > /out/build-platform

# ---- deps: production dependencies from the lockfile, for the target platform -----------------------------------
# No install script runs (as in the Console image): better-sqlite3 loads its bundled prebuilt binary for the platform.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
RUN npm install -g pnpm@10.34.10
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY demo/ui/package.json demo/ui/
COPY console/server/package.json console/server/
COPY console/web/package.json console/web/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@mainactordev/steward"

# ---- runtime --------------------------------------------------------------------------------------------------------
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
# tini 0.19 from Debian bookworm: an init for PID 1 (docker-node's best practices, "Handling Kernel Signals")
RUN apt-get update && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0755 /etc/steward /app/agents \
 && install -d -o node -g node -m 0700 /data
COPY --from=pack --chown=root:root /pkg/ /app/
COPY --from=deps --chown=root:root /src/node_modules /app/node_modules
# Which platform built dist/ (outside /app): the workflow requires the runner's (linux/x64) in the arm64 image too.
COPY --from=pack --chown=root:root /out/build-platform /usr/local/share/steward-serve/build-platform
ENV NODE_ENV=production \
    STEWARD_SERVE_HOST=0.0.0.0 \
    STEWARD_SERVE_PORT=8787
# Relative paths (an entry's default storage ./.steward/serve.db) land in the data volume. An entry file that needs
# only this package goes under /app/agents/ (it imports @mainactordev/steward by name: /app is the package root).
WORKDIR /data
USER node
EXPOSE 8787
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.STEWARD_SERVE_PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/app/dist/bin/steward.js"]
CMD ["serve", "--config", "/etc/steward/steward-serve.json"]
