#!/bin/zsh
# Capiz's own oMLX as a process (EngineProcess), and how OmlxClient trusts it: start, keys, crash, quit, a Capiz that is killed, what was left behind.
# A stand-in plays the engine (engine/fake_engine.py); no real one, no model, nothing leaves this Mac, and the real oMLX is never asked. About 20 seconds.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/engine"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/setup-engine"
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=("$SRC/"{CodeTypes,CodeStore,OmlxClient,ListenerOwner,SetupTypes,EngineProcess}.swift "$HERE/log.swift")
build() {
  swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 "$@" 2>&1 \
    | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
}
KIT="$HS_ROOT/tests/code/swift/setup/kit.swift"          # check, until, Server
problems="$(build -typecheck $SOURCES "$KIT")"            # `note` of the log
[[ -z "$problems" ]] || { print -r -- "$problems"; echo "✗ the release sources have errors or warnings"; exit 1; }
build -Onone -DHS_DEV $SOURCES "$KIT" "$HERE"/{main,engine}.swift -o "$BIN/engine"
[[ -x "$BIN/engine" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" CAPIZ_TEST_CANARY=1 PYTHONPATH=/nowhere OMLX_API_KEY=x \
  timeout 100 "$BIN/engine" "$BIN" "$HS_ROOT/tests/code/kit" "$HERE" "$BIN/home"
result=$?
# Normally all of them are gone by now. After a time-out they are not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"} ${(f)"$(pgrep -f "$HERE/fake_engine.py")"}; do
  [[ "$(ps -o command= -p $pid)" == *"$HS_ROOT/tests/"* ]] && { echo "  ended $pid, which was left"; kill -KILL $pid; (( result )) || result=1; }
done
(( result )) || rm -rf "$BIN"
exit $result
