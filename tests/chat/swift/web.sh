#!/bin/zsh
# Fetching web pages and their pictures (ChatWeb): the table of addresses (web/addresses.txt), redirects, lookups that change, certificates, limits. The
# internet is the stand-in tests/chat/kit/fake_web.py on 127.0.0.1; nothing real is looked up or asked. About 35 seconds. ChatReader is here only for finding
# the pictures in a page; its helper process is tested in docs.sh.
set -u
K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
zsh "$K/build.sh" wide web ChatWeb ChatReader "${0:A:h}/web/"*.swift || exit 1
zsh "$K/run.sh" web 60 "$HS_ROOT/.cache/test-bin/chat-web/web"
