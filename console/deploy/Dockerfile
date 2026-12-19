# Steward Console image (plan 20261216T045901Z-butler-console-v1, §5.11). Build from the repo root:
#   docker build -f console/deploy/Dockerfile -t steward-console:local .
# Published for linux/amd64 and linux/arm64 as ghcr.io/mainactordev/steward-console by
# .github/workflows/console-image.yml (phase-3 plan §12). Nothing here downloads an architecture-specific binary by
# hand: Node comes from the per-platform base image, pnpm is JavaScript, the per-target install picks native optional
# packages (@esbuild/linux-<arch>) for the platform it runs on, and postgresql-client comes from PGDG's apt repository,
# which serves amd64 and arm64 (bookworm-pgdg).
# Runs from TypeScript source through tsx; the web app (console/web) is built once in the `web` stage on the build
# platform (static files, no QEMU for arm64, phase-3 plan P21). Node 24.24.0: the Console needs >= 24.16 (E1).

ARG NODE_VERSION=24.24.0
# pg_dump refuses a newer server: the client major must be >= the database's (postgres:17.12 in compose.yml).
ARG PG_MAJOR=17

# ---- deps: the Console and the workspace packages it needs --------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
RUN npm install -g pnpm@10.34.10
WORKDIR /app
# Manifests first, so the install layer stays cached until a dependency changes. Every workspace package's manifest
# is needed for the frozen lockfile check, even the ones the filter leaves out.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY demo/ui/package.json demo/ui/
COPY console/server/package.json console/server/
COPY console/web/package.json console/web/
# E39: no install script runs (--ignore-scripts), so no compiler is needed; better-sqlite3 comes with the SDK but the
# Console never loads it (E13).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-server..."
# The SDK source (the Console imports @mainactordev/steward/telemetry/hooks) and the Console.
COPY src src
COPY console/server console/server

# ---- web: the static app, built on the runner's platform (the output is the same for every target) -------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS web
RUN npm install -g pnpm@10.34.10
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY demo/ui/package.json demo/ui/
COPY console/server/package.json console/server/
COPY console/web/package.json console/web/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-web..."
COPY console/web console/web
RUN pnpm --filter @mainactordev/steward-console-web build
# Which platform ran that build (outside dist/, so it is never served). The image workflow requires `linux/x64` (the
# runner) in the arm64 image too: proof that Vite ran once, natively, and not again under QEMU (P21, §12.4).
RUN node -p 'process.platform + "/" + process.arch' > /app/console/web/build-platform

# ---- runtime ------------------------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim
ARG PG_MAJOR
# pg_dump / pg_restore for backups, the restore check and `steward-console restore`: postgresql-client from the PGDG
# repository, so its major matches the server's.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /etc/apt/keyrings/pgdg.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends "postgresql-client-${PG_MAJOR}" \
 && apt-get purge -y curl gnupg && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

# A non-root user; /backups is created here so a new named volume inherits its owner.
RUN useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin steward \
 && install -d -o steward -g steward -m 0700 /backups
COPY --from=deps --chown=root:root /app /app
COPY --from=web --chown=root:root /app/console/web/dist /app/console/web/dist
COPY --from=web --chown=root:root /app/console/web/build-platform /app/console/web/build-platform
RUN printf '#!/bin/sh\nexec node --import tsx /app/console/server/bin/steward-console.ts "$@"\n' > /usr/local/bin/steward-console \
 && chmod 0755 /usr/local/bin/steward-console
ENV NODE_ENV=production \
    STEWARD_CONSOLE_HOST=0.0.0.0 \
    STEWARD_CONSOLE_PORT=7430 \
    STEWARD_CONSOLE_WEB_DIR=/app/console/web/dist
WORKDIR /app/console/server
USER steward
EXPOSE 7430
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.STEWARD_CONSOLE_PORT||7430)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# exec form; the wrapper execs node, so node is PID 1 and SIGTERM reaches the server, which drains for up to 30 s (stop_grace_period: 45s).
CMD ["steward-console", "serve"]
