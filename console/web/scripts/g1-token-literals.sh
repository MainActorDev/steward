#!/usr/bin/env bash
# ui-design-system G1: off-token literals in UI source.
# Usage: g1-token-literals.sh <app-root> <token-file> [--changed <git-base>]
#   <app-root>   the web app package root (has package.json + vite.config.* or components.json)
#   <token-file> the exported token file, relative to <app-root> (excluded from the scan)
#   --changed    scan only files changed vs <git-base> (per-task gate); default scans the whole src/ (drift audit)
# Exit: 0 = no hits, 1 = hits (printed as file:line:match), 2 = usage/tool error (counts as a G1 FAIL).
set -u
APP="${1:-}"; TOKENS="${2:-}"; MODE="${3:-}"; BASE="${4:-}"
[ -n "$APP" ] && [ -n "$TOKENS" ] || { echo "usage: $0 <app-root> <token-file> [--changed <git-base>]" >&2; exit 2; }
cd "$APP" || exit 2
[ -d src ] || { echo "G1: no src/ under $APP — pass the web app package root" >&2; exit 2; }
{ [ -f components.json ] || compgen -G "vite.config.*" >/dev/null; } || { echo "G1: $APP has no vite.config.* or components.json — not a web app root (a backend src/ would give a false pass)" >&2; exit 2; }
command -v rg >/dev/null || { echo "G1: ripgrep (rg) not installed" >&2; exit 2; }

GLOBS=(--glob '*.{vue,ts,tsx,js,css,scss}' --glob "!$TOKENS" --glob '!**/__tests__/**' --glob '!**/*.{test,spec}.*' --glob '!**/*.stories.*' --glob '!**/*.d.ts')
TARGETS=(src)
if [ "$MODE" = "--changed" ]; then
  [ -n "$BASE" ] || { echo "G1: --changed needs a git base" >&2; exit 2; }
  TARGETS=()
  # explicit paths bypass rg's --glob filters, so the token file is dropped here, not by the glob
  while IFS= read -r f; do [ "$f" = "$TOKENS" ] || TARGETS+=("$f"); done < <(git diff --name-only --relative --diff-filter=AM "$BASE" -- src | rg '\.(vue|ts|tsx|js|css|scss)$' || true)
  [ "${#TARGETS[@]}" -gt 0 ] || { echo "G1: 0 changed UI files"; exit 0; }
fi

# shadcn-vue's copied components (components/ui) are checked only when the task touched them
PATTERNS=(
  # raw colors: hex in a color context (after : ( , = space quote or [), rgb/hsl/oklch functions
  -e '^(?!\s*(?:\*|/\*|//|<!--)).*(?<=[:(,=\s"'"'"'\[])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b(?![-\w])'
  -e '\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\((?!\s*var\()'
  # Tailwind palette classes (any color utility prefix, incl. v4 neutrals)
  -e '(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|accent|caret|placeholder|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe)-\d{2,3}\b'
  -e '(?<![\w-])(?:bg|text|border|ring|fill|stroke)-(?:white|black)\b'
  # arbitrary value utilities for color/type/radius/shadow (layout arbitrary values are allowed), not var()-backed
  -e '(?<![\w:-])(?:text|leading|tracking|font|rounded(?:-[trbl]{1,2})?|bg|fill|stroke|border|ring|outline|shadow|decoration)-\[(?![^\]]*var\(|--|inherit\]|initial\]|unset\])[^\]]+\]'
  # raw px/rem for type, radius and color-carrying declarations in CSS / <style>
  -e '(?:font-size|line-height|letter-spacing|border-radius)\s*:\s*[0-9.]+(?:px|rem|em)\b'
  -e '(?:^|[\s;{])(?:color|background(?:-color)?|border(?:-color)?|fill|stroke|outline-color)\s*:\s*(?!var\(|color-mix\([^;]*var\(|inherit|currentColor|transparent|none|initial|unset)[#a-z]'
)
OUT=$(rg -n -P --no-heading "${GLOBS[@]}" "${PATTERNS[@]}" "${TARGETS[@]}"); rc=$?
[ $rc -le 1 ] || exit 2
if [ "$MODE" = "--changed" ] && [ -n "$OUT" ]; then
  # per-task gate: keep only hits on lines this change ADDED (pre-existing drift belongs to the drift audit)
  ADDED=$(git diff -U0 --relative "$BASE" -- "${TARGETS[@]}" | awk '
    /^\+\+\+ b\// { f=substr($0,7); next }
    /^@@/ { split($3,a,","); n=substr(a[1],2)+0; c=(a[2]==""?1:a[2]+0); for(i=0;i<c;i++) print f":"(n+i); }')
  KEEP=$(mktemp); printf '%s\n' "$ADDED" > "$KEEP"
  OUT=$(printf '%s\n' "$OUT" | awk 'FNR==NR { keep[$0]=1; next } { split($0,p,":"); if ((p[1]":"p[2]) in keep) print }' "$KEEP" -)
  rm -f "$KEEP"
fi
[ -n "$OUT" ] || { echo "G1: 0 hits"; exit 0; }
printf '%s\n' "$OUT"; echo "G1: $(printf '%s\n' "$OUT" | wc -l | tr -d ' ') hit lines" >&2
exit 1
