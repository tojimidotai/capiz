#!/bin/zsh
# The set-up on this Mac: the job, the choice and removing (SetupCenter.swift), its commands (SetupBridge.swift), and the examples in ../contract.
# Engine, models, omp, oMLX and the disk space are stand-ins; nothing is started, asked or loaded. Compiled as in a release build. Takes about 30 s, most of it compiling.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/center"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/setup-center"
rm -rf "$BIN"; mkdir -p "$BIN/work" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=(CodeTypes CodeStore CodeFiles CodeTrust CodeAbilities CodeServices CodeGit CodeSearch CodeCenter OmpInstall OmlxClient ListenerOwner SetupTypes SetupCatalog CheckedFetch EngineInstall ModelStore SetupOther SetupCenter SetupBridge)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HERE/"*.swift -o "$BIN/center" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/center" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/work" CFFIXED_USER_HOME="$BIN/work" TMPDIR="$TMPDIR" timeout 60 "$BIN/center" "$HS_ROOT/tests/setup/contract" "$BIN/work"
result=$?
rm -rf "$BIN"
exit $result
