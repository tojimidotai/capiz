#!/bin/zsh
# s3-native3-fix (copy of the N3 runner): unit tests of the pure Swift files DropPolicy, CaptureRetention (CaptureGeometry, CaptureSource)
# and of DropIntake on a fixture folder the test makes and removes in this unit's scratch folder. Compiled from the current
# sources like the Stage 2 guard tests. Writes only to its bin/ and the fixture folder.
set -u
source "${0:A:h}/../../../../../tools/env.sh"
HERE="$HS_ROOT/tests/stage3/s3-native4/tests/swift-units/s3-native3-fix"
SRC="$HS_ROOT/Capiz/Sources/App"
F0="$HS_ROOT/tests/stage2/f0fix/tests/swift"
BIN="$HS_ROOT/.cache/test-bin/s3-native3-fix"
FIX="$HS_ROOT/.cache/test-bin/s3-native3-fix-fixture-run"
mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=("$SRC/ReadOnlyGuard.swift" "$SRC/GatewayAuth.swift" "$SRC/ControlSocket.swift" "$SRC/NetworkPolicy.swift" "$SRC/NotifyRoute.swift"
         "$SRC/SecurityRules.swift" "$SRC/SecurityLog.swift" "$SRC/ListenerOwner.swift" "$SRC/EngineSignature.swift" "$SRC/GatewayService.swift"
         "$SRC/NotifyText.swift" "$SRC/DropPolicy.swift" "$SRC/DropIntake.swift" "$SRC/CaptureRetention.swift"
         "$F0/stubs.swift" "$HERE/main.swift")
rm -f "$BIN/n3-tests"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  $SOURCES -o "$BIN/n3-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/n3-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$HOME" "$BIN/n3-tests" "$FIX"
