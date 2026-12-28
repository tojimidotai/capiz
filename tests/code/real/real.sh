#!/bin/zsh
# The "Code" section with the real omp 19.8.14, started as Capiz starts it, outside of any box. The model is a stand-in (kit/mock_model.py), the
# projects are throwaway. Skipped when the omp file is not there: .cache/omp-trial/bin/omp next to the repository, or CAPIZ_OMP_FILE.
# Usage: real.sh [story ...]     without names: all but `silence` (7 minutes) and `load` (a minute with every core busy).
#
# Not without traces: at its first start omp puts one key into the login keychain ("sh.omp.agent", "credential-key"), and it asks public
# servers for their lists of models. So this is no part of a plain run-all.sh, only of `run-all.sh --real`.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}"; SRC="$HS_ROOT/Capiz/Sources/App"; OMP="${CAPIZ_OMP_FILE:-${HS_ROOT:h:h}/.cache/omp-trial/bin/omp}"
OMP_SHA=47c2af460568b8cab892eae098e7580044b381178ff5e7bf6176e1ae2679dc8d      # 19.8.14, as in kit/js-run.sh
[[ -f "$OMP" ]] || { echo "- skipped: no omp file at $OMP"; exit 0; }
# The file lies outside the repository, so it is started only if it is the tested one.
[[ "$(shasum -a 256 "$OMP" | cut -d' ' -f1)" == "$OMP_SHA" ]] || { echo "✗ $OMP is not the tested file"; exit 1; }
# The work folder is deleted, before and after, so it has to be one of the test folders in here.
BIN="${${CAPIZ_REAL_WORK:-$HS_ROOT/.cache/test-bin/real}:A}"; TEST_BIN="$HS_ROOT/.cache/test-bin"
[[ "$BIN" == "${TEST_BIN:A}"/?* ]] || { echo "✗ CAPIZ_REAL_WORK must be a folder inside $TEST_BIN"; exit 1; }
rm -rf "$BIN"; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=(CodeTypes CodeFiles CodeCenter CodeSession CodeReducer CodeStore CodeTrust CodeAbilities CodeServices CodeGit CodeSearch
         CodeRestore CodeChecks CodePreview OmlxClient OmpFrames OmpSettings
         OmpProcess OmpInstall SecurityPolicy DevHarness ReadOnlyGuard GatewayAuth ControlSocket NetworkPolicy NotifyRoute SecurityRules SecurityLog ListenerOwner
         EngineSignature GatewayService CodeBridge)
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -Onone \
  "$SRC/"${^SOURCES}.swift "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/real" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/real" ]] || { echo "✗ test build failed"; exit 1; }
# This program's own files (WebKit, caches) stay in the work folder. omp gets the real home folder, from rig.swift.
env -i PATH=/usr/bin:/bin LANG=en_US.UTF-8 HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$TMPDIR" "$BIN/real" "$BIN" "$HS_ROOT" "$OMP" "$@"
rc=$?
(( rc )) || rm -rf "$BIN"               # what omp said stays in frames-*.jsonl after a failure
exit $rc
