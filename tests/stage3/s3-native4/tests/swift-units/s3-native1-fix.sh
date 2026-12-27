#!/bin/zsh
# s3-native1-fix (M1): approval-notice backstop tests, compiled like s3-native1's runner from the current sources.
set -u
source "${0:A:h}/../../../../../tools/env.sh"
HERE="$HS_ROOT/tests/stage3/s3-native1-fix/tests/swift"
SRC="$HS_ROOT/Capiz/Sources/App"
F0="$HS_ROOT/tests/stage2/f0fix/tests/swift"
BIN="$HS_ROOT/.cache/test-bin/s3-native1-fix"
mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
# The replica in main.swift must match NativeBridge.noticeText's strict lines, and Notifier/DevHarness must use the backstop.
grep -qF 'StrictText.marked(DisplayText.singleLine(title)) : DisplayText.singleLine(title)).prefix(200))' "$SRC/NativeBridge.swift" \
  && grep -qF '? String(HermesSites.marked(body).prefix(1000))' "$SRC/NativeBridge.swift" \
  && grep -qF 'shown = NotifyText.approvalNotice(strictTitle: strict.title, strictBody: strict.body)' "$SRC/Notifier.swift" \
  && grep -qF 'let out = NotifyText.approvalNotice(strictTitle: strict.title, strictBody: strict.body)' "$SRC/DevHarness.swift" \
  && echo "  ✓ pins: noticeText strict lines; Notifier and DevHarness use NotifyText.approvalNotice" \
  || { echo "  ✗ pins changed"; exit 1; }
SOURCES=("$SRC/ReadOnlyGuard.swift" "$SRC/GatewayAuth.swift" "$SRC/ControlSocket.swift" "$SRC/NetworkPolicy.swift" "$SRC/NotifyRoute.swift"
         "$SRC/SecurityRules.swift" "$SRC/SecurityLog.swift" "$SRC/ListenerOwner.swift" "$SRC/EngineSignature.swift" "$SRC/GatewayService.swift"
         "$SRC/NotifyText.swift" "$F0/stubs.swift" "$HERE/main.swift")
rm -f "$BIN/fix-tests"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  $SOURCES -o "$BIN/fix-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/fix-tests" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$HOME" FIX_FIXTURE="$HS_ROOT/tests/stage3/s3-native1-fix/tests/fixtures/approval-notice.json" \
  SHOW_BEFORE="${SHOW_BEFORE:-0}" timeout 60 "$BIN/fix-tests"
