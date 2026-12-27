#!/bin/zsh
# Restore points and files of the "Code" section (CodeRestore, CodeFiles) on real folders: going back and undo with links, odd names,
# unreadable files, the owner's work in between, crashes at every step, other disks (small disk images) and random work.
# Everything is written below .cache/test-bin/code-restore. Other seeds, more rounds, a big project: SEED=7 ROUNDS=200 FILES=45000.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/restore"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-restore"
# The tests make locked files, folders without permissions and disks.
clean() {
  [[ -d "$BIN" ]] || return 0
  mount | sed -n 's/^.* on \(.*\) (.*$/\1/p' | while read -r place; do [[ "$place" == "$BIN"/* ]] && hdiutil detach "$place" -force -quiet; done
  chmod -RN "$BIN" 2>/dev/null; chflags -R nouchg "$BIN" 2>/dev/null; chmod -R u+rwx "$BIN" 2>/dev/null
  rm -rf "$BIN"
}
clean; mkdir -p "$BIN/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -O -DHS_DEV \
  "$SRC/CodeTypes.swift" "$SRC/CodeFiles.swift" "$SRC/CodeRestore.swift" "$SRC/OmpFrames.swift" "$SRC/OmpSettings.swift" "$SRC/OmpProcess.swift" \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE"/*.swift -o "$BIN/restore-tests" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$BIN/restore-tests" ]] || { echo "✗ test build failed"; exit 1; }
# Each part has its own folder, so they can run at the same time.
part() {
  local name=$1; shift
  mkdir -p "$BIN/$name"
  env -i PATH=/usr/bin:/bin HOME="$BIN/home" TMPDIR="$TMPDIR" SEED="${SEED:-1}" ROUNDS="${ROUNDS:-30}" FILES="${FILES:-5000}" \
    timeout "${LIMIT:-100}" "$BIN/restore-tests" "$BIN/$name" "$@" > "$BIN/$name.log" 2>&1
  local rc=$?
  (( rc == 124 )) && echo "✗ $name: stopped, it took too long" >> "$BIN/$name.log"
  return $rc
}
names=(cases disks crashes random speed) pids=()
part cases files basics links oddNames unreadable owner races afterRaces ownData lists points inBetween cutOff swapped gitData &
pids+=("$!")
part disks otherDisk &
pids+=("$!")
part crashes crashes &
pids+=("$!")
part random random &
pids+=("$!")
part speed speed &
pids+=("$!")
rc=0
for i in {1..$#names}; do wait "$pids[$i]" || rc=1; cat "$BIN/$names[$i].log"; done
clean
exit $rc
