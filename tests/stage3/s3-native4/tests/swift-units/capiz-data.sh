#!/bin/zsh
# DataLock and DataStore (tests/capiz/tests/swift/main.swift), compiled from the current sources.
set -u
source "${0:A:h}/../../../../../tools/env.sh"
BIN="$HS_ROOT/.cache/test-bin/capiz-data"
rm -rf "$BIN"; mkdir -p "$BIN/folder" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$HS_ROOT/Capiz/Sources/App/DataLock.swift" "$HS_ROOT/Capiz/Sources/App/DataStore.swift" "$HS_ROOT/tests/capiz/tests/swift/main.swift" \
  -o "$BIN/data-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/data-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$HOME" timeout 60 "$BIN/data-tests" "$BIN/folder"
