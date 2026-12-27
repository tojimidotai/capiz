#!/bin/zsh
# s3-native1 (Stage 3, N1): unit tests of the pure Swift files (NotifyText, NotifyGate, ExtrasSettings), compiled like
# the Stage 2 guard tests (tests/stage2/f0fix/tests/swift/run-tests.sh) from the current sources. Reads the own fixture
# and, when F2 has written it, the shared one (tests/stage3/fixtures/notify-text.json).
set -u
source "${0:A:h}/../../../../../tools/env.sh"
HERE="$HS_ROOT/tests/stage3/s3-native1/tests/swift"
SRC="$HS_ROOT/Capiz/Sources/App"
F0="$HS_ROOT/tests/stage2/f0fix/tests/swift"
BIN="$HS_ROOT/.cache/test-bin/s3-native1"
mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=("$SRC/ReadOnlyGuard.swift" "$SRC/GatewayAuth.swift" "$SRC/ControlSocket.swift" "$SRC/NetworkPolicy.swift" "$SRC/NotifyRoute.swift"
         "$SRC/SecurityRules.swift" "$SRC/SecurityLog.swift" "$SRC/ListenerOwner.swift" "$SRC/EngineSignature.swift" "$SRC/GatewayService.swift"
         "$SRC/NotifyText.swift" "$SRC/NotifyGate.swift" "$SRC/ExtrasSettings.swift"
         "$F0/stubs.swift" "$HERE/main.swift")
rm -f "$BIN/n1-tests"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  $SOURCES -o "$BIN/n1-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/n1-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$HOME" NOTIFY_FIXTURE="$HS_ROOT/tests/stage3/s3-native1/tests/fixtures/notify-text.json" \
  SHARED_STRICT=1 SHARED_FIXTURE="$HS_ROOT/tests/stage3/fixtures/notify-text.json" "$BIN/n1-tests"
