#!/bin/zsh
# "Chat" on the owner's phone: the request reader, pairing and passes, the files, what Tailscale says, the list of commands, and the whole way through a real
# connection on 127.0.0.1, with everything that somebody could try who may not come in. Stand-ins for Tailscale, the model and the chats. Takes about 10 s.
#   phone.sh                        the tests
#   phone.sh build                  only compiles
#   phone.sh serve <port> [seconds] keeps it open for tests/chat/web/phone-way.mjs, which is the browser's way to it
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
zsh "$K/build.sh" wide phone Stand ChatRequest ChatDocs ChatReader ChatStore ChatPlain ChatWall ChatCommonWords ChatCenter ChatCenterAnswer ChatCenterOutbox ChatBridge \
  PhoneServer PhoneFiles PhoneAccess PhoneTailscale PhoneParcels PhoneHub "${0:A:h}/phone/"*.swift || exit 1
[[ "${1:-}" == build ]] && exit 0
time=60; [[ "${1:-}" == serve ]] && time="${3:-1800}"
P="$HS_ROOT/.cache/test-bin/chat-phone/phone"
(( $# )) && { zsh "$K/run.sh" phone "$time" "$P" "$@"; exit }
# The long parts beside each other.
zsh "$K/run.sh" phone 60 "$P" reading files tailscale commands parcels keys & a=$!
zsh "$K/run.sh" phone-way 60 "$P" through & b=$!
zsh "$K/run.sh" phone-limits 60 "$P" limits & c=$!
wait $a; x=$?; wait $b; y=$?; wait $c; z=$?
exit $(( x || y || z ))
