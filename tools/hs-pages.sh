#!/bin/zsh
# Page screenshots for one dev instance (HS_DATA=<its data folder>):
#   tools/hs-pages.sh <prefix> <page[/tab]> …
# For each page: front → open the page (window.__hsStudio.go, waits for its ready) → settle animations →
# windowshot to .cache/shots/<prefix>-<page>[-<tab>].png. Prints each path; exits 1 if a page or shot failed.
D="${0:A:h}"
SHOTS="${D:h}/.cache/shots"
if (( $# < 2 )); then echo "usage: hs-pages.sh <prefix> <page[/tab]> …"; exit 2; fi
prefix="$1"; shift
mkdir -p "$SHOTS"
"$D/hs-dev.sh" front >/dev/null
fail=0
for spec in "$@"; do
  page="${spec%%/*}"; tab=""
  [[ "$spec" == */* ]] && tab="${spec#*/}"
  out="$SHOTS/$prefix-$page${tab:+-$tab}.png"
  result="$("$D/hs-dev.sh" page "$page" ${tab:+"$tab"})"
  if ! print -r -- "$result" | grep -q '"ok" : true'; then echo "✗ $spec: $result"; fail=1; continue; fi
  if print -r -- "$result" | grep -q '"error"'; then echo "! $spec: page reported an error (screenshot taken anyway)"; fi
  sleep 0.3
  "$D/hs-dev.sh" eval 'for (const a of document.getAnimations()) { try { const t = a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming(); if (t && Number.isFinite(t.endTime)) a.finish(); } catch (e) {} } await new Promise((f) => setTimeout(f, 60)); return true' >/dev/null
  if "$D/hs-dev.sh" windowshot "$out" | grep -q '"ok" : true'; then echo "$out"; else echo "✗ $spec: windowshot failed"; fail=1; fi
done
exit $fail
