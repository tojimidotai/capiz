#!/bin/zsh
# The small windows of Chat, offscreen: the real page files, policy and block list, drops, and what a page in there can't do. Takes about 20 s.
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
OUT="$HS_ROOT/.cache/test-bin/chat-window"; mkdir -p "$OUT"
# The switch for WebRTC as Capiz has it. AppDelegate itself needs the whole app.
{ print "import WebKit\nenum Peers {"; awk '/static func disablePeerConnections/ {on=1} on {print} on && /^    }$/ {exit}' "$HS_ROOT/Capiz/Sources/App/AppDelegate.swift"; print "}" } > "$OUT/peers.swift"
grep -q '_setPeerConnectionEnabled' "$OUT/peers.swift" || { echo "✗ disablePeerConnections was not found"; exit 1; }
# One fixed name: macOS makes folders by the name of a program with a web view.
zsh "$K/build.sh" wide "$OUT/chat-window" Stand StandPure AppSchemeHandler NetworkProxy WebIntegrity ChatPlain ChatWall ChatCommonWords ChatCenter ChatCenterAnswer ChatCenterOutbox ChatBridge ChatWindow \
  "$OUT/peers.swift" "${0:A:h}/window/"*.swift || exit 1
zsh "$K/run.sh" window 55 "$OUT/chat-window" "$@" || exit 1
