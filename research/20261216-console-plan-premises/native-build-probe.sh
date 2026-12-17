#!/bin/sh
# Probe (r2, review R10): can the Console image install with --ignore-scripts (no native build of
# better-sqlite3, which the Console never loads) and still run TypeScript through tsx and import
# Steward's telemetry through the subpaths E13 plans? Runs on a scratch copy of the repo's manifests
# and src/ (never in the project). Usage: sh native-build-probe.sh <steward_repo> <node_bin_dir> <workdir>
set -u
REPO=$1; NODEBIN=$2; W=$3
rm -rf "$W"; mkdir -p "$W/demo/ui"
cp "$REPO/package.json" "$REPO/pnpm-lock.yaml" "$REPO/pnpm-workspace.yaml" "$REPO/tsconfig.json" "$W/"
cp "$REPO/demo/ui/package.json" "$W/demo/ui/"
cp -R "$REPO/src" "$W/src"
cd "$W" || exit 2
export PATH="$NODEBIN:$PATH"
echo "node $(node --version); pnpm $(npx -y pnpm@10.34.10 --version)"
npx -y pnpm@10.34.10 install --frozen-lockfile --prod=false --ignore-scripts > install.log 2>&1; echo "install exit $?"; tail -3 install.log
ls node_modules/better-sqlite3/build/Release/better_sqlite3.node 2>/dev/null && echo "better-sqlite3 binary: present" || echo "better-sqlite3 binary: absent (not built)"
cat > probe.mts <<'EOF'
const { createTelemetry, PROJECT_ID_RE } = await import('./src/telemetry/hooks.ts');
const { TELEMETRY_SCHEMA_VERSION } = await import('./src/telemetry/events.ts');
const seen: string[] = [];
const t = createTelemetry({ projectId: 'pa', observers: [(e: any) => seen.push(e.type)] });
console.log(`subpath imports ok: schema v${TELEMETRY_SCHEMA_VERSION}; PROJECT_ID_RE ${PROJECT_ID_RE}; telemetry ${typeof t.emit}`);
EOF
node --import tsx probe.mts; echo "subpath run exit $?"
cat > barrel.mts <<'EOF'
const m = await import('./src/telemetry/sinks/sqlite.ts');
const s = m.sqliteSink ? 'sqliteSink' : Object.keys(m).join(',');
try { const { openSqliteTelemetry } = m as any; console.log(`sqlite module loaded (${s})`); const Database = (await import('better-sqlite3')).default; new Database(':memory:'); console.log('better-sqlite3 opened a database'); }
catch (e: any) { console.log(`better-sqlite3 unusable without its build: ${String(e.message).split('\n')[0]}`); process.exitCode = 3; }
EOF
node --import tsx barrel.mts; echo "sqlite path exit $?"
