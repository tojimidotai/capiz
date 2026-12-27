"""Test for ``rooms.py`` (Stage 3 hosted rooms mock, unit M1 s3-mock): ``run(h)`` talks only over the wire.

Run: ``selftest.py --tag s3-mock --only control,stage2 --stage2 rooms`` (alone) and ``--stage2 all`` (with agents:
the team fixture and ``rooms sync-pending`` are checked in test_agents.py). Covers: the closed key set of every verb
(an extra key → 4001 invalid_params with ``data {reason}`` only), capabilities, create (shape, idempotent replay,
roster refusals with field/detail), list / list_all paging and profile routing, send (event shape, replay, conflict,
``admitted: false`` refusals), the driver (activity, replies, settled, room.activity, mention routing), the admin
scenarios (answering, fail → retry, fail hard, pass, none, driver off), stop, rename, members.update (conflict, busy),
context, disband (tombstone, replay, retired id), log paging, the refused verbs, ``groups.changed`` events, and that
message text never reaches the mock log (``h.secret``).
"""
from __future__ import annotations

import time

ROOM_KEYS = ["room_id", "name", "members", "authority_gateway_id", "authority_epoch", "revision", "created_at",
             "updated_at", "idempotent"]
EVENT_KEYS = ["room_id", "seq", "event_id", "kind", "actor", "authority_epoch", "payload", "created_at", "idempotent"]
STATUS_KEYS = {"running", "working", "blocked", "counts", "pending_actions", "member_activity", "last_error",
               "max_rounds", "max_continues", "routing_modes", "peer_routes"}
COORDS = {"discussion_event_id", "member_id", "member_index", "round_index", "task_id", "thread_id", "turn_id"}
_n = [0]


def _id(prefix: str) -> str:
    _n[0] += 1
    return f"{prefix}-{int(time.time() * 1000) % 10_000_000}-{_n[0]}"


def _member(profile: str, title: str = "") -> dict:
    """The roster entry Capiz's hostedRoomMembers builds (Web/lib/hosted-group-room.mjs 146-165)."""
    m = {"member_id": profile, "profile": profile, "handle": profile, "target": {"kind": "local", "profile": profile}}
    if title:
        m["display_name"] = title
    return m


def _err(ws, method, params):
    return ws.request(method, params, 10).get("error") or {}


def _log(ws, room_id, since=0, profile=None):
    p = {"room_id": room_id, "since_seq": since, "limit": 500}
    if profile:
        p["profile"] = profile
    return ws.call("groups.log", p)["events"]


def _wait(cond, timeout=8.0, step=0.05):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = cond()
        if value:
            return value
        time.sleep(step)
    return cond()


def _send(ws, h, room_id, text, thread="main", event_id=None):
    return ws.request("groups.send", {"room_id": room_id, "event_id": event_id or _id("ev"),
                                      "payload": {"text": h.secret(text), "thread_id": thread}}, 10)


def run(h) -> None:
    ws = h.ws()
    try:
        _run(h, ws)
    finally:
        for verb in ("rooms none off", "rooms driver on", "rooms pace 1.6"):
            h.admin_raw(verb)
        ws.close()


def _run(h, ws) -> None:
    check = h.check
    # ── capabilities and the closed key sets ──────────────────────────────────────────────────
    caps = ws.call("groups.capabilities", {})
    check(caps.get("protocol_version") == 2 and caps.get("driver") is True and caps.get("persistent_process") is True,
          "capabilities: protocol 2, driver, persistent", str(caps)[:200])
    check(len(caps.get("methods", [])) == 21 and caps["methods"][0] == "groups.capabilities"
          and "groups.create" in caps["methods"] and caps.get("max_log_limit") == 500,
          "capabilities: all 21 methods in wire order, max_log_limit", str(caps.get("methods"))[:120])
    check({"default", "bumble"} <= set(caps.get("seatable_profiles", [])) and caps.get("room_link", {}).get("enabled")
          is False, "capabilities: seatable profiles, room_link off")
    check(ws.call("groups.capabilities", {"profile": "bumble"}).get("driver") is True, "capabilities routed to bumble")
    for method, params in (("groups.capabilities", {"x": 1}), ("groups.list", {"cursor": "a"}),
                           ("groups.create", {"room_id": "r", "name": "n", "members": [], "image": "x"}),
                           ("groups.send", {"room_id": "r", "event_id": "e", "payload": {}, "text": "t"}),
                           ("groups.state", {"room_id": "r", "since_seq": 0}),
                           ("groups.retry", {"room_id": "r", "member_id": "m", "task_id": "t",
                                             "execution_generation": 1, "member": "m"})):
        e = _err(ws, method, params)
        check(e.get("code") == 4001 and e.get("message") == "invalid_params"
              and e.get("data") == {"reason": "invalid_params"},
              f"{method}: an extra key → 4001 invalid_params, data has only the reason", str(e))
    e = _err(ws, "groups.list", {"profile": 5})
    check(e.get("data", {}).get("reason") in ("invalid_params", "profile_mismatch"), "non-string profile refused",
          str(e))

    # ── create ────────────────────────────────────────────────────────────────────────────────
    rid = _id("room")
    members = [_member("default", "Desk"), _member("bumble", "Bumble")]
    res = ws.call("groups.create", {"room_id": rid, "name": "Kitchen plans", "members": members})
    room = res.get("room", {})
    check(list(room)[:len(ROOM_KEYS)] == ROOM_KEYS and room.get("idempotent") is False and room.get("revision") == 1
          and room.get("authority_epoch") == 1 and "latest_seq" not in room,
          "create: the store's room shape (no latest_seq on a fresh create)", str(list(room)))
    check(room.get("members") == members, "create: the roster is kept as sent (local targets)", str(room.get("members")))
    again = ws.call("groups.create", {"room_id": rid, "name": "Kitchen plans", "members": members})["room"]
    check(again.get("idempotent") is True and again.get("latest_seq") == 0, "create: same room again is idempotent")
    e = _err(ws, "groups.create", {"room_id": rid, "name": "Other name", "members": members})
    check(e.get("message") == "invalid_params", "create: same id, different state → invalid_params", str(e))
    for label, roster, needle in (
            ("one member", [_member("default")], "between 2 and 6"),
            ("unknown profile", [_member("default"), _member("nobody-here")], "not local"),
            ("cross-gateway field", [_member("default"), {**_member("bumble"), "targetProfile": "x"}], "cross-gateway"),
            ("extra member key", [_member("default"), {**_member("bumble"), "avatar": "x"}], "unknown fields"),
            ("reserved handle", [_member("default"), {**_member("bumble"), "handle": "all"}], "unique"),
            ("duplicate profile", [_member("default"), {**_member("default"), "member_id": "d2", "handle": "d2"}],
             "unique"),
            ("peer target", [_member("default"), {**_member("bumble"), "target": {
                "kind": "peer", "peer_id": "p", "installation_id": "i", "profile": "bumble",
                "capability_digest": "0" * 64}}], "not local")):
        e = _err(ws, "groups.create", {"room_id": _id("bad"), "name": "x", "members": roster})
        d = e.get("data", {})
        check(e.get("code") == 4001 and d.get("reason") == "invalid_params" and d.get("field") == "members"
              and needle in str(d.get("detail")), f"create refused: {label} (field members + detail)", str(e))
    for label, params in (("bad room id", {"room_id": "-bad id", "name": "x", "members": members}),
                          ("blank name", {"room_id": _id("r"), "name": "  ", "members": members}),
                          ("missing name", {"room_id": _id("r"), "members": members})):
        e = _err(ws, "groups.create", params)
        check(e.get("message") == "invalid_params" and "field" not in e.get("data", {}), f"create refused: {label}",
              str(e))

    # ── list and list_all ─────────────────────────────────────────────────────────────────────
    rows = ws.call("groups.list", {})
    check(any(r["room_id"] == rid and r.get("latest_seq") == 0 for r in rows.get("rooms", []))
          and "next_offset" in rows, "list: the room with latest_seq", str(rows)[:200])
    rid2 = _id("room")
    ws.call("groups.create", {"room_id": rid2, "name": "Second", "members": members})
    page = ws.call("groups.list", {"limit": 1})
    check(len(page["rooms"]) == 1 and page["rooms"][0]["room_id"] == rid2 and page["next_offset"] == 1,
          "list: newest first, limit 1 → next_offset 1", str(page)[:200])
    for bad in ({"limit": 0}, {"limit": 501}, {"limit": True}, {"offset": -1}, {"limit": "x"}):
        check(_err(ws, "groups.list", bad).get("message") == "invalid_params", f"list refuses {bad}")
    brid = _id("broom")
    ws.call("groups.create", {"room_id": brid, "name": "Bumble's own", "members": members, "profile": "bumble"})
    check(all(r["room_id"] != brid for r in ws.call("groups.list", {})["rooms"])
          and any(r["room_id"] == brid for r in ws.call("groups.list", {"profile": "bumble"})["rooms"]),
          "rooms live per profile (profile routes the verb)")
    every = ws.call("groups.list_all", {})
    names = {(r["room_id"], r.get("profile")) for r in every.get("rooms", [])}
    check((brid, "bumble") in names and (rid, "default") in names and every.get("unread_profiles") == [],
          "list_all: every profile's rooms, each naming its profile", str(sorted(names))[:200])

    # ── send, the driver, replies ─────────────────────────────────────────────────────────────
    h.admin("rooms pace 0.5")
    ws.inbox.clear()
    frame = _send(ws, h, rid, "What should we cook on Saturday?")
    ack = frame.get("result", {})
    ev = ack.get("event", {})
    check(ack.get("accepted") is True and ack.get("driver_started") is True and list(ev) == EVENT_KEYS
          and ev.get("kind") == "message.user" and ev.get("seq") == 1 and ev.get("actor") == {"kind": "user",
                                                                                              "id": "desktop"}
          and ev.get("event_id", "").startswith("user:") and len(ev["event_id"]) == 69,
          "send: accepted, event shape, user:<sha256> id, actor desktop", str(frame)[:300])
    client_id = ack.get("client_event_id")
    st = _wait(lambda: (lambda s: s if s["driver_status"]["member_activity"] else None)(
        ws.call("groups.state", {"room_id": rid})), timeout=5)
    acts = (st or {}).get("driver_status", {}).get("member_activity", [])
    check(bool(acts) and set(acts[0]) >= {"member_id", "status", "thread_id"}
          and set(st["driver_status"]) == STATUS_KEYS and st.get("change_events") is True
          and st.get("context") == {"purpose": "", "notes": "", "routing": "everyone", "lead_member_id": ""},
          "state: driver_status member_activity while answering, context, change_events", str(st)[:300])
    done = _wait(lambda: any(e["kind"] == "room.activity" for e in _log(ws, rid)), timeout=10)
    events = _log(ws, rid)
    kinds = [e["kind"] for e in events]
    check(done and kinds.count("message.member") == 2 and kinds.count("turn.settled") == 2
          and kinds[-1] == "room.activity", "driver: two replies, two settled turns, then room.activity", str(kinds))
    reply = next(e for e in events if e["kind"] == "message.member")
    check(set(reply["payload"]) == COORDS | {"text"} and reply["actor"]["kind"] == "member"
          and reply["payload"]["discussion_event_id"] == ev["event_id"]
          and reply["payload"]["task_id"].startswith("dtask:") and reply["actor"].get("display_name") == "Desk",
          "reply: coordinates + text, member actor with its display name", str(reply)[:300])
    settled = next(e for e in events if e["kind"] == "turn.settled")
    check(set(settled["payload"]) == COORDS | {"seen_through_seq", "message_event_id", "passed"}
          and settled["payload"]["passed"] is False, "turn.settled payload", str(settled["payload"]))
    act = events[-1]
    check(act["payload"] == {"status": "settled", "reason_code": "silent_round", "thread_id": "main",
                             "discussion_event_id": ev["event_id"]}, "room.activity payload", str(act["payload"]))
    check(any(f.get("method") == "event" and f["params"].get("type") == "groups.changed"
              and rid in (f["params"].get("payload") or {}).get("room_ids", []) for f in ws.inbox),
          "groups.changed {room_ids} broadcast while the room moved")
    # replay and conflict
    replay = ws.request("groups.send", {"room_id": rid, "event_id": client_id,
                                        "payload": {"text": "What should we cook on Saturday?", "thread_id": "main"}})
    check(replay.get("result", {}).get("event", {}).get("idempotent") is True
          and replay["result"]["event"]["seq"] == 1, "send: same event id + payload replays the event")
    e = _err(ws, "groups.send", {"room_id": rid, "event_id": client_id,
                                 "payload": {"text": h.secret("Something else entirely"), "thread_id": "main"}})
    check(e.get("message") == "invalid_params" and "admitted" not in e.get("data", {}),
          "send: same event id, other text → invalid_params (event conflict)", str(e))
    for label, payload in (("extra payload key", {"text": "x", "thread_id": "main", "page": "y"}),
                           ("empty text", {"text": "   ", "thread_id": "main"}),
                           ("bad thread", {"text": "x", "thread_id": "no spaces"}),
                           ("attachments", {"text": "x", "thread_id": "main", "attachments": [{"id": "a"}]}),
                           ("too long", {"text": "x" * (64 * 1024 + 1), "thread_id": "main"})):
        e = _err(ws, "groups.send", {"room_id": rid, "event_id": _id("ev"), "payload": payload})
        check(e.get("data") == {"reason": "invalid_params", "admitted": False},
              f"send refused before commit ({label}) → admitted false", str(e)[:200])
    e = _err(ws, "groups.send", {"room_id": "no-such-room", "event_id": _id("ev"),
                                 "payload": {"text": "x", "thread_id": "main"}})
    check(e.get("data") == {"reason": "invalid_params", "admitted": False}, "send to an unknown room → admitted false")
    e = _err(ws, "groups.send", {"room_id": rid, "event_id": "bad id", "payload": {"text": "x", "thread_id": "m"}})
    check(e.get("data") == {"reason": "invalid_params"}, "send with a bad event id → invalid_params (no admitted)")
    # mention routing
    latest = events[-1]["seq"]
    _send(ws, h, rid, "@bumble can you check the oven timer?")
    _wait(lambda: sum(e["kind"] == "room.activity" for e in _log(ws, rid)) >= 2, timeout=8)
    new = _log(ws, rid, latest)
    check([e["actor"]["id"] for e in new if e["kind"] == "message.member"] == ["bumble"],
          "a mention routes the turn to that member only", str([(e["kind"], e["actor"]["id"]) for e in new]))

    # ── answering (hold), stop ────────────────────────────────────────────────────────────────
    res = h.admin(f"rooms answering {rid}")
    check(res.get("posted") is True, "rooms answering posts a message when the room is idle", str(res))
    held = _wait(lambda: (lambda s: s if any(a["status"] == "running" for a in s["driver_status"]["member_activity"])
                          else None)(ws.call("groups.state", {"room_id": rid})), timeout=5)
    time.sleep(0.6)
    still = ws.call("groups.state", {"room_id": rid})["driver_status"]
    check(bool(held) and any(a["status"] == "running" for a in still["member_activity"]) and still["working"] is True,
          "answering holds a member at running", str(still)[:200])
    e = _err(ws, "groups.members.update", {"room_id": rid, "event_id": _id("m"), "expected_revision": 1,
                                           "members": [_member("default"), _member("bumble"), _member("default2")]})
    check(e.get("message") == "invalid_params" and e.get("data", {}).get("field") == "members",
          "members.update: an unknown profile → invalid_params members")
    e = _err(ws, "groups.members.update", {"room_id": rid, "event_id": _id("m"), "expected_revision": 1,
                                           "members": [_member("default")] + [_member("bumble", "B2")]})
    check(e.get("data", {}).get("reason") == "room_membership_busy"
          and "Finish the current Group Chat work" in e.get("message", ""),
          "members.update while answering → room_membership_busy", str(e))
    before = _log(ws, rid)[-1]["seq"]
    stop = ws.call("groups.stop", {"room_id": rid, "cancel_id": _id("cancel")})
    after = _log(ws, rid, before)
    check(stop.get("cancelled", 0) >= 1 and after[0]["kind"] == "room.stop_requested"
          and any(e["kind"] == "turn.cancelled" for e in after) and not any(e["kind"] == "room.activity" for e in after),
          "stop: cancelled turns, room.stop_requested, no room.activity", str([e["kind"] for e in after]))
    h.admin(f"rooms answering {rid} off")
    time.sleep(0.3)
    check(not ws.call("groups.state", {"room_id": rid})["driver_status"]["member_activity"],
          "after stop nothing answers")

    # ── fail → retry, fail hard, pass ─────────────────────────────────────────────────────────
    h.admin(f"rooms fail {rid} bumble")
    mark = _log(ws, rid)[-1]["seq"]
    _send(ws, h, rid, "@bumble please order the groceries")
    pend = _wait(lambda: ws.call("groups.state", {"room_id": rid})["driver_status"]["pending_actions"], timeout=8)
    deferred = [e for e in _log(ws, rid, mark) if e["kind"] == "turn.deferred"]
    check(bool(pend) and pend[0]["kind"] == "retry" and pend[0]["member_id"] == "bumble" and len(deferred) == 1
          and set(deferred[0]["payload"]) == COORDS | {"seen_through_seq", "execution_generation", "reason"},
          "rooms fail → turn.deferred + a retry pending action", str(pend))
    action = pend[0] if pend else {}
    e = _err(ws, "groups.retry", {"room_id": rid, "member_id": "bumble", "task_id": action.get("task_id", "x"),
                                  "execution_generation": 9})
    check(e.get("message") == "invalid_params", "retry with a stale generation → invalid_params")
    e = _err(ws, "groups.retry", {"room_id": rid, "member_id": "bumble", "task_id": action.get("task_id", "x"),
                                  "execution_generation": True})
    check(e.get("message") == "invalid_params", "retry with a bool generation → invalid_params")
    res = ws.call("groups.retry", {"room_id": rid, "member_id": "bumble", "task_id": action.get("task_id"),
                                   "execution_generation": action.get("execution_generation")})
    check(res.get("retried") is True and res["task"].get("execution_generation") == 2
          and set(res["task"]) == {"room_id", "task_id", "thread_id", "turn_id", "status", "execution_generation",
                                   "cancel_generation"}, "retry: receipt with the next generation", str(res))
    ok = _wait(lambda: any(e["kind"] == "turn.settled" and e["payload"]["task_id"] == action.get("task_id")
                           for e in _log(ws, rid, mark)), timeout=8)
    check(ok and not ws.call("groups.state", {"room_id": rid})["driver_status"]["pending_actions"],
          "the retried turn settles and the action goes away")
    h.admin(f"rooms fail {rid} default hard")
    h.admin(f"rooms pass {rid} bumble")
    mark = _log(ws, rid)[-1]["seq"]
    _send(ws, h, rid, "@all quick vote: pizza or soup?")
    _wait(lambda: any(e["kind"] == "room.activity" for e in _log(ws, rid, mark)), timeout=10)
    got = _log(ws, rid, mark)
    failed = [e for e in got if e["kind"] == "turn.failed"]
    passed = [e for e in got if e["kind"] == "turn.settled" and e["payload"]["passed"] is True]
    check(len(failed) == 1 and failed[0]["payload"]["member_id"] == "default" and failed[0]["payload"]["error"]
          and len(passed) == 1 and not any(e["kind"] == "message.member" for e in got)
          and not ws.call("groups.state", {"room_id": rid})["driver_status"]["pending_actions"],
          "fail hard → turn.failed (no retry); pass → settled passed true, no message", str([e["kind"] for e in got]))

    # ── rename, members.update, context ───────────────────────────────────────────────────────
    rev = ws.call("groups.state", {"room_id": rid})["room"]["revision"]
    ren_id = _id("ren")
    ren = ws.call("groups.rename", {"room_id": rid, "event_id": ren_id, "name": "Saturday cooking"})["room"]
    check(ren.get("name") == "Saturday cooking" and ren.get("revision") == rev + 1
          and ren.get("event", {}).get("kind") == "room.renamed"
          and ren["event"]["actor"] == {"kind": "system", "id": "room-control"}, "rename: room + room.renamed event")
    rep = ws.call("groups.rename", {"room_id": rid, "event_id": ren_id, "name": "Saturday cooking"})["room"]
    check(rep.get("idempotent") is True and rep.get("revision") == rev + 1, "rename replays for the same event id")
    check(_err(ws, "groups.rename", {"room_id": rid, "event_id": ren_id, "name": "Other"}).get("message")
          == "invalid_params", "rename: same event id, other name → invalid_params")
    check(_err(ws, "groups.rename", {"room_id": rid, "name": "x"}).get("message") == "invalid_params",
          "rename without event_id → invalid_params")
    e = _err(ws, "groups.members.update", {"room_id": rid, "event_id": _id("m"), "expected_revision": rev,
                                           "members": members})
    check(e.get("data", {}).get("reason") == "room_membership_conflict" and "changed" in e.get("message", ""),
          "members.update with a stale revision → room_membership_conflict", str(e))
    newm = [_member("default", "Desk"), _member("bumble", "Bumble (home)")]
    upd = ws.call("groups.members.update", {"room_id": rid, "event_id": _id("m"), "expected_revision": rev + 1,
                                            "members": newm})["room"]
    check(upd.get("revision") == rev + 2 and upd.get("members") == newm
          and _log(ws, rid)[-1]["kind"] == "room.members_changed", "members.update: new roster, revision, event")
    ctxr = ws.call("groups.context", {"room_id": rid, "event_id": _id("c"), "purpose": "  Plan   meals ",
                                      "notes": "No nuts."})
    check(ctxr.get("context") == {"purpose": "Plan meals", "notes": "No nuts.", "routing": "everyone",
                                  "lead_member_id": ""} and ctxr.get("event", {}).get("kind") == "room.context_set",
          "context: normalised settings + room.context_set", str(ctxr)[:200])
    check(ws.call("groups.state", {"room_id": rid})["context"]["purpose"] == "Plan meals", "state shows the context")
    check(_err(ws, "groups.context", {"room_id": rid, "event_id": _id("c"), "purpose": "", "notes": "",
                                      "routing": "lead"}).get("message") == "invalid_params",
          "context: lead routing without a lead → invalid_params")

    # ── log paging ────────────────────────────────────────────────────────────────────────────
    page = ws.call("groups.log", {"room_id": rid, "since_seq": 0, "limit": 1})
    check(len(page["events"]) == 1 and page["has_more"] is True and page["cursor"] == 1
          and page["authority"] == {"gateway_id": caps["authority_gateway_id"], "epoch": 1}
          and set(page) == {"events", "cursor", "latest_seq", "has_more", "authority"}, "log: page shape, has_more")
    for bad in ({"since_seq": page["latest_seq"] + 1}, {"limit": 0}, {"limit": 501}, {"since_seq": -1}):
        check(_err(ws, "groups.log", {"room_id": rid, **bad}).get("message") == "invalid_params",
              f"log refuses {bad}")
    check(_err(ws, "groups.state", {"room_id": "nope"}).get("message") == "invalid_params",
          "state of an unknown room → invalid_params")

    # ── refused verbs, none, driver off ───────────────────────────────────────────────────────
    check(_err(ws, "groups.peer.invite", {"room_id": rid}).get("message") == "permission_denied",
          "peer.invite needs session:operator → permission_denied")
    check(_err(ws, "groups.attachment.upload", {"room_id": rid}).get("message") == "runtime_coordination_required",
          "attachment.upload → runtime_coordination_required (rooms are text only here)")
    e = _err(ws, "groups.approve", {"room_id": rid, "member_id": "bumble", "task_id": "t", "execution_generation": 1,
                                    "choice": "once", "request_id": "r1"})
    check(e.get("message") == "room approval is no longer pending" and e.get("data", {}).get("reason") == e["message"],
          "approve with nothing pending → 'room approval is no longer pending'", str(e))
    check(_err(ws, "groups.continue", {"room_id": rid, "discussion_event_id": "x"}).get("message") == "invalid_params",
          "continue with no paused discussion → invalid_params")
    h.admin("rooms none")
    e = _err(ws, "groups.capabilities", {})
    check(e.get("code") == -32601 and e.get("data", {}).get("reason") == "unknown_method",
          "rooms none → -32601 (the fallback path)", str(e))
    h.admin("rooms none off")
    h.admin("rooms driver off")
    check(ws.call("groups.capabilities", {}).get("driver") is False, "driver off: capabilities driver false")
    e = _err(ws, "groups.send", {"room_id": rid, "event_id": _id("ev"), "payload": {"text": "x", "thread_id": "m"}})
    check(e.get("data") == {"reason": "runtime_coordination_required", "admitted": False},
          "driver off: send → runtime_coordination_required, admitted false", str(e))
    check("driver_status" not in ws.call("groups.state", {"room_id": rid}), "driver off: no driver_status")
    check(_err(ws, "groups.stop", {"room_id": rid}).get("message") == "runtime_coordination_required",
          "driver off: stop → runtime_coordination_required")
    h.admin("rooms driver on")

    # ── disband ───────────────────────────────────────────────────────────────────────────────
    tomb = ws.call("groups.disband", {"room_id": rid2})["tombstone"]
    check(tomb.get("idempotent") is False and tomb.get("disbanded_at") and tomb.get("event", {}).get("kind")
          == "room.disbanded" and tomb["event"]["event_id"] == "system:room-disbanded", "disband: tombstone + event")
    again = ws.call("groups.disband", {"room_id": rid2})["tombstone"]
    check(again.get("idempotent") is True and again.get("disbanded_at") == tomb["disbanded_at"], "disband replays")
    check(_err(ws, "groups.state", {"room_id": rid2}).get("message") == "invalid_params"
          and ws.call("groups.state", {"room_id": rid2, "include_disbanded": True})["room"].get("disbanded_at"),
          "a disbanded room is gone unless include_disbanded")
    check(all(r["room_id"] != rid2 for r in ws.call("groups.list", {})["rooms"])
          and any(r["room_id"] == rid2 for r in ws.call("groups.list", {"include_disbanded": True})["rooms"]),
          "list hides a disbanded room unless include_disbanded")
    check(_err(ws, "groups.create", {"room_id": rid2, "name": "Second", "members": members}).get("message")
          == "invalid_params", "a disbanded room id can never be created again")
    e = _err(ws, "groups.send", {"room_id": rid2, "event_id": _id("ev"), "payload": {"text": "x", "thread_id": "m"}})
    check(e.get("data", {}).get("admitted") is False, "send to a disbanded room → admitted false")
    check(_err(ws, "groups.disband", {"room_id": "bad id"}).get("message") == "invalid_params",
          "disband with a bad room id → invalid_params")

    # ── admin refusals and state ──────────────────────────────────────────────────────────────
    check(not h.admin_raw("rooms fail nosuch bumble").get("ok"), "admin: an unknown room is refused")
    check(not h.admin_raw(f"rooms fail {rid} nobody").get("ok"), "admin: a non-member is refused")
    state = h.admin("rooms state")
    check(rid in state.get("rooms", {}).get("default", {}) and brid in state["rooms"].get("bumble", {}),
          "rooms state lists rooms per profile")
    sync = h.admin(f"rooms sync-pending {rid}")
    check(sync.get("sync_pending") is True, "rooms sync-pending answers", str(sync))
    h.admin(f"rooms sync-pending {rid} off")
