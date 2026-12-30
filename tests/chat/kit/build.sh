#!/bin/zsh
# Compiles a Swift test program of Chat.
#   build.sh [-O] [--dev] <set> <output> <files...>
# set     small   CodeTypes, CodeStore, ListenerOwner, OmlxClient, ChatTypes, ChatSites
#         wide    everything that CodeRunner, DropIntake and the security rules need (as in tests/code/swift/joined.sh, with its stubs), plus the small set
# output  a path, or only a name: then .cache/test-bin/chat-<name>/<name>
# files   paths, or names: ChatStore -> Capiz/Sources/App/ChatStore.swift, Stand and StandPure -> this folder. Check.swift always comes along.
# Without HS_DEV, as the tests of Code; --dev sets it (the set small only: in the wide one it needs the whole app). Warnings are printed; what the linker says about its search path is not.
set -u
source "${0:A:h}/../../../tools/env.sh"
KIT="${0:A:h}"; SRC="$HS_ROOT/Capiz/Sources/App"; flags=(-Onone); dev=()
while [[ "${1:-}" == -* ]]; do case "$1" in -O) flags=(-O) ;; --dev) dev=(-DHS_DEV) ;; *) sed -n 2,10p "$0"; exit 2 ;; esac; shift; done
(( $# >= 3 )) || { sed -n 2,10p "$0"; exit 2; }
set="$1"; out="$2"; shift 2
small=(CodeTypes CodeStore ListenerOwner OmlxClient ChatTypes ChatSites)
wide=($small CodeFiles CodeTrust CodeAbilities CodeServices CodeGit CodeSearch CodeCenter CodeBridge CodeSession CodeReducer CodeRestore CodeChecks CodePreview OmpFrames OmpSettings OmpProcess SecurityPolicy DevHarness
      ReadOnlyGuard GatewayAuth ControlSocket NetworkPolicy NotifyRoute SecurityRules SecurityLog EngineSignature GatewayService DropPolicy DropIntake)
case "$set" in
  small) names=($small); files=() ;;
  wide) names=($wide); files=("$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift") ;;
  *) echo "✗ no set $set"; exit 2 ;;
esac
files+=("$KIT/Check.swift")
for f in "$@"; do
  if [[ "$f" == */* || "$f" == *.swift ]]; then files+=("${f:A}")
  elif [[ -f "$KIT/$f.swift" ]]; then files+=("$KIT/$f.swift")
  else names+=("$f"); fi
done
files=("$SRC/"${^names}.swift $files); files=(${(u)files})
for f in $files; do [[ -f "$f" ]] || { echo "✗ no file $f"; exit 2; }; done
# macOS gives its own folder in /var/folders for these, whatever TMPDIR says: outside the project, and run.sh would not see it.
own=($files); for f in $wide; do own=("${(@)own:#$SRC/$f.swift}"); done
if grep -nE 'NSTemporaryDirectory|temporaryDirectory|itemReplacementDirectory' "${own[@]}" /dev/null; then echo "✗ take Kit.work (tests) or a folder of the store (app)"; exit 2; fi
[[ "$out" == */* ]] || out="$HS_ROOT/.cache/test-bin/chat-$out/$out"
out="${out:A}"
[[ "$out" == "$HS_ROOT/.cache/test-bin/"* ]] || { echo "✗ programs go to $HS_ROOT/.cache/test-bin only"; exit 2; }
# In the box: a compile that fails or is stopped would leave a folder in /var/folders.
mkdir -p "${out:h}" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"; rm -f "$out"
zsh "$KIT/box.sh" swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -module-name Test $flags $dev $files -o "$out" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$out" ]] || { echo "✗ test build failed"; exit 1; }
