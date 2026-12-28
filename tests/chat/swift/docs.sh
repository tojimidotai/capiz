#!/bin/zsh
# Files of the "Chat" section: ChatDocs, ChatReader, the pictures of web pages, the closest passage, and what a temporary chat leaves on the disk (with ChatStore). The test program is its own helper, signed like Capiz, under the real rules of macOS.
#   docs.sh          a minute and a half after a change, else 30 s: the program and what macOS compiled for its text recognition stay in .cache/test-bin/chat-docs
#   docs.sh first    instead: text recognition with an empty cache, and a file whose run is ended after 30 s. About a minute
# Start it outside of box.sh: the helper needs a box of its own, and macOS puts no box into a box. Everything else here goes into the box by itself.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/docs"; KIT="${0:A:h}/../kit"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/chat-docs"
[[ -z "${CAPIZ_BOX:-}" ]] || { echo "✗ docs.sh can't run inside of box.sh, see its head"; exit 1; }

# The reader of macOS loads what a file names if it may guess the type, or is told "a web page" or an address.
if grep -nE 'NSAttributedString\((url|html|path)|\.webArchive|DocumentType\.html|, \.html\)|dataTask|URLSession|NWConnection|Process\(\)|NSPasteboard|evaluateJavaScript' "$SRC/ChatDocs.swift" "$SRC/ChatReader.swift"; then
  echo "✗ ChatDocs and ChatReader must not use these"; exit 1
fi
[[ "$(grep -c 'NSAttributedString(data:' "$SRC/ChatReader.swift")" == 1 && "$(grep -c 'rich(data, \.\(officeOpenXML\|rtf\))' "$SRC/ChatReader.swift")" == 2 ]] || { echo "✗ documents are read in one place, as docx or rtf"; exit 1; }

# What a temporary chat has on the disk goes at the very end of Capiz: `code` lets the main thread go on, and then Chat could still write something.
ends="$(awk '/func applicationWillTerminate/ {on=1} on && /endAll\(\)|endTemporary\(\)/ {printf "%s ", $1} on && /^    }$/ {exit}' "$SRC/AppDelegate.swift")"
[[ "$ends" == "phone?.endAll() chat?.endAll() code?.endAll() setup?.endAll() endTemporary() " ]] && grep -q '^        chatDocs\.endAll()' "$SRC/AppDelegate.swift" && grep -q '(chat, chatDocs, .*) = (center, docs, ' "$SRC/AppDelegate.swift" \
  || { echo "✗ the end of Capiz: $ends"; exit 1; }

mkdir -p "$BIN"
# macOS compiles text recognition again for every new program, so it is only made anew when a source is newer.
sources=("$SRC"/*.swift(N) "$KIT"/*.swift "$HERE"/*.swift "${0:A}"); sources=(${sources:#$SRC/Chat*} "$SRC"/Chat{Types,Docs,Reader,Store,Plain}.swift)
old=1; [[ -x "$BIN/signed" && -x "$BIN/docs" ]] && old=0
for f in $sources; do [[ "$f" -nt "$BIN/signed" ]] && old=1; done
if (( old )); then
  rm -f "$BIN/docs" "$BIN/signed"
  said="$(zsh "$KIT/box.sh" zsh "$KIT/build.sh" wide docs Stand make_files Chat{Docs,Reader,Store,Plain} "$HERE"/*.swift 2>&1)" || { print -r -- "$said"; exit 1; }
  [[ "$said" != *warning:* ]] || { print -r -- "$said"; echo "✗ warnings"; rm -f "$BIN/docs"; exit 1; }
  # As build.sh of Capiz signs. The parts in the box need the unsigned one: the hardened runtime keeps the kit's tempdir.dylib out.
  zsh "$KIT/box.sh" <<X || { echo "✗ signing failed"; rm -f "$BIN/signed"; exit 1; }
cp "$BIN/docs" "$BIN/signed" && codesign --force --options runtime --entitlements "$HS_ROOT/Capiz/Resources/Capiz.entitlements" --sign - --timestamp=none "$BIN/signed" 2>/dev/null
codesign --verify --strict "$BIN/signed" && codesign -dv "$BIN/signed" 2>&1 | grep -q 'flags=.*runtime'
X
fi
rm -rf "$BIN/files"
zsh "$KIT/run.sh" docs 30 "$BIN/docs" make "$BIN/files" || exit 1
bad=0
if [[ "${1:-}" == first ]]; then zsh "$KIT/run.sh" --own-box docs 200 "$BIN/signed" first "$BIN/files" || bad=1
else
  zsh "$KIT/run.sh" docs 30 "$BIN/docs" pure || bad=1
  zsh "$KIT/run.sh" --own-box docs 120 "$BIN/signed" real "$BIN/files" || bad=1
fi
rm -rf "$BIN/files"
exit $bad
