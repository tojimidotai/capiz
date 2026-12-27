#!/bin/zsh
# The types of the "Code" section (Capiz/Sources/App/CodeTypes.swift) against the examples in this folder. The types are compiled alone.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}"; BIN="$HS_ROOT/.cache/test-bin/code-contract"
rm -rf "$BIN"; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$HS_ROOT/Capiz/Sources/App/CodeTypes.swift" "$HERE/main.swift" -o "$BIN/contract" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/contract" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin timeout 60 "$BIN/contract" "$HERE"
