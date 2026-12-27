#!/bin/zsh
# The center and the bridge of Chat: every way of an answer, stop everywhere, limits, the web with its wall and its pictures, temporary chats, two views, lost batches, the end of
# Capiz, and what the bridge refuses. With stand-ins around them, and once more with the real store on the disk. Takes about 5 s.
#   center.sh [part…]
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
zsh "$K/build.sh" wide center Stand ChatRequest ChatDocs ChatReader ChatStore ChatPlain ChatWall ChatCommonWords ChatCenter ChatCenterAnswer ChatCenterOutbox ChatBridge "${0:A:h}/center/"*.swift || exit 1
zsh "$K/run.sh" center 55 "$HS_ROOT/.cache/test-bin/chat-center/center" "$@" || exit 1
