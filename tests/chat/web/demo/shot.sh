#!/bin/zsh
# Pictures of the page of "Chat": shot.sh <out.png or -> <width> <height> <scene[,light][,side][,slow][,fail=code]> [javascript]
#   shot.sh "$PWD/.cache/chat-tmp/shot/web.png" 992 768 web,light          a picture; the folder has to lie in the project
#   shot.sh - 992 768 start "$(cat tests/chat/web/demo/audit.js)"          no picture, only what the script gives back
#   shot.sh "$PWD/.cache/chat-tmp/shot/window.png" 460 640 window          scenes whose name begins with "window" are the small window
# The tool is compiled once, into .cache/test-bin/chat-shot/chat-shot, and always has that one name: macOS makes folders for each name of a
# program with a web view. Everything runs in the box of tests/chat/kit; SHOT_SECONDS (45) is the longest that one picture may take.
set -eu
here="${0:A:h}"; repo="${here:h:h:h:h}"
[[ $# -ge 4 ]] || { sed -n 2,7p "$0"; exit 2; }
source "$repo/tools/env.sh"
bin="$HS_ROOT/.cache/test-bin/chat-shot/chat-shot"
if [[ ! -x "$bin" || "$here/shot.swift" -nt "$bin" ]]; then
  mkdir -p "${bin:h}"
  make=(swiftc -O -swift-version 5 -module-cache-path "$CLANG_MODULE_CACHE_PATH" "$here/shot.swift" -o "$bin.$$")
  if [[ -n "${CAPIZ_BOX:-}" ]]; then "${make[@]}"; else zsh "$repo/tests/chat/kit/box.sh" "${make[@]}"; fi
  codesign -f -s - --identifier chat-shot "$bin.$$" 2>/dev/null       # else its name for macOS would be the one with the number
  mv -f "$bin.$$" "$bin"
fi
exec "$repo/tests/chat/kit/run.sh" shot "${SHOT_SECONDS:-45}" "$bin" "$repo" "$@"
