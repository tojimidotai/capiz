#!/bin/zsh
# Another engine than oMLX (SetupOther.swift): who may be one, what it says about its models, what happens when it changes, and the choice in SetupCenter.
# The engines are stand-ins of ../kit on ports of their own, and they belong to launchd, as programs that a person has opened. No real program is asked, and nothing
# listens beyond this Mac. Takes about 30 seconds, most of it compiling.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/other"; KIT="$HS_ROOT/tests/setup/kit"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/setup other $$"   # with a space, like the real data folder; its own for each run
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
# One program at different places: the first three have a name that Capiz knows.
for place in one/ollama two/ollama three/llama-server four/helper five/omp-darwin-arm64; do
  mkdir -p "$BIN/engines/${place:h}"; clang -target arm64-apple-macos14.0 -Wall -O1 "$KIT/fake_engine.c" -o "$BIN/engines/$place" || { echo "✗ a stand-in could not be built"; rm -rf "$BIN"; exit 1; }
done
SOURCES=(CodeTypes CodeStore CodeFiles CodeTrust CodeAbilities CodeServices CodeGit CodeSearch CodeCenter OmpInstall OmlxClient ListenerOwner SetupTypes SetupCatalog CheckedFetch EngineInstall ModelStore SetupOther SetupCenter SetupBridge
         CodePreview CodeChecks OmpFrames OmpSettings OmpProcess)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HS_ROOT/tests/code/swift/setup/kit.swift" "${HERE:h}/center/stands.swift" "$HERE/"*.swift -o "$BIN/other" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$"
[[ -x "$BIN/other" ]] || { echo "✗ test build failed"; rm -rf "$BIN"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$TMPDIR" timeout 240 "$BIN/other" "$BIN" "$KIT" "$HS_ROOT/tests/code" "$HS_ROOT/tests/setup/contract"
result=$?
# Normally all of them are gone by now. After a time-out they are not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"}; do
  [[ "$(ps -o command= -p $pid)" == *"$HS_ROOT/"* ]] && { echo "✗ ended $pid, which was left"; kill -KILL $pid; result=1; }
done
rm -rf "$BIN"
exit $result
