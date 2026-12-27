#!/bin/zsh
# Runs JavaScript tests (*.test.mjs) with what this Mac has. Prints TAP, or with omp its own report, and always ends with the lines
# "# tests N", "# pass N", "# fail N". Exit code 0 only if everything passed.
#
#   zsh tests/code/kit/js-run.sh [file ...]     (without files: every tests/**/*.test.mjs)
#   zsh tests/code/kit/js-run.sh --node-dir     prints the folder of a usable Node (22 or newer), or nothing and exit code 1
#   zsh tests/code/kit/js-run.sh --omp FILE …   uses this omp file even if there is a Node
#
# 1. `node` on PATH   2. the Node inside the Hermes app   3. the omp file as a plain JavaScript runner. The third way can't replace
# `node --check` and the Unicode table that the guard part needs. Known differences there: one test about date texts in
# f0a/format.test.mjs fails, and hosted-room-mock.test.mjs needs the right to start python3.
set -u
setopt null_glob numeric_glob_sort
R="${0:A:h:h:h:h}"
OMP_SHA=47c2af460568b8cab892eae098e7580044b381178ff5e7bf6176e1ae2679dc8d      # 19.8.14, the version Capiz is tested with

node_dir() {
  local dir major
  for dir in "${$(command -v node):h}" /Applications/Hermes\ Agent.app/Contents/Resources/agent-payload/tools/node-*-darwin-arm64/bin(On); do
    [[ -x "$dir/node" ]] || continue
    major="$("$dir/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null)"
    [[ "$major" == <22-> ]] && { print -r -- "$dir"; return 0; }
  done
  return 1
}

omp=""
case "${1:-}" in
  --node-dir) node_dir; exit ;;
  --omp) omp="${2:?file missing}"; shift 2 ;;
esac
files=("$@"); (( $# )) || files=("$R"/tests/**/*.test.mjs)
(( ${#files} )) || { print -r -- "✗ no test files"; exit 2; }

if [[ -z "$omp" ]] && dir="$(node_dir)"; then
  exec "$dir/node" --test --test-reporter=tap $files
fi

if [[ -z "$omp" ]]; then
  omp="${CAPIZ_OMP_TRIAL:-${R:h:h}/.cache/omp-trial}/bin/omp"
  [[ -x "$omp" ]] || { print -r -- "✗ no Node 22 or newer, and no omp file at $omp"; exit 2; }
  [[ "$(shasum -a 256 "$omp" | cut -d' ' -f1)" == "$OMP_SHA" ]] || { print -r -- "✗ $omp is not the tested file"; exit 2; }
fi
print -r -- "# no Node: using $omp as the runner"
out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
# One process per file: the files share globals. BUN_BE_BUN turns the omp file into a plain runner; nothing of omp itself starts.
run_one() {
  BUN_BE_BUN=1 "$1" test --timeout 120000 "$2" > "$3" 2>&1 < /dev/null; print -r -- $? > "$3.rc"
}
n=0
for f in $files; do
  (( n++ )); run_one "$omp" "${f:A}" "$out/$n" &
  (( n % 8 )) || wait
done
wait
pass=0; fail=0
for (( i = 1; i <= n; i++ )); do
  p="$(sed -nE 's/^ *([0-9]+) pass$/\1/p' "$out/$i" | tail -1)"; q="$(sed -nE 's/^ *([0-9]+) fail$/\1/p' "$out/$i" | tail -1)"
  # A file that ends badly without a failed test (it could not be read, for example) counts as one failure.
  [[ "$(<"$out/$i.rc")" == 0 || "${q:-0}" -gt 0 ]] || q=1
  (( pass += ${p:-0}, fail += ${q:-0} ))
  (( ${q:-0} )) && { print -r -- "not ok - ${files[$i]}"; tail -40 "$out/$i"; }
done
print -r -- "# tests $(( pass + fail ))"; print -r -- "# pass $pass"; print -r -- "# fail $fail"
(( fail == 0 ))
