#!/bin/zsh
# The parts behind "Abilities" of the "Code" section: CodeTrust, CodeAbilities, CodeServices, CodeGit, CodeSearch, on real folders and with Apple's git.
# No omp, no model. Everything is written below .cache/test-bin/code-parts, also the home folder.
# It runs in a box of macOS: writing only there, no network, and the repository around that folder can't be seen, because Capiz begins none inside another one.
# In a second box no program can be started, which looks like a Mac without Apple's tools. (Really none, also not /usr/bin/git: it would open the window
# that wants to install them.) Usage: parts.sh [case ...]
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/parts"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-parts"
clean() { [[ -d "$BIN" ]] && { chmod -R u+rwx "$BIN" 2>/dev/null; rm -rf "$BIN"; }; }       # the tests make closed files and folders
clean; mkdir -p "$BIN/home" "$BIN/tmp" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -O -DHS_DEV \
  "$SRC/"{CodeTypes,CodeStore,CodeFiles,OmpFrames,OmpSettings,OmpProcess,CodeTrust,CodeAbilities,CodeServices,CodeGit,CodeSearch}.swift \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/parts-tests" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/parts-tests" ]] || { echo "✗ test build failed"; exit 1; }
BOX='(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath (param "BIN")) (literal "/dev/null"))
(deny file-read* (regex #"/\.git$"))(allow file-read* (subpath (param "BIN")))'
run() {
  local rules="$1"; shift
  env -i PATH=/usr/bin:/bin HOME="$BIN/home" CFFIXED_USER_HOME="$BIN/home" TMPDIR="$BIN/tmp/" \
    timeout 100 /usr/bin/sandbox-exec -D BIN="$BIN" -D SELF="$BIN/parts-tests" -p "$rules" "$BIN/parts-tests" "$BIN/home" "$@"
}
run "$BOX" "$@"; rc=$?
(( $# )) || run "$BOX"'(deny process-exec*)(allow process-exec* (literal (param "SELF")))' gitMissing || rc=1
(( rc )) || clean
exit $rc
