#!/bin/zsh
# Syntax-check every JS/MJS file in Capiz/Web as an ES module, and brace-balance every CSS file.
# Usage: tools/check-web.sh [file ...]   (no args = everything except vendor)
source "${0:A:h}/env.sh"
WEB="$HS_ROOT/Capiz/Web"
TMP="$HS_ROOT/.cache/tmp/check-web.$$"; rm -rf "$TMP"; mkdir -p "$TMP"; trap 'rm -rf "$TMP"' EXIT  # per-run dir: parallel runs must not share it
files=("$@")
if (( ${#files} == 0 )); then
  files=(${(f)"$(cd "$WEB" && find . \( -name '*.js' -o -name '*.mjs' -o -name '*.css' \) -not -path './lib/vendor/*' | sed 's|^\./||')"})
fi
fail=0
for f in $files; do
  p="$f"; [[ "$p" != /* ]] && p="$WEB/$f"
  case "$p" in
    *.css)
      python3 - "$p" <<'PY' || fail=1
import sys,re
s=open(sys.argv[1],encoding='utf-8').read()
s=re.sub(r'/\*.*?\*/','',s,flags=re.S)
s=re.sub(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'','""',s)
d=0
for i,ch in enumerate(s):
    if ch=='{': d+=1
    elif ch=='}':
        d-=1
        if d<0: print(f"CSS: unbalanced '}}' in {sys.argv[1]} at char {i}"); sys.exit(1)
if d!=0: print(f"CSS: {d} unclosed '{{' in {sys.argv[1]}"); sys.exit(1)
PY
      ;;
    *.js|*.mjs)
      if [[ "$p" == */native/preload.js ]]; then node --check "$p" || fail=1; continue; fi
      cp "$p" "$TMP/check.mjs"; node --check "$TMP/check.mjs" 2>&1 | sed "s|$TMP/check.mjs|$f|" ; [[ ${pipestatus[1]} -ne 0 ]] && fail=1
      ;;
  esac
done
(( fail )) && { echo "✗ check-web failed"; exit 1; } || echo "✓ check-web passed (${#files} files)"
