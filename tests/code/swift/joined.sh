#!/bin/zsh
# The "Code" section as one piece: the page's own engine in a web view, and behind it everything native up to the omp process. Only omp, oMLX,
# the panels and the clicks are stand-ins (tests/code/kit). No real omp, no model, no network; the everyday folders are not touched.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/joined"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-joined"
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=(CodeTypes CodeFiles CodeCenter CodeBridge CodeSession CodeReducer CodeStore CodeTrust CodeAbilities CodeServices CodeGit CodeSearch
         CodeRestore CodeChecks CodePreview OmlxClient OmpFrames OmpSettings
         OmpProcess SecurityPolicy DevHarness ReadOnlyGuard GatewayAuth ControlSocket NetworkPolicy NotifyRoute SecurityRules SecurityLog ListenerOwner
         EngineSignature GatewayService)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/joined" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/joined" ]] || { echo "✗ test build failed"; exit 1; }
env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$TMPDIR" timeout 100 "$BIN/joined" "$BIN" "$HS_ROOT"
rc=$?
# After a time-out or a failure the stand-ins of this test may still be there.
if (( rc )); then
  for line in ${(f)"$(ps -axo pid=,command=)"}; do [[ "$line" == *"$HS_ROOT/tests/code/kit/"*"$BIN/"* ]] && kill -9 ${${=line}[1]}; done
fi
(( rc )) || rm -rf "$BIN"
exit $rc
