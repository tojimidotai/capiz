#!/bin/zsh
# The "Chat" section as one piece: everything native, from a command of the page down to oMLX, the internet, the disk and the helper that reads files.
# Stand-ins are only oMLX, the internet, the search service (tests/chat/kit), the panels, the clicks and the microphone. The small windows show Capiz's own page.
#   joined.sh           a minute after a change (macOS compiles its text recognition again for a new program), else about 30 s
#   joined.sh <part…>   only these stories, see main.swift
# Start it outside of box.sh, as docs.sh: the helper needs a box of its own. What needs none runs in the box.
set -u
source "${0:A:h}/../../../tools/env.sh"
HERE="${0:A:h}/joined"; KIT="${0:A:h}/../kit"; SRC="$HS_ROOT/Capiz/Sources/App"; BIN="$HS_ROOT/.cache/test-bin/chat-joined"
[[ -z "${CAPIZ_BOX:-}" ]] || { echo "✗ joined.sh can't run inside of box.sh, see its head"; exit 1; }

# Threat 13: Chat knows nothing of Hermes. (That a small window has no way to the network either is checked in window.sh.)
if grep -nE 'Gateway|ControlSocket|NetworkProxy|HermesHome|hermesHome[^s]' "$SRC"/Chat*.swift; then echo "✗ Chat must not know the gateway"; exit 1; fi

mkdir -p "$BIN"
{ print "import WebKit\nenum Peers {"; awk '/static func disablePeerConnections/ {on=1} on {print} on && /^    }$/ {exit}' "$SRC/AppDelegate.swift"; print "}" } > "$BIN/peers.new"
grep -q '_setPeerConnectionEnabled' "$BIN/peers.new" || { echo "✗ disablePeerConnections was not found"; exit 1; }
cmp -s "$BIN/peers.new" "$BIN/peers.swift" && rm "$BIN/peers.new" || mv "$BIN/peers.new" "$BIN/peers.swift"
# A new program costs half a minute of text recognition, so it is only made when a source is newer.
sources=("$SRC"/*.swift "$KIT"/*.swift "$HERE"/*.swift "${0:A:h}/center/world.swift" "$BIN/peers.swift" "${0:A}")
old=1; [[ -x "$BIN/chat-joined" && -x "$BIN/plain" ]] && old=0
for f in $sources; do [[ "$f" -nt "$BIN/chat-joined" ]] && old=1; done
if (( old )); then
  rm -f "$BIN/plain" "$BIN/chat-joined"
  said="$(zsh "$KIT/box.sh" zsh "$KIT/build.sh" wide "$BIN/plain" Stand make_files AppSchemeHandler NetworkProxy WebIntegrity \
    Chat{Store,Client,Search,Request,Plain,Wall,CommonWords,Docs,Reader,Web,Center,CenterAnswer,CenterOutbox,Bridge,Window} \
    SetupTypes SetupOther "$BIN/peers.swift" "${0:A:h}/center/world.swift" "$HERE"/*.swift 2>&1)" \
    || { print -r -- "$said"; exit 1; }
  [[ "$said" != *warning:* ]] || { print -r -- "$said"; echo "✗ warnings"; rm -f "$BIN/plain"; exit 1; }
  # Signed as Capiz is, see docs.sh. One fixed name, also in the signature: macOS makes folders outside the project by it for a program with a web view.
  zsh "$KIT/box.sh" <<X2 || { echo "✗ signing failed"; rm -f "$BIN/chat-joined"; exit 1; }
cp "$BIN/plain" "$BIN/chat-joined" && codesign --force --options runtime --entitlements "$HS_ROOT/Capiz/Resources/Capiz.entitlements" --identifier chat-joined --sign - --timestamp=none "$BIN/chat-joined" 2>/dev/null
codesign --verify --strict "$BIN/chat-joined"
X2
fi
files="$BIN/files.$$"        # each run has its own: two at the same time would take them away from each other
zsh "$KIT/run.sh" joined 30 "$BIN/plain" make "$files" || exit 1
zsh "$KIT/run.sh" --own-box joined 90 "$BIN/chat-joined" life "$files" "$@"
rc=$?
# Another engine is no child of the program. After a time-out it is still there.
if [[ -f "$files/engine.pid" ]]; then
  pid="$(<"$files/engine.pid")"
  [[ "$pid" =~ '^[0-9]+$' && "$(ps -o command= -p $pid)" == *"$HS_ROOT/tests/setup/kit/fake_engine.py"* ]] && kill -KILL $pid
fi
rm -rf "$files"
exit $rc
