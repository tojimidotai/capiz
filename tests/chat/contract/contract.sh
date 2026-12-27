#!/bin/zsh
# The types of the "Chat" section (Capiz/Sources/App/ChatTypes.swift) against the examples in this folder, and the test kit against its own description:
# both stand-ins play everything, both sets of build.sh compile a small program, and the stand-ins for the protocols work. Nothing real is asked. About 20 seconds.
set -u
HERE="${0:A:h}"; KIT="$HERE/../kit"
source "$HERE/../../../tools/env.sh"
BIN="$HS_ROOT/.cache/test-bin/chat-contract-$$"         # several packages run this at the same time
trap 'rm -rf "$BIN"; rmdir "$HS_ROOT/.cache/chat-tmp/contract-$$" 2>/dev/null; true' EXIT; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
part() { local name="$1"; shift; "$@" > "$BIN/$name.log" 2>&1; print -r -- $? > "$BIN/$name.rc"; }
alone() {       # ChatTypes needs only CodeTypes, and gives no warning
  local said="$(swiftc -typecheck -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 \
    "$HS_ROOT/Capiz/Sources/App/"{CodeTypes,ChatTypes}.swift 2>&1 | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$")"
  [[ -z "$said" ]] || { print -r -- "$said"; echo "✗ ChatTypes.swift with CodeTypes.swift alone"; return 1; }
  echo "✓ ChatTypes.swift compiles with CodeTypes.swift alone, without a warning"
}
types() { zsh "$KIT/build.sh" small "$BIN/contract" Stand StandPure "$HERE"/*.swift && zsh "$KIT/run.sh" contract-$$ 60 "$BIN/contract"; }
wide() { zsh "$KIT/build.sh" wide "$BIN/wide" "$KIT/sample/wide.swift" && zsh "$KIT/run.sh" contract-$$ 30 "$BIN/wide"; }
stands() {
  mkdir -p "$BIN/stands"
  env -i PATH=/usr/bin:/bin HOME="$BIN/stands" TMPDIR="$BIN/stands/" timeout 60 zsh "$KIT/box.sh" /usr/bin/python3 -I -B "$KIT/selftest.py" "$BIN/stands"
}
part alone alone & part types types & part wide wide & part stands stands &
wait
bad=0
for name in alone types wide stands; do cat "$BIN/$name.log"; [[ "$(<"$BIN/$name.rc")" == 0 ]] || { bad=1; echo "✗ contract.sh: the part \"$name\" failed"; }; done
exit $bad
