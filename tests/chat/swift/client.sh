#!/bin/zsh
# Asking oMLX (ChatClient, ChatRequest): lines of the stream, all scenes of the stand-in tests/chat/kit/fake_chat.py, the key, redirects, stop, silence, and which
# messages and files go into a request, with whole bodies in client/samples. The same for another engine (client/other.swift): no key, only the fields that all know. The search
# services with a key of the owner's own (ChatSearch, client/find.swift) against tests/chat/kit/fake_tavily.py. Also the wall in front of a search (ChatWall) with its list of
# common words (ChatCommonWords), and the tags of colour that are taken out (ChatPlain). Nothing real is asked. Then the wall is measured with the texts of client/wall-samples: how much of what is private goes out, and how many
# harmless searches are held back; and with those of client/wall-ways, by somebody who did not build it. `client.sh -v` shows each of them. One to two minutes.
set -u
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
# To ask with a session that has ended throws an exception that ends Capiz. A stop in that moment is too rare for a test, so the only way is looked at here.
grep 'invalidateAndCancel' "$HS_ROOT/Capiz/Sources/App/ChatClient.swift" | grep -qv '^ *defer {' && { echo "✗ a session of ChatClient may only end in a defer"; exit 1; }
zsh "$K/build.sh" small client Stand ChatClient ChatSearch ChatRequest ChatWall ChatCommonWords ChatPlain "${0:A:h}/client/"*.swift || exit 1
zsh "$K/build.sh" -O small wall Stand ChatWall ChatCommonWords "${0:A:h}/client/wall-samples/"*.swift || exit 1
zsh "$K/build.sh" -O small ways Stand ChatWall ChatCommonWords "${0:A:h}/client/wall-ways/"*.swift || exit 1
zsh "$K/run.sh" client 100 "$HS_ROOT/.cache/test-bin/chat-client/client"; rc=$?
zsh "$K/run.sh" wall 60 "$HS_ROOT/.cache/test-bin/chat-wall/wall" "$@" || rc=1
zsh "$K/run.sh" ways 60 "$HS_ROOT/.cache/test-bin/chat-ways/ways" "$@" || rc=1
exit $rc
