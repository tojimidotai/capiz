#!/bin/zsh
# Runs the automated checks. Never starts the app and never contacts a real Hermes. Output goes to .cache/test-out.
#
#   node     every tests/**/*.test.mjs (node 22 or newer; tests/code/kit/js-run.sh says what is used if there is none on PATH;
#            one test starts the fake gateway with python3)
#   guard    the security rules in Swift, dev and release builds, plus static path checks
#   swift    the Swift unit tests for notifications, quick ask, drag and drop, screen capture, the data folder and the
#            startup opening (its shader is compiled too), for the "Code" and "Chat" sections (tests/code, tests/chat), and for the
#            set-up of Capiz's own oMLX (tests/setup; one local server plays GitHub and Hugging Face)
#   selftest the fake gateway's own test on a throwaway home in data/mock (only with --selftest; about 3 minutes)
#   real     the "Code" section with the real omp and a fake model (only with --real; about 90 seconds; skipped without the omp file;
#            what omp itself leaves behind stands in tests/code/real/real.sh)
#
# Usage: zsh tests/run-all.sh [--selftest] [--real] [--only node,guard,swift,selftest,real]
set -u
setopt null_glob
R="${0:A:h:h}"; source "$R/tools/env.sh"
OUT="$HS_ROOT/.cache/test-out"; ONLY="node,guard,swift"
while (( $# )); do
  case "$1" in
    --selftest) ONLY="$ONLY,selftest"; shift ;;
    --real) ONLY="$ONLY,real"; shift ;;
    --only) ONLY="$2"; shift 2 ;;
    *) sed -n '2,14p' "$0"; exit 2 ;;
  esac
done
mkdir -p "$OUT" "$TMPDIR"
want() { [[ ",$ONLY," == *",$1,"* ]]; }
bad=0; results=()
note() { results+=("$1"); print -r -- "== $1"; }
# The guard part calls `node` itself, so the Node that was found has to be the first one on PATH.
node_dir="$(zsh "$R/tests/code/kit/js-run.sh" --node-dir)" && export PATH="$node_dir:$PATH"
if want node; then
  files=("$R"/tests/**/*.test.mjs)
  zsh "$R/tests/code/kit/js-run.sh" $files > "$OUT/node.tap" 2>&1; rc=$?
  count() { grep -E "^# $1 " "$OUT/node.tap" | tail -1 | awk '{print $3}'; }
  if (( rc == 0 )) && [[ "$(count fail)" == 0 ]]; then note "node: $(count pass)/$(count tests) pass (${#files} files)"
  else bad=1; note "node: FAIL $(count fail) of $(count tests); see $OUT/node.tap"; grep -E '^not ok' "$OUT/node.tap" | head -10; fi
fi
if want guard && [[ -z "$node_dir" ]]; then
  bad=1; note "guard: NOT RUN; it needs node 22 or newer"
elif want guard; then
  if zsh "$R/tests/stage2/f0fix/tests/swift/run-tests.sh" > "$OUT/guard.log" 2>&1; then note "guard: pass"
  else bad=1; note "guard: FAIL; see $OUT/guard.log"; grep -E '✗|FAIL' "$OUT/guard.log" | head -10; fi
fi
if want swift; then
  for f in "$R"/tests/stage3/s3-native4/tests/swift-units/*.sh "$R"/tests/code/contract/*.sh "$R"/tests/code/swift/*.sh "$R"/tests/chat/swift/*.sh "$R"/tests/setup/swift/*.sh; do
    n="${f:h:h:t}-${f:t:r}"                 # code-center, chat-center, setup-center: each its own log
    if zsh "$f" > "$OUT/swift-$n.log" 2>&1; then note "swift $n: pass"
    else bad=1; note "swift $n: FAIL; see $OUT/swift-$n.log"; grep -E '✗|error:' "$OUT/swift-$n.log" | head -5; fi
  done
fi
if want selftest; then
  if PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$R/tools/mock-gateway/selftest.py" --stage2 all > "$OUT/selftest.txt" 2>&1; then note "selftest: pass"
  else bad=1; note "selftest: FAIL; see $OUT/selftest.txt"; tail -5 "$OUT/selftest.txt"; fi
fi
if want real; then
  if zsh "$R/tests/code/real/real.sh" > "$OUT/real.log" 2>&1; then note "real omp: $(tail -1 "$OUT/real.log")"
  else bad=1; note "real omp: FAIL; see $OUT/real.log"; grep -E '✗|error:' "$OUT/real.log" | head -5; fi
fi
(( bad )) && { print -r -- "run-all: FAILED"; exit 1; }
print -r -- "run-all: all parts passed"
