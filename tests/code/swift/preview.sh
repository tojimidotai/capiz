#!/bin/zsh
# The preview (what a page written by a model can reach) and the checks after a request, with real web views in a window that is never shown.
# `-v` shows how long each part takes, `-vv` each check.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/preview"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-preview"
rm -rf "$BIN"; mkdir -p "$BIN/home" "$BIN/projects" "$BIN/tmp" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/CodeTypes.swift" "$SRC/CodePreview.swift" "$SRC/CodeChecks.swift" "$SRC/OmpFrames.swift" "$SRC/OmpSettings.swift" "$SRC/OmpProcess.swift" \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/preview-tests" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/preview-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$BIN/tmp/" timeout 100 "$BIN/preview-tests" "$BIN/projects" "$@"
code=$?
[[ $code == 124 ]] && echo "✗ preview: stopped after 100 seconds"
rm -rf "$BIN"
exit $code
