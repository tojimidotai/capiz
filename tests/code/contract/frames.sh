#!/bin/zsh
# The fixtures of the "Code" section: the stand-in for omp can play every recorded scene, and none of them names a real place.
exec env -i PATH=/usr/bin:/bin HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -I -B "${0:A:h:h}/kit/check_frames.py"
