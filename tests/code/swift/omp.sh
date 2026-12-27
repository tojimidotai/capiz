#!/bin/zsh
# The omp process of the "Code" section: OmpFrames, OmpSettings, OmpProcess (with CodeRunner), against the stand-in for omp of
# tests/code/kit. No real omp, no model, no network. Everything is written below .cache/test-bin/code-omp, also the home folder.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/omp"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-omp"
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -O -DHS_DEV \
  "$SRC/CodeTypes.swift" "$SRC/OmpFrames.swift" "$SRC/OmpSettings.swift" "$SRC/OmpProcess.swift" \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/omp-tests" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/omp-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" TMPDIR="$TMPDIR" timeout 100 "$BIN/omp-tests" "$HS_ROOT/tests/code/kit/mock_omp.py" "$BIN"
rc=$?
# The stand-in's folders hold a copy of every file that omp got; nothing of it is needed any more.
(( rc )) || rm -rf "$BIN"
exit $rc
