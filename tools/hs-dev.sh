#!/bin/zsh
# Dev harness client for an instance launched with CAPIZ_DEV=1. HS_DATA=<that instance's data folder>.
#   eval '<js body>' | snapshot <png> | windowshot <png> | resize W H | reload | front | menulast
#   command <name> [json-payload]             run a UI command (payload: a JSON object)
#   menuselect <item-id>                      answer the next native context menu with that item ('' clears)
# Stage 2:
#   page <id> [tab]                           open a page via window.__hsStudio.go, settle animations, print the result
#   state [page]                              window.__hsStudio.state(page) (counts, profile, errors, readOnly)
#   frame X Y W H                             place the window (top-left origin on the main screen) to tile instances
#   readonly                                  read-only guard counters and the last 50 refusals
#   logtail <text> [n]                        last n (50) lines of this instance's app log containing <text> ('' = any)
#   savepanel <path>                          the next save panel (gateway.download, dialog.saveFile) saves there ('' clears)
#   quit                                      quit this instance only
#   menus | menuinvoke <menu> <item> | menushot <png> [menu]   main menu as data / run an item / picture of a menu
#   sections [hermes|chat|code]               what the page said about Agents, Chat, Code and what the title bar shows of it;
#                                             with a name: press that segment first (it is there only with the side panel hidden)
#   notifylast                                userInfo of the last notification the page asked for (dev builds only record it)
#   notifyclick last | <json-userInfo>        run the notification-click path (no activation); prints the command it sent
# Security round (dev builds only: build/dev/Capiz.app):
#   confirmanswer yes|no                      answer the next native confirm sheet (external link, GPT-Live opt-in)
#   confirmlast                               the last confirm sheet: kind, title, message, answer
#   openpanel [path…]                         the next folder or file panel of "Code" answers with these within 60 s (none clears)
#   usergesture                               counts as a click in the window (gesture-gated paths: mic, browser opens)
#   externallast                              the last browser open (dev builds never open the browser)
#   openlast                                  the last file open / reveal that passed every check (dev builds only record
#                                             it: no other app or Finder window is opened; sec-fix3)
#   security                                  SecurityLog counters and recent events
#   keyevent <keyCode> [chars] [repeat] [mods] a synthetic key press in this app's own event queue (passes the local
#                                             monitor like a real one, then reaches the focused element); mods comma-
#                                             separated (command,control,option,shift; any other name is refused,
#                                             here and natively: N4, W2C-6); prints whether an activation is pending
#                                             (sec-fix5, rck4-3)
#   keyprobe                                  {textInput, firstResponder, activation} (sec-fix5)
#   dnsfake [host [addr…]]                    fake DNS answer for the lookup in front of browser opens (no addr = the
#                                             name does not resolve; no host = clear all); dev builds only (sec-fix2)
# Stage 3 (N1, s3-native1; dev builds only):
#   alertqueue review|cancel|discard          answer the next unsaved-changes alert (default: cancel)
#   alertlast                                 the last unsaved-changes alert: action, title, items, buttons, answer
#   alertshot <png>                           the window with the last alert drawn over it (no real alert is shown)
#   quitrequest | closewindow                 the ⌘Q path / the window's close button (both run the unsaved check)
#   lifetime                                  close mode, window/page state, activation policy, RSS, last unsaved check
#   notifystats [reset] [auto|away|key]       notification gate counters + last 20 decisions (lengths only); focus override
#   notifytext '<json>'                       native NotifyText output for {title, subtitle?, body, kind?, preview?}
#   appstatus                                 the last validated app.status push and its counters
# Stage 3 (N2, s3-native2; dev builds only: never a real hot key, status item or focus change):
#   hotkey press|state|recordlast             the hot key handler path / registration state / last recorder answer
#   hotkey record '<json-shortcut>'|cancel    answer the next shortcut recorder ({"keyCode":…,"key":…,"modifiers":[…]})
#   quickask open|close|state|submit|stop     drive the quick-ask panel (state: lengths, phase, agent; never text)
#   quickask type <text> | key <keys> | press <button> | shot <png> [view]   (view: the panel's views drawn off screen)
#                                             keys e.g. return, shift+return, esc, cmd+o, cmd+n, cmd+period, cmd+2,
#                                             ctrl+tab; buttons send stop open review copy follow new start retry close
#   statusmenu | statusmenushot <png> | statusinvoke <item-id>   the menu bar menu as data / as a picture / run an item
#   lifetime [idleSeconds]                    also shortens the menu bar mode idle release (dev)
# Stage 3 (N3, s3-native3; dev builds only: never ScreenCaptureKit, a picker, TCC, a Quick Look panel or a real drag):
#   capturefake <png> [window|display] [app] [inactive]   the next capture uses that picture ('' clears); marks a gesture
#   capturesheet add|cancel|retake|undo|state | crop x,y,w,h | hide x,y,w,h | shot <png>   answer the preview sheet
#   capturelast                               the last stored capture {id, w, h, bytes, origin, modes, …} (never pixels)
#   dropfiles '<json>'                        {"target":{"x":…,"y":…}|{"kind":"composer|agent|chat|room|picture|quickask",…},
#                                             "paths":[…]}: the real DropIntake + drop.files path (paths in the data folder
#                                             or HS_DEV_FIXTURES)
#   droptext '<json>'                         {"x":…,"y":…,"text"|"url":…,"probeNavigation":bool}: synthetic page drop
#   click <x> <y>                             a click at this place of the window (from its top left), also into the preview of "Code"
#   quicklooklast                             the last quicklook.preview that passed (dev builds never show a panel)
#   quickask paste <png>                      that picture on the dev pasteboard, then the field's ⌘V
# The startup opening (dev builds only). With [at], the step runs at that second of the picture:
#   opening [state]                           the running or last opening: times, reason it ended, frames, graphics time, size
#   opening shot|realshot <png> [at]          the window with the opening over the page snapshot / as macOS composited it
#   opening click|move|scroll X Y [at]        synthetic mouse events for this window (points from its top left corner)
#   opening key <keyCode> <chars> [at] [down|repeat|up]   a key press, or only that part of one ('' for at: now)
#   opening resize W H [at]
DATA="${HS_DATA:-${0:A:h:h}/data/dev}/.devharness"
id="c$(date +%s%N)"
py() { PYTHONDONTWRITEBYTECODE=1 python3 -I -B -c "$@"; }
case "$1" in
  eval) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"eval","script":sys.argv[2]}))' "$id" "$2" > "$DATA/inbox/$id.json.tmp" ;;
  snapshot) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"snapshot","path":sys.argv[2]}))' "$id" "$2" > "$DATA/inbox/$id.json.tmp" ;;
  windowshot) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"windowshot","path":sys.argv[2]}))' "$id" "$2" > "$DATA/inbox/$id.json.tmp" ;;
  resize) printf '{"id":"%s","action":"resize","width":%s,"height":%s}' "$id" "$2" "$3" > "$DATA/inbox/$id.json.tmp" ;;
  reload) printf '{"id":"%s","action":"reload"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  command)
    py 'import json,sys
payload = json.loads(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else {}
if not isinstance(payload, dict): sys.exit("payload must be a JSON object")
print(json.dumps({"id":sys.argv[1],"action":"command","name":sys.argv[2],"payload":payload}))' "$id" "$2" "${3-}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  menuselect) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"menuselect","item":sys.argv[2]}))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  front) printf '{"id":"%s","action":"front"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  menulast) printf '{"id":"%s","action":"menulast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  page)
    py 'import json,sys
page, tab = sys.argv[2], (sys.argv[3] if len(sys.argv) > 3 else "")
script = """
if (!window.__hsStudio || typeof window.__hsStudio.go !== "function") return { ok: false, error: "studio shell not loaded" };
const r = await window.__hsStudio.go(%s, %s);
for (const a of document.getAnimations()) { try { const t = a.effect && a.effect.getComputedTiming && a.effect.getComputedTiming(); if (t && Number.isFinite(t.endTime)) a.finish(); else a.currentTime = 1200; } catch (e) {} }
await new Promise((f) => setTimeout(f, 80));
return r;""" % (json.dumps(page), json.dumps({"tab": tab} if tab else {}))
print(json.dumps({"id":sys.argv[1],"action":"eval","script":script}))' "$id" "$2" "${3-}" > "$DATA/inbox/$id.json.tmp" ;;
  state)
    py 'import json,sys
page = sys.argv[2] if len(sys.argv) > 2 else ""
script = "if (!window.__hsStudio || typeof window.__hsStudio.state !== \"function\") return { ok: false, error: \"studio shell not loaded\" };\nreturn await window.__hsStudio.state(%s);" % (json.dumps(page) if page else "undefined")
print(json.dumps({"id":sys.argv[1],"action":"eval","script":script}))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  frame) py 'import json,sys; x,y,w,h=map(float,sys.argv[2:6]); print(json.dumps({"id":sys.argv[1],"action":"frame","x":x,"y":y,"width":w,"height":h}))' "$id" "$2" "$3" "$4" "$5" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  readonly) printf '{"id":"%s","action":"readonly"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  logtail) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"logtail","grep":sys.argv[2],"lines":int(sys.argv[3] or 50)}))' "$id" "${2-}" "${3-50}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  savepanel) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"savepanel","path":sys.argv[2]}))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  quit) printf '{"id":"%s","action":"quit"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  menus) printf '{"id":"%s","action":"menus"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  menuinvoke) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"menuinvoke","menu":sys.argv[2],"item":sys.argv[3]}))' "$id" "$2" "$3" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  sections) py 'import json,sys
out = {"id": sys.argv[1], "action": "sections"}
if sys.argv[2]: out["click"] = sys.argv[2]
print(json.dumps(out))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  notifylast) printf '{"id":"%s","action":"notifylast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  notifyclick)
    py 'import json,sys
arg = sys.argv[2] if len(sys.argv) > 2 else "last"
if arg in ("", "last"): out = {"id": sys.argv[1], "action": "notifyclick", "last": True}
else:
    info = json.loads(arg)
    if not isinstance(info, dict): sys.exit("userInfo must be a JSON object")
    out = {"id": sys.argv[1], "action": "notifyclick", "userInfo": info}
print(json.dumps(out))' "$id" "${2-last}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  confirmanswer) printf '{"id":"%s","action":"confirmanswer","answer":%s}' "$id" "$([[ "${2-no}" == yes ]] && echo true || echo false)" > "$DATA/inbox/$id.json.tmp" ;;
  confirmlast) printf '{"id":"%s","action":"confirmlast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  openpanel) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"openpanel","paths":sys.argv[2:]}))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" ;;
  usergesture) printf '{"id":"%s","action":"usergesture"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  dragregion) printf '{"id":"%s","action":"dragregion"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  click) printf '{"id":"%s","action":"click","x":%d,"y":%d}' "$id" "${2:?x}" "${3:?y}" > "$DATA/inbox/$id.json.tmp" ;;
  externallast) printf '{"id":"%s","action":"externallast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  openlast) printf '{"id":"%s","action":"openlast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  dnsfake) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"dnsfake","host":(sys.argv[2] if len(sys.argv)>2 else ""),"addresses":sys.argv[3:]}))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" ;;
  keyevent) py 'import json,sys
a = sys.argv[2:] + ["", "", "", ""]
mods = [m for m in a[3].split(",") if m]
bad = [m for m in mods if m not in ("command", "control", "option", "shift")]
if bad: sys.exit("keyevent: unknown modifier " + ",".join(bad) + " (use command, control, option, shift)")
print(json.dumps({"id":sys.argv[1],"action":"keyevent","keyCode":int(a[0] or 49),"characters":a[1] if a[1] != "" else " ","repeat":a[2] in ("1","true","repeat"),"modifiers":mods}))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || { rm -f "$DATA/inbox/$id.json.tmp"; exit 2; } ;;
  keyprobe) printf '{"id":"%s","action":"keyprobe"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  security) printf '{"id":"%s","action":"security"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  menushot) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"menushot","path":sys.argv[2],"menu":sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "Go"}))' "$id" "$2" "${3-}" > "$DATA/inbox/$id.json.tmp" ;;
  alertqueue) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"alertqueue","answer":sys.argv[2]}))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  alertlast) printf '{"id":"%s","action":"alertlast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  alertshot) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"alertshot","path":sys.argv[2]}))' "$id" "$2" > "$DATA/inbox/$id.json.tmp" ;;
  quitrequest) printf '{"id":"%s","action":"quitrequest"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  closewindow) printf '{"id":"%s","action":"closewindow"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  lifetime)
    if [[ -n "${2-}" ]]; then printf '{"id":"%s","action":"lifetime","idleSeconds":%s}' "$id" "$(( ${2} + 0 ))" > "$DATA/inbox/$id.json.tmp"
    else printf '{"id":"%s","action":"lifetime"}' "$id" > "$DATA/inbox/$id.json.tmp"; fi ;;
  hotkey) py 'import json,sys
a = sys.argv[2:] + [""]
out = {"id": sys.argv[1], "action": "hotkey", "op": a[0] or "state"}
if out["op"] == "record":
    out["answer"] = "cancel" if a[1] in ("", "cancel") else json.loads(a[1])
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  quickask) py 'import json,sys
a = sys.argv[2:] + [""]
op = a[0] or "state"
out = {"id": sys.argv[1], "action": "quickask", "op": op}
if op == "type": out["text"] = a[1]
elif op == "key": out["keys"] = a[1]
elif op == "press": out["button"] = a[1]
elif op == "shot":
    out["path"] = a[1]
    if len(a) > 2 and a[2] == "view": out["view"] = True
elif op == "paste": out["path"] = a[1]
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  statusmenu) printf '{"id":"%s","action":"statusmenu"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  statusmenushot) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"statusmenushot","path":sys.argv[2]}))' "$id" "$2" > "$DATA/inbox/$id.json.tmp" ;;
  statusinvoke) py 'import json,sys; print(json.dumps({"id":sys.argv[1],"action":"statusinvoke","item":sys.argv[2]}))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" ;;
  appstatus) printf '{"id":"%s","action":"appstatus"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  notifystats) py 'import json,sys
a = sys.argv[2:]
out = {"id": sys.argv[1], "action": "notifystats", "reset": "reset" in a}
for f in ("auto", "away", "key"):
    if f in a: out["focus"] = f
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" ;;
  notifytext) py 'import json,sys
arg = json.loads(sys.argv[2] or "{}")
if not isinstance(arg, dict): sys.exit("notifytext needs a JSON object")
arg = {k: v for k, v in arg.items() if k in ("title", "subtitle", "body", "kind", "preview")}
arg.update({"id": sys.argv[1], "action": "notifytext"})
print(json.dumps(arg))' "$id" "${2-}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  capturefake) py 'import json,sys
a = sys.argv[2:] + ["", "", "", ""]
out = {"id": sys.argv[1], "action": "capturefake", "path": a[0], "kind": a[1] or "window"}
if a[2] and a[2] != "inactive": out["app"] = a[2]
out["inactive"] = "inactive" in a[1:4]
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  capturesheet) py 'import json,sys
a = sys.argv[2:] + ["", ""]
op = a[0] or "state"
out = {"id": sys.argv[1], "action": "capturesheet", "op": op}
if op in ("crop", "hide"): out["rect"] = a[1]
elif op == "shot": out["path"] = a[1]
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  capturelast) printf '{"id":"%s","action":"capturelast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  opening) py 'import json,sys
a = sys.argv[2:] + ["", "", "", "", ""]
op = a[0] or "state"
out = {"id": sys.argv[1], "action": "opening", "op": op}
at = a[3]
if op in ("shot", "realshot"): out.update(op="shot", path=a[1], real=op == "realshot"); at = a[2]
elif op in ("click", "move", "scroll"): out.update(x=float(a[1]), y=float(a[2]))
elif op == "key": out.update(keyCode=int(a[1]), characters=a[2], phase=a[4])
elif op == "resize": out.update(width=float(a[1]), height=float(a[2]))
if at: out["at"] = float(at)
print(json.dumps(out))' "$id" "${@:2}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  quicklooklast) printf '{"id":"%s","action":"quicklooklast"}' "$id" > "$DATA/inbox/$id.json.tmp" ;;
  dropfiles|droptext) py 'import json,sys
arg = json.loads(sys.argv[3] or "{}")
if not isinstance(arg, dict): sys.exit("needs a JSON object")
keys = ("target", "paths") if sys.argv[2] == "dropfiles" else ("x", "y", "text", "url", "probeNavigation")
out = {k: v for k, v in arg.items() if k in keys}
out.update({"id": sys.argv[1], "action": sys.argv[2]})
print(json.dumps(out))' "$id" "$1" "${2-}" > "$DATA/inbox/$id.json.tmp" || exit 2 ;;
  *) echo "usage: hs-dev.sh eval|snapshot|windowshot|resize|reload|command|menuselect|front|menulast|page|state|frame|readonly|logtail|savepanel|quit|menus|menuinvoke|menushot|sections|notifylast|notifyclick|confirmanswer|confirmlast|openpanel|usergesture|externallast|openlast|security|dnsfake|keyevent|keyprobe|alertqueue|alertlast|alertshot|quitrequest|closewindow|lifetime|notifystats|notifytext|appstatus|hotkey|quickask|statusmenu|statusmenushot|statusinvoke|capturefake|capturesheet|capturelast|dropfiles|droptext|quicklooklast|dragregion|click|opening …"; exit 2 ;;
esac
mv "$DATA/inbox/$id.json.tmp" "$DATA/inbox/$id.json"
for i in $(seq 1 120); do
  if [[ -f "$DATA/outbox/$id.json" ]]; then cat "$DATA/outbox/$id.json"; rm -f "$DATA/outbox/$id.json"; exit 0; fi
  sleep 0.25
done
rm -f "$DATA/inbox/$id.json"
echo '{"ok":false,"error":"timeout"}'; exit 1
