#!/bin/zsh
# What the set-up loads: the checked download, Capiz's own oMLX and the models. One local server plays GitHub and Hugging Face (tests/setup/kit/fake_setup.py), its
# image is a real one with a stand-in oMLX inside, mounted and ejected for real in the test's own folder. Nothing leaves this Mac. Takes about 25 seconds.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/install"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/setup install"     # with a space, like the real data folder
rm -rf "$BIN"; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=("$SRC"/{CodeTypes,CodeStore,OmpInstall,OmlxClient,ListenerOwner,OmpFrames,OmpSettings,OmpProcess,SetupTypes,SetupCatalog,CheckedFetch,EngineInstall,ModelStore}.swift
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift")
build() {
  swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 "$@" 2>&1 \
    | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
}
# Release builds know no stand-in: the sources must also compile without HS_DEV, and only dev lines may speak of one.
problems="$(build -typecheck $SOURCES)"
[[ -z "$problems" ]] || { print -r -- "$problems"; echo "✗ the release sources have errors or warnings"; exit 1; }
awk 'FNR==1{dev=0} /#if HS_DEV$/{dev=1} /#endif$/{dev=0} /127\.0\.0\.1|http:|func fake|stand[^-a-z]/{ if (!dev) { print FILENAME ": " $0; bad=1 } else n++ } END{exit bad || !n}' \
  "$SRC"/{CheckedFetch,EngineInstall,ModelStore}.swift || { echo "✗ the fake servers are not limited to dev builds"; exit 1; }
build -Onone -DHS_DEV $SOURCES "$HS_ROOT/tests/code/swift/setup/kit.swift" "$HERE"/*.swift -o "$BIN/install"
[[ -x "$BIN/install" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin timeout 240 "$BIN/install" "$BIN" "$HS_ROOT/tests/setup/kit" "$HERE" -
result=$?
# Normally all servers and images are gone by now. After a time-out they are not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"}; do
  [[ "$(ps -o command= -p $pid)" == *"$HS_ROOT/tests/setup/kit/"* ]] && kill $pid
done
mount | sed -n "s|^/dev/.* on \($BIN/.*/mount\) (.*|\1|p" | while read -r place; do echo "✗ still mounted: $place"; diskutil eject force "$place" >/dev/null; result=1; done
chmod -R u+w "$BIN"; rm -rf "$BIN"
exit $result
