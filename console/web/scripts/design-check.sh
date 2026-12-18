#!/usr/bin/env bash
# G2 (phase-3 plan §10.8): DESIGN.md lints with 0 errors, the committed export equals a fresh export, theme.css equals
# the theme script's output. Runs from anywhere; needs the network for `npx @google/design.md@0.5.0`.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WEB="$ROOT/console/web"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cd "$ROOT"
npx -y @google/design.md@0.5.0 lint DESIGN.md > "$TMP/lint.json" || true
node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).summary; console.log(`lint: ${s.errors} errors, ${s.warnings} warnings, ${s.infos} infos`); process.exit(s.errors===0?0:1)' "$TMP/lint.json"
npx -y @google/design.md@0.5.0 export --format css-tailwind DESIGN.md > "$TMP/export.css"
diff -u "$WEB/src/styles/tokens.export.css" "$TMP/export.css" && echo "export: no drift"
node "$WEB/scripts/theme.mjs" --check
