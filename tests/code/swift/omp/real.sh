#!/bin/zsh
# By hand, not part of run-all: OmpProcess with the real omp 19.8.14 in the trial's box and the mock model. Shows also where omp writes.
# The commands say /bin/sleep because omp has a `sleep` of its own, which is no process.
# Needs the trial folder (.cache/omp-trial next to the repository, or CAPIZ_OMP_TRIAL). Usage: real.sh <work folder>
set -u
source "${0:A:h}/../../../../tools/env.sh"
HERE="${0:A:h}/real"; SRC="$HS_ROOT/Capiz/Sources/App"; TRIAL="${CAPIZ_OMP_TRIAL:-${HS_ROOT:h:h}/.cache/omp-trial}"
W="${${1:?work folder missing}:A}/real"; BOX="$HS_ROOT/.cache"
# The folder is deleted, and the program comes from outside the repository: so only in here, and only the tested file.
[[ "$W" == "${BOX:A}"/?* ]] || { echo "✗ the work folder must be inside $BOX"; exit 1; }
[[ "$(shasum -a 256 "$TRIAL/bin/omp" | cut -d' ' -f1)" == 47c2af460568b8cab892eae098e7580044b381178ff5e7bf6176e1ae2679dc8d ]] || { echo "✗ $TRIAL/bin/omp is not the tested file (19.8.14)"; exit 1; }
rm -rf "$W"; mkdir -p "$W/project" "$W/box/home" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"; W="${W:A}"
swiftc -target arm64-apple-macos14.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH" -swift-version 5 -O -DHS_DEV \
  "$SRC/CodeTypes.swift" "$SRC/OmpFrames.swift" "$SRC/OmpSettings.swift" "$SRC/OmpProcess.swift" \
  "$HS_ROOT/tests/stage2/f0fix/tests/swift/stubs.swift" "$HERE/main.swift" -o "$W/real" 2>&1 \
  | grep -v "search path '/Library/Developer/CommandLineTools" | grep -v "^$" || true
[[ -x "$W/real" ]] || { echo "✗ test build failed"; exit 1; }
cat > "$W/script.json" <<'JSON'
[{"if": "one", "tool_calls": [{"name": "bash", "args": {"command": "echo 1 > one.txt", "i": "First command"}}]}, {"text": "Done."},
 {"tool_calls": [{"name": "bash", "args": {"command": "echo 2 > two.txt", "i": "Second command"}}]}, {"text": "Done."},
 {"tool_calls": [{"name": "bash", "args": {"command": "echo 3 > three.txt; /bin/sleep 301", "i": "Long command"}}]},
 {"tool_calls": [{"name": "bash", "args": {"command": "echo 4 > four.txt; /bin/sleep 302 | /bin/cat", "i": "Long command"}}]},
 {"tool_calls": [{"name": "ask", "args": {"html": "<form><p>Which ones?</p><booldeck yes=\"Repair\" no=\"Leave\"><card name=\"slow\"><p>Slow list</p></card><card name=\"badge\"><p>Old number</p></card><card name=\"help\"><p>No title</p></card></booldeck></form>", "i": "Asking"}}]}, {"text": "Done."},
 {"tool_calls": [{"name": "bash", "args": {"command": "echo 5 > five.txt; /bin/sleep 303", "i": "Long command"}}]}]
JSON
mkfifo "$W/port"
/usr/bin/python3 -I -B "$HS_ROOT/tests/code/kit/mock_model.py" --script "$W/script.json" --log "$W/model.log" > "$W/port" & MODEL=$!
read -r line < "$W/port"; PORT="${line//[^0-9]/}"
print -r -- "#!/bin/sh
exec /usr/bin/python3 -I -B ${(qq)HERE}/boxed.py --box ${(qq)W}/box --port $PORT --trial ${(qq)TRIAL} -- \"\$@\"" > "$W/omp"; chmod 755 "$W/omp"
before="$(ls -d ~/.omp 2>/dev/null)"
env -i PATH=/usr/bin:/bin HOME="$W/box/home" TMPDIR="$TMPDIR" timeout 110 "$W/real" "$W" "$W/omp" "$PORT"; rc=$?
kill $MODEL
/usr/bin/python3 -I -B -c 'import sys; sys.path.insert(0, sys.argv[1]); import box
left = box.in_box(box.real(sys.argv[2])); print("left in the box:", left); [box.os.kill(p, 9) for p in left]; sys.exit(bool(left))' "$TRIAL/kit" "$W/box" || rc=1
[[ "$before" == "$(ls -d ~/.omp 2>/dev/null)" ]] || { echo "✗ ~/.omp of this Mac changed"; rc=1; }
# Capiz tells the owner that a command always runs in the project's folder, because omp's `bash` knows no other one.
/usr/bin/python3 -I -B -c 'import json, sys
found = [t for line in open(sys.argv[1]) for t in ((json.loads(line).get("body") or {}).get("tools") or []) if t.get("function", {}).get("name") == "bash"]
names = sorted(found[0]["function"]["parameters"]["properties"]) if found else []
good = "command" in names and "cwd" not in names
print("✓" if good else "✗", "what a command can say:", ", ".join(names)); sys.exit(not good)' "$W/model.log" || rc=1
echo "where omp wrote, below its home folder:"
(cd "$W/box/home" && find . -type f -not -path '*/natives/*' | sed -E 's/[0-9a-f-]{20,}/ID/g' | sort | uniq -c | head -60; du -sh "Library/Application Support/Capiz Test/code/omp-root" 2>/dev/null)
echo "files with the key:"; grep -rlF canary-5f1d7c2e "$W/box" "$W/project" "$W/model.log" 2>/dev/null
exit $rc
