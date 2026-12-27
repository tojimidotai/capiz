#!/bin/zsh
# The store of Chat: chats, versions, temporary chats, settings, files, sources, search; a folder of a version before 0.3.0; ends in the middle of a step, a full disk, links in the place of
# files, and 5,000 chats. Compiled with -O like the app, because it measures times. No network, no other program than itself. About 25 seconds.
set -u
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
zsh "$K/box.sh" zsh "$K/build.sh" -O small store ChatStore ChatPlain "${0:A:h}/store/"*.swift || exit 1
zsh "$K/run.sh" store 100 "$HS_ROOT/.cache/test-bin/chat-store/store" "$@"
