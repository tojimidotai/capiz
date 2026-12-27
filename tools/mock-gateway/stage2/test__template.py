"""Test for ``_template.py`` (and a model for ``test_<group>.py``): ``run(h)`` talks only over the wire.

Run it: ``python3 tools/mock-gateway/selftest.py --tag <label> --only control,rest,profiles,stage2 --stage2 _template``.
It covers the seven points of mock-architecture §2.5 (both profiles, a cross-profile 403, a mutation with
its event and a re-read, a fault, every admin scenario, empty mode, RPC 4000/4001 rules) plus the Step 0
machinery a module relies on: actions and jobs, Raw/HEAD, path captures, multipart, public routes, 405,
the plugin socket gate, secrets that never reach the log.
"""
from __future__ import annotations

import time

ITEMS = "/api/mock-template/items"


def _drain(ws, quiet: float = 0.2) -> None:
    """Forget frames already received or in flight (so a later wait sees only new ones)."""
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _titles(h, profile):
    st, body = h.rest("GET", f"{ITEMS}?profile={profile}", profile=profile)
    return st, [it["title"] for it in (body or {}).get("items", [])] if isinstance(body, dict) else []


def run(h):
    h.admin("reset _template")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty _template off")
        h.admin("jobs manual off")
        h.admin("jobs release template-run")
        h.admin("event-latency instant")
        h.admin("plugin template enable")


def _run(h):
    # 1. both profiles, different fixtures ------------------------------------------------------
    st_d, d = _titles(h, "default")
    st_b, b = _titles(h, "bumble")
    h.check(st_d == 200 and len(d) == 3, "default list", f"{st_d} {d}")
    h.check(st_b == 200 and len(b) == 2 and not set(b) & set(d), "bumble list differs from default", f"{st_b} {b}")
    st, body = h.rest("GET", f"{ITEMS}?limit=abc")
    h.check(st == 422 and body["detail"][0]["type"] == "int_parsing", "query_int: bad value -> 422", f"{st} {body}")
    st, body = h.rest("GET", f"{ITEMS}?limit=0")
    h.check(st == 422 and body["detail"][0]["type"] == "greater_than_equal", "query_int: lo bound -> 422", f"{st} {body}")

    # 2. a ticket for one profile naming the other -> 403 ----------------------------------------
    st, body = h.rest("GET", f"{ITEMS}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, _ = h.rest("POST", ITEMS, profile="default", body={"title": "x", "profile": "bumble"})
    h.check(st == 403, "body profile naming another home -> 403", str(st))
    st, _ = h.rest("GET", ITEMS, ticket=None)
    h.check(st == 401, "no ticket -> 401 (core guard before module routes)", str(st))
    st, _ = h.rest("GET", ITEMS, origin="hermes-studio://app")
    h.check(st == 401, "Origin -> 401 (core guard before module routes)", str(st))

    # 3. a mutation: change, event, re-read --------------------------------------------------------
    ws = h.ws()
    st, item = h.rest("POST", f"{ITEMS}?profile=bumble", profile="bumble", body={"title": "Descale the kettle"})
    h.check(st == 200 and item.get("id", "").startswith("itm_bumble_"), "POST creates an item", f"{st} {item}")
    ev = ws.wait(h.is_event("template.changed"), 5)["params"]
    h.check(ev == {"type": "template.changed", "session_id": "", "payload": {}}, "global event with session_id ''",
            str(ev))
    _, b2 = _titles(h, "bumble")
    _, d2 = _titles(h, "default")
    h.check("Descale the kettle" in b2 and "Descale the kettle" not in d2, "re-read shows it in bumble only",
            f"{b2} / {d2}")
    st, got = h.rest("PUT", f"{ITEMS}/{item['id']}?profile=bumble", profile="bumble", body={"title": "Descale it"})
    h.check(st == 200 and got["title"] == "Descale it", "PUT changes it", f"{st} {got}")
    st, got = h.rest("GET", f"{ITEMS}/{item['id']}?profile=default")
    h.check(st == 404 and got == {"detail": "Item not found"}, "path param + 404 detail (other profile)", f"{st} {got}")
    st, got = h.rest("DELETE", f"{ITEMS}/{item['id']}?profile=bumble", profile="bumble")
    h.check(st == 200 and got == {"ok": True}, "DELETE removes it", f"{st} {got}")
    st, got = h.rest("POST", ITEMS, body={"nope": 1})
    h.check(st == 422 and got["detail"][0]["loc"] == ["body", "title"], "validation error -> 422 list", f"{st} {got}")
    st, got = h.rest("PATCH", ITEMS)
    h.check(st == 405 and got == {"detail": "Method Not Allowed"}, "known path, other method -> 405", f"{st} {got}")

    # 4. faults on a module route and verb ---------------------------------------------------------
    h.admin(f"fail rest GET {ITEMS} 502 times=1 detail=hub_down")
    st, body = h.rest("GET", ITEMS)
    h.check(st == 502 and body == {"detail": "hub_down"}, "fail rest on a module route", f"{st} {body}")
    st, _ = h.rest("GET", ITEMS)
    h.check(st == 200, "fault used up", str(st))
    h.admin(f"fail rest DELETE {ITEMS}/{{item_id}} 409 times=* detail=busy")
    st, body = h.rest("DELETE", f"{ITEMS}/itm_compost")
    h.check(st == 409 and body == {"detail": "busy"}, "fail rest by template", f"{st} {body}")
    h.admin("clear rest")
    h.admin(f"delay rest {ITEMS} 0.4")
    t0 = time.monotonic()
    h.rest("GET", ITEMS)
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on a module route", f"{time.monotonic() - t0:.2f}s")
    h.admin("fail rpc template.echo 4090 message=busy")
    e = h.err(ws.request("template.echo", {"text": "hi"}))
    h.check(e.get("code") == 4090 and e.get("message") == "busy" and "data" not in e, "fail rpc on a module verb", str(e))
    h.admin("hang rpc template.strict")
    try:
        ws.request("template.strict", {"value": "x"}, timeout=0.6)
        h.check(False, "hang rpc on a module verb", "answered")
    except TimeoutError:
        h.check(True, "hang rpc on a module verb")
    h.admin("clear")

    # 5. admin scenarios ---------------------------------------------------------------------------
    res = h.admin("_template add Sharpen the knives profile=bumble")
    _, b3 = _titles(h, "bumble")
    h.check(res.get("added") and "Sharpen the knives" in b3, "admin add", f"{res} {b3}")
    res = h.admin("_template many 40")
    st, body = h.rest("GET", f"{ITEMS}?limit=5")
    h.check(res.get("total") == 43 and body.get("total") == 43 and len(body["items"]) == 5, "admin many",
            f"{res} {body.get('total')}")
    res2 = h.admin("reset _template")
    _, d4 = _titles(h, "default")
    h.check(res2 == {"reset": ["_template"]} and len(d4) == 3, "reset reseeds", f"{res2} {len(d4)}")
    bad = h.admin_raw("_template frobnicate")
    h.check(not bad.get("ok") and "_template add" in bad.get("error", ""), "unknown module verb -> ok:false", str(bad))

    # actions, jobs, fail-next ---------------------------------------------------------------------
    st, run = h.rest("POST", f"{ITEMS}/itm_compost/run")
    h.check(st == 200 and run.get("ok") is True and run.get("name") == "template-run" and isinstance(run.get("pid"), int),
            "spawn answers {ok, pid, name}", f"{st} {run}")
    st, now = h.rest("GET", "/api/actions/template-run/status")
    h.check(st == 200 and now.get("running") is True and now.get("exit_code") is None, "status while running",
            f"{st} {now}")
    final = h.poll_action("template-run")
    h.check(final.get("running") is False and final.get("exit_code") == 0 and final["lines"][-1] == "Done",
            "status after it finished", str(final))
    st, item = h.rest("GET", f"{ITEMS}/itm_compost")
    h.check(item.get("runs") == 1 and item.get("last_status") == "ok", "job on_change updated the item", str(item))
    st, tail = h.rest("GET", "/api/actions/template-run/status?lines=2")
    h.check(tail.get("lines") == ["Step 2 of 2", "Done"], "lines= tails the output", str(tail))
    h.admin("_template run-fails")
    h.rest("POST", f"{ITEMS}/itm_backup/run")
    final = h.poll_action("template-run")
    h.check(final.get("exit_code") == 1 and "error" in final["lines"][-1], "admin run-fails -> exit 1", str(final))
    h.admin("jobs fail-next template-run exit=3 at=1 line=boom")
    h.rest("POST", f"{ITEMS}/itm_garden/run")
    final = h.poll_action("template-run")
    h.check(final.get("exit_code") == 3 and final["lines"] == ["Running Water the tomatoes", "boom"],
            "jobs fail-next stops at a step with its exit code and line", str(final))
    h.admin("jobs manual on")
    h.rest("POST", f"{ITEMS}/itm_garden/run")
    time.sleep(0.5)
    st, mid = h.rest("GET", "/api/actions/template-run/status")
    h.check(mid.get("running") is True and mid.get("lines") == [], "jobs manual: no step without 'jobs step'", str(mid))
    stepped = h.admin("jobs step template-run 2")
    time.sleep(0.2)
    st, mid = h.rest("GET", "/api/actions/template-run/status")
    h.check(len(stepped.get("stepped", [])) == 1 and len(mid.get("lines", [])) == 2, "jobs step advances n steps",
            f"{stepped} {mid}")
    h.admin("jobs hold template-run")       # before manual off, so the last step is held back for sure
    h.admin("jobs manual off")
    final = h.poll_action("template-run", timeout=1.5)
    h.check(final.get("running") is True and len(final.get("lines", [])) == 3, "jobs hold keeps the last step back",
            str(final))
    h.admin("jobs release template-run")
    final = h.poll_action("template-run")
    h.check(final.get("running") is False and final.get("exit_code") == 0, "jobs release lets it finish", str(final))
    listing = h.admin("jobs list")
    h.check(any(j["kind"] == "template-run" and j["state"] == "done" for j in listing.get("jobs", [])), "jobs list",
            str(listing)[:200])

    # 6. empty mode --------------------------------------------------------------------------------
    h.admin("empty _template on")
    _, d5 = _titles(h, "default")
    _, b5 = _titles(h, "bumble")
    state = h.admin("state _template")
    h.check(d5 == [] and b5 == [] and state.get("empty") is True, "empty mode: no rows in either profile",
            f"{d5} {b5} {state.get('empty')}")
    h.admin("empty _template off")
    _, d6 = _titles(h, "default")
    h.check(len(d6) == 3, "empty off reseeds", str(d6))

    # 7. RPC contract rules ------------------------------------------------------------------------
    r = ws.call("template.echo", {"text": "hi"})
    h.check(r == {"text": "hi", "profile": "default", "count": 3}, "legacy verb without profile acts on the host",
            str(r))
    r = ws.call("template.echo", {"text": "hi", "profile": "bumble"})
    h.check(r.get("profile") == "bumble" and r.get("count") == 2, "profile routes a verb whose contract has it", str(r))
    e = h.err(ws.request("template.echo", {"text": "hi", "bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for template.echo: bogus: Extra inputs are not permitted"),
            "legacy unknown key -> 4000, no data", str(e))
    e = h.err(ws.request("template.echo", {}))
    h.check(e.get("code") == 4019 and "data" not in e, "legacy missing key left to the handler (its own code)", str(e))
    e = h.err(ws.request("template.ping", {"profile": "bumble"}))
    h.check(e.get("code") == 4000 and "profile" in e.get("message", ""), "profile-less legacy verb given profile -> 4000",
            str(e))
    e = h.err(ws.request("template.strict", {"value": "v", "bogus": 1}))
    h.check(e.get("code") == 4001 and e.get("data") == {"reason": "invalid_params", "fields": ["bogus"]},
            "canonical unknown key -> 4001 invalid_params", str(e))
    e = h.err(ws.request("template.strict", {}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("fields") == ["value"], "canonical missing key -> 4001",
            str(e))
    e = h.err(ws.request("template.strict", {"value": "refuse"}))
    h.check(e.get("code") == 4001 and e.get("data") == {"reason": "not_allowed",
                                                       "detail": "the template refuses this value"},
            "ctx.refusal shape", str(e))
    r = ws.call("template.strict", {"value": "ok", "profile": "bumble"})
    h.check(r == {"value": "ok", "profile": "bumble"}, "canonical verb routed to bumble", str(r))
    e = h.err(ws.request("template.echo", {"text": "x", "profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch",
            str(e))

    # Raw, HEAD, captures, multipart, public, /mock/ ----------------------------------------------
    st, hdrs, raw = h.request("GET", "/api/mock-template/export?profile=bumble", profile="bumble")
    h.check(st == 200 and hdrs.get("content-type", "").startswith("text/csv") and raw.startswith(b"id,title\n")
            and b"Bin day reminder" in raw and "items-bumble.csv" in hdrs.get("content-disposition", ""),
            "Raw body with its own content type and headers", f"{st} {hdrs} {raw[:60]!r}")
    st, hdrs, raw = h.request("HEAD", "/api/mock-template/export")
    h.check(st == 200 and raw == b"" and int(hdrs.get("content-length", "0")) > 10, "HEAD: headers, no body",
            f"{st} {hdrs} {raw!r}")
    st, body = h.rest("GET", "/api/mock-template/files/notes/a%20b/c.txt")
    h.check(st == 200 and body == {"path": "notes/a b/c.txt"}, "{path:path} capture, URL-decoded", f"{st} {body}")
    boundary = "hsmockboundary7"
    data = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"note\"\r\n\r\nhello\r\n"
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.bin\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + bytes(range(16)) + \
        f"\r\n--{boundary}--\r\n".encode()
    st, body = h.rest("POST", "/api/mock-template/upload", data=data,
                      content_type=f"multipart/form-data; boundary={boundary}")
    h.check(st == 200 and body.get("fields") == {"note": "hello"} and body.get("files") == [
        {"name": "file", "filename": "a.bin", "content_type": "application/octet-stream", "size": 16}],
        "multipart form parsed", f"{st} {body}")
    st, body = h.rest("GET", "/api/mock-template/public", ticket=None)
    h.check(st == 200 and body.get("public") is True and body.get("count_default") == 3
            and body.get("other") == "not loaded", "public route + exports (call / call_optional)", f"{st} {body}")
    st, hdrs, raw = h.request("GET", "/mock/template/hello", ticket=None)
    h.check(st == 200 and hdrs.get("content-type", "").startswith("text/html") and b"Hello" in raw,
            "GET /mock/* page is public", f"{st} {hdrs}")

    # plugin socket and plugin REST ----------------------------------------------------------------
    ps = h.plugin_ws("/api/plugins/template/events?board=main")
    h.check(ps.status == 101 and not ps.protocol, "plugin socket accepted (header ticket, no subprotocol)",
            f"{ps.status} {ps.protocol}")
    first = ps.recv_json(3)
    h.check(first.get("board") == "main" and first.get("profile") == "default", "plugin socket first frame", str(first))
    ps.send({"ping": 7})
    h.check(ps.recv_json(3) == {"pong": 7}, "plugin socket answers a message")
    h.rest("POST", ITEMS, body={"title": "Event through the socket"})
    got = ps.recv_json(3)
    h.check(got.get("events") and got["events"][-1]["kind"] == "added" and got.get("cursor") == got["events"][-1]["id"],
            "plugin socket pushes the change", str(got))
    h.admin("plugin template disable")
    try:
        closed = ps.recv_json(3)
        h.check(False, "open plugin socket closed when the plugin is disabled", str(closed))
    except Exception as exc:   # WsClosed
        h.check(getattr(exc, "code", None) == 1008, "open plugin socket closed 1008 when the plugin is disabled",
                str(exc))
    st, body = h.rest("GET", "/api/plugins/template/board")
    h.check(st == 404 and body == {"detail": "Plugin not found"}, "disabled plugin REST -> 404", f"{st} {body}")
    ps = h.plugin_ws("/api/plugins/template/events")
    h.check(ps.status == 403, "disabled plugin socket -> 403 handshake", str(ps.status))
    h.admin("plugin template enable")
    st, body = h.rest("GET", "/api/plugins/template/board")
    h.check(st == 200 and body.get("boards") == ["main", "garden"], "plugin REST back after enable", f"{st} {body}")
    for name, kw in (("Origin", {"origin": "hermes-studio://app"}), ("no ticket", {"ticket": None})):
        ps = h.plugin_ws("/api/plugins/template/events", **kw)
        h.check(ps.status == 403, f"plugin socket with {name} -> 403 handshake", str(ps.status))
    ps = h.plugin_ws("/api/plugins/template/events?profile=bumble", profile="default")
    h.check(ps.status == 403, "plugin socket ?profile= naming another home -> 403", str(ps.status))
    ps = h.plugin_ws("/api/plugins/template/events?profile=bumble", profile="bumble")
    first = ps.recv_json(3) if ps.status == 101 else {}
    h.check(ps.status == 101 and first.get("profile") == "bumble", "bumble plugin socket", f"{ps.status} {first}")
    ps.close()
    ps = h.plugin_ws("/api/plugins/template/events?board=nope")
    try:
        ps.recv_json(3)
        h.check(False, "unknown board closes 1008 after accept", "no close")
    except Exception as exc:
        h.check(ps.status == 101 and getattr(exc, "code", None) == 1008, "unknown board closes 1008 after accept",
                f"{ps.status} {exc}")

    # event latency and secrets --------------------------------------------------------------------
    h.admin("event-latency real")
    _drain(ws)
    t0 = time.monotonic()
    h.rest("POST", ITEMS, body={"title": "Slow event"})
    ws.wait(h.is_event("template.changed"), 5)
    h.check(time.monotonic() - t0 >= 0.9, "event-latency real delays module events", f"{time.monotonic() - t0:.2f}s")
    h.admin("event-latency instant")
    secret = h.secret("mock-template-secret-" + "4f2a9c")
    st, body = h.rest("POST", "/api/mock-template/secret", body={"value": secret})
    h.check(st == 200 and body.get("preview") == f"•••• (len {len(secret)})", "secret stored masked", f"{st} {body}")
    dump = h.admin("state _template default")
    h.check(secret not in str(dump) and "•••• (len" in str(dump), "state dump is masked", str(dump)[:200])
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("_template" in stats["loaded"] and "template.echo" in stats["rpcs"]
            and "/api/plugins/template/events" in stats["sockets"], "stats list the module", str(stats)[:200])
