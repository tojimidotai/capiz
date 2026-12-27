#!/bin/zsh
# Listening and reading aloud (ChatVoice) with stand-ins for the microphone, the recogniser, the voices and the permissions. No sound, no microphone,
# no question of macOS: the real parts are only compiled. About 10 seconds.
set -u
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
V="$HS_ROOT/Capiz/Sources/App/ChatVoice.swift"
# Threat 12: a request to the old recogniser may go to Apple's servers unless the very next line forbids it.
/usr/bin/awk '/SFSpeech[A-Za-z]*Request\(/ && !/\/\// { asked++; getline; if ($0 !~ /requiresOnDeviceRecognition = true$/) bad++ } END { exit !(asked > 0 && !bad) }' "$V" \
  && ! grep -nE 'requiresOnDeviceRecognition = false|SFSpeechURLRecognitionRequest' "$V" || { echo "✗ a request to the recogniser that may leave this Mac"; exit 1; }
# The tests must never make the real parts.
grep -nE 'ChatVoice\(\)|Parts\.mac|ChatMac(Microphone|Speaking|Access)|Chat(New|Old)Hearing' "${0:A:h}/voice/"*.swift && { echo "✗ a test uses the real microphone, voices or permissions"; exit 1; }
zsh "$K/build.sh" small voice ChatVoice "${0:A:h}/voice/"*.swift || exit 1
zsh "$K/run.sh" voice 40 "$HS_ROOT/.cache/test-bin/chat-voice/voice"
