#!/usr/bin/env bash
# G1 for console/web (phase-3 plan §10.8): the ui-design-system script on the files changed against a base, minus the
# vendored shadcn-vue.css (waived in docs/design-system/debt.md: stock mask stops, kept whole for upgrades).
# Usage: scripts/g1.sh [git-base]   (default origin/main; needs ripgrep). Exit 0 = no hit outside the waiver.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${1:-origin/main}"
OUT="$(bash "$HERE/g1-token-literals.sh" "$HERE/.." src/styles/tokens.export.css --changed "$BASE")"; rc=$?
[ $rc -le 1 ] || { echo "$OUT"; exit 2; }
HITS="$(printf '%s\n' "$OUT" | grep -v '^G1: ' | grep -v '^src/styles/shadcn-vue\.css:' | grep -v '^$' || true)"
WAIVED="$(printf '%s\n' "$OUT" | grep -c '^src/styles/shadcn-vue\.css:' || true)"
if [ -n "$HITS" ]; then printf '%s\n' "$HITS"; echo "G1: $(printf '%s\n' "$HITS" | wc -l | tr -d ' ') hit lines (plus $WAIVED waived in shadcn-vue.css)"; exit 1; fi
echo "G1: 0 hit lines ($WAIVED waived lines in the vendored shadcn-vue.css, docs/design-system/debt.md)"
