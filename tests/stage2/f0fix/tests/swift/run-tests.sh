#!/bin/zsh
# f0fix: F0b's guard unit tests (updated for the review fixes; integ-native added NotifyRoute + static checks) built from the current sources.
set -u
source "${0:A:h}/../../../../../tools/env.sh"
HERE="$HS_ROOT/tests/stage2/f0fix/tests/swift"
SRC="$HS_ROOT/Capiz/Sources/App"
BIN="$HS_ROOT/.cache/test-bin/guard"
mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
# Security round (sec-fix): the guard exists only in dev builds (-DHS_DEV), so the matrix runs a dev build of the
# tests, and a release build checks that the switch is compiled out. Both include the security-round sources
# (SecurityRules, SecurityLog, ListenerOwner, EngineSignature) and sec-tests.swift.
SOURCES=("$SRC/ReadOnlyGuard.swift" "$SRC/GatewayAuth.swift" "$SRC/ControlSocket.swift" "$SRC/NetworkPolicy.swift" "$SRC/NotifyRoute.swift"
         "$SRC/SecurityRules.swift" "$SRC/SecurityLog.swift" "$SRC/ListenerOwner.swift" "$SRC/EngineSignature.swift" "$SRC/GatewayService.swift"
         "$HERE/stubs.swift" "$HERE/sec-tests.swift" "$HERE/sec3-tests.swift" "$HERE/sec4-tests.swift" "$HERE/sec5-tests.swift" "$HERE/sec7-tests.swift" "$HERE/main.swift")
rm -f "$BIN/guard-tests" "$BIN/guard-tests-release"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  $SOURCES -o "$BIN/guard-tests" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  $SOURCES -o "$BIN/guard-tests-release" 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/guard-tests" && -x "$BIN/guard-tests-release" ]] || { echo "✗ test build failed"; exit 1; }
# sec-fix3 (rck2-1): node's own Unicode table next to the binaries; sec3-tests.swift cross-checks UnicodeSafety with it.
node "$HS_ROOT/tools/unicode-suspicious-table.mjs" > "$BIN/unicode-node-table.txt" || { echo "✗ node Unicode table failed"; exit 1; }
fail=0
run() { local label="$1"; shift; echo "— $label"; env -i PATH=/usr/bin:/bin HOME="$HOME" "$@" "$BIN/guard-tests" || fail=1; }
run "pure tables (no env)"
run "release launch: HS_LIVE_READONLY=1 without CAPIZ_DEV" HS_LIVE_READONLY=1 HS_LIVE_READONLY_OUTBOUND=all EXPECT_GUARD=off
run "dev without HS_LIVE_READONLY" CAPIZ_DEV=1 EXPECT_GUARD=off
run "guard on, Tier A" CAPIZ_DEV=1 HS_LIVE_READONLY=1 EXPECT_GUARD=on EXPECT_TIER=A
run "guard on, Tier B1" CAPIZ_DEV=1 HS_LIVE_READONLY=1 HS_LIVE_READONLY_OUTBOUND=cache EXPECT_GUARD=on EXPECT_TIER=B1
run "guard on, Tier B2" CAPIZ_DEV=1 HS_LIVE_READONLY=1 HS_LIVE_READONLY_OUTBOUND=all EXPECT_GUARD=on EXPECT_TIER=B2
echo "— release build of the tests (security round: the guard switch is compiled out)"
env -i PATH=/usr/bin:/bin HOME="$HOME" CAPIZ_DEV=1 HS_LIVE_READONLY=1 EXPECT_GUARD=off "$BIN/guard-tests-release" || fail=1
echo "— static path checks"
"$HERE/static-checks.sh" || fail=1
(( fail )) && { echo "✗ guard tests failed"; exit 1; } || echo "✓ guard tests passed"
