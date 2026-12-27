#!/bin/bash
# Pictures of the Code page: shot.sh <out.png or -> <width> <height> <state[,light][,slow][,fail=code]> [javascript]
# Example: shot.sh /tmp/a.png 992 768 working,light
# Builds the picture tool once, in .cache of the repository; set CODE_SHOT_BIN to keep it somewhere else.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../../.." && pwd)"
bin="${CODE_SHOT_BIN:-$repo/.cache/test-bin/code-shot/code-shot}"
if [ ! -x "$bin" ] || [ "$here/shot.swift" -nt "$bin" ]; then
  mkdir -p "$(dirname "$bin")"
  swiftc -O -module-cache-path "$(dirname "$bin")/modules" "$here/shot.swift" -o "$bin.$$" && mv -f "$bin.$$" "$bin"
fi
[ $# -ge 4 ] || { sed -n 2,4p "$0"; exit 2; }
exec "$bin" "$repo" "$@"
