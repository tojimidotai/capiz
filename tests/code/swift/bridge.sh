#!/bin/zsh
# The "Code" section's center and its way to the page (CodeCenter.swift, CodeBridge.swift) with stand-ins for omp, oMLX, the disk, the
# preview, git and the panels, and a real web view for the way to the page. The projects of some tests are real folders below the home folder of the
# test. Compiled as in a release build; nothing is started, asked or opened.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/bridge"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-bridge"
rm -rf "$BIN"; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=(CodeTypes CodeFiles CodeCenter CodeBridge CodeStore CodeTrust CodeAbilities CodeServices CodeGit CodeSearch SecurityPolicy DevHarness
         ReadOnlyGuard GatewayAuth ControlSocket NetworkPolicy NotifyRoute SecurityRules SecurityLog ListenerOwner EngineSignature GatewayService)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE/stands.swift" "$HERE/main.swift" -o "$BIN/bridge" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/bridge" ]] || { echo "✗ test build failed"; exit 1; }
mkdir -p "$BIN/home"
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$TMPDIR" timeout 60 "$BIN/bridge" "$HS_ROOT/tests/code/contract"
