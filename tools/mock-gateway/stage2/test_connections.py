"""Test for ``connections.py``: ``run(h)`` talks only over the wire (mock-architecture §2.5).

Run it: ``selftest.py --tag m-conn --only control,rest,profiles,stage2 --stage2 connections``. Covers the seven
points: both profiles; a ticket for one profile naming the other → 403; mutations with their events and a
re-read (connect flow + ``connection.update``, platform save + ``platforms.changed``, pairing + ``pairing.changed``);
faults; every admin scenario of BUILD-PLAN §6 (and the extra levers); empty mode; RPC contract rules (unknown
top-level key → 4000 without data, a bad nested value → the handler's 4000 with ``data.reason``). Every connector
verb's contract carries ``profile``, so the "profile-less legacy verb given profile → 4000" point has no verb
here; the test instead proves ``profile`` is accepted and routes on every verb it calls. The Telegram apply runs a
real mock gateway restart near the end (new instance and port), then the test reconnects.
"""
from __future__ import annotations

import json
import re
import time

ACCT = {"type": "account"}
PLAT = "/api/messaging/platforms"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _cu(op_id, to=None, settled=None, after_seq=-1):
    """A ``connection.update`` frame for this op (and transition target / settlement / newer than a seq)."""
    def pred(f):
        if f.get("method") != "event" or f["params"].get("type") != "connection.update":
            return False
        p = f["params"].get("payload") or {}
        return (p.get("op_id") == op_id and (to is None or p.get("to") == to)
                and (settled is None or p.get("settled") is settled) and p.get("seq", 0) > after_seq)
    return pred


def _no_event(ws, pred, wait: float) -> bool:
    try:
        ws.wait(pred, wait)
        return False
    except TimeoutError:
        return True


def _cards(h, profile):
    st, body = h.rest("GET", f"{PLAT}?profile={profile}", profile=profile)
    return st, body, {c["id"]: c for c in (body or {}).get("platforms", [])} if isinstance(body, dict) else {}


def _sig(h, profile):
    return h.rest("GET", f"{PLAT}/signature?profile={profile}", profile=profile)[1].get("signature")


def _pairing(h, profile):
    return h.rest("GET", f"/api/pairing?profile={profile}", profile=profile)


def _env(card, key):
    return next((e for e in card["env_vars"] if e["key"] == key), {})


def run(h):
    h.admin("reset connections")
    h.admin("clear")
    try:
        _run(h)
    finally:
        for action in ("clear", "empty connections off", "connections connectors ok", "event-latency instant",
                       "connections restart-busy off", "connections restart-fail off", "connections heartbeat off",
                       "connections telegram down off", "connections telegram start-fail off", "connections locked off",
                       "reset connections"):
            try:
                h.admin(action)
            except Exception:
                pass


def _run(h):
    # 1. both profiles, different fixtures -------------------------------------------------------------
    st_d, body_d, d = _cards(h, "default")
    st_b, body_b, b = _cards(h, "bumble")
    h.check(st_d == 200 and st_b == 200 and len(d) == 12 and len(b) == 12, "platform lists for both agents",
            f"{st_d} {st_b} {len(d)} {len(b)}")
    states_d = {k: v["state"] for k, v in d.items()}
    states_b = {k: v["state"] for k, v in b.items()}
    h.check(states_d != states_b and states_d["telegram"] == "not_configured" and states_b["telegram"] == "connected",
            "default and bumble cards differ", f"{states_d} / {states_b}")
    h.check(states_d["api_server"] == "connected" and states_d["discord"] == "fatal" and states_d["slack"] == "retrying"
            and states_d["signal"] == "pending_restart" and states_d["email"] == "disabled"
            and d["discord"]["error_code"] == "auth_failed" and d["discord"]["error_message"],
            "default seeds connected, fatal, retrying, restart needed and off", str(states_d))
    h.check(b["api_server"]["enabled"] and b["api_server"]["ingress_url"].endswith("/p/bumble/")
            and states_b["webhook"] == "connected" and states_b["whatsapp"] == "paused"
            and states_b["qqbot"] == "not_configured" and b["telegram"]["home_channel"]["name"] == "Family group"
            and b["whatsapp"]["whatsapp_setup"] == {"mode": "bot", "allowed_users_set": False, "home_channel_set": False},
            "bumble seeds mirrored API server, home channel, paused WhatsApp", str(states_b))
    tok = _env(d["discord"], "DISCORD_BOT_TOKEN")
    allow = _env(d["discord"], "DISCORD_ALLOWED_USERS")
    h.check(tok.get("is_set") and tok.get("is_password") and str(tok.get("redacted_value", "")).startswith("«redacted:")
            and tok.get("value") is None and allow.get("is_list") and allow.get("value") == "50000011"
            and set(tok) == {"key", "required", "is_set", "redacted_value", "value", "description", "prompt", "help",
                             "url", "is_password", "is_list", "advanced"},
            "secret fields show a sentinel, list fields their value", f"{tok} {allow}")
    text = json.dumps(body_d) + json.dumps(body_b)
    h.check("mock-discord-bot-token-value" not in text and "mock-telegram-token-for-bumble" not in text,
            "fixture secrets never leave the mock")
    card_keys = {"id", "name", "description", "docs_url", "enabled", "configured", "gateway_running", "state",
                 "error_code", "error_message", "updated_at", "home_channel", "env_vars", "disabled_by_relay",
                 "relay_fronted", "relay_exclusive", "ingress_url"}
    h.check(set(d["telegram"]) == card_keys and set(d["whatsapp"]) == card_keys | {"whatsapp_setup"},
            "card shape (messaging.py 289-309)", str(sorted(d["telegram"])))
    h.check(re.fullmatch(r"[0-9a-f]{16}", body_d["signature"] or "") and body_d["signature"] != body_b["signature"]
            and _sig(h, "default") == body_d["signature"] and body_d["gateway_start_command"] == "hermes gateway start"
            and body_b["gateway_start_command"] == "hermes -p bumble gateway start"
            and body_b["env_path"].endswith("/profiles/bumble/.env"),
            "signature, start command and env path per agent", f"{body_d['signature']} {body_b['gateway_start_command']}")
    av_d, av_b = body_d["available"], body_b["available"]
    h.check([r["name"] for r in av_d] == ["beacon-sms", "lantern", "parley", "tincan"]
            and all(r["blocked"] == "" and r["blocked_reason"] == "" for r in av_d)
            and [r["name"] for r in av_b] == ["beacon-sms", "parley"]
            and all(r["blocked"] == "lazy_installs_off" and r["blocked_reason"] for r in av_b)
            and av_b[0]["install_command"] == "hermes -p bumble plugins install beacon-sms",
            "catalog platforms: default can add, bumble blocked", f"{av_d} {av_b}")
    st, pd = _pairing(h, "default")
    st2, pb = _pairing(h, "bumble")
    h.check(st == 200 and [p["user_name"] for p in pd["pending"]] == ["Alex", "Robin"]
            and pd["pending"][1]["request_id"] == "" and re.fullmatch(r"[0-9a-f]{16}", pd["pending"][0]["request_id"])
            and pd["pending"][0]["age_minutes"] >= 11 and "code" not in json.dumps(pd).lower().replace("code_", "")
            and len(pd["approved"]) == 2 and st2 == 200 and pb["pending"] == [] and len(pb["approved"]) == 1,
            "pairing per agent; expired request pruned; no codes", f"{pd} / {pb}")

    # 2. a ticket for one profile naming the other → 403 ----------------------------------------------
    st, body = h.rest("GET", f"{PLAT}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, _ = h.rest("POST", "/api/pairing/approve", profile="default",
                   body={"platform": "telegram", "request_id": "0" * 16, "profile": "bumble"})
    h.check(st == 403, "body profile naming another home -> 403", str(st))
    st, _ = h.rest("PUT", f"{PLAT}/telegram?profile=default", profile="bumble", body={"enabled": True})
    h.check(st == 403, "bumble ticket + ?profile=default PUT -> 403", str(st))
    st, _ = h.rest("GET", f"{PLAT}/signature", ticket=None)
    h.check(st == 401, "no ticket -> 401", str(st))

    ws = h.ws()

    # 3. pairing: approve, codes, lockout, revoke, clear (mutations + pairing.changed) -----------------
    _drain(ws)
    alex = pd["pending"][0]
    st, body = h.rest("POST", "/api/pairing/approve", body={"platform": "telegram", "request_id": alex["request_id"],
                                                            "profile": "default"})
    h.check(st == 200 and body == {"ok": True, "user": {"user_id": "40000001", "user_name": "Alex"}},
            "approve by request id", f"{st} {body}")
    h.check(bool(ws.wait(h.is_event("pairing.changed"), 5)), "pairing.changed after approve")
    _, pd2 = _pairing(h, "default")
    _, _, d2 = _cards(h, "default")
    h.check([p["user_name"] for p in pd2["pending"]] == ["Robin"] and any(a["user_name"] == "Alex" for a in pd2["approved"])
            and _env(d2["telegram"], "TELEGRAM_ALLOWED_USERS").get("value") == "40000010,40000001",
            "re-read: approved, and mirrored into the configured allowlist",
            f"{pd2} {_env(d2['telegram'], 'TELEGRAM_ALLOWED_USERS')}")
    st, body = h.rest("POST", "/api/pairing/approve", body={"platform": "telegram", "request_id": alex["request_id"]})
    h.check(st == 404 and "not found or expired" in body.get("detail", ""), "stale request id -> 404", f"{st} {body}")
    st, body = h.rest("POST", "/api/pairing/approve", body={"platform": "discord", "request_id": ""})
    h.check(st == 400, "missing request id and code -> 400", f"{st} {body}")
    res = h.admin("connections pairing add-pending 1 platform=discord")
    code = res["added"][0]["code"]
    st, body = h.rest("POST", "/api/pairing/approve",
                      body={"platform": "Discord", "code": " ".join(code.lower()[i:i + 2] for i in range(0, 8, 2))})
    h.check(st == 200 and body["user"]["user_id"] == res["added"][0]["user_id"],
            "approve by code (case and spacing ignored)", f"{st} {body}")
    codes = []
    for i in range(5):
        st, _ = h.rest("POST", "/api/pairing/approve", body={"platform": "discord", "code": f"WRONG{i:03d}"})
        codes.append(st)
    h.check(codes == [404, 404, 404, 404, 429], "5 failed codes -> lockout (429)", str(codes))
    res = h.admin("connections pairing add-pending 1 platform=discord")
    st, _ = h.rest("POST", "/api/pairing/approve", body={"platform": "discord", "code": res["added"][0]["code"]})
    h.check(st == 429, "locked out: even a right code -> 429", str(st))
    st, body = h.rest("POST", "/api/pairing/approve",
                      body={"platform": "discord", "request_id": res["added"][0]["request_id"]})
    h.check(st == 200, "a request id is never locked out", f"{st} {body}")
    h.admin("connections pairing lockout telegram")
    st, _ = h.rest("POST", "/api/pairing/approve", body={"platform": "telegram", "code": "ABCDEFGH"})
    h.check(st == 429, "admin pairing lockout -> 429 on the code path", str(st))
    _drain(ws)
    st, body = h.rest("POST", "/api/pairing/revoke", body={"platform": "telegram", "user_id": "40000010",
                                                           "profile": "default"})
    h.check(st == 200 and body == {"ok": True} and bool(ws.wait(h.is_event("pairing.changed"), 5)),
            "revoke + pairing.changed", f"{st} {body}")
    _, pd3 = _pairing(h, "default")
    _, _, d3 = _cards(h, "default")
    h.check(not any(a["user_id"] == "40000010" for a in pd3["approved"])
            and _env(d3["telegram"], "TELEGRAM_ALLOWED_USERS").get("value") == "40000001",
            "re-read: revoked and dropped from the allowlist", str(pd3["approved"]))
    st, _ = h.rest("POST", "/api/pairing/revoke", body={"platform": "telegram", "user_id": "40000010"})
    st2, _ = h.rest("POST", "/api/pairing/revoke", body={"platform": "telegram"})
    h.check(st == 404 and st2 == 400, "revoke unknown -> 404, missing user -> 400", f"{st} {st2}")
    res = h.admin("connections pairing add-pending 1 profile=bumble")
    _, pb2 = _pairing(h, "bumble")
    h.check(len(res["added"]) == 1 and len(pb2["pending"]) == 1, "add-pending: bumble badge 1", str(pb2))
    st, body = h.rest("POST", "/api/pairing/approve", profile="bumble",
                      body={"platform": "telegram", "request_id": pb2["pending"][0]["request_id"], "profile": "bumble"})
    _, pb3 = _pairing(h, "bumble")
    h.check(st == 200 and pb3["pending"] == [] and len(pb3["approved"]) == 2, "bumble approve -> approved list",
            f"{st} {pb3}")
    res = h.admin("connections pairing add-pending 5 profile=bumble")
    h.check(len(res["added"]) == 3 and res["skipped"] == 2, "at most 3 pending per platform", str(res)[:200])
    st, body = h.rest("POST", "/api/pairing/clear-pending?profile=bumble", profile="bumble")
    _, pb4 = _pairing(h, "bumble")
    h.check(st == 200 and body == {"ok": True, "cleared": 3} and pb4["pending"] == [], "clear-pending", f"{st} {body}")

    # 4. Apps: reads on both agents --------------------------------------------------------------------
    cat = ws.call("connectors.catalog", {"profile": "default"})
    rows = cat["connectors"]
    h.check(len(rows) == 8 and set(rows[0]) == {"slug", "name", "description", "category", "logo_url"}
            and sum(1 for r in rows if r["logo_url"]) == 4
            and all(r["logo_url"].startswith("http://127.0.0.1:") for r in rows if r["logo_url"]),
            "connectors.catalog: 8 apps, 4 mock logos on loopback", str(rows[:2]))
    st, hdrs, raw = h.request("GET", "/mock/connections/logo/mail.png", ticket=None)
    h.check(st == 200 and hdrs.get("content-type") == "image/png" and raw.startswith(b"\x89PNG\r\n\x1a\n"),
            "logo URL serves a PNG with no ticket", f"{st} {hdrs.get('content-type')}")
    ld = {r["connector"]: r for r in ws.call("connectors.list", {"owner": ACCT, "profile": "default"})["connectors"]}
    lb_full = ws.call("connectors.list", {"owner": ACCT, "profile": "bumble"})
    lb = {r["connector"]: r for r in lb_full["connectors"]}
    h.check(lb_full["available"] is True and set(ld["mail"]) == {"connector", "enabled", "connected", "connection_status",
                                                                 "status_reason", "gateway_disabled_tools"},
            "connectors.list shape", str(ld["mail"]))
    h.check(not ld["chat"]["enabled"] and ld["crm"]["enabled"] and not lb["crm"]["enabled"] and lb["chat"]["enabled"]
            and not ld["code-host"]["enabled"] and not lb["code-host"]["enabled"],
            "per-agent app switches differ (organisation blocks code-host for both)", f"{ld['chat']} {lb['crm']}")
    h.check(ld["mail"]["connected"] and ld["mail"]["connection_status"] == "active"
            and ld["calendar"]["connection_status"] == "expired" and ld["tasks"]["connection_status"] == "failed"
            and ld["notes"]["connection_status"] is None and ld["mail"]["gateway_disabled_tools"] == ["mail_delete_message"],
            "list rows cover active, expired, failed, none", str(ld))
    accts = ws.call("connectors.accounts", {"profile": "bumble"})["accounts"]
    mail = ws.call("connectors.accounts", {"connector": "mail", "profile": "default"})["accounts"]
    h.check(len(accts) == 6 and len(mail) == 3 and any(a["disabled"] for a in mail)
            and {a["alias"] for a in mail} == {"work", "home", None}
            and set(accts[0]) == {"connection_id", "connector", "status", "status_reason", "label", "alias", "active",
                                  "disabled", "created_at", "updated_at"},
            "connectors.accounts (shared by every agent; filter by app)", str(mail))
    pol = ws.call("connectors.policy.get", {"profile": "default"})
    member = next(layer for layer in pol["layers"] if layer["kind"] == "member")
    eff = pol["effective"]
    h.check([layer["kind"] for layer in pol["layers"]] == ["org", "member"]
            and re.fullmatch(r"[0-7][0-9A-HJKMNP-TV-Z]{25}", member["revision"])
            and eff["mode"] == "deny" and eff["disabled_connectors"] == ["code-host"] and eff["version"] == 1
            and eff["tools"] == {"mail": ["mail_delete_message"]} and "tags" in eff,
            "connectors.policy.get layers and effective", str(pol)[:300])
    tools = ws.call("connectors.tools", {"slug": "mail", "profile": "default"})
    notes = ws.call("connectors.tools", {"slug": "notes", "refresh": False, "profile": "bumble"})
    fresh = ws.call("connectors.tools", {"slug": "notes", "refresh": True})
    h.check({t["facet"] for t in tools["tools"]} == {"read", "write", "destructive", "unclassified"}
            and any(t["deprecated"] for t in tools["tools"]) and any(t["no_auth"] for t in tools["tools"])
            and tools["source"] == "cache" and notes["stale"] is True and fresh["source"] == "network"
            and fresh["stale"] is False and set(tools) == {"connector", "toolkit_version", "etag", "fetched_at",
                                                           "source", "stale", "tools"},
            "connectors.tools facets, cache, stale, refresh", f"{notes['stale']} {fresh['source']}")
    e = h.err(ws.request("connectors.tools", {"slug": "nope", "profile": "default"}))
    h.check(e.get("code") == 4041 and e.get("data") == {"reason": "CONNECTOR_NOT_FOUND"}, "unknown app tools -> 4041",
            str(e))

    # 7. RPC contract rules ------------------------------------------------------------------------------
    e = h.err(ws.request("connectors.catalog", {"bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e and "Extra inputs are not permitted" in e.get("message", ""),
            "legacy unknown key -> 4000, no data", str(e))
    e = h.err(ws.request("connectors.list", {"owner": {"type": "account", "x": 1}}))
    h.check(e == {"code": 4000, "message": "Connector parameters are invalid.", "data": {"reason": "INVALID_PARAMS"}},
            "bad nested value -> the handler's 4000 INVALID_PARAMS", str(e))
    e = h.err(ws.request("connectors.list", {}))
    h.check(e.get("code") == 4000 and e.get("data", {}).get("reason") == "INVALID_PARAMS", "missing owner -> 4000", str(e))
    e = h.err(ws.request("connectors.list", {"owner": {"type": "session", "session_id": "s1"}}))
    h.check(e.get("code") == 4001 and e.get("data") == {"reason": "NOT_OWNER"}, "session owner -> 4001 NOT_OWNER", str(e))
    e = h.err(ws.request("connectors.accounts", {"connector": "Not A Slug"}))
    h.check(e.get("code") == 4000 and e.get("message") == "connector must be a slug.", "accounts: bad slug -> 4000",
            str(e))
    e = h.err(ws.request("connectors.connect", {"owner": ACCT, "connectors": ["mail", "files"], "alias": "two"}))
    h.check(e.get("code") == 4000 and e.get("data", {}).get("reason") == "INVALID_PARAMS",
            "alias with two apps -> 4000", str(e))
    e = h.err(ws.request("connectors.connect", {"owner": ACCT, "connectors": ["calendar"], "connection_id": "x"}))
    h.check(e.get("code") == 4000, "connection_id without reconnect -> 4000", str(e))
    e = h.err(ws.request("connectors.policy.set", {"change": {"type": "tools", "connector": "mail", "disabled_tools": []},
                                                   "expected_revision": "not-a-ulid"}))
    h.check(e.get("code") == 4000 and e.get("data", {}).get("reason") == "INVALID_PARAMS", "policy.set bad revision -> 4000",
            str(e))
    e = h.err(ws.request("connectors.catalog", {"profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch",
            str(e))

    # 3b. connect flow: reply with the link, broadcasts without it, vendor page, settle, 4004 ----------------
    _drain(ws)
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["notes"], "profile": "default"})
    op = r.get("op_id", "")
    t0 = (r.get("targets") or [{}])[0]
    h.check(re.fullmatch(r"[0-9a-f]{12}", op) and t0.get("state") == "initiated" and r.get("settled") is False
            and "/mock/connections/vendor/" in t0.get("connect_url", "")
            and t0.get("connect_url", "").startswith("http://127.0.0.1:")
            and t0.get("connection_id", "").startswith("ca_mock_notes_") and r.get("seq", 0) >= 1
            and set(r) == {"op_id", "seq", "deadline_at", "settled_at", "settled_by", "targets", "settled"},
            "connect reply keeps connect_url and connection_id", str(r))
    ev = ws.wait(_cu(op, to="initiated"), 5)["params"]["payload"]
    h.check(ev["owner"] == ACCT and "connect_url" not in ev["targets"][0] and "connection_id" not in ev["targets"][0]
            and ev["from"] == "pending" and ev["actor"] == "backend_watcher" and ev["settled"] is False,
            "connection.update strips the link and connection id", str(ev))
    pend = [a for a in ws.call("connectors.accounts", {"connector": "notes"})["accounts"]]
    h.check(len(pend) == 1 and pend[0]["status"] == "pending", "the half-made account shows as pending", str(pend))
    stat = ws.call("connectors.operation.status", {"owner": ACCT, "op_id": op, "profile": "default"})
    again = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["notes"], "profile": "default"})
    h.check(stat["targets"][0].get("connect_url") == t0["connect_url"] and again["op_id"] == op,
            "status keeps the link; a second connect reuses the open operation", f"{stat} {again['op_id']}")
    e = h.err(ws.request("connectors.operation.status", {"owner": ACCT, "op_id": op, "profile": "bumble"}))
    h.check(e.get("code") == 4004 and e.get("data") == {"reason": "UNKNOWN_OPERATION"},
            "status must repeat the connect's profile -> 4004", str(e))
    path = t0["connect_url"].split("127.0.0.1:", 1)[1].split("/", 1)[1]
    st, raw = h.rest("GET", "/" + path, ticket=None)
    h.check(st == 200 and b"Allow" in raw and b"hermes://" not in raw.split(b"<p class=note>")[0],
            "vendor page (public, no redirect)", f"{st} {raw[:120]!r}")
    st, raw = h.rest("GET", f"/mock/connections/vendor/{op}/approve?target=notes", ticket=None)
    conn = ws.wait(_cu(op, to="connected"), 5)["params"]["payload"]
    done = ws.wait(_cu(op, settled=True), 5)["params"]["payload"]
    h.check(st == 200 and conn["actor"] == "backend_watcher" and done["settled_by"] == "all_resolved"
            and "target" not in done and done["targets"][0]["state"] == "connected" and done["seq"] > conn["seq"],
            "vendor approve -> connected -> settled (all_resolved)", f"{conn} {done}")
    e = h.err(ws.request("connectors.operation.status", {"owner": ACCT, "op_id": op}))
    e2 = h.err(ws.request("connectors.operation.wake", {"owner": ACCT, "op_id": op}))
    e3 = h.err(ws.request("connection.respond", {"owner": ACCT, "op_id": op, "result": {"settled_by": "continue"}}))
    h.check(e.get("code") == e2.get("code") == e3.get("code") == 4004, "settled op: status/wake/respond -> 4004",
            f"{e} {e2} {e3}")
    ld2 = {r["connector"]: r for r in ws.call("connectors.list", {"owner": ACCT})["connectors"]}
    notes_acct = ws.call("connectors.accounts", {"connector": "notes"})["accounts"]
    h.check(ld2["notes"]["connected"] and notes_acct[0]["status"] == "active" and notes_acct[0]["label"].endswith("@example.com"),
            "re-read: app connected, account active", f"{ld2['notes']} {notes_acct}")

    # wake cuts the watcher's wait
    h.admin("connections connect-tick 30")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["crm"]})
    op = r["op_id"]
    h.rest("GET", f"/mock/connections/vendor/{op}/approve?target=crm", ticket=None)
    quiet = _no_event(ws, _cu(op, to="connected"), 0.8)
    w = ws.call("connectors.operation.wake", {"owner": ACCT, "op_id": op})
    got = ws.wait(_cu(op, to="connected"), 3)
    h.check(quiet and w == {"status": "ok"} and bool(got), "wake makes the watcher read the account now", str(w))
    h.admin("connections connect-tick 1")

    # failed, Try again (re-mint by the user), skip → settled
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["tasks"], "alias": "chores"})
    op = r["op_id"]
    res = h.admin("connections connect-complete latest failed")
    fail = ws.wait(_cu(op, to="failed"), 5)["params"]["payload"]
    retry = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["tasks"], "alias": "chores"})
    remint = ws.wait(_cu(op, to="initiated", after_seq=fail["seq"]), 5)["params"]["payload"]
    h.check(res["decided"] == ["tasks"] and fail["detail"] and retry["op_id"] == op
            and retry["targets"][0]["state"] == "initiated" and remint["actor"] == "user",
            "connect-complete failed, then Try again re-mints (actor user)", f"{fail} {remint}")
    resp = ws.call("connection.respond", {"owner": ACCT, "op_id": op,
                                          "result": {"targets": [{"name": "tasks", "status": "skipped"}]}})
    h.check(resp == {"status": "ok", "settled": True}, "skip the only row -> settled", str(resp))
    e = h.err(ws.request("connection.respond", {"owner": ACCT, "op_id": "zzz", "result": {"targets": [{"name": 1}]}}))
    h.check(e.get("code") == 4002 and e.get("data") == {"reason": "INVALID_ANSWER"}, "bad answer -> 4002", str(e))

    # expired (clock), then the deadline settles not_connected
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["files"], "alias": "travel"})
    op = r["op_id"]
    h.admin(f"connections connect-complete {op} expired")
    exp = ws.wait(_cu(op, to="expired"), 5)["params"]["payload"]
    h.admin("connections deadline latest")
    dl = ws.wait(_cu(op, settled=True), 5)["params"]["payload"]
    h.check(exp["actor"] == "clock" and dl["settled_by"] == "deadline" and dl["targets"][0]["state"] == "not_connected",
            "expired by the clock; deadline -> not_connected", f"{exp} {dl}")

    # give up (Continue) and remove the half-made account
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["chat"]})
    op, cid = r["op_id"], r["targets"][0]["connection_id"]
    resp = ws.call("connection.respond", {"owner": ACCT, "op_id": op, "result": {"settled_by": "continue"}})
    gave = ws.wait(_cu(op, settled=True), 5)["params"]["payload"]
    rm = ws.call("connectors.accounts.remove", {"connection_id": cid})
    e = h.err(ws.request("connectors.accounts.remove", {"connection_id": cid}))
    h.check(resp["settled"] and gave["settled_by"] == "continue" and gave["targets"][0]["state"] == "not_connected"
            and rm == {"connection_id": cid, "connector": "chat", "status": "removed"} and e.get("code") == 4041,
            "give up: continue, then remove the half-made account (4041 after)", f"{gave} {rm} {e}")

    # refused mint and a mixed op → LINK_STILL_VALID
    h.admin("connections connect calendar refused")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["files", "calendar"]})
    op = r["op_id"]
    states = {t["name"]: t["state"] for t in r["targets"]}
    e = h.err(ws.request("connectors.connect", {"owner": ACCT, "connectors": ["files", "calendar"]}))
    h.check(states == {"files": "initiated", "calendar": "failed"} and e.get("code") == 4002
            and e.get("data") == {"reason": "LINK_STILL_VALID"}, "refused mint; mixed rows -> 4002 LINK_STILL_VALID",
            f"{states} {e}")
    ws.call("connection.respond", {"owner": ACCT, "op_id": op, "result": {"settled_by": "continue"}})
    h.admin("connections connect calendar manual")

    # already connected (active) and auto
    h.admin("connections connect mail active")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["mail"], "alias": "work"})
    h.check(r["settled"] is True and r["settled_by"] == "all_resolved" and r["targets"][0]["state"] == "connected",
            "connect mail active: settles at once", str(r))
    h.admin("connections connect code-host auto")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["code-host"]})
    auto = ws.wait(_cu(r["op_id"], settled=True), 5)["params"]["payload"]
    h.check(auto["targets"][0]["state"] == "connected", "connect auto: signs in by itself", str(auto))

    # reconnect an expired account by id
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["calendar"], "reconnect": True,
                                       "connection_id": "ca_mock_cal_main"})
    h.check(r["targets"][0]["action"] == "reconnect" and r["targets"][0]["connection_id"] == "ca_mock_cal_main",
            "reconnect repairs the named account", str(r))
    h.admin("connections connect-complete latest connected")
    ws.wait(_cu(r["op_id"], settled=True), 5)
    cal = ws.call("connectors.accounts", {"connector": "calendar"})["accounts"]
    h.check(cal[0]["status"] == "active" and cal[0]["active"], "repaired account active", str(cal))

    # slow mint: the 31 s wait (× speed) ends with a pending reply; status then carries the link
    h.admin("connections connect-delay 40")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["notes"], "alias": "slowpoke"}, timeout=20)
    st_pending = r["targets"][0]["state"]
    h.admin("connections connect-delay 0.4")
    h.check(st_pending == "pending" and "connect_url" not in r["targets"][0], "mint slower than 31 s -> pending reply",
            str(r))
    ws.call("connection.respond", {"owner": ACCT, "op_id": r["op_id"], "result": {"settled_by": "continue"}})

    # rename, policy writes ---------------------------------------------------------------------------------
    e = h.err(ws.request("connectors.accounts.rename", {"connection_id": "ca_mock_mail_home", "alias": "work"}))
    e2 = h.err(ws.request("connectors.accounts.rename", {"connection_id": "ca_nope", "alias": "x"}))
    e3 = h.err(ws.request("connectors.accounts.rename", {"connection_id": "ca_mock_mail_home", "alias": "Bad!"}))
    row = ws.call("connectors.accounts.rename", {"connection_id": "ca_mock_mail_home", "alias": "family", "profile": "bumble"})
    h.check(e.get("code") == 4090 and e["data"]["reason"] == "ALIAS_TAKEN" and e2.get("code") == 4041
            and e3.get("code") == 4000 and row["alias"] == "family", "rename: taken 4090, unknown 4041, bad 4000, ok",
            f"{e} {e2} {e3} {row}")
    pol = ws.call("connectors.policy.get", {})
    rev = next(layer["revision"] for layer in pol["layers"] if layer["kind"] == "member")
    out = ws.call("connectors.policy.set", {"change": {"type": "tools", "connector": "mail",
                                                       "disabled_tools": ["mail_send"]}, "expected_revision": rev})
    pol2 = ws.call("connectors.policy.get", {"profile": "bumble"})
    member2 = next(layer for layer in pol2["layers"] if layer["kind"] == "member")
    e = h.err(ws.request("connectors.policy.set", {"change": {"type": "tools", "connector": "mail", "disabled_tools": []},
                                                   "expected_revision": rev}))
    h.check(out["revision"] != rev and member2["revision"] == out["revision"]
            and member2["body"]["tools"]["mail"] == ["mail_send"] and out["effective"]["tools"]["mail"] == ["mail_send"]
            and e.get("code") == 4090 and e["data"]["reason"] == "POLICY_CONFLICT",
            "tools write (account-wide) + stale revision -> 4090", f"{out} {e}")
    out = ws.call("connectors.policy.set", {"change": {"type": "connector", "connector": "chat", "enabled": True},
                                            "expected_revision": rev, "profile": "default"})
    ld3 = {r["connector"]: r for r in ws.call("connectors.list", {"owner": ACCT, "profile": "default"})["connectors"]}
    lb3 = {r["connector"]: r for r in ws.call("connectors.list", {"owner": ACCT, "profile": "bumble"})["connectors"]}
    h.check(ld3["chat"]["enabled"] and not lb3["crm"]["enabled"] and out["revision"] == member2["revision"],
            "app switch is per agent (no member write, stale revision fine)", f"{ld3['chat']} {out['revision']}")
    e = h.err(ws.request("connectors.policy.set", {"change": {"type": "connector", "connector": "Bad Slug",
                                                              "enabled": True}, "expected_revision": out["revision"]}))
    h.check(e.get("code") == 4000 and e["data"]["reason"] == "INVALID_POLICY", "bad app slug -> INVALID_POLICY", str(e))

    # 5. Apps admin scenarios ---------------------------------------------------------------------------------
    h.admin("connections connectors unavailable profile=bumble")
    lb4 = ws.call("connectors.list", {"owner": ACCT, "profile": "bumble"})
    ld4 = ws.call("connectors.list", {"owner": ACCT, "profile": "default"})
    e = h.err(ws.request("connectors.catalog", {"profile": "bumble"}))
    e2 = h.err(ws.request("connectors.connect", {"owner": ACCT, "connectors": ["mail"], "profile": "bumble"}))
    h.check(lb4 == {"available": False, "connectors": []} and ld4["available"] and e.get("code") == 4031
            and e["data"]["reason"] == "CONNECTORS_UNAVAILABLE" and e2.get("code") == 4031,
            "connectors unavailable (one agent): list available:false, others 4031", f"{lb4} {e} {e2}")
    h.admin("connections connectors ok")
    h.admin("connections connectors unavailable")
    h.check(ws.call("connectors.list", {"owner": ACCT})["available"] is False, "connectors unavailable (every agent)")
    h.admin("connections connectors ok")
    h.admin("connections connectors needs-auth")
    l5 = ws.call("connectors.list", {"owner": ACCT})
    c5 = ws.call("connectors.catalog", {})
    a5 = ws.call("connectors.accounts", {})
    e = h.err(ws.request("connectors.policy.get", {}))
    h.check(l5 == {"available": True, "connectors": []} and len(c5["connectors"]) == 8 and a5 == {"accounts": []}
            and e.get("code") == 4032 and e["data"]["reason"] == "NEEDS_NOUS_AUTH",
            "needs-auth: public catalog, empty lists, policy 4032", f"{l5} {e}")
    r = ws.call("connectors.connect", {"owner": ACCT, "connectors": ["tasks"]})
    pol5 = ws.call("connectors.policy.get", {})
    h.check(r["targets"][0]["state"] == "initiated" and pol5["layers"],
            "needs-auth: a connect makes a guest identity, then reads work", str(r)[:120])
    ws.call("connection.respond", {"owner": ACCT, "op_id": r["op_id"], "result": {"settled_by": "continue"}})
    h.admin("connections connectors token-rejected")
    e, e2 = h.err(ws.request("connectors.list", {"owner": ACCT})), h.err(ws.request("connectors.catalog", {}))
    e3 = h.err(ws.request("connectors.connect", {"owner": ACCT, "connectors": ["mail"]}))
    h.check(e.get("code") == 4032 and e2.get("code") == 4032 and e3.get("code") == 5034
            and e3["data"]["reason"] == "CONNECTOR_REQUEST_FAILED", "token-rejected: 4032, connect 5034", f"{e} {e3}")
    h.admin("connections connectors ok")
    h.admin("connections connectors no-member-layer")
    pol6 = ws.call("connectors.policy.get", {})
    e = h.err(ws.request("connectors.policy.set", {"change": {"type": "tools", "connector": "mail", "disabled_tools": []},
                                                   "expected_revision": out["revision"]}))
    ok6 = ws.call("connectors.policy.set", {"change": {"type": "connector", "connector": "crm", "enabled": False},
                                            "expected_revision": out["revision"]})
    h.check([layer["kind"] for layer in pol6["layers"]] == ["org"] and e.get("code") == 4030
            and e["data"]["reason"] == "FORBIDDEN_SCOPE" and ok6["revision"] == out["revision"],
            "no-member-layer: rules read-only, app switch still per agent", f"{pol6['layers']} {e}")
    h.admin("connections connectors ok")
    for mode, verb, code, reason in (("org-required", "connectors.policy.get", 4090, "ORG_REQUIRED"),
                                     ("org-denied", "connectors.catalog", 4030, "ORG_ACCESS_DENIED"),
                                     ("upstream-fail", "connectors.catalog", 5034, "CATALOG_UNAVAILABLE"),
                                     ("upstream-fail", "connectors.accounts", 5034, "ACCOUNTS_UNAVAILABLE")):
        h.admin(f"connections connectors {mode}")
        e = h.err(ws.request(verb, {}))
        h.check(e.get("code") == code and e.get("data") == {"reason": reason}, f"connectors {mode}: {verb} -> {code}",
                str(e))
    e = h.err(ws.request("connectors.list", {"owner": ACCT}))
    h.check(e.get("code") == 5034 and e["data"]["reason"] == "CONNECTOR_REQUEST_FAILED", "upstream-fail: list -> 5034",
            str(e))
    h.admin("connections connectors ok")
    modes = {}
    for mode in ("allow", "unrestricted", "deny-all", "deny"):
        h.admin(f"connections connectors policy {mode}")
        modes[mode] = ws.call("connectors.policy.get", {})["effective"]["mode"]
        if mode == "deny-all":
            modes["deny-all-enabled"] = any(r["enabled"] for r in ws.call("connectors.list", {"owner": ACCT})["connectors"])
    # an unrestricted organisation layer still leaves the member's tool rules, so the merge stays "deny"
    h.check(modes == {"allow": "allow", "unrestricted": "deny", "deny-all": "deny-all", "deny-all-enabled": False,
                      "deny": "deny"}, "connectors policy modes", str(modes))
    before = next(layer["revision"] for layer in ws.call("connectors.policy.get", {})["layers"] if layer["kind"] == "member")
    res = h.admin("connections connectors policy-conflict")
    h.check(res["member_revision"] != before, "policy-conflict moves the member revision", str(res))
    h.admin("connections connectors many 30")
    h.check(len(ws.call("connectors.catalog", {})["connectors"]) == 38, "connectors many 30")

    # 3c. messaging writes: save → platforms.changed → re-read ------------------------------------------------
    token = h.secret("123456789:mock-token-for-tests-only-0123456789abc")
    sig0 = _sig(h, "default")
    _drain(ws)
    st, body = h.rest("PUT", f"{PLAT}/telegram?profile=default",
                      body={"env": {"TELEGRAM_BOT_TOKEN": token, "TELEGRAM_ALLOWED_USERS": "40000001, 40000011"}})
    h.check(st == 200 and body == {"ok": True, "platform": "telegram", "hot_served": True,
                                   "live": {"applied": True, "state": "connecting"}}, "save -> live apply connecting",
            f"{st} {body}")
    h.check(bool(ws.wait(h.is_event("platforms.changed"), 5)), "platforms.changed after a default save")
    _, _, d4 = _cards(h, "default")
    h.check(d4["telegram"]["configured"] and d4["telegram"]["state"] == "connecting" and _sig(h, "default") != sig0
            and _env(d4["telegram"], "TELEGRAM_BOT_TOKEN").get("redacted_value", "").startswith("«redacted:"),
            "re-read: configured, connecting, signature moved", str(d4["telegram"]["state"]))
    sig_connecting = _sig(h, "default")
    ws.wait(h.is_event("platforms.changed"), 5)
    _, _, d5 = _cards(h, "default")
    st, test = h.rest("POST", f"{PLAT}/telegram/test?profile=default")
    h.check(d5["telegram"]["state"] == "connected" and test.get("ok") and test.get("auth_posture") == "allowlist"
            and "2 users" in test.get("message", ""), "adapter connects; test answers allowlist posture", f"{test}")
    h.check(_sig(h, "default") != sig_connecting, "adapter connects: the default signature moves again (runtime record)")
    dump = h.admin("state connections default")
    dumped = json.dumps(dump, ensure_ascii=False)
    h.check(token not in dumped and "•••• (len" in dumped, "state dump is masked", dumped[:200])
    for path, bdy, want, name in (
            (f"{PLAT}/nope", {"enabled": True}, 404, "unknown platform -> 404"),
            (f"{PLAT}/telegram", {"env": {"DISCORD_BOT_TOKEN": "x"}}, 400, "key not for this platform -> 400"),
            (f"{PLAT}/telegram", {"env": {"TELEGRAM_BOT_TOKEN": "«redacted:mock…(len 9)»"}}, 400, "sentinel -> 400"),
            (f"{PLAT}/telegram", {"env": {"TELEGRAM_BOT_TOKEN": "short"}}, 400, "token rule -> 400"),
            (f"{PLAT}/telegram", {"env": {"TELEGRAM_ALLOWED_USERS": "alex"}}, 400, "allowlist rule -> 400"),
            (f"{PLAT}/telegram", {"env": "x"}, 422, "env not an object -> 422"),
            (f"{PLAT}/telegram", {"clear_env": ["NOPE"]}, 400, "clear unknown key -> 400")):
        st, body = h.rest("PUT", path, body=bdy)
        h.check(st == want, name, f"{st} {body}")
    st, body = h.rest("PUT", f"{PLAT}/api_server?profile=bumble", profile="bumble", body={"enabled": True})
    h.check(st == 409 and "multiplex" in body.get("detail", ""), "enable api_server on bumble -> 409", f"{st} {body}")
    st, body = h.rest("PUT", f"{PLAT}/api_server?profile=bumble", profile="bumble", body={"enabled": False})
    h.check(st == 200 and body["live"] == {"applied": True, "state": "shared"}, "mirrored platform answers shared",
            f"{st} {body}")
    h.admin("connections locked on")
    st, body = h.rest("PUT", f"{PLAT}/telegram", body={"enabled": True})
    h.admin("connections locked off")
    h.check(st == 409, "locked config -> 409", f"{st} {body}")
    h.admin("connections live-apply telegram connected")
    st, body = h.rest("PUT", f"{PLAT}/telegram", body={"clear_env": ["TELEGRAM_ALLOWED_USERS"]})
    st2, test = h.rest("POST", f"{PLAT}/telegram/test")
    h.check(st == 200 and test.get("auth_posture") == "pairing" and "1 user paired" in test.get("message", ""),
            "cleared allowlist -> pairing posture", str(test))
    st, body = h.rest("PUT", f"{PLAT}/discord", body={"enabled": False})
    _, _, d6 = _cards(h, "default")
    h.check(body.get("live") == {"applied": True, "state": "disabled"} and d6["discord"]["state"] == "disabled",
            "disable -> live disabled", str(body))
    h.admin("connections live-apply signal none")
    st, body = h.rest("PUT", f"{PLAT}/signal", body={"env": {"SIGNAL_ALLOWED_USERS": "+15550100300"}})
    _, _, d7 = _cards(h, "default")
    h.check(body == {"ok": True, "platform": "signal", "hot_served": False, "live": {"applied": False}}
            and d7["signal"]["state"] == "pending_restart", "live-apply none -> restart needed", str(body))
    st, test = h.rest("POST", f"{PLAT}/qqbot/test?profile=bumble", profile="bumble")
    h.check(test == {"ok": False, "state": "not_configured", "message": "Missing required setup: QQBOT_APP_SECRET"},
            "test: missing setup", str(test))
    h.admin("connections live-apply * unavailable profile=bumble")
    sigb = _sig(h, "bumble")
    _drain(ws)
    st, body = h.rest("PUT", f"{PLAT}/qqbot?profile=bumble", profile="bumble",
                      body={"env": {"QQBOT_APP_SECRET": "mock-qq-secret"}, "profile": "bumble"})
    quiet = _no_event(ws, h.is_event("platforms.changed"), 0.6)
    h.check(body.get("live", {}).get("state") == "unavailable" and body["live"]["applied"] is False and body["live"].get("detail")
            and _sig(h, "bumble") != sigb and quiet,
            "bumble save: adapter unavailable; bumble signature moves, no event (launch home only)", str(body))
    st, test = h.rest("POST", f"{PLAT}/email/test")
    st2, test2 = h.rest("POST", f"{PLAT}/slack/test")
    h.check(test["ok"] is False and "disabled" in test["message"] and test2 == {
        "ok": False, "state": "retrying", "message": "Lost the connection; trying again."}, "test: disabled, error text",
        f"{test} {test2}")

    # platform / gateway / heartbeat / signature levers
    _drain(ws)
    results = {}
    for plat, state, want in (("slack", "connected", "connected"), ("email", "error", "fatal"),
                              ("matrix", "disconnected", "retrying"), ("webhook", "pending_restart", "pending_restart"),
                              ("homeassistant", "disabled", "disabled")):
        res = h.admin(f"connections platform {plat} {state}")
        results[plat] = res["state"] == want
    res = h.admin("connections platform telegram not_configured profile=bumble")
    results["bumble-telegram"] = res["state"] == "not_configured"
    h.check(all(results.values()) and bool(ws.wait(h.is_event("platforms.changed"), 5)),
            "admin platform states (+ platforms.changed)", str(results))
    h.admin("connections gateway stopped")
    _, _, d8 = _cards(h, "default")
    st, test = h.rest("POST", f"{PLAT}/api_server/test")
    h.admin("connections gateway startup_failed")
    _, _, d9 = _cards(h, "default")
    h.admin("connections gateway running")
    h.check(d8["api_server"]["state"] == "gateway_stopped" and not d8["api_server"]["gateway_running"]
            and "not running" in test["message"] and d9["api_server"]["state"] == "startup_failed"
            and d9["api_server"]["error_code"] == "startup_failed", "gateway stopped / startup_failed", str(test))
    sig1 = _sig(h, "default")
    _drain(ws)
    h.admin("connections heartbeat")
    h.check(_sig(h, "default") != sig1 and bool(ws.wait(h.is_event("platforms.changed"), 5)),
            "heartbeat: default signature moves and platforms.changed fires")
    _drain(ws)
    h.admin("connections heartbeat every 0.3")
    ws.wait(h.is_event("platforms.changed"), 3)
    ws.wait(h.is_event("platforms.changed"), 3)
    h.admin("connections heartbeat off")
    h.check(True, "heartbeat every <s> repeats until off")
    sigb = _sig(h, "bumble")
    h.admin("connections signature-bump profile=bumble")
    h.check(_sig(h, "bumble") != sigb, "signature-bump")

    # catalog install
    _drain(ws)
    st, body = h.rest("POST", "/api/messaging/catalog/parley/install?profile=default", body={})
    h.check(st == 200 and body == {"ok": True, "plugin_name": "parley", "platforms": ["parley"], "warnings": []}
            and bool(ws.wait(h.is_event("platforms.changed"), 5)), "install a chat app", f"{st} {body}")
    st, body2, d10 = _cards(h, "default")
    st, again = h.rest("POST", "/api/messaging/catalog/parley/install", body={})
    h.check("parley" in d10 and d10["parley"]["state"] == "disabled"
            and "parley" not in [r["name"] for r in body2["available"]] and again.get("already_installed") is True,
            "re-read: new card, row gone; second install already_installed", str(again))
    h.admin("connections catalog-install tincan fail")
    st, body = h.rest("POST", "/api/messaging/catalog/tincan/install", body={})
    h.check(body.get("ok") is False and body.get("error")
            and body.get("install_command") == "hermes -p default plugins install tincan",
            "catalog-install fail", str(body))
    h.admin("connections catalog-install lantern warn")
    st, body = h.rest("POST", "/api/messaging/catalog/lantern/install", body={})
    h.check(body.get("ok") and body["platforms"] == [] and "restart Hermes" in body["warnings"][0],
            "catalog-install warn (restart to load)", str(body))
    h.admin("connections catalog-install beacon-sms slow")
    t0 = time.monotonic()
    st, body = h.rest("POST", "/api/messaging/catalog/beacon-sms/install", body={})
    h.check(body.get("ok") and time.monotonic() - t0 >= 3.5, "catalog-install slow",
            f"{time.monotonic() - t0:.1f}s {body}")
    st, body = h.rest("POST", "/api/messaging/catalog/nope/install", body={})
    h.check(body == {"ok": False, "error": "'nope' is not a catalog platform this home can add.", "install_command": ""},
            "unknown catalog platform", str(body))
    st, body = h.rest("POST", "/api/messaging/catalog/parley/install?profile=bumble", profile="bumble", body={})
    h.check(body.get("ok") is False and "allow_lazy_installs" in body.get("error", "")
            and body.get("install_command") == "hermes -p bumble plugins install parley", "bumble: lazy installs off",
            str(body))
    h.admin("connections lazy-installs on profile=bumble")
    st, body = h.rest("POST", "/api/messaging/catalog/parley/install?profile=bumble", profile="bumble", body={})
    h.check(body.get("ok") is True, "lazy-installs on -> bumble installs", str(body))

    # relay
    rel = {}
    for mode in ("none", "connector", "portal", "unknown", "down", "not-provisioned", "refused"):
        h.admin(f"connections relay {mode}")
        rel[mode] = h.rest("GET", "/api/messaging/relay")
        if mode == "connector":
            _, _, dr = _cards(h, "default")
            _, _, br = _cards(h, "bumble")
            rel["fronted"] = dr["telegram"]["relay_fronted"] and not br["telegram"]["relay_fronted"]
    h.admin("connections relay none")
    h.check(rel["none"][1] == {"managed_by": "connector", "portal_url": "https://portal.example.invalid/agents",
                               "platforms": []}
            and [p["platform"] for p in rel["connector"][1]["platforms"]] == ["discord", "telegram"]
            and rel["connector"][1]["platforms"][1]["accounts"][0]["platformUserId"] == "40000010"
            and rel["portal"][1]["managed_by"] == "portal" and rel["unknown"][1]["managed_by"] == "unknown"
            and rel["fronted"] and rel["down"][0] == 503 and rel["down"][1]["detail"]["code"] == "gateway_not_answering"
            and rel["not-provisioned"][0] == 503 and rel["refused"][0] == 409,
            "relay modes", json.dumps({k: v for k, v in rel.items() if k != "fronted"})[:300])

    # 4. faults ---------------------------------------------------------------------------------------------------
    h.admin(f"fail rest GET {PLAT} 500 times=1 detail=boom")
    st, body = h.rest("GET", PLAT)
    st2, _ = h.rest("GET", PLAT)
    h.check(st == 500 and body == {"detail": "boom"} and st2 == 200, "fail rest on the platform list", f"{st} {body}")
    h.admin("fail rpc connectors.catalog 5034 message=down reason=CATALOG_UNAVAILABLE")
    e = h.err(ws.request("connectors.catalog", {}))
    h.check(e.get("code") == 5034 and e.get("data", {}).get("reason") == "CATALOG_UNAVAILABLE", "fail rpc on a verb", str(e))
    h.admin("delay rest /api/pairing 0.4")
    t0 = time.monotonic()
    _pairing(h, "default")
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on pairing", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")

    # 6. empty mode -------------------------------------------------------------------------------------------------
    h.admin("empty connections on")
    _, eb, ed = _cards(h, "default")
    _, _, ebu = _cards(h, "bumble")
    _, ep = _pairing(h, "default")
    ea = ws.call("connectors.accounts", {})
    ec = ws.call("connectors.catalog", {})
    el = ws.call("connectors.list", {"owner": ACCT})
    h.check(len(ed) == 12 and ed["api_server"]["state"] == "connected"
            and all(c["state"] == "disabled" for k, c in ed.items() if k != "api_server")
            and ebu["api_server"]["state"] == "connected" and ebu["webhook"]["state"] == "disabled"
            and len(eb["available"]) == 4 and ep == {"pending": [], "approved": []} and ea == {"accounts": []}
            and len(ec["connectors"]) == 8 and not any(r["connected"] for r in el["connectors"]),
            "empty mode: cards and catalogs stay, nothing configured, connected or paired",
            f"{[c['state'] for c in ed.values()]} {ep}")
    h.admin("connections connectors policy unrestricted")
    h.check(ws.call("connectors.policy.get", {})["effective"]["mode"] == "unrestricted",
            "unrestricted organisation + empty member layer -> unrestricted")
    h.admin("empty connections off")
    _, _, d11 = _cards(h, "default")
    h.check(d11["discord"]["state"] == "fatal", "empty off reseeds")

    # 3d. Telegram guided setup (the last part: it restarts the mock gateway) ---------------------------------------
    st, s1 = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={"bot_name": "Kitchen helper"})
    pid = s1.get("pairing_id", "")
    h.check(st == 200 and pid.startswith("tgp_") and s1["qr_payload"] == s1["deep_link"]
            and "/mock/connections/telegram/" in s1["deep_link"] and re.match(r"\d{4}-\d\d-\d\dT", s1["expires_at"])
            and set(s1) == {"pairing_id", "suggested_username", "deep_link", "qr_payload", "expires_at"},
            "telegram start", str(s1))
    st, w1 = h.rest("GET", f"/api/messaging/telegram/onboarding/{pid}")
    st2, ap = h.rest("POST", f"/api/messaging/telegram/onboarding/{pid}/apply", body={"allowed_user_ids": ["1"]})
    h.check(w1 == {"status": "waiting", "expires_at": s1["expires_at"]} and st2 == 409, "waiting; apply too early -> 409",
            f"{w1} {st2}")
    h.admin("connections telegram ready")
    st, rdy = h.rest("GET", f"/api/messaging/telegram/onboarding/{pid}")
    h.check(rdy.get("status") == "ready" and rdy.get("bot_username") and rdy.get("owner_user_id") == "40000099"
            and "token" not in json.dumps(rdy).lower(), "telegram ready (no token in the answer)", str(rdy))
    st, b1 = h.rest("POST", f"/api/messaging/telegram/onboarding/{pid}/apply", body={"allowed_user_ids": ["abc"]})
    st2, b2 = h.rest("POST", f"/api/messaging/telegram/onboarding/{pid}/apply", body={"allowed_user_ids": []})
    h.check(st == 400 and st2 == 400, "apply: non-numeric / empty ids -> 400", f"{b1} {b2}")
    h.admin("connections restart-busy on")
    st, ap = h.rest("POST", f"/api/messaging/telegram/onboarding/{pid}/apply?profile=bumble", profile="bumble",
                    body={"allowed_user_ids": ["40000099", "40000098", "40000099"], "profile": "bumble"})
    _, _, b5 = _cards(h, "bumble")
    h.check(st == 200 and ap.get("needs_restart") is True and ap.get("restart_busy") is True
            and ap.get("restart_started") is False and "live session" in ap.get("restart_error", "")
            and _env(b5["telegram"], "TELEGRAM_ALLOWED_USERS").get("value") == "40000099,40000098"
            and b5["telegram"]["state"] == "pending_restart", "restart-busy: saved, restart refused", f"{ap}")
    h.admin("connections restart-busy off")
    h.admin("connections restart-fail on")
    st, s2 = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={})
    st, page = h.rest("GET", f"/mock/connections/telegram/{s2['pairing_id']}/ready", ticket=None)
    st2, ap = h.rest("POST", f"/api/messaging/telegram/onboarding/{s2['pairing_id']}/apply",
                     body={"allowed_user_ids": ["40000001"]})
    h.check(st == 200 and b"ready" in page and ap.get("restart_started") is False and ap.get("restart_error")
            and "restart_busy" not in ap, "mock deep-link page finishes setup; restart-fail", str(ap))
    h.admin("connections restart-fail off")
    for status, code in (("expired", 410), ("claimed", 410)):
        st, s3 = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={})
        h.admin(f"connections telegram {status}")
        st, body = h.rest("GET", f"/api/messaging/telegram/onboarding/{s3['pairing_id']}")
        st2, _ = h.rest("GET", f"/api/messaging/telegram/onboarding/{s3['pairing_id']}")
        h.check(st == code and st2 == 404, f"telegram {status} -> {code}, then 404", f"{st} {body} {st2}")
    st, s4 = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={})
    h.admin("connections telegram down on")
    st, body = h.rest("GET", f"/api/messaging/telegram/onboarding/{s4['pairing_id']}")
    h.admin("connections telegram down off")
    h.admin("connections telegram start-fail on")
    st2, _ = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={})
    h.admin("connections telegram start-fail off")
    h.check(st == 502 and st2 == 502, "telegram down / start-fail -> 502", f"{st} {st2}")
    h.admin("connections telegram auto 2")
    st, s5 = h.rest("POST", "/api/messaging/telegram/onboarding/start", body={})
    p1 = h.rest("GET", f"/api/messaging/telegram/onboarding/{s5['pairing_id']}")[1]
    p2 = h.rest("GET", f"/api/messaging/telegram/onboarding/{s5['pairing_id']}")[1]
    h.admin("connections telegram auto 0")
    h.check(p1["status"] == "waiting" and p2["status"] == "ready", "telegram auto <polls>", f"{p1} {p2}")
    st, body = h.rest("DELETE", f"/api/messaging/telegram/onboarding/{s4['pairing_id']}")
    st2, _ = h.rest("GET", f"/api/messaging/telegram/onboarding/{s4['pairing_id']}")
    h.check(body == {"ok": True} and st2 == 404, "cancel -> gone", f"{body} {st2}")
    ws.close()
    old = h.identify()["instance_id"]
    st, ap = h.rest("POST", f"/api/messaging/telegram/onboarding/{s5['pairing_id']}/apply?profile=default",
                    body={"allowed_user_ids": ["40000001"]})
    deadline = time.monotonic() + 8
    new = old
    while time.monotonic() < deadline and new == old:
        time.sleep(0.2)
        try:
            new = h.identify()["instance_id"]
        except Exception:
            pass
    h.check(st == 200 and ap.get("restart_started") is True and ap.get("needs_restart") is False
            and ap.get("restart_action") == "gateway-restart" and isinstance(ap.get("restart_pid"), int) and new != old,
            "apply restarts the gateway (new instance)", f"{ap} {old} -> {new}")
    fin = h.poll_action("gateway-restart")
    _, _, d12 = _cards(h, "default")
    h.check(fin.get("exit_code") == 0 and d12["telegram"]["state"] == "connected", "after the restart: telegram connected",
            f"{fin} {d12['telegram']['state']}")

    stats = h.admin("stats")["stage2"]
    h.check("connections" in stats["loaded"] and "connectors.connect" in stats["rpcs"]
            and "connection.respond" in stats["rpcs"], "stats list the module", str(stats)[:200])
