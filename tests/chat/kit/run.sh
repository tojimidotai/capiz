#!/bin/zsh
# Starts a compiled test program so that nothing it does, and nothing macOS does for it, lands outside the project.
#   run.sh [--own-box] <package> <seconds> <program> [arguments...]
# The program runs in a box (sandbox-exec): writing only in this project's work folders, network only to 127.0.0.1 and there not to the real oMLX and Hermes.
# --own-box: without it, for programs that start sandbox-exec themselves (a box in a box is not possible). Then only the clean home protects.
# tempdir.dylib puts what macOS calls "the temporary folder" into TMPDIR; without it that is a folder in /var/folders.
# The program gets an empty environment but for PATH, HOME and CFFIXED_USER_HOME (.cache/test-bin/chat-<package>/home) and TMPDIR
# (a new folder in .cache/chat-tmp/<package>, which stays only if the program failed). After <seconds> it is ended; the
# stand-ins it started end by themselves.
# Exit code: that of the program, 124 after the time, 3 if the program left something in the real ~/Library.
set -u; setopt null_glob
source "${0:A:h}/../../../tools/env.sh"
own=0; [[ "${1:-}" == --own-box ]] && { own=1; shift; }
(( $# >= 3 )) || { sed -n 2,12p "$0"; exit 2; }
[[ "$1" =~ '^[A-Za-z0-9-]+$' ]] || { echo "✗ package: letters and numbers only"; exit 2; }
name="$1"; time="$2"; program="${3:A}"; shift 3
[[ "$program" == "$HS_ROOT/"* && -x "$program" ]] || { echo "✗ no program of the project: $program"; exit 2; }
BOX="${0:A:h}/box.sh"; LIB="$HS_ROOT/.cache/test-bin/tempdir.dylib"
if [[ ! "$LIB" -nt "${0:A:h}/tempdir.c" ]]; then      # under an own name first: several packages may start at once
  mkdir -p "${LIB:h}"; clang -arch arm64 -mmacosx-version-min=14.0 -dynamiclib -o "$LIB.$$" "${0:A:h}/tempdir.c" 2>&1 | grep -v "search path"; mv -f "$LIB.$$" "$LIB" || exit 2
fi
home="$HS_ROOT/.cache/test-bin/chat-$name/home"; tmp="$HS_ROOT/.cache/chat-tmp/$name/$$"
mkdir -p "$home" "$tmp"
# Only looked at, by the name of the program: macOS makes these folders for programs that use WebKit, URLSession or Vision,
# and crash reports (tempdir.dylib ends a crashing program before macOS writes one).
left() { local d; for d in Caches WebKit HTTPStorages "Saved Application State" Preferences; do print -rl -- "${HOME}/Library/$d/${program:t}"{,.plist,.savedState,.binarycookies}(N); done
  print -rl -- "$HOME/Library/Logs/DiagnosticReports/"{,ExcUserFault_}"${program:t}"-20*(N); }
before=("${(@f)$(left)}")
start=(env -i PATH=/usr/bin:/bin HOME="$home" CFFIXED_USER_HOME="$home" TMPDIR="$tmp/" DYLD_INSERT_LIBRARIES="$LIB" "$program" "$@")
if (( own )); then timeout -k 2 "$time" "${start[@]}"
elif [[ -n "${CAPIZ_BOX:-}" ]]; then timeout -k 2 "$time" "${start[@]}"          # already in the box
else timeout -k 2 "$time" zsh "$BOX" "${start[@]}"; fi
rc=$?
(( rc == 124 || rc == 137 )) && { echo "✗ ended after $time s"; rc=124; }
for path_ in "${(@f)$(left)}"; do
  [[ -z "$path_" || ${before[(Ie)$path_]} -gt 0 ]] || { echo "✗ outside the project: $path_"; (( rc )) || rc=3; }
done
(( rc )) && echo "  its files: $tmp" || rm -rf "$tmp"
exit $rc
