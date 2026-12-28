#!/bin/zsh
# The reducer and the state machine of a session (CodeReducer, CodeSession) against the recorded frames of the real omp and against
# stand-ins for omp, the copies, the checks and the center. No process, no model, no network. Everything is written below
# .cache/test-bin/code-session. "session.sh update" writes the expected items anew: read the difference before you keep it.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/session"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-session"
rm -rf "$BIN"; mkdir -p "$BIN/work" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
# CodeCenter holds the interface that a session has to fit, and needs the parts behind it; CodeStore keeps what the sessions of the tests say.
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  "$SRC/"{CodeTypes,CodeReducer,CodeSession,CodeCenter,CodeStore,CodeFiles,CodeTrust,CodeAbilities,CodeServices,CodeGit,CodeSearch}.swift \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/session-tests" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/session-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN" TMPDIR="$TMPDIR" timeout 100 "$BIN/session-tests" \
  "$HS_ROOT/tests/code/fixtures" "$HERE/expected" "$BIN/work" "$@"
rc=$?
(( rc )) || rm -rf "$BIN"
exit $rc
