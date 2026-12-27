#!/bin/zsh
# Settle finite animations, then snapshot: hs-shot.sh <name>
D="${0:A:h}"
"$D/hs-dev.sh" eval 'for (const a of document.getAnimations()) { try { const t = a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming(); if (t && Number.isFinite(t.endTime)) a.finish(); else a.currentTime = 1200; } catch (e) {} } await new Promise(r => setTimeout(r, 60)); return true' >/dev/null
"$D/hs-dev.sh" snapshot "${D:h}/.cache/shots/$1.png" >/dev/null && echo "${D:h}/.cache/shots/$1.png"
