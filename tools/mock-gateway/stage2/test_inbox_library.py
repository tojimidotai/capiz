"""Test for ``inbox_library.py``: ``run(h)`` talks only over the wire (selftest.py loads it for
``--stage2 inbox_library``).

Run it: ``selftest.py --tag m-inboxlib --only control,rest,profiles,stage2 --stage2 inbox_library`` (and with
``--stage2 all``, where deliveries go through the routines module).
Covers mock-architecture §2.5: (1) default and bumble fixtures (Inbox, session list, transcripts, files); (2) a ticket
for one profile naming the other → 403 (plus the missing / ``all`` selector and an unserved RPC profile); (3)
mutations with their events and re-reads (inbox.read both ways, the shared unread watermark in the chat list); (4)
faults (fail rest, fail rpc, delay); (5) every admin scenario of the group (deliver, running, finish, media many /
broken / ok / add, unsupported); (6) empty mode; (7) RPC contract rules for the two canonical verbs (unknown key →
4001 invalid_params, a bad limit, a missing session_id). The group has no legacy verb, so the "profile-less legacy
verb given profile → 4000" half of point 7 does not apply. Also: ETag / 304 on the list and on file reads, paging
with the compaction view, inline_images=false, tool_preview_chars, every file route's refusals, the media proxy (the
mock never fetches), and the routines → inbox_library.deliver contract when routines is loaded.
"""
from __future__ import annotations

import base64
import json
import time
from urllib.parse import quote

LIST = "/api/profiles/sessions"
LIBRARY_Q = "limit=30&min_messages=1&archived=exclude&order=recent"
ALL_Q = "limit=500&min_messages=1&archived=exclude&order=recent"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _changed(profile: str, sid: str | None = None):
    """A sessions.changed event naming the profile (and the session id when given)."""
    def pred(frame):
        if frame.get("method") != "event":
            return False
        p = frame.get("params") or {}
        if p.get("type") != "sessions.changed":
            return False
        changes = (p.get("payload") or {}).get("changes") or []
        return any(c.get("profile") == profile and (sid is None or sid in (c.get("session_ids") or []))
                   for c in changes)
    return pred


def _until(fn, timeout: float = 5.0, step: float = 0.05):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(step)
    return fn()


def _inbox(ws, profile: str, **extra):
    return ws.call("inbox.list", {"profile": profile, "limit": 200, **extra})


def _sessions(h, profile: str, query: str = LIBRARY_Q, ticket_profile: str | None = None):
    st, body = h.rest("GET", f"{LIST}?profile={profile}&{query}", profile=ticket_profile or profile)
    return st, body if isinstance(body, dict) else {}


def _by_title(rows, title):
    return next((r for r in rows if r.get("title") == title), None)


def _messages(h, profile: str, sid: str, query: str = ""):
    st, body = h.rest("GET", f"/api/sessions/{sid}/messages?profile={profile}{('&' + query) if query else ''}",
                      profile=profile)
    return st, body if isinstance(body, dict) else {}


def _data_url_bytes(value: str) -> bytes:
    return base64.b64decode(value.split(",", 1)[1]) if isinstance(value, str) and "," in value else b""


def run(h):
    h.admin("reset inbox_library")
    h.admin("clear")
    loaded = set(h.admin("stats")["stage2"].get("loaded", []))
    routines = "routines" in loaded
    try:
        _run(h, routines)
    finally:
        h.admin("clear")
        h.admin("empty inbox_library off")
        h.admin("inbox_library unsupported off")
        h.admin("event-latency instant")
        h.admin("reset inbox_library")
        if routines:
            h.admin("reset routines")      # deliveries and ticks went through it: leave its fixtures as seeded


def _run(h, routines: bool):
    ws = h.ws()
    home = h.home_of("default")
    bumble_home = h.home_of("bumble")

    # 1. both profiles: the Inbox -----------------------------------------------------------------
    d = _inbox(ws, "default")
    items = d.get("items", [])
    names = [it["job_name"] for it in items]
    h.check(len(items) == 6 and d.get("unread_count") == 3, "default Inbox: 6 items, 3 unread", json.dumps(d)[:300])
    h.check(all(set(it) == {"session_id", "job_id", "job_name", "delivered_at", "preview", "unread", "running"}
                for it in items), "item keys are exactly the InboxItem fields", str(items[:1]))
    h.check([it["delivered_at"] for it in items] == sorted((it["delivered_at"] for it in items), reverse=True),
            "items newest delivery first", str([it["delivered_at"] for it in items]))
    digest = items[0] if items else {}
    h.check(digest.get("job_id") == "job_digest" and digest.get("unread") is True and not digest.get("running")
            and digest.get("preview", "").startswith("Three things today:") and "\n" not in digest.get("preview", ""),
            "newest item: Daily digest, unread, whitespace-collapsed preview", str(digest))
    running = [it for it in items if it["running"]]
    h.check(len(running) == 1 and running[0]["job_id"] == "job_inbox_sweep" and running[0]["preview"] == ""
            and running[0]["unread"], "one running item (Inbox sweep, no preview yet)", str(running))
    price = next((it for it in items if it["job_id"] == "job_price_watch"), {})
    h.check(price.get("unread") is True and "€64" in price.get("preview", ""), "Price watch item (routine since deleted)",
            str(price))
    h.check(sum(1 for it in items if not it["unread"]) == 3 and "Weekly review" in names,
            "three read items incl. the long Weekly review", str(names))
    core_digest = [it for it in items if it["job_name"] == "Daily digest" and not it["unread"]]
    h.check(len(core_digest) == 1 and "design review" in core_digest[0]["preview"],
            "the core 'Daily digest' chat is a read item", str(core_digest))
    b = _inbox(ws, "bumble")
    h.check(b == {"items": [], "unread_count": 0}, "bumble Inbox starts empty (differs from default)", str(b))
    st = ws.call("inbox.list", {"profile": "default"})
    h.check(len(st["items"]) == 6, "inbox.list default limit 50 when omitted", str(len(st["items"])))
    h.check(len(ws.call("inbox.list", {"profile": "default", "limit": 2})["items"]) == 2, "limit cuts the page")
    h.check(ws.call("inbox.list", {})["unread_count"] == 3, "no profile → the socket's home (default)")

    # 1b. both profiles: the session list ---------------------------------------------------------
    st, body = _sessions(h, "default", ALL_Q)
    titles = [r.get("title") for r in body.get("sessions", [])]
    h.check(st == 200 and {"Kitchen layout sketches", "Household report", "Bird photo ID",
                           "Garden planning notes", "Trip planning"} <= set(titles)
            and "Old experiment" not in titles, "default list: Library chats + core chats, archived left out",
            f"{st} {titles}")
    st, body = _sessions(h, "default")
    rows = body.get("sessions", [])
    h.check(all(r.get("profile") == "default" and r.get("is_default_profile") is True and "is_active" in r
                and isinstance(r.get("archived"), bool) for r in rows), "rows tagged with profile / is_active",
            str(rows[:1])[:300])
    total = body.get("total") or 0
    h.check(total >= len(rows) - sum(1 for r in rows if r.get("pinned")) and len(rows) <= 30 + 1
            and body.get("profile_totals") == {"default": total}
            and body.get("limit") == 30 and body.get("offset") == 0 and body.get("errors") == []
            and body.get("storage") == {}, "list envelope (total, profile_totals, limit, offset, errors, storage)",
            str({k: v for k, v in body.items() if k != "sessions"}))
    lasts = [r.get("last_active") or 0 for r in rows if not r.get("pinned")]
    h.check(lasts == sorted(lasts, reverse=True), "order=recent sorts by last_active", str(lasts[:5]))
    h.check("system_prompt" not in rows[0] and "model_config" not in rows[0], "compact rows without full=1")
    st_b, body_b = _sessions(h, "bumble")
    b_titles = {r["title"] for r in body_b.get("sessions", [])}
    h.check(st_b == 200 and {"Household budget", "Morning briefing"} <= b_titles
            and not b_titles & {"Kitchen layout sketches", "Household report", "Bird photo ID", "Trip planning"}
            and all(r["profile"] == "bumble" and r["is_default_profile"] is False for r in body_b["sessions"]),
            "bumble list: its own chats (none of default's)", f"{st_b} {sorted(b_titles)}")
    st, hdrs, raw = h.request("GET", f"{LIST}?profile=default&{LIBRARY_Q}")
    etag = hdrs.get("etag", "")
    h.check(st == 200 and etag.startswith('"') and hdrs.get("cache-control") == "no-cache"
            and hdrs.get("content-type", "").startswith("application/json"), "list has a content ETag + no-cache",
            f"{st} {hdrs}")
    st, hdrs2, raw2 = h.request("GET", f"{LIST}?profile=default&{LIBRARY_Q}", headers={"If-None-Match": etag})
    h.check(st == 304 and raw2 == b"" and hdrs2.get("etag") == etag, "If-None-Match → 304 with no body", f"{st} {raw2[:40]!r}")
    st, _, _ = h.request("GET", f"{LIST}?profile=default&{LIBRARY_Q}", headers={"If-None-Match": '"stale"'})
    h.check(st == 200, "a stale validator → 200", str(st))
    st, body = _sessions(h, "default", "archived=only")
    h.check(st == 200 and [r["title"] for r in body.get("sessions", []) if r["archived"]] == ["Old experiment"],
            "archived=only", str([r.get("title") for r in body.get("sessions", [])]))
    st, body = _sessions(h, "default", "search=KITCHEN")
    h.check(st == 200 and [r["title"] for r in body.get("sessions", [])] == ["Kitchen layout sketches"]
            and body.get("search") == "kitchen", "search (case-folded) + echo", str(body)[:200])
    st, body = _sessions(h, "default", "sources=cron&limit=100")
    h.check(st == 200 and body.get("sessions") and all(r["source"] == "cron" for r in body["sessions"]),
            "sources=cron filter", str([r.get("source") for r in body.get("sessions", [])]))
    st, body = _sessions(h, "default", "exclude_sources=cron&limit=100")
    h.check(st == 200 and not any(r["source"] == "cron" for r in body.get("sessions", [])), "exclude_sources=cron")
    st, body = _sessions(h, "default", "full=1&sources=cron&limit=100")
    marked = [r for r in body.get("sessions", []) if (r.get("model_config") or {}).get("cron_inbox")]
    h.check(st == 200 and len(marked) == 6 and all(set(r["model_config"]["cron_inbox"]) ==
                                                   {"job_id", "job_name", "delivered_at", "preview"} for r in marked),
            "full=1 rows carry the cron_inbox marker", str(marked[:1])[:300])
    st, body = _sessions(h, "default", "limit=2&offset=1&order=created")
    h.check(st == 200 and body.get("limit") == 2 and body.get("offset") == 1 and 2 <= len(body.get("sessions", [])),
            "limit/offset/order=created", str(body)[:200])
    for q, want, name in (("archived=nope", 400, "bad archived → 400"), ("order=nope", 400, "bad order → 400"),
                          ("limit=abc", 422, "limit not an int → 422"), ("limit=501", 422, "limit over 500 → 422"),
                          ("offset=-1", 422, "negative offset → 422")):
        st, body = _sessions(h, "default", q)
        h.check(st == want, name, f"{st} {body}")
    st, body = _sessions(h, "default", "archived=nope")
    h.check(body.get("detail") == "archived must be one of: exclude, only, include", "400 detail text", str(body))

    # 2. a ticket for one profile naming the other → 403 ------------------------------------------
    st, body = _sessions(h, "bumble", ticket_profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble → 403",
            f"{st} {body}")
    st, _ = h.rest("GET", f"{LIST}?{LIBRARY_Q}")
    h.check(st == 403, "session list without ?profile= → 403", str(st))
    st, _ = h.rest("GET", f"{LIST}?profile=all&{LIBRARY_Q}")
    h.check(st == 403, "profile=all → 403 for a native ticket", str(st))
    budget = _by_title(body_b.get("sessions", []), "Household budget") or {}
    st, _ = h.rest("GET", f"/api/sessions/{budget.get('id')}/messages?profile=bumble", profile="default")
    h.check(st == 403, "transcript of a bumble chat with a default ticket → 403", str(st))
    st, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(home + '/images/kitchen-layout-v1.png')}&profile=bumble",
                   profile="default")
    h.check(st == 403, "file read naming bumble with a default ticket → 403", str(st))
    e = h.err(ws.request("inbox.list", {"profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "inbox.list unserved profile → "
            "profile_mismatch", str(e))

    # 3. mutation: inbox.read, its event, the re-read (and the shared watermark) --------------------
    sid = digest.get("session_id", "")
    _drain(ws)
    r = ws.call("inbox.read", {"profile": "default", "session_id": sid})
    h.check(r == {"session_id": sid, "unread": False}, "inbox.read marks read", str(r))
    ev = ws.wait(_changed("default", sid), 5)["params"]
    h.check(ev.get("session_id") == "" and ev["payload"]["profiles"] == ["default"]
            and ev["payload"]["changes"][0].get("full_refresh") is False, "sessions.changed names the item", str(ev))
    d2 = _inbox(ws, "default")
    h.check(d2["unread_count"] == 2 and next(it for it in d2["items"] if it["session_id"] == sid)["unread"] is False,
            "re-read: unread_count 2", str(d2["unread_count"]))
    st, body = _sessions(h, "default", "sources=cron&limit=100")
    row = next((x for x in body.get("sessions", []) if x["id"] == sid), {})
    h.check(row.get("unread") is False, "the chat list shows the same watermark (unread false)", str(row)[:200])
    r = ws.call("inbox.read", {"profile": "default", "session_id": sid, "read": False})
    h.check(r == {"session_id": sid, "unread": True} and _inbox(ws, "default")["unread_count"] == 3,
            "read:false marks it unread again", str(r))
    kitchen = _by_title(_sessions(h, "default", ALL_Q)[1].get("sessions", []), "Kitchen layout sketches") or {}
    e = h.err(ws.request("inbox.read", {"profile": "default", "session_id": kitchen.get("id", "")}))
    h.check(e.get("code") == 4001 and e.get("message") == "not_found", "a chat that is not an item → not_found", str(e))
    e = h.err(ws.request("inbox.read", {"profile": "bumble", "session_id": sid}))
    h.check(e.get("code") == 4001 and e.get("message") == "not_found", "default item read in bumble → not_found", str(e))
    e = h.err(ws.request("inbox.read", {"profile": "default", "session_id": sid, "read": "yes"}))
    h.check(e.get("code") == 4001 and e.get("message") == "invalid_params", "non-bool read → invalid_params", str(e))
    e = h.err(ws.request("inbox.read", {"profile": "default", "session_id": 42}))
    h.check(e.get("code") == 4001 and e.get("message") == "invalid_params", "non-string id → invalid_params", str(e))

    # 4. faults ------------------------------------------------------------------------------------
    h.admin("fail rpc inbox.list 5001 reason=storage_unavailable")
    e = h.err(ws.request("inbox.list", {"profile": "default"}))
    h.check(e.get("code") == 5001 and (e.get("data") or {}).get("reason") == "storage_unavailable",
            "fail rpc on inbox.list", str(e))
    h.admin(f"fail rest GET {LIST} 500 times=1 detail=boom")
    st, body = _sessions(h, "default")
    h.check(st == 500 and body == {"detail": "boom"}, "fail rest on the session list", f"{st} {body}")
    h.check(_sessions(h, "default")[0] == 200, "fault used up")
    h.admin("fail rest GET /api/sessions/{id}/messages 502 times=1")
    st, _ = _messages(h, "default", kitchen.get("id", ""))
    h.check(st == 502, "fail rest on the transcript route (template)", str(st))
    h.admin("delay rest /api/fs/read-data-url 0.4")
    t0 = time.monotonic()
    st, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(home + '/images/kitchen-layout-v1.png')}&profile=default")
    h.check(st == 200 and time.monotonic() - t0 >= 0.35, "delay rest on a file read", f"{st} {time.monotonic() - t0:.2f}s")
    h.admin("clear")

    # transcripts: paging, compaction view, inline images, tool previews ------------------------------
    rows = _sessions(h, "default", ALL_Q)[1].get("sessions", [])
    garden = _by_title(rows, "Garden planning notes") or {}
    bird = _by_title(rows, "Bird photo ID") or {}
    q = "limit=100&order=oldest&include_compacted=true&inline_images=false"
    pages = [_messages(h, "default", garden.get("id", ""), f"{q}&offset={off}")[1] for off in (0, 100, 200)]
    sizes = [len(p.get("messages", [])) for p in pages]
    h.check(sizes == [100, 100, 30] and pages[2]["pagination"] == {"limit": 100, "offset": 200, "order": "oldest",
                                                                 "returned": 30},
            "garden chat: 3 pages of 100 with the compacted rows (oldest-first pagination)", f"{sizes} "
            f"{pages[2].get('pagination') if len(pages) > 2 else ''}")
    all_rows = [m for p in pages for m in p.get("messages", [])]
    h.check(all(m.get("session_id") == garden.get("id") and isinstance(m.get("id"), int) for m in all_rows)
            and not any("_compacted" in m for m in all_rows), "rows carry id + session_id, no internal keys")
    h.check(any("garden-bed-old.png" in (m.get("content") or "") for m in all_rows)
            and any(m.get("display_kind") == "compaction" for m in all_rows), "include_compacted shows the old rows")
    active = [_messages(h, "default", garden.get("id", ""), f"limit=100&order=oldest&offset={off}")[1]
              for off in (0, 100)]
    act_rows = [m for p in active for m in p.get("messages", [])]
    h.check(len(act_rows) == 170 and not any("garden-bed-old.png" in (m.get("content") or "") for m in act_rows),
            "without include_compacted: 170 active rows", str(len(act_rows)))
    st, body = _messages(h, "default", garden.get("id", ""), "limit=100&order=oldest&offset=0&tool_preview_chars=200")
    cut = [m for m in body.get("messages", []) if m.get("content_truncated")]
    h.check(len(cut) == 1 and len(cut[0]["content"]) == 200 and cut[0]["content_chars"] > 100_000
            and cut[0]["content_bytes"] >= cut[0]["content_chars"] and cut[0].get("name") == "terminal",
            "tool_preview_chars slices the long terminal log", str({k: v for k, v in (cut[0] if cut else {}).items()
                                                                    if k != "content"})[:200])
    full_log = [m for m in pages[0].get("messages", []) if m.get("name") == "terminal"]
    h.check(full_log and len(full_log[0]["content"]) > 100_000 and "content_truncated" not in full_log[0],
            "without tool_preview_chars the log is whole")
    st, body = _messages(h, "default", bird.get("id", ""), "limit=100&order=oldest&inline_images=false")
    user0 = (body.get("messages") or [{}])[0]
    shot = next((m for m in body.get("messages", []) if m.get("role") == "tool"), {})
    h.check(isinstance(user0.get("content"), str) and "[image]" in user0["content"] and "data:" not in user0["content"]
            and "[image]" in (shot.get("content") or "") and "field-guide-robin.png" in (shot.get("content") or ""),
            "inline_images=false: image parts become [image]", f"{user0.get('content')!r} / {shot.get('content')!r}")
    st, body = _messages(h, "default", bird.get("id", ""), "limit=100&order=oldest")
    parts = (body.get("messages") or [{}])[0].get("content")
    h.check(isinstance(parts, list) and parts[1]["image_url"]["url"].startswith("data:image/png;base64,"),
            "inline_images default: the parts list with the data URL", str(parts)[:160])
    st, body = h.rest("GET", "/api/sessions/search?q=tram")
    trip = ((body or {}).get("results") or [{}])[0].get("id", "") if isinstance(body, dict) else ""
    st, body = _messages(h, "default", trip)
    h.check(st == 200 and len(body.get("messages", [])) == 4 and body["pagination"]["order"] == "latest"
            and body["pagination"].get("has_more") is False and body["pagination"].get("next_cursor") is None
            and body.get("profile") == "default", "no paging params: the latest page (core parity)",
            f"{st} {body.get('pagination')}")
    st, body = _messages(h, "default", trip, "limit=2&order=latest")
    h.check(len(body.get("messages", [])) == 2 and body["pagination"]["has_more"] is True, "latest page with has_more",
            str(body.get("pagination")))
    for qs, want, name in (("order=sideways", 400, "bad order → 400"), ("limit=-1", 422, "negative limit → 422"),
                           ("tool_preview_chars=0", 422, "tool_preview_chars < 1 → 422")):
        st, _ = _messages(h, "default", trip, qs)
        h.check(st == want, f"transcript: {name}", str(st))
    st, body = _messages(h, "default", "local-nope")
    h.check(st == 404 and body == {"detail": "Session not found"}, "unknown chat → 404", f"{st} {body}")

    # files: read-data-url, downloads, media, proxy -------------------------------------------------
    v1 = f"{home}/images/kitchen-layout-v1.png"
    st, hdrs, raw = h.request("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default")
    body = json.loads(raw or b"{}") if st == 200 else {}
    png = _data_url_bytes(body.get("dataUrl"))
    fetag = hdrs.get("etag", "")
    h.check(st == 200 and body.get("dataUrl", "").startswith("data:image/png;base64,") and png[:8] == b"\x89PNG\r\n\x1a\n"
            and hdrs.get("cache-control") == "private, no-cache" and fetag, "read-data-url: a real PNG + ETag",
            f"{st} {hdrs}")
    st, _, raw = h.request("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default",
                           headers={"If-None-Match": fetag})
    h.check(st == 304 and raw == b"", "read-data-url If-None-Match → 304", str(st))
    v2_url = "file://" + quote(f"{home}/images/kitchen-layout-v2.png")
    st, body = h.rest("GET", f"/api/fs/read-data-url?path={quote(v2_url)}&profile=default")
    h.check(st == 200 and body.get("dataUrl", "").startswith("data:image/png"), "a file:// URL is decoded once", str(st))
    st, body = h.rest("GET", f"/api/fs/read-data-url?path={quote('~/Documents/Hermes/q3-household-report.pdf')}"
                             "&profile=default")
    h.check(st == 200 and _data_url_bytes(body.get("dataUrl"))[:5] == b"%PDF-", "~/ path: the PDF", str(st))
    for path, want, detail, name in (
            ("~/Desktop/old-kitchen-chart.png", 404, "File not found", "missing file → 404"),
            (f"{home}/images", 400, "Path points to a directory", "directory → 400"),
            (f"{home}/.env", 403, "Access to sensitive files is not allowed", "sensitive .env → 403"),
            (f"{home}/cache/exports/garden-archive.zip", 413, "File too large", "over 16 MB → 413"),
            ("notes/relative.txt", 404, "File not found", "relative path → 404")):
        st, body = h.rest("GET", f"/api/fs/read-data-url?path={quote(path)}&profile=default")
        h.check(st == want and body == {"detail": detail}, f"read-data-url: {name}", f"{st} {body}")
    st, body = h.rest("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default&session_id=local-nope")
    h.check(st == 404 and body == {"detail": "Session not found"}, "read-data-url: foreign session_id → 404",
            f"{st} {body}")
    st, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default&session_id={kitchen.get('id')}")
    h.check(st == 200, "read-data-url with the owning session_id", str(st))
    st, body = h.rest("GET", "/api/fs/read-data-url?profile=default")
    h.check(st == 422 and body["detail"][0]["loc"] == ["query", "path"], "read-data-url without path → 422",
            f"{st} {body}")
    pdf = "~/Documents/Hermes/q3-household-report.pdf"
    st, hdrs, raw = h.request("GET", f"/api/files/download?path={quote(pdf)}")
    h.check(st == 200 and hdrs.get("content-type", "").startswith("application/pdf") and raw[:5] == b"%PDF-"
            and hdrs.get("content-disposition") == 'attachment; filename="q3-household-report.pdf"',
            "files/download: the PDF as an attachment", f"{st} {hdrs}")
    st, body = h.rest("GET", f"/api/files/download?path={quote(home + '/images')}")
    h.check(st == 400 and body == {"detail": "Path is not a file"}, "files/download: directory → 400", f"{st} {body}")
    st, body = h.rest("GET", f"/api/files/download?path={quote(home + '/cache/exports/garden-archive.zip')}")
    h.check(st == 413 and body == {"detail": "File is too large"}, "files/download: 150 MB → 413", f"{st} {body}")
    st, hdrs, raw = h.request("HEAD", f"/api/fs/download?path={quote('~/Documents/Hermes/q3-spending.csv')}"
                                      "&profile=default")
    h.check(st == 200 and raw == b"" and int(hdrs.get("content-length", "0")) > 20
            and "q3-spending.csv" in hdrs.get("content-disposition", ""), "fs/download HEAD: headers only",
            f"{st} {hdrs}")
    st, hdrs, raw = h.request("GET", f"/api/fs/download?path={quote('~/Documents/Hermes/q3-spending.csv')}"
                                     "&profile=default")
    h.check(st == 200 and raw.startswith(b"category,amount_eur") and hdrs.get("content-type", "").startswith("text/csv"),
            "fs/download GET: the CSV", f"{st} {raw[:40]!r}")
    st, body = h.rest("GET", f"/api/media?path={quote(v1)}")
    h.check(st == 200 and _data_url_bytes(body.get("data_url"))[:4] == b"\x89PNG", "media: an image under images/",
            f"{st} {str(body)[:80]}")
    st, body = h.rest("GET", f"/api/media?path={quote(home + '/cache/audio/garden-summary.mp3')}")
    h.check(st == 415 and body == {"detail": "Unsupported media type"}, "media: an mp3 → 415", f"{st} {body}")
    st, body = h.rest("GET", f"/api/media?path={quote('~/Documents/Hermes/photo.png')}")
    h.check(st == 403 and body == {"detail": "Path outside media roots"}, "media: outside the media roots → 403",
            f"{st} {body}")
    st, body = h.rest("GET", f"/api/media?path={quote(home + '/images/nope.png')}")
    h.check(st == 404 and body == {"detail": "File not found"}, "media: missing image → 404", f"{st} {body}")
    st, body = h.rest("GET", f"/api/media?path={quote(v1)}&profile=bumble", profile="bumble")
    h.check(st == 403, "media: default's image from bumble's home → 403 (other media roots)", f"{st} {body}")
    proxy = "https://v3.fal.media/files/mock/abc.png"
    st, body = h.rest("GET", f"/api/media/proxy?url={quote(proxy)}")
    h.check(st == 200 and _data_url_bytes(body.get("data_url"))[:4] == b"\x89PNG", "media/proxy: allowed host → a PNG "
            "(never fetched)", f"{st} {str(body)[:80]}")
    for url, want, name in (("https://images.example.invalid/x.png", 403, "host not allowed → 403"),
                            ("ftp://v3.fal.media/x.png", 400, "not http(s) → 400"),
                            ("https://v3.fal.media/files/report.pdf", 415, "non-image extension → 415")):
        st, _ = h.rest("GET", f"/api/media/proxy?url={quote(url)}")
        h.check(st == want, f"media/proxy: {name}", str(st))
    st, _ = h.rest("GET", "/api/media/proxy")
    h.check(st == 422, "media/proxy without url → 422", str(st))

    # 5. admin scenarios --------------------------------------------------------------------------
    _drain(ws)
    res = h.admin("inbox_library deliver bumble 3")
    b3 = _inbox(ws, "bumble")
    h.check(len(res.get("delivered", [])) == 3 and len(b3["items"]) == 3 and b3["unread_count"] == 3
            and all(it["unread"] and not it["running"] and it["preview"] for it in b3["items"]),
            "deliver bumble 3 → 3 unread items (never filed twice)", f"{res} {b3}")
    via = {x.get("via") for x in res.get("delivered", [])}
    h.check(via == ({"routines"} if routines else {"inbox_library"}),
            "deliveries go through routines.run_now when it is loaded", str(via))
    first = b3["items"][0]["session_id"] if b3["items"] else ""
    h.check(bool(ws.wait(_changed("bumble", first), 5)), "deliver emits sessions.changed naming the new item")
    st, body = _messages(h, "bumble", first, "limit=100&order=oldest")
    h.check(st == 200 and body.get("messages") and body["messages"][-1]["role"] == "assistant",
            "a delivered item is a readable run chat", f"{st} {str(body)[:160]}")
    st, body = _sessions(h, "bumble", "sources=cron&limit=100")
    h.check(st == 200 and len(body.get("sessions", [])) == 3, "the run chats show in bumble's session list",
            str(len(body.get("sessions", []))))
    res = h.admin("inbox_library deliver")
    h.check(_inbox(ws, "default")["unread_count"] == 4 and res.get("profile") == "default",
            "deliver (no args) → one more default item", str(res))
    if routines:
        before = len(_inbox(ws, "default")["items"])
        h.admin("routines tick job_inbox_sweep")
        grown = _until(lambda: len(_inbox(ws, "default")["items"]) == before + 1, 8)
        newest = _inbox(ws, "default")["items"][0]
        h.check(grown and newest["job_id"] == "job_inbox_sweep" and newest["unread"],
                "routines tick → routines calls inbox_library.deliver (one item)", str(newest))
        tsid = newest.get("session_id", "")
        h.admin(f"inbox_library running {tsid} for=hold")
        it = next((x for x in _inbox(ws, "default")["items"] if x["session_id"] == tsid), {})
        st, rh = h.rest("GET", "/api/cron/jobs/job_inbox_sweep/runs?profile=default")
        run_row = next((x for x in (rh or {}).get("runs", []) if x.get("id") == tsid), {})
        h.check(it.get("running") is True and run_row and run_row.get("ended_at") is not None,
                "running <a routines run chat>: an Inbox override only (the routine's run stays ended)",
                f"{it} {str(run_row)[:200]}")
        h.admin(f"inbox_library finish {tsid}")
        it = next((x for x in _inbox(ws, "default")["items"] if x["session_id"] == tsid), {})
        h.check(it.get("running") is False and it.get("preview"), "finish clears the override", str(it))

    _drain(ws)
    res = h.admin("inbox_library running new profile=bumble for=1")
    rsid = res.get("session_id", "")
    item = next((it for it in _inbox(ws, "bumble")["items"] if it["session_id"] == rsid), {})
    h.check(item.get("running") is True and item.get("preview") == "" and item.get("unread") is True,
            "running new: a running item without a preview", str(item))
    ws.wait(_changed("bumble", rsid), 5)
    done = _until(lambda: not next((it for it in _inbox(ws, "bumble")["items"] if it["session_id"] == rsid),
                                   {"running": True})["running"], 6)
    item = next((it for it in _inbox(ws, "bumble")["items"] if it["session_id"] == rsid), {})
    h.check(done and item.get("preview") and item.get("unread") is True, "it finishes after for=1 s with a preview",
            str(item))
    h.check(bool(ws.wait(_changed("bumble", rsid), 5)), "finishing emits sessions.changed")
    res = h.admin("inbox_library running job_price_watch for=hold")
    item = next((it for it in _inbox(ws, "default")["items"] if it["session_id"] == res.get("session_id")), {})
    h.check(res.get("finishes_in") is None and item.get("running") is True, "running <job_id> hold: an item runs again",
            str(item))
    res = h.admin("inbox_library finish job_price_watch")
    item = next((it for it in _inbox(ws, "default")["items"] if it["session_id"] == res.get("session_id")), {})
    h.check(item.get("running") is False and "€64" in item.get("preview", ""), "finish ends it (preview kept)", str(item))
    bad = h.admin_raw("inbox_library finish nothing-here")
    h.check(not bad.get("ok") and "no Inbox item" in bad.get("error", ""), "finish of an unknown item → ok:false", str(bad))

    _drain(ws)
    res = h.admin("inbox_library media many 45 profile=bumble")
    chats = res.get("chats", [])
    st, body = _sessions(h, "bumble", "limit=100")
    batch = [r for r in body.get("sessions", []) if r["title"].startswith("Media batch")]
    h.check(res.get("items") == 45 and len(chats) == 2 and len(batch) == 2, "media many 45 → 2 new bumble chats",
            f"{res} {[r['title'] for r in batch]}")
    h.check(bool(ws.wait(_changed("bumble"), 5)), "media many emits sessions.changed")
    texts = []
    for c in chats:
        texts += [m.get("content") or "" for m in _messages(h, "bumble", c, "limit=100&order=oldest")[1]
                  .get("messages", []) if m.get("role") == "assistant"]
    imgs = [t.split(": ", 1)[1] for t in texts if t.startswith("Made picture")]
    links = [t for t in texts if "media.example.invalid" in t]
    files = [t for t in texts if t.startswith("Saved note")]
    h.check(len(texts) == 45 and len(imgs) == 15 and len(links) == 15 and len(files) == 15,
            "45 items: 15 images, 15 files, 15 links", f"{len(texts)} {len(imgs)} {len(links)} {len(files)}")
    st, body = h.rest("GET", f"/api/fs/read-data-url?path={quote(imgs[0] if imgs else '')}&profile=bumble",
                      profile="bumble")
    h.check(st == 200 and body.get("dataUrl", "").startswith("data:image/png") and imgs and imgs[0].startswith(bumble_home),
            "a batch image is readable (bumble's home)", f"{st} {imgs[:1]}")

    res = h.admin("inbox_library media broken img_kitchen_v1")
    st1, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default")
    st2, _ = h.rest("GET", f"/api/media?path={quote(v1)}")
    st3, _ = h.rest("GET", f"/api/files/download?path={quote(v1)}")
    h.check(res.get("id") == "img_kitchen_v1" and (st1, st2, st3) == (404, 404, 404),
            "media broken <id> → 404 on every local read", f"{res} {(st1, st2, st3)}")
    h.admin("inbox_library media ok img_kitchen_v1")
    st1, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default")
    h.check(st1 == 200, "media ok <id> undoes it", str(st1))
    h.admin(f"inbox_library media broken {proxy}")
    st, body = h.rest("GET", f"/api/media/proxy?url={quote(proxy)}")
    h.check(st == 502 and body == {"detail": "Image fetch returned HTTP 404"}, "media broken <url> → proxy 502",
            f"{st} {body}")
    h.admin("inbox_library media ok all")
    st, _ = h.rest("GET", f"/api/media/proxy?url={quote(proxy)}")
    h.check(st == 200, "media ok all", str(st))
    bad = h.admin_raw("inbox_library media broken no-such-media")
    h.check(not bad.get("ok") and "unknown media" in bad.get("error", ""), "media broken <unknown id> → ok:false",
            str(bad))

    _drain(ws)
    kid = kitchen.get("id", "")
    res = h.admin(f"inbox_library media add {kid} kind=link")
    ev = ws.wait(_changed("default", kid), 5)["params"]
    st, body = _messages(h, "default", kid, "limit=100&order=oldest")
    h.check(res.get("kind") == "link" and "media.example.invalid" in (body.get("messages") or [{}])[-1].get("content", "")
            and ev["payload"]["changes"][0]["session_ids"] == [kid], "media add <chat>: one more turn + its event",
            f"{res} {ev}")
    res = h.admin("inbox_library media add new profile=bumble kind=file")
    st, body = _messages(h, "bumble", res.get("session_id", ""), "limit=100&order=oldest")
    last = (body.get("messages") or [{}])[-1].get("content", "")
    st2, raw = h.rest("GET", f"/api/fs/download?path={quote(last.split(' to ', 1)[-1])}&profile=bumble",
                      profile="bumble")
    h.check(st == 200 and last.startswith("Saved note") and st2 == 200, "media add new: a new chat with a readable file",
            f"{st} {last} {st2}")

    h.admin("inbox_library unsupported on")
    e1 = h.err(ws.request("inbox.list", {"profile": "default"}))
    e2 = h.err(ws.request("inbox.read", {"profile": "default", "session_id": sid}))
    h.check(e1.get("code") == -32601 and (e1.get("data") or {}).get("reason") == "unknown_method"
            and e2.get("code") == -32601, "unsupported on → -32601 on both verbs", f"{e1} {e2}")
    h.admin("inbox_library unsupported off")
    h.check("items" in ws.call("inbox.list", {"profile": "default"}), "unsupported off → served again")
    bad = h.admin_raw("inbox_library frobnicate")
    h.check(not bad.get("ok") and "inbox_library deliver" in bad.get("error", ""), "unknown verb → usage", str(bad))
    dump = h.admin("state inbox_library default")
    h.check("img_kitchen_v1" in json.dumps(dump), "state dump lists the file ids", str(dump)[:120])
    res = h.admin("reset inbox_library")
    h.check(res == {"reset": ["inbox_library"]} and _inbox(ws, "bumble")["items"] == []
            and len(_inbox(ws, "default")["items"]) == 6, "reset reseeds (bumble empty, default 6)")

    # 6. empty mode --------------------------------------------------------------------------------
    h.admin("empty inbox_library on")
    d = _inbox(ws, "default")
    titles = [r["title"] for r in _sessions(h, "default", ALL_Q)[1].get("sessions", [])]
    st, _ = h.rest("GET", f"/api/fs/read-data-url?path={quote(v1)}&profile=default")
    h.check(d == {"items": [], "unread_count": 0} and "Kitchen layout sketches" not in titles and "Trip planning" in titles
            and st == 404, "empty mode: no items, no Library chats, no files (core chats stay)", f"{d} {titles} {st}")
    h.admin("empty inbox_library off")
    h.check(len(_inbox(ws, "default")["items"]) == 6, "empty off reseeds")

    # 7. RPC contract rules (canonical) ---------------------------------------------------------------
    e = h.err(ws.request("inbox.list", {"profile": "default", "bogus": 1}))
    h.check(e.get("code") == 4001 and e.get("data") == {"reason": "invalid_params", "fields": ["bogus"]},
            "inbox.list unknown key → 4001 invalid_params", str(e))
    for bad_limit in (0, 201, "5", True, 2.5):
        e = h.err(ws.request("inbox.list", {"profile": "default", "limit": bad_limit}))
        h.check(e.get("code") == 4001 and e.get("data") == {"reason": "invalid_params", "field": "limit",
                                                           "detail": "must be an integer 1..200"},
                f"inbox.list limit={bad_limit!r} → invalid_params field limit", str(e))
    h.check(len(ws.call("inbox.list", {"profile": "default", "limit": 200})["items"]) == 6, "limit 200 is allowed")
    e = h.err(ws.request("inbox.read", {"profile": "default"}))
    h.check(e.get("code") == 4001 and (e.get("data") or {}).get("fields") == ["session_id"],
            "inbox.read without session_id → 4001", str(e))
    e = h.err(ws.request("inbox.read", {"profile": "default", "session_id": sid, "extra": 1}))
    h.check(e.get("code") == 4001 and (e.get("data") or {}).get("fields") == ["extra"],
            "inbox.read unknown key → 4001 invalid_params", str(e))
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("inbox_library" in stats["loaded"] and "inbox.list" in stats["rpcs"] and "inbox.read" in stats["rpcs"],
            "stats list the module and its verbs", str(stats)[:200])
