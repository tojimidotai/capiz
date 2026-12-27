#!/bin/zsh
# Runs a command so that macOS itself refuses what our tests must never do. Everything a test starts is in the same box.
#   box.sh command arguments…      or      box.sh <<'X' … a zsh script … X
# Writing: only in this checkout (and in $CAPIZ_BOX_ALSO, one more folder). Not in ~/Library, /var/folders, /tmp, other checkouts (in a git worktree: no git command that changes something).
#          Nor settings: a service of macOS writes those into ~/Library/Preferences for whoever asks (the spelling panel of a text field did).
# Network: only this Mac (127.0.0.1), and there not the real services: oMLX 8000, Hermes 8080, 8642, 9119. No internet, no names looked up.
# Reading: not the keys and data of Hermes, oMLX, ssh and the keychain, and not the data folder of an everyday Capiz beside the checkout.
set -u
source "${0:A:h}/../../../tools/env.sh"; mkdir -p "$TMPDIR"; export TMPPREFIX="$TMPDIR/zsh"
(( $# )) || set -- /bin/zsh -s
[[ -n "${CAPIZ_BOX:-}" ]] && exec "$@"      # already inside
also="${CAPIZ_BOX_ALSO:-$HS_ROOT}"; also="${also:A}"
R='(version 1)(allow default)
(deny file-write*)(deny user-preference-write)
(allow file-write* (subpath (param "ROOT")) (subpath (param "ALSO")))
(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/(tty|fd/|ptmx|pty)"))
(allow process-exec (with no-sandbox) (literal "/bin/ps"))
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(deny network-outbound (remote ip "localhost:8000") (remote ip "localhost:8080") (remote ip "localhost:8642") (remote ip "localhost:9119"))
(allow network-outbound (remote unix-socket (subpath (param "ROOT"))) (remote unix-socket (subpath (param "ALSO"))))
(deny file-read* (subpath (string-append (param "HOME") "/.hermes")) (subpath (string-append (param "HOME") "/.omlx")) (subpath (string-append (param "HOME") "/.ssh"))
  (subpath (string-append (param "HOME") "/Library/Keychains")) (subpath (param "DATA1")) (subpath (param "DATA2")))'
export CAPIZ_BOX=1
exec /usr/bin/sandbox-exec -D ROOT="$HS_ROOT" -D ALSO="$also" -D HOME="$HOME" -D DATA1="${HS_ROOT:h:h}/data" -D DATA2="${HS_ROOT:h}/capiz/data" -p "$R" "$@"
