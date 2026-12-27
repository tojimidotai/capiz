#!/bin/zsh
# The set-up of the "Code" section: store, download of omp, oMLX. Local stand-ins play GitHub and oMLX (tests/code/kit); nothing
# leaves this Mac, and the real oMLX is never asked. The real omp file is only read (its signature), never started. Takes about 20 seconds.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/setup"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/code-setup"
OMP="$HS_ROOT/../../.cache/omp-trial/bin/omp"
rm -rf "$BIN"; mkdir -p "$BIN" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
SOURCES=("$SRC/CodeTypes.swift" "$SRC/CodeStore.swift" "$SRC/OmpInstall.swift" "$SRC/OmlxClient.swift" "$SRC/ListenerOwner.swift")
build() {
  swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 "$@" 2>&1 \
    | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
}
# Release builds have no fake GitHub: the sources must also compile without HS_DEV.
problems="$(build -typecheck $SOURCES)"
[[ -z "$problems" ]] || { print -r -- "$problems"; echo "✗ the release sources have errors or warnings"; exit 1; }
grep -q 'static func fake' "$SRC/OmpInstall.swift" && [[ "$(grep -B3 'static func fake' "$SRC/OmpInstall.swift" | grep -c '#if HS_DEV')" == 1 ]] \
  || { echo "✗ the fake GitHub is not limited to dev builds"; exit 1; }
build -Onone -DHS_DEV $SOURCES "$HERE"/*.swift -o "$BIN/setup"
[[ -x "$BIN/setup" ]] || { echo "✗ test build failed"; exit 1; }
# Stand-ins for the omp file: 3 MB, they only know --version, and their signature names omp but is not from its author.
for version in 19.8.14 19.9.0; do
  print -r -- "#include <stdio.h>
__attribute__((used)) static const char pad[3 << 20] = {1};
int main(void) { FILE *f = fopen(\"ran\", \"a\"); if (f) { fputs(\"$version \", f); fclose(f); } puts(\"omp/$version\"); return 0; }" > "$BIN/omp.c"
  clang -target arm64-apple-macos14.0 "$BIN/omp.c" -o "$BIN/omp-$version" && codesign -s - -i omp-darwin-arm64 "$BIN/omp-$version" 2>/dev/null \
    || { echo "✗ the stand-in for omp could not be built"; exit 1; }
done
print 'int main(void) { return 3; }' > "$BIN/omp.c"
clang -target arm64-apple-macos14.0 "$BIN/omp.c" -o "$BIN/omp-broken" && codesign -s - -i omp-darwin-arm64 "$BIN/omp-broken" 2>/dev/null
env -i PATH=/usr/bin:/bin timeout 240 "$BIN/setup" "$BIN" "$HS_ROOT/tests/code/kit" "$HERE" "$OMP"
result=$?
# Normally all servers are gone by now. After a time-out they are not.
for pid in ${(f)"$(cat "$BIN/pids" 2>/dev/null)"}; do
  [[ "$(ps -o command= -p $pid)" == *"$HS_ROOT/tests/code/"* ]] && kill $pid
done
rm -rf "$BIN"
exit $result
