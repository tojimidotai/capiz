#!/bin/zsh
# The ticket for Hermes (ControlSocket.swift): it is only made if a connection to Hermes's port really ends up in Hermes. Everything is a stand-in: the test itself plays
# the gateway and its control socket in a folder of its own, and the one that listens unseen is ../kit/fake_engine.c. The real Hermes is never asked, and nothing listens
# beyond this Mac. Takes about 20 seconds, most of it compiling.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/ticket"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/ticket $$"      # with a space, like the real data folder; short, for the socket in it
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
clang -target arm64-apple-macos14.0 -Wall -O1 "$HS_ROOT/tests/setup/kit/fake_engine.c" -o "$BIN/engine" || { echo "✗ the stand-in could not be built"; rm -rf "$BIN"; exit 1; }
SOURCES=(ReadOnlyGuard GatewayAuth ControlSocket NetworkPolicy NotifyRoute SecurityRules SecurityLog ListenerOwner EngineSignature GatewayService)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE/main.swift" -o "$BIN/ticket" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$"
[[ -x "$BIN/ticket" ]] || { echo "✗ test build failed"; rm -rf "$BIN"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$TMPDIR" timeout 60 "$BIN/ticket" "$BIN"
result=$?
# Normally all of them are gone by now. After a time-out they are not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"}; do
  [[ "$(ps -o command= -p $pid)" == "$BIN/engine "* ]] && { echo "✗ ended $pid, which was left"; kill -KILL $pid; result=1; }
done
rm -rf "$BIN"
exit $result
