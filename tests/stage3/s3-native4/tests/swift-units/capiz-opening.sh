#!/bin/zsh
# The startup opening (tests/capiz/tests/swift/opening/main.swift): its rules, and Resources/Opening.metal compiled the
# way the app does it. A shader that doesn't compile, or doesn't end transparent, fails here.
set -u
source "${0:A:h}/../../../../../tools/env.sh"
BIN="$HS_ROOT/.cache/test-bin/capiz-opening"
rm -rf "$BIN"; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
zsh "$HS_ROOT/tools/opening-source.sh" "$HS_ROOT/Capiz/Resources/Opening.metal" > "$BIN/OpeningSource.swift" || exit 1
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -O -framework Metal \
  "$HS_ROOT/Capiz/Sources/App/OpeningPlan.swift" "$HS_ROOT/Capiz/Sources/App/OpeningPicture.swift" "$BIN/OpeningSource.swift" \
  "$HS_ROOT/tests/capiz/tests/swift/opening/main.swift" \
  -o "$BIN/opening-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/opening-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$HOME" timeout 60 "$BIN/opening-tests"
