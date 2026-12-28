#!/bin/zsh
# The whole set-up with all real parts together, as AppDelegate joins them: loading, unpacking, starting, asking, one more model, removing, quitting. One local server
# plays GitHub and Hugging Face, and the image has a stand-in for oMLX (tests/setup/kit). Nothing leaves this Mac, and the real oMLX is never asked. About 25 seconds.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/whole"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/setup whole"     # with a space, like the real data folder
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone -DHS_DEV \
  "$SRC"/{CodeTypes,CodeStore,CodeFiles,CodeTrust,CodeAbilities,CodeServices,CodeGit,CodeSearch,CodeCenter,OmpInstall,OmlxClient,ListenerOwner,OmpFrames,OmpSettings,OmpProcess,SetupTypes,SetupCatalog,CheckedFetch,EngineInstall,EngineProcess,ModelStore,SetupOther,SetupCenter}.swift \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HS_ROOT/tests/code/swift/setup/kit.swift" "$HERE/main.swift" -o "$BIN/whole" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$"
[[ -x "$BIN/whole" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" timeout 150 "$BIN/whole" "$BIN" "$HS_ROOT/tests/setup/kit" "$HERE" -
result=$?
# Normally all of it is gone by now. After a time-out it is not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"} ${(f)"$(pgrep -f "$BIN/data")"}; do
  [[ "$(ps -o command= -p $pid)" == *"$HS_ROOT/"* ]] && { echo "✗ ended $pid, which was left"; kill -KILL $pid; result=1; }
done
mount | sed -n "s|^/dev/.* on \($BIN/.*/mount\) (.*|\1|p" | while read -r place; do echo "✗ still mounted: $place"; diskutil eject force "$place" >/dev/null; result=1; done
chmod -R u+w "$BIN"; rm -rf "$BIN"
exit $result
