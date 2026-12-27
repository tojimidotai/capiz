"""Test for ``kanban.py``: ``run(h)`` talks only over the wire (REST, the plugin socket, the control socket).

Run it: ``python3 tools/mock-gateway/selftest.py --tag m-kanban --only control,rest,profiles,stage2 --stage2 kanban``.
Covers the seven points of mock-architecture §2.5 — both agents (shared board, per-agent config/projects/home
channels), cross-profile 403s (incl. the reassign body-profile case), mutations with their socket events and a
re-read, faults, every ``kanban`` admin verb plus ``plugin kanban disable|enable``, empty mode, and the RPC point
(Kanban has no RPC: ``kanban.*`` answers -32601) — and the documented 400/404/409/413/422 cases, socket replay in
200-row pages, 1008/1012/403 socket refusals, boards, export/import and the per-agent Market switch.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

B = "/api/plugins/kanban"
COLUMNS = ["triage", "todo", "scheduled", "ready", "running", "blocked", "review", "done"]
RUNNING_MSG = "Cannot set status to 'running' directly; use the dispatcher/claim path"


# ── helpers ───────────────────────────────────────────────────────────────────────────────────

def _url(path: str, profile: str | None) -> str:
    if profile is None:
        return B + path
    return B + path + ("&" if "?" in path else "?") + f"profile={profile}"


def _req(h, method, path, body=None, profile="default", query=True, ticket_profile=None, **kw):
    """Like the app: ``?profile=<agent>`` on every call, a ticket minted for that agent."""
    return h.rest(method, _url(path, profile if query else None), profile=ticket_profile or profile, body=body, **kw)


def _board(h, board=None, profile="default", extra=""):
    q = f"?board={board}" if board else ""
    if extra:
        q += ("&" if q else "?") + extra
    return _req(h, "GET", "/board" + q, profile=profile)


def _cards(b) -> dict:
    return {t["id"]: (c["name"], t) for c in b.get("columns", []) for t in c["tasks"]}


def _latest(h, board=None) -> int:
    return _board(h, board)[1]["latest_event_id"]


def _task(h, tid, profile="default", board=None):
    q = f"?board={board}" if board else ""
    return _req(h, "GET", f"/tasks/{tid}{q}", profile=profile)


def _multipart(parts) -> tuple[bytes, str]:
    boundary = "hskanbanboundary42"
    out = b""
    for name, filename, ctype, data in parts:
        disp = f'form-data; name="{name}"' + (f'; filename="{filename}"' if filename is not None else "")
        out += f"--{boundary}\r\nContent-Disposition: {disp}\r\n".encode()
        if ctype:
            out += f"Content-Type: {ctype}\r\n".encode()
        out += b"\r\n" + (data if isinstance(data, bytes) else data.encode()) + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return out, f"multipart/form-data; boundary={boundary}"


class Feed:
    """Reads one kanban event socket into a list so a test can wait for (task, kind) pairs."""

    def __init__(self, ws):
        self.ws = ws
        self.events: list = []
        self.frames: list = []

    def _one(self, timeout):
        f = self.ws.recv_json(timeout)
        self.frames.append(f)
        self.events.extend(f.get("events", []))
        return f

    def expect(self, after: int, pairs, timeout: float = 3.0):
        deadline = time.monotonic() + timeout
        while True:
            got = [e for e in self.events if e["id"] > after]
            if all(any(e["task_id"] == t and e["kind"] == k for e in got) for t, k in pairs):
                return got
            left = deadline - time.monotonic()
            if left <= 0:
                return None
            try:
                self._one(left)
            except TimeoutError:
                return None

    def quiet(self, seconds: float) -> list:
        """Frames that arrive within *seconds* (an empty list = the socket stayed quiet)."""
        got = []
        deadline = time.monotonic() + seconds
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                return got
            try:
                got.append(self._one(left))
            except TimeoutError:
                return got


def _ev(events, tid, kind):
    return next((e for e in events or [] if e["task_id"] == tid and e["kind"] == kind), None)


def _closed_with(ws, timeout=3.0):
    try:
        while True:
            ws.recv_json(timeout)
    except TimeoutError:
        return "timeout"
    except Exception as exc:      # WsClosed
        return getattr(exc, "code", repr(exc))


# ── entry ─────────────────────────────────────────────────────────────────────────────────────

def run(h):
    h.admin("reset kanban")
    h.admin("clear")
    try:
        _reads(h)
        _scope(h)
        h.admin("reset kanban")
        _writes(h)
        h.admin("reset kanban")
        _admin_scenarios(h)
        h.admin("reset kanban")
        _boards(h)
        h.admin("reset kanban")
        _faults(h)
        _sockets(h)
        h.admin("reset kanban")
        _market_switch(h)
        _empty(h)
        _rpc_and_machinery(h)
    finally:
        h.admin("clear")
        h.admin("plugin kanban enable")
        h.admin("empty kanban off")
        for v in ("dispatch ok", "dispatcher on", "auto-finish 20", "aux ok"):
            h.admin_raw(f"kanban {v}")
        h.admin("reset kanban")


# ── 1. reads, both agents ─────────────────────────────────────────────────────────────────────

def _reads(h):
    st_d, bd = _board(h, profile="default")
    st_b, bb = _board(h, profile="bumble")
    cd, cb = _cards(bd), _cards(bb)
    h.check(st_d == 200 and st_b == 200 and [c["name"] for c in bd["columns"]] == COLUMNS,
            "default and bumble read the board (8 columns in workflow order)", f"{st_d} {st_b}")
    h.check(len(cd) == 12 and set(cd) == set(cb), "the board is shared by both agents (12 cards)",
            f"{len(cd)} {sorted(set(cd) ^ set(cb))}")
    by_col = {}
    for tid, (col, _t) in cd.items():
        by_col[col] = by_col.get(col, 0) + 1
    h.check(by_col == {"triage": 2, "todo": 1, "scheduled": 1, "ready": 2, "running": 2, "blocked": 1, "review": 1,
                       "done": 2}, "fixture cards in every column", str(by_col))
    party = cd.get("t_7a1e0010", (None, {}))[1]
    h.check(party.get("progress") == {"done": 1, "total": 3} and party.get("link_counts") == {"parents": 0,
                                                                                              "children": 3},
            "parent card: progress 1/3 and link counts", str(party.get("progress")))
    dentist = cd.get("t_7a1e0006", (None, {}))[1]
    d0 = (dentist.get("diagnostics") or [{}])[0]
    h.check((dentist.get("warnings") or {}).get("highest_severity") == "critical" and d0.get("kind") == "repeated_crashes"
            and d0["actions"][0] == {"kind": "reassign", "label": d0["actions"][0]["label"], "payload": {},
                                     "suggested": True},
            "critical diagnostic with a suggested action on a card", json.dumps(dentist.get("warnings")))
    notes = cd.get("t_7a1e0009", (None, {}))[1]
    h.check((notes.get("warnings") or {}).get("highest_severity") == "warning" and notes.get("worker_pid") == 4243,
            "warning diagnostic on a stale running card", str(notes.get("warnings")))
    receipts = cd.get("t_7a1e0007", ("", {}))
    h.check(receipts[0] == "running" and receipts[1].get("comment_count") == 2
            and receipts[1].get("current_run_started_at"), "running card: comments and run clock",
            str(receipts[1].get("comment_count")))
    done_ids = [t["id"] for c in bd["columns"] if c["name"] == "done" for t in c["tasks"]]
    h.check(done_ids == ["t_7a1e000b", "t_7a1e0010"], "done column newest first", str(done_ids))
    h.check(isinstance(bd.get("latest_event_id"), int) and bd["latest_event_id"] > 40 and isinstance(bd.get("now"), int)
            and bd.get("tenants") == ["home", "work"] and "archivist" in bd.get("assignees", []),
            "board latest_event_id, now, tenants, assignees", f"{bd.get('latest_event_id')} {bd.get('tenants')}")
    h.check(all(len(t["latest_summary"] or "") <= 200 for _c, t in cd.values()), "card summaries are previews")
    st, ba = _board(h, extra="include_archived=true")
    arch = [c for c in ba.get("columns", []) if c["name"] == "archived"]
    h.check(st == 200 and arch and [t["id"] for t in arch[0]["tasks"]] == ["t_7a1e000c"],
            "include_archived adds the archived column", str(arch)[:120])
    st, bw = _board(h, extra="tenant=work")
    h.check(st == 200 and list(_cards(bw)) == ["t_7a1e0009"], "tenant filter", str(list(_cards(bw))))

    st, wf = _req(h, "GET", "/workflow")
    st_b2, wf_b = _req(h, "GET", "/workflow", profile="bumble")
    h.check(st == 200 and wf == wf_b and [c["key"] for c in wf["columns"]] == COLUMNS
            and [c["key"] for c in wf["columns"] if not c["drag_target"]] == ["scheduled", "running", "review"]
            and wf["manual"]["review"] == ["done", "ready", "todo", "triage"] and wf["archived"] == "archived"
            and wf["manual"]["archived"] == ["ready", "todo", "triage"], "workflow: columns, locks, sorted manual moves",
            json.dumps(wf)[:200])

    st, d = _task(h, "t_7a1e0007")
    kinds = [e["kind"] for e in d.get("events", [])]
    runs = d.get("runs", [])
    h.check(st == 200 and {"created", "claimed", "spawned", "crashed", "heartbeat", "commented"} <= set(kinds)
            and len(runs) == 2 and runs[0]["outcome"] == "crashed" and runs[1]["ended_at"] is None
            and len(d.get("comments", [])) == 2 and list(d["events"][0]) == ["id", "task_id", "kind", "payload",
                                                                              "created_at", "run_id"],
            "drawer: events, runs (crashed + open), comments", f"{st} {kinds} {len(runs)}")
    live_run = runs[1]["id"] if len(runs) == 2 else 0
    crashed_run = runs[0]["id"] if runs else 0
    st, d = _task(h, "t_7a1e0010")
    h.check(st == 200 and d["links"] == {"parents": [], "children": ["t_7a1e0003", "t_7a1e0005", "t_7a1e000b"]}
            and len(d["link_tasks"]) == 3 and {c["status"] for c in d["child_results"]} == {"todo", "ready", "done"}
            and d["task"]["latest_summary"].startswith("Proposed Saturday"), "drawer: links, link_tasks, child_results",
            json.dumps(d.get("links")))
    st, body = _req(h, "GET", "/tasks/t_7a1e0007?run_state_type=status")
    h.check(st == 400 and body == {"detail": "run_state_type and run_state_name must be passed together or omitted"},
            "run_state_type alone -> 400", f"{st} {body}")
    st, d = _req(h, "GET", "/tasks/t_7a1e0007?run_state_type=outcome&run_state_name=crashed")
    h.check(st == 200 and [r["id"] for r in d["runs"]] == [crashed_run], "runs filtered by outcome", str(d.get("runs")))
    st, body = _task(h, "t_nope")
    h.check(st == 404 and body == {"detail": "task t_nope not found"}, "unknown card -> 404", f"{st} {body}")

    st, bl = _req(h, "GET", "/boards")
    slugs = [b["slug"] for b in bl.get("boards", [])]
    site = next((b for b in bl.get("boards", []) if b["slug"] == "family-site"), {})
    h.check(st == 200 and slugs == ["default", "family-site"] and bl["current"] == "default"
            and bl["boards"][0]["is_current"] and bl["boards"][0]["total"] == 12
            and site.get("project_name") == "Family website" and site.get("default_workspace_kind") == "worktree"
            and site.get("total") == 3 and site.get("db_path", "").endswith("kanban/boards/family-site/kanban.db"),
            "boards: default + project board with counts", str(slugs))
    st, bl = _req(h, "GET", "/boards?include_archived=true")
    old = next((b for b in bl.get("boards", []) if b["slug"] == "old-chores"), {})
    h.check(st == 200 and old.get("archived") is True and old.get("counts") == {} and old.get("total") == 0,
            "boards include_archived shows the archived board", str(old)[:150])
    for q, code, detail in (("old-chores", 404, "board 'old-chores' is archived"),
                            ("nope", 404, "board 'nope' does not exist")):
        st, body = _board(h, q)
        h.check(st == code and body == {"detail": detail}, f"board={q} -> {code}", f"{st} {body}")
    st, body = _board(h, "Bad%20Slug")
    h.check(st == 400 and body.get("detail", "").startswith("invalid board slug 'Bad Slug'"), "malformed slug -> 400",
            f"{st} {body}")
    st, bs = _board(h, "family-site")
    h.check(st == 200 and sorted(_cards(bs)) == ["t_5e0f0001", "t_5e0f0002", "t_5e0f0003"]
            and _cards(bs)["t_5e0f0001"][1]["workspace_kind"] == "worktree"
            and bs["latest_event_id"] != bd["latest_event_id"], "project board has its own cards and event ids",
            str(sorted(_cards(bs))))

    st, s = _req(h, "GET", "/stats")
    h.check(st == 200 and s["by_status"].get("running") == 2 and s["by_status"].get("ready") == 2
            and "archived" not in s["by_status"] and s["by_assignee"]["bumble"].get("running") == 1
            and isinstance(s["oldest_ready_age_seconds"], int), "stats", json.dumps(s)[:200])
    st, a = _req(h, "GET", "/assignees")
    names = {x["name"]: x for x in a.get("assignees", [])}
    h.check(st == 200 and names.get("archivist", {}).get("on_disk") is True
            and names.get("bumble", {}).get("counts", {}).get("running") == 1 and "default" in names,
            "assignees: on-disk roster with counts", str(list(names)))
    st, c_d = _req(h, "GET", "/config")
    st2, c_b = _req(h, "GET", "/config", profile="bumble")
    h.check(st == 200 and st2 == 200 and c_d["lane_by_profile"] is True and c_d["default_tenant"] == ""
            and c_b["lane_by_profile"] is False and c_b["default_tenant"] == "home", "config differs per agent",
            f"{c_d} {c_b}")
    st, o_d = _req(h, "GET", "/orchestration")
    st2, o_b = _req(h, "GET", "/orchestration", profile="bumble")
    h.check(st == 200 and o_d["orchestrator_profile"] == "" and o_d["resolved_orchestrator_profile"] == "default"
            and o_d["auto_decompose"] is True and o_b["orchestrator_profile"] == "bumble"
            and o_b["default_assignee"] == "default" and o_b["auto_decompose"] is False
            and o_b["active_profile"] == "bumble", "orchestration differs per agent", f"{o_d} {o_b}")
    st, r = _req(h, "GET", "/profiles")
    roster = [p["name"] for p in r.get("profiles", [])]
    h.check(st == 200 and roster[0] == "default" and {"bumble", "archivist"} <= set(roster)
            and [p["name"] for p in r["profiles"] if p["is_default"]] == ["default"]
            and set(r["profiles"][0]) == {"name", "is_default", "model", "provider", "description", "description_auto",
                                          "skill_count"}, "profiles roster (on disk, default first)", str(roster))
    st, p_d = _req(h, "GET", "/projects")
    st2, p_b = _req(h, "GET", "/projects", profile="bumble")
    st3, p_all = _req(h, "GET", "/projects?all_agents=1")
    h.check(st == 200 and [p["slug"] for p in p_d["projects"]] == ["family-website", "recipe-box"]
            and [p["slug"] for p in p_b["projects"]] == ["house-admin"]
            and {(p["id"], p["profile"]) for p in p_all["projects"]} >= {("prj_site", "default"),
                                                                         ("prj_house", "bumble")}
            and set(p_all["projects"][0]) == {"id", "name", "profile"}, "projects per agent and all_agents",
            f"{p_d} {p_b}")
    st, dg = _req(h, "GET", "/diagnostics")
    st2, dgc = _req(h, "GET", "/diagnostics?severity=critical")
    h.check(st == 200 and dg["count"] == 2 and dg["diagnostics"][0]["task_id"] == "t_7a1e0006"
            and dgc["count"] == 1 and dgc["diagnostics"][0]["task_id"] == "t_7a1e0006",
            "diagnostics: highest severity first, severity filter", json.dumps(dg)[:200])
    st, w = _req(h, "GET", "/workers/active")
    h.check(st == 200 and w["count"] == 2 and {x["task_id"] for x in w["workers"]} == {"t_7a1e0007", "t_7a1e0009"},
            "active workers", str(w)[:200])
    st, r = _req(h, "GET", f"/runs/{live_run}")
    st2, ins = _req(h, "GET", f"/runs/{live_run}/inspect")
    st3, dead = _req(h, "GET", f"/runs/{crashed_run}/inspect")
    h.check(st == 200 and r["run"]["status"] == "running" and st2 == 200 and ins["alive"] is True
            and ins["pid"] == 4242 and dead == {"run_id": crashed_run, "alive": False, "reason": "run already ended"},
            "run and run inspect", f"{r} {ins} {dead}")
    st, body = _req(h, "GET", "/runs/abc")
    h.check(st == 422 and body["detail"][0]["type"] == "int_parsing" and body["detail"][0]["loc"] == ["path", "run_id"],
            "run id must be an int -> 422", f"{st} {body}")
    st, body = _req(h, "GET", "/runs/9999")
    h.check(st == 404 and body == {"detail": "run 9999 not found"}, "unknown run -> 404", f"{st} {body}")
    st, lg = _req(h, "GET", "/tasks/t_7a1e0007/log?tail=60")
    st2, full = _req(h, "GET", "/tasks/t_7a1e0007/log")
    st3, none = _req(h, "GET", "/tasks/t_7a1e0001/log")
    h.check(st == 200 and lg["exists"] and lg["truncated"] and len(lg["content"].encode()) <= 60
            and full["content"].startswith("worker started for t_7a1e0007") and full["truncated"] is False
            and full["size_bytes"] == len(full["content"].encode()) and none["exists"] is False and none["content"] == "",
            "worker log tail / full / missing", f"{lg} {none}")
    st, body = _req(h, "GET", "/tasks/t_7a1e0007/log?tail=0")
    h.check(st == 422 and body["detail"][0]["type"] == "greater_than_equal", "log tail bound -> 422", f"{st} {body}")
    st, hc_d = _req(h, "GET", "/home-channels")
    st2, hc_b = _req(h, "GET", "/home-channels", profile="bumble")
    h.check(st == 200 and [(x["platform"], x["name"]) for x in hc_d["home_channels"]] == [("telegram", "Family chat")]
            and [x["platform"] for x in hc_b["home_channels"]] == ["discord", "telegram"]
            and all(x["subscribed"] is False for x in hc_b["home_channels"]), "home channels per agent",
            f"{hc_d} {hc_b}")
    st, mo_d = _req(h, "GET", "/model-options")
    st2, mo_b = _req(h, "GET", "/model-options", profile="bumble")
    h.check(st == 200 and [p["slug"] for p in mo_d["providers"]] == ["anthropic", "openrouter"]
            and [p["slug"] for p in mo_b["providers"]] == ["custom", "anthropic"], "model options per agent",
            f"{mo_d} {mo_b}")
    st, at = _req(h, "GET", "/tasks/t_7a1e0008/attachments")
    att = (at.get("attachments") or [{}])[0]
    h.check(st == 200 and att.get("filename") == "speaker-manual.txt" and att.get("uploaded_by") == "mock-user"
            and set(att) == {"id", "task_id", "filename", "content_type", "size", "uploaded_by", "stored_path",
                             "created_at"}, "attachments list", str(at)[:200])
    st, hdrs, raw = h.request("GET", _url(f"/attachments/{att.get('id')}", "default"))
    h.check(st == 200 and raw.startswith(b"Pocket speaker") and hdrs.get("content-type", "").startswith("text/plain")
            and 'filename="speaker-manual.txt"' in hdrs.get("content-disposition", "") and len(raw) == att.get("size"),
            "attachment download (bytes, type, disposition)", f"{st} {hdrs}")
    st, body = _req(h, "GET", "/attachments/abc")
    h.check(st == 422 and body["detail"][0]["loc"] == ["path", "attachment_id"], "attachment id must be an int",
            f"{st} {body}")
    home = Path(h.identify()["hermes_home"])
    h.check(not (home / "kanban").exists() and not (home / "kanban.db").exists(),
            "the module writes no files under the mock home", str(home))


# ── 2. profile scope ──────────────────────────────────────────────────────────────────────────

def _scope(h):
    st, body = h.rest("GET", f"{B}/board?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, body = _req(h, "POST", "/tasks/t_7a1e0005/reassign", body={"profile": "archivist"})
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"},
            "reassign to an agent the gateway does not serve -> 403 (body profile)", f"{st} {body}")
    st, body = _req(h, "POST", "/tasks/t_7a1e0005/reassign", body={"profile": "bumble"}, query=False)
    h.check(st == 403, "reassign body profile naming another home -> 403", f"{st} {body}")
    st, body = _req(h, "POST", "/tasks/t_7a1e0005/reassign", body={"profile": "bumble"}, profile="bumble")
    h.check(st == 200 and body == {"ok": True, "task_id": "t_7a1e0005", "assignee": "bumble"},
            "reassign with ?profile=<assignee> and its ticket", f"{st} {body}")
    st, _ = h.rest("GET", f"{B}/board", ticket=None)
    h.check(st == 401, "no ticket -> 401", str(st))
    st, _ = h.rest("GET", f"{B}/board", origin="hermes-studio://app")
    h.check(st == 401, "Origin -> 401", str(st))


# ── 3. card writes, with their socket events and re-reads ─────────────────────────────────────

def _writes(h):
    latest = _latest(h)
    ws = h.plugin_ws(f"{B}/events?since={latest}&profile=default")
    h.check(ws.status == 101 and not ws.protocol, "event socket accepted (header ticket, no subprotocol)",
            f"{ws.status} {ws.protocol}")
    feed = Feed(ws)

    m = _latest(h)
    st, r = _req(h, "POST", "/tasks", body={"title": "Water the plants", "assignee": "Bumble", "priority": 1})
    plants = (r.get("task") or {}).get("id", "")
    h.check(st == 200 and re.fullmatch(r"t_[0-9a-f]{8}", plants) and r["task"]["status"] == "ready"
            and r["task"]["assignee"] == "bumble" and r["task"]["created_by"] == "mock-user" and "warning" not in r
            and r["task"]["latest_summary"] is None, "create card (ready, canonical assignee)", f"{st} {r}")
    got = feed.expect(m, [(plants, "created")])
    ev = _ev(got, plants, "created")
    h.check(ev is not None and ev["payload"]["status"] == "ready" and feed.frames[-1]["cursor"] == got[-1]["id"]
            and list(ev) == ["id", "task_id", "run_id", "kind", "payload", "created_at"],
            "socket frame: created event with cursor", str(feed.frames[-1:])[:300])
    h.check(_cards(_board(h)[1]).get(plants, ("",))[0] == "ready", "re-read shows the new card in Ready")
    st, r = _req(h, "POST", "/tasks", body={"title": "Think about a holiday", "triage": True})
    holiday = r.get("task", {}).get("id")
    h.check(st == 200 and r["task"]["status"] == "triage", "create in Triage", f"{st} {r}")
    m = _latest(h)
    st, r = _req(h, "POST", "/tasks", body={"title": "Charge the speaker", "parents": ["t_7a1e0008"]})
    charge = r.get("task", {}).get("id")
    got = feed.expect(m, [(charge, "dependency_wait")])
    h.check(st == 200 and r["task"]["status"] == "todo" and r["task"]["tenant"] == "home"
            and (_ev(got, charge, "dependency_wait") or {}).get("payload") == {"reason": "parent_not_done",
                                                                               "parent": "t_7a1e0008"},
            "create with an open parent -> todo + dependency_wait (tenant inherited)", f"{st} {r.get('task', {})}")
    for body, code, check in (
            ({}, 422, lambda b: b["detail"][0]["loc"] == ["body", "title"] and b["detail"][0]["type"] == "missing"),
            ({"title": "  "}, 400, lambda b: b == {"detail": "title is required"}),
            ({"title": "x", "priority": "high"}, 422, lambda b: b["detail"][0]["type"] == "int_parsing"),
            ({"title": "x", "parents": ["t_nope"]}, 400, lambda b: b == {"detail": "unknown parent task(s): t_nope"}),
            ({"title": "x", "reasoning_effort": "turbo"}, 400,
             lambda b: b["detail"].startswith("reasoning_effort must be one of none, minimal")),
            ({"title": "x", "provider_override": "anthropic"}, 400,
             lambda b: b == {"detail": "provider_override requires a model_override"}),
            ({"title": "x", "workspace_kind": "cloud"}, 400,
             lambda b: b["detail"].startswith("workspace_kind must be one of ['dir', 'scratch', 'worktree']"))):
        st, b = _req(h, "POST", "/tasks", body=body)
        h.check(st == code and check(b), f"create {json.dumps(body)} -> {code}", f"{st} {b}")
    st1, r1 = _req(h, "POST", "/tasks", body={"title": "Weekly plant check", "idempotency_key": "plants-weekly"})
    st2, r2 = _req(h, "POST", "/tasks", body={"title": "Weekly plant check again", "idempotency_key": "plants-weekly"})
    h.check(st1 == st2 == 200 and r1["task"]["id"] == r2["task"]["id"], "idempotency_key returns the same card")
    h.admin("kanban dispatcher off")
    st, r = _req(h, "POST", "/tasks", body={"title": "Feed the cat", "assignee": "default"})
    h.admin("kanban dispatcher on")
    h.check(st == 200 and r.get("warning", "").startswith("Gateway is running but kanban.dispatch_in_gateway=false"),
            "admin dispatcher off -> create warning", f"{st} {r.get('warning')}")

    m = _latest(h)
    st, r = _req(h, "PATCH", f"/tasks/{plants}", body={"title": "Water the plants (balcony)", "body": "Not the cactus."})
    st2, r2 = _req(h, "PATCH", f"/tasks/{plants}", body={"priority": 3})
    got = feed.expect(m, [(plants, "edited"), (plants, "reprioritized")])
    h.check(st == 200 and r["task"]["title"] == "Water the plants (balcony)" and st2 == 200 and r2["task"]["priority"] == 3
            and _ev(got, plants, "edited")["payload"] is None
            and _ev(got, plants, "reprioritized")["payload"] == {"priority": 3}, "edit and reprioritize -> events",
            f"{st} {st2}")
    for body, code, detail in (({"status": "running"}, 400, RUNNING_MSG),
                               ({"status": "bogus"}, 400, "unknown status: bogus"),
                               ({"title": " "}, 400, "title cannot be empty")):
        st, b = _req(h, "PATCH", f"/tasks/{plants}", body=body)
        h.check(st == code and b == {"detail": detail}, f"PATCH {json.dumps(body)} -> {code}", f"{st} {b}")
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0003", body={"status": "ready"})
    h.check(st == 409 and b == {"detail": "Cannot move to 'ready': blocked by parent(s) not done — 'Fix the bluetooth "
                                          "speaker' (t_7a1e0008, status=blocked)"},
            "move to Ready with an open parent -> 409 naming it", f"{st} {b}")
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0007", body={"assignee": "default"})
    h.check(st == 409 and b["detail"].startswith("cannot reassign t_7a1e0007: currently running (claimed)."),
            "assign a running card -> 409", f"{st} {b}")
    st, b = _req(h, "POST", "/tasks/t_7a1e0007/reassign", body={"profile": "bumble"}, profile="bumble")
    h.check(st == 409 and b == {"detail": "cannot reassign t_7a1e0007: unknown id, or still running (pass "
                                          "reclaim_first=true to release the claim first)"},
            "reassign a running card without reclaim_first -> 409", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "POST", "/tasks/t_7a1e0007/reassign", body={"profile": "default", "reclaim_first": True})
    got = feed.expect(m, [("t_7a1e0007", "reclaimed"), ("t_7a1e0007", "assigned")])
    rec = _ev(got, "t_7a1e0007", "reclaimed") or {}
    st2, d = _task(h, "t_7a1e0007")
    h.check(st == 200 and b["assignee"] == "default" and rec.get("payload", {}).get("prev_lock") == "mock-host:4242"
            and rec["payload"].get("terminated") is True and d["task"]["status"] == "ready"
            and d["task"]["worker_pid"] is None and d["task"]["assignee"] == "default"
            and d["runs"][-1]["status"] == "reclaimed",
            "reassign with reclaim_first: worker stopped, run reclaimed, card reassigned", f"{st} {b} {rec}")
    m = _latest(h)
    st, b = _req(h, "PATCH", f"/tasks/{plants}", body={"status": "done"})
    got = feed.expect(m, [(plants, "completion_blocked_empty_result")])
    h.check(st == 400 and b == {"detail": f"completion blocked: {plants} has no result or summary evidence"} and got,
            "Done without a result -> 400 (+ audit event)", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "PATCH", f"/tasks/{plants}", body={"status": "done", "summary": "Watered all of them."})
    got = feed.expect(m, [(plants, "completed")])
    h.check(st == 200 and b["task"]["status"] == "done" and b["task"]["completed_at"]
            and (_ev(got, plants, "completed") or {}).get("payload") == {"result_len": 0,
                                                                        "summary": "Watered all of them."},
            "Done with a summary -> completed event", f"{st} {b.get('task', {}).get('status')}")
    m = _latest(h)
    st, b = _req(h, "PATCH", "/tasks/t_7a1e000a", body={"status": "todo"})
    got = feed.expect(m, [("t_7a1e000a", "review_reopened")])
    h.check(st == 200 and b["task"]["status"] == "ready" and b["task"]["assignee"] == "default"
            and (_ev(got, "t_7a1e000a", "review_reopened") or {}).get("payload") == {"status": "ready",
                                                                                  "implementer": "default"},
            "leave Review -> reopened to the implementer (todo lands in ready: the 1.0.7 quirk)", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0008", body={"status": "ready"})
    got = feed.expect(m, [("t_7a1e0008", "unblocked")])
    h.check(st == 200 and b["task"]["status"] == "ready" and got
            and _cards(_board(h)[1])["t_7a1e0003"][0] == "todo", "unblock -> ready (its child still waits)",
            f"{st} {b.get('task', {}).get('status')}")
    m = _latest(h)
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0009", body={"status": "todo"})
    got = feed.expect(m, [("t_7a1e0009", "status")])
    ev = _ev(got, "t_7a1e0009", "status") or {}
    st2, d = _task(h, "t_7a1e0009")
    h.check(st == 200 and b["task"]["status"] == "todo" and ev.get("payload") == {"status": "todo",
                                                                                 "requested_status": "todo"}
            and ev.get("run_id") and d["runs"][-1]["outcome"] == "reclaimed" and d["task"]["worker_pid"] is None
            and "diagnostics" not in d["task"], "move out of Running -> run reclaimed, worker stopped",
            f"{st} {ev}")
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0004", body={"status": "ready"})
    h.check(st == 200 and b["task"]["status"] == "ready" and b["task"]["scheduled_until"] is None,
            "Scheduled -> Ready (unblock)", f"{st} {b.get('task', {}).get('status')}")
    m = _latest(h)
    st, b = _req(h, "PATCH", "/tasks/t_7a1e0005", body={"status": "blocked", "block_reason": "Bakery closed"})
    st2, b2 = _req(h, "PATCH", "/tasks/t_7a1e0005", body={"status": "archived"})
    st3, b3 = _req(h, "PATCH", "/tasks/t_7a1e0005", body={"status": "archived"})
    got = feed.expect(m, [("t_7a1e0005", "blocked"), ("t_7a1e0005", "archived")])
    h.check(st == 200 and b["task"]["status"] == "blocked" and st2 == 200 and b2["task"]["status"] == "archived"
            and (_ev(got, "t_7a1e0005", "blocked") or {}).get("payload", {}).get("reason") == "Bakery closed"
            and st3 == 409 and b3 == {"detail": "status transition to 'archived' not valid from current state"},
            "block, archive, archive again -> 409", f"{st} {st2} {st3} {b3}")
    m = _latest(h)
    st, b = _req(h, "DELETE", f"/tasks/{holiday}")
    st2, b2 = _task(h, holiday)
    quiet = [e for f in feed.quiet(0.5) for e in f.get("events", []) if e["task_id"] == holiday]
    st3, b3 = _req(h, "DELETE", f"/tasks/{holiday}")
    h.check(st == 200 and b == {"deleted": True, "task_id": holiday} and st2 == 404 and not quiet
            and st3 == 404 and b3 == {"detail": f"task {holiday} not found"},
            "delete: gone, no event, second delete 404", f"{st} {b} {quiet}")

    for body in ({"body": ""}, {"body": "   "}):
        st, b = _req(h, "POST", f"/tasks/{plants}/comments", body=body)
        h.check(st == 400 and b == {"detail": "body is required"}, f"comment {body!r} -> 400", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "POST", f"/tasks/{plants}/comments", body={"body": "Use rainwater from the barrel."})
    st2, _ = _req(h, "POST", f"/tasks/{plants}/comments", body={"body": "And mist the ferns.", "author": "Sam"})
    got = feed.expect(m, [(plants, "commented")])
    st3, d = _task(h, plants)
    h.check(st == 200 and b == {"ok": True} and (_ev(got, plants, "commented") or {}).get("payload")
            == {"author": "mock-user", "len": 30} and [c["author"] for c in d["comments"]] == ["mock-user", "Sam"],
            "comments: event and authors", f"{st} {d.get('comments')}")

    st, b = _req(h, "POST", "/links", body={"parent_id": plants, "child_id": plants})
    h.check(st == 400 and b == {"detail": "a task cannot depend on itself"}, "link to itself -> 400", f"{st} {b}")
    st, b = _req(h, "POST", "/links", body={"parent_id": plants, "child_id": "t_nope"})
    h.check(st == 400 and b == {"detail": "unknown task(s): t_nope"}, "link unknown -> 400", f"{st} {b}")
    st, b = _req(h, "POST", "/links", body={"parent_id": "t_7a1e000b", "child_id": "t_7a1e0010"})
    h.check(st == 400 and b == {"detail": "linking t_7a1e000b -> t_7a1e0010 would create a cycle"}, "link cycle -> 400",
            f"{st} {b}")
    st, r = _req(h, "POST", "/tasks", body={"title": "Buy lanterns", "assignee": "bumble"})
    lanterns = r["task"]["id"]
    m = _latest(h)
    st, b = _req(h, "POST", "/links", body={"parent_id": "t_7a1e0008", "child_id": lanterns})
    got = feed.expect(m, [(lanterns, "dependency_wait"), (lanterns, "linked")])
    h.check(st == 200 and b == {"ok": True, "gated": True} and _task(h, lanterns)[1]["task"]["status"] == "todo"
            and (_ev(got, lanterns, "dependency_wait") or {}).get("payload", {}).get("demoted") is True,
            "link gates a ready child back to todo", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "DELETE", f"/links?parent_id=t_7a1e0008&child_id={lanterns}")
    got = feed.expect(m, [(lanterns, "unlinked"), (lanterns, "promoted")])
    h.check(st == 200 and b == {"ok": True} and got and _task(h, lanterns)[1]["task"]["status"] == "ready",
            "unlink -> unlinked + promoted back to ready", f"{st} {b}")
    st, b = _req(h, "DELETE", f"/links?parent_id=t_7a1e0008")
    h.check(st == 422 and b["detail"][0]["loc"] == ["query", "child_id"], "unlink without child_id -> 422", f"{st} {b}")

    data, ctype = _multipart([("file", "notes.txt", "text/plain", b"hello plants\n"), ("uploaded_by", None, None, "Sam")])
    m = _latest(h)
    st, b = _req(h, "POST", f"/tasks/{plants}/attachments", data=data, content_type=ctype)
    att = b.get("attachment") or {}
    got = feed.expect(m, [(plants, "attached")])
    st2, b2 = _req(h, "POST", f"/tasks/{plants}/attachments", data=data, content_type=ctype)
    h.check(st == 200 and att.get("filename") == "notes.txt" and att.get("size") == 13 and att.get("uploaded_by") == "Sam"
            and (_ev(got, plants, "attached") or {}).get("payload") == {"filename": "notes.txt", "size": 13, "by": "Sam"}
            and st2 == 200 and b2["attachment"]["filename"] == "notes (1).txt", "upload + collision-free name",
            f"{st} {b} {b2}")
    data_bad, ctype_bad = _multipart([("file", "../..", "text/plain", b"x")])
    st, b = _req(h, "POST", f"/tasks/{plants}/attachments", data=data_bad, content_type=ctype_bad)
    h.check(st == 400 and b == {"detail": "invalid attachment filename"}, "upload with no usable name -> 400",
            f"{st} {b}")
    data_none, ctype_none = _multipart([("uploaded_by", None, None, "Sam")])
    st, b = _req(h, "POST", f"/tasks/{plants}/attachments", data=data_none, content_type=ctype_none)
    h.check(st == 422 and b["detail"][0]["loc"] == ["body", "file"], "upload without a file -> 422", f"{st} {b}")
    big, ctype_big = _multipart([("file", "big.bin", "application/octet-stream", b"\0" * (25 * 1024 * 1024 + 1))])
    st, b = _req(h, "POST", f"/tasks/{plants}/attachments", data=big, content_type=ctype_big)
    h.check(st == 413 and b == {"detail": "attachment exceeds 25 MB limit"}, "upload over 25 MB -> 413", f"{st} {b}")
    m = _latest(h)
    st, b = _req(h, "DELETE", f"/attachments/{att.get('id')}")
    got = feed.expect(m, [(plants, "attachment_removed")])
    st2, b2 = _req(h, "GET", f"/attachments/{att.get('id')}")
    h.check(st == 200 and b == {"ok": True, "id": att.get("id")} and got and st2 == 404
            and b2 == {"detail": "attachment not found"}, "delete attachment", f"{st} {b} {st2}")

    st, b = _req(h, "POST", "/tasks/t_7a1e0001/reclaim", body={})
    h.check(st == 409 and b == {"detail": "cannot reclaim t_7a1e0001: not in a claimable state (not running, or unknown "
                                          "id)"}, "reclaim a card that is not running -> 409", f"{st} {b}")
    h.admin("kanban move t_7a1e0006 running")
    rid = _task(h, "t_7a1e0006")[1]["task"]["current_run_id"]
    m = _latest(h)
    st, b = _req(h, "POST", f"/runs/{rid}/terminate", body={"reason": "testing"})
    got = feed.expect(m, [("t_7a1e0006", "reclaimed")])
    st2, b2 = _req(h, "POST", f"/runs/{rid}/terminate", body={})
    st3, _ = _req(h, "POST", "/runs/9999/terminate", body={})
    h.check(st == 200 and b == {"ok": True, "run_id": rid, "task_id": "t_7a1e0006"}
            and (_ev(got, "t_7a1e0006", "reclaimed") or {}).get("payload", {}).get("reason") == "testing"
            and st2 == 409 and b2 == {"detail": f"run {rid} already ended"} and st3 == 404,
            "terminate a run; again -> 409; unknown -> 404", f"{st} {b} {st2} {b2}")

    m = _latest(h)
    st, b = _req(h, "POST", "/tasks/t_7a1e0001/specify", body={"author": "Sam"})
    got = feed.expect(m, [("t_7a1e0001", "specified")])
    st2, b2 = _req(h, "POST", "/tasks/t_7a1e0001/specify", body={})
    h.check(st == 200 and b["ok"] is True and b["new_title"].endswith("first steps agreed") and got
            and _task(h, "t_7a1e0001")[1]["task"]["status"] == "ready" and b2["ok"] is False
            and "not triage" in b2["reason"], "specify a triage card; again -> ok:false inline", f"{b} {b2}")
    h.admin("kanban aux fail")
    st, b = _req(h, "POST", "/tasks/t_7a1e0002/specify", body={})
    st2, b2 = _req(h, "POST", "/estimate", body={"title": "Paint the fence"})
    h.admin("kanban aux ok")
    h.check(st == 200 and b == {"ok": False, "task_id": "t_7a1e0002", "reason": "auxiliary model unavailable",
                                "new_title": None} and b2.get("ok") is False and b2.get("reason"),
            "admin aux fail -> specify/estimate ok:false", f"{b} {b2}")
    st, b = _req(h, "POST", "/tasks/t_7a1e0002/decompose", body={})
    h.check(st == 200 and b["ok"] and b["fanout"] and len(b["child_ids"]) == 2
            and _task(h, "t_7a1e0002")[1]["links"]["parents"] == sorted(b["child_ids"]),
            "decompose fans a triage card out into children it waits on", str(b))
    st, b = _req(h, "POST", f"/tasks/{plants}/estimate")
    st2, b2 = _req(h, "POST", "/estimate", body={"title": ""})
    h.check(st == 200 and b["ok"] and isinstance(b["est_tokens"], int) and b["complexity"] in ("S", "M", "L")
            and b2 == {"ok": False, "reason": "a title is required to estimate"}, "estimate card / text", f"{b} {b2}")

    st, b = _req(h, "POST", f"/tasks/{plants}/home-subscribe/telegram")
    st2, hc_d = _req(h, "GET", f"/home-channels?task_id={plants}")
    st3, hc_b = _req(h, "GET", f"/home-channels?task_id={plants}", profile="bumble")
    h.check(st == 200 and b["home_channel"]["name"] == "Family chat"
            and hc_d["home_channels"][0]["subscribed"] is True
            and all(x["subscribed"] is False for x in hc_b["home_channels"]),
            "home-channel subscription is per agent's channel", f"{b} {hc_b}")
    st, b = _req(h, "POST", f"/tasks/{plants}/home-subscribe/slack")
    h.check(st == 404 and b["detail"].startswith("No home channel configured for platform 'slack'."),
            "subscribe without a home channel -> 404", f"{st} {b}")
    st, b = _req(h, "DELETE", f"/tasks/{plants}/home-subscribe/telegram")
    h.check(st == 200 and _req(h, "GET", f"/home-channels?task_id={plants}")[1]["home_channels"][0]["subscribed"] is False,
            "unsubscribe", f"{st} {b}")

    st, b = _req(h, "POST", "/tasks/bulk", body={"ids": []})
    h.check(st == 400 and b == {"detail": "ids is required"}, "bulk without ids -> 400", f"{st} {b}")
    st, b = _req(h, "POST", "/tasks/bulk", body={"ids": [plants, "t_nope"], "priority": 5})
    h.check(st == 200 and b == {"results": [{"id": plants, "ok": True}, {"id": "t_nope", "ok": False,
                                                                         "error": "not found"}]},
            "bulk priority: per-id results", f"{st} {b}")
    st, b = _req(h, "POST", "/tasks/bulk", body={"ids": [lanterns], "status": "running"})
    h.check(st == 200 and b == {"results": [{"id": lanterns, "ok": False, "error": RUNNING_MSG}]},
            "bulk rejected status inline", f"{st} {b}")
    st, b = _req(h, "POST", "/tasks/bulk", body={"status": "done"})
    h.check(st == 422 and b["detail"][0]["loc"] == ["body", "ids"], "bulk missing ids -> 422", f"{st} {b}")

    st, b = _req(h, "PUT", "/orchestration", body={"default_assignee": "nobody"})
    h.check(st == 400 and b == {"detail": "profile 'nobody' does not exist"}, "orchestration unknown agent -> 400",
            f"{st} {b}")
    st, b = _req(h, "PUT", "/orchestration", body={"auto_decompose": False, "default_assignee": "bumble"})
    st2, ob = _req(h, "GET", "/orchestration", profile="bumble")
    h.check(st == 200 and b["auto_decompose"] is False and b["resolved_default_assignee"] == "bumble"
            and ob["default_assignee"] == "default" and ob["orchestrator_profile"] == "bumble",
            "orchestration saved for one agent only", f"{b} {ob}")
    st, b = _req(h, "PATCH", "/profiles/Bumble", body={"description": "Runs the house."})
    roster = {p["name"]: p for p in _req(h, "GET", "/profiles")[1]["profiles"]}
    st2, b2 = _req(h, "PATCH", "/profiles/nobody", body={"description": "x"})
    h.check(st == 200 and b == {"ok": True, "profile": "bumble", "description": "Runs the house."}
            and roster["bumble"]["description"] == "Runs the house." and roster["bumble"]["description_auto"] is False
            and st2 == 404 and b2 == {"detail": "profile 'nobody' not found"}, "profile description set / unknown 404",
            f"{b} {b2}")
    st, b = _req(h, "POST", "/profiles/archivist/describe-auto", body={"overwrite": False})
    st2, b2 = _req(h, "POST", "/profiles/bumble/describe-auto", body={"overwrite": False})
    st3, b3 = _req(h, "POST", "/profiles/bumble/describe-auto", body={"overwrite": True})
    roster = {p["name"]: p for p in _req(h, "GET", "/profiles")[1]["profiles"]}
    h.check(b.get("ok") is True and b2.get("ok") is False and b3.get("ok") is True
            and roster["bumble"]["description_auto"] is True, "describe-auto keeps a hand-written one unless overwrite",
            f"{b} {b2} {b3}")

    before = _cards(_board(h)[1])
    st, dry = _req(h, "POST", "/dispatch?dry_run=true", body={})
    after = _cards(_board(h)[1])
    h.check(st == 200 and dry["spawned"] and all(after[s[0]][0] == "ready" for s in dry["spawned"])
            and set(dry) >= {"reclaimed", "promoted", "spawned", "skipped_unassigned", "skipped_locked",
                             "memory_pressure"} and before.keys() == after.keys(),
            "dispatch dry run lists would-be spawns and changes nothing", str(dry)[:200])
    h.admin("kanban auto-finish 0.5")
    m = _latest(h)
    st, res = _req(h, "POST", "/dispatch?max=1", body={})
    first = res["spawned"][0][0] if res.get("spawned") else ""
    got = feed.expect(m, [(first, "claimed"), (first, "spawned")])
    done = feed.expect(m, [(first, "completed")], timeout=4.0)
    h.check(st == 200 and len(res["spawned"]) == 1 and res["spawned"][0][1] and got and done,
            "dispatch claims one ready card; admin auto-finish completes it", f"{res} {bool(got)} {bool(done)}")
    h.admin("kanban auto-finish 20")
    ws.close()


# ── 5. admin scenarios ────────────────────────────────────────────────────────────────────────

def _admin_scenarios(h):
    ws = h.plugin_ws(f"{B}/events?since={_latest(h)}&profile=default")
    feed = Feed(ws)

    def status(tid):
        return _task(h, tid)[1]["task"]["status"]

    m = _latest(h)
    res = h.admin("kanban move t_7a1e0005 running")
    got = feed.expect(m, [("t_7a1e0005", "claimed"), ("t_7a1e0005", "spawned")])
    h.check(res.get("status") == "running" and got and status("t_7a1e0005") == "running",
            "admin move <task> running -> claimed + spawned", str(res))
    m = _latest(h)
    h.admin("kanban worker t_7a1e0005 heartbeat")
    got = feed.expect(m, [("t_7a1e0005", "heartbeat")])
    h.check(bool(got) and _task(h, "t_7a1e0005")[1]["task"]["last_heartbeat_at"], "admin worker heartbeat")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0005 completed")
    got = feed.expect(m, [("t_7a1e0005", "completed")])
    h.check(bool(got) and status("t_7a1e0005") == "done", "admin worker completed -> done")
    h.admin("kanban move t_7a1e0001 running")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0001 blocked")
    got = feed.expect(m, [("t_7a1e0001", "blocked")])
    h.check(bool(got) and status("t_7a1e0001") == "blocked"
            and _ev(got, "t_7a1e0001", "blocked")["payload"]["kind"] == "needs_input", "admin worker blocked")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0007 crashed")
    got = feed.expect(m, [("t_7a1e0007", "crashed"), ("t_7a1e0007", "gave_up")])
    h.check(bool(got) and status("t_7a1e0007") == "blocked"
            and _ev(got, "t_7a1e0007", "crashed")["payload"]["exit_code"] == 1,
            "admin worker crashed (second failure trips the breaker -> gave_up, blocked)")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0009 timed_out")
    got = feed.expect(m, [("t_7a1e0009", "timed_out")])
    h.check(bool(got) and status("t_7a1e0009") == "ready", "admin worker timed_out -> back to ready")
    h.admin("kanban move t_7a1e0006 running")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0006 gave_up")
    got = feed.expect(m, [("t_7a1e0006", "gave_up")])
    card = _cards(_board(h)[1]).get("t_7a1e0006", ("", {}))
    h.check(bool(got) and card[0] == "blocked" and (card[1].get("warnings") or {}).get("highest_severity") == "error",
            "admin worker gave_up -> blocked with an error diagnostic", str(card[1].get("warnings")))
    h.admin("kanban move t_7a1e0004 running")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0004 block_loop_detected")
    got = feed.expect(m, [("t_7a1e0004", "block_loop_detected")])
    h.check(bool(got) and status("t_7a1e0004") == "triage", "admin worker block_loop_detected -> triage")
    h.admin("kanban move t_7a1e0002 running")
    m = _latest(h)
    h.admin("kanban worker t_7a1e0002 stale")
    got = feed.expect(m, [("t_7a1e0002", "stale")])
    h.check(bool(got) and status("t_7a1e0002") == "ready", "admin worker stale -> reclaimed to ready")
    bad = h.admin_raw("kanban worker t_7a1e0010 heartbeat")
    h.check(not bad.get("ok") and "is not running" in bad.get("error", ""), "worker on a card that is not running",
            str(bad))
    bad = h.admin_raw("kanban move t_7a1e0003 ready")
    h.check(not bad.get("ok") and "refused" in bad.get("error", ""), "admin move refused by an open parent", str(bad))
    bad = h.admin_raw("kanban frobnicate")
    h.check(not bad.get("ok") and "kanban move" in bad.get("error", ""), "unknown kanban verb -> ok:false", str(bad))
    m = _latest(h)
    res = h.admin("kanban move t_7a1e0009 blocked")
    got = feed.expect(m, [("t_7a1e0009", "blocked")])
    h.check(res.get("status") == "blocked" and bool(got), "admin move <task> blocked", str(res))

    h.admin("kanban dispatch fail")
    st, hdrs, raw = h.request("POST", _url("/dispatch", "default"), body={})
    st2, _ = _req(h, "POST", "/dispatch?dry_run=true", body={})
    h.check(st == 500 and raw == b"Internal Server Error" and hdrs.get("content-type", "").startswith("text/plain")
            and st2 == 200, "admin dispatch fail -> one 500 (text), then fine", f"{st} {raw!r} {st2}")
    h.admin("kanban dispatch fail times=2")
    codes = [_req(h, "POST", "/dispatch?dry_run=true", body={})[0] for _ in range(3)]
    h.check(codes == [500, 500, 200], "admin dispatch fail times=2", str(codes))
    h.admin("kanban dispatch fail times=*")
    h.admin("kanban dispatch ok")
    st, _ = _req(h, "POST", "/dispatch?dry_run=true", body={})
    h.check(st == 200, "admin dispatch ok clears it", str(st))

    h.admin("kanban auto-finish off")
    st, r = _req(h, "POST", "/tasks", body={"title": "Sweep the patio", "assignee": "default", "priority": 9})
    sweep = r["task"]["id"]
    res = h.admin("kanban tick")
    h.check(res.get("board") == "default" and any(s[0] == sweep for s in res["result"]["spawned"])
            and status(sweep) == "running", "admin tick claims ready cards with an agent", str(res)[:200])
    h.admin("kanban auto-finish 20")

    total0 = len(_cards(_board(h)[1]))
    res = h.admin("kanban many 30")
    h.check(res.get("total") == total0 + 30 and len(_cards(_board(h)[1])) == total0 + 30, "admin many <n>",
            f"{res} {total0}")

    site = h.plugin_ws(f"{B}/events?board=family-site&since={_latest(h, 'family-site')}&profile=default")
    res = h.admin("kanban board-archived family-site")
    code = _closed_with(site)
    st, b = _board(h, "family-site")
    again = h.plugin_ws(f"{B}/events?board=family-site&profile=default")
    code2 = _closed_with(again) if again.status == 101 else again.status
    h.check(res.get("sockets_closed") == 1 and code == 1008 and st == 404
            and b == {"detail": "board 'family-site' is archived"} and code2 == 1008,
            "admin board-archived: open socket closes 1008, REST 404, new socket 1008", f"{res} {code} {st} {code2}")

    h.admin("plugin kanban disable")
    code = _closed_with(ws)
    st, b = _board(h)
    refused = h.plugin_ws(f"{B}/events?profile=default")
    h.admin("plugin kanban enable")
    st2, _ = _board(h)
    h.check(code == 1008 and st == 404 and b == {"detail": "Plugin not found"} and refused.status == 403 and st2 == 200,
            "plugin kanban disable: socket 1008, REST 404, handshake 403; enable restores", f"{code} {st} {b}")


# ── boards ────────────────────────────────────────────────────────────────────────────────────

def _boards(h):
    st, b = _req(h, "POST", "/boards", body={"slug": "garden", "name": "Garden", "color": "#22aa22"})
    bd = b.get("board", {})
    h.check(st == 200 and bd.get("slug") == "garden" and bd.get("name") == "Garden" and b["current"] == "default"
            and bd.get("default_workspace_kind") == "scratch" and bd.get("db_path", "").endswith(
                "kanban/boards/garden/kanban.db") and bd.get("archived") is False, "create board", f"{st} {b}")
    st, b = _req(h, "POST", "/boards", body={"slug": "garden", "description": "Veg beds"})
    h.check(st == 200 and b["board"]["name"] == "Garden" and b["board"]["description"] == "Veg beds",
            "create board again is idempotent (writes the given fields)", f"{st} {b}")
    for body, detail in (({"slug": "Bad Slug"}, None), ({"slug": ""}, "board slug is required"),
                         ({"slug": "x", "default_workdir": "relative/dir"}, "Project directory must be an absolute path."),
                         ({"slug": "x", "default_workdir": "/nonexistent/hs-mock-dir"},
                          "Project directory must be an existing directory."),
                         ({"slug": "x", "project_id": "prj_nope"}, "project 'prj_nope' does not exist")):
        st, b = _req(h, "POST", "/boards", body=body)
        ok = b.get("detail", "").startswith("invalid board slug") if detail is None else b == {"detail": detail}
        h.check(st == 400 and ok, f"create board {json.dumps(body)} -> 400", f"{st} {b}")
    st, b = _req(h, "POST", "/boards", body={"slug": "recipes", "project_id": "recipe-box"})
    st2, b2 = _req(h, "POST", "/boards", body={"slug": "recipes2", "project_id": "recipe-box"}, profile="bumble")
    h.check(st == 200 and b["board"]["project_id"] == "prj_recipes" and b["board"]["project_name"] == "Recipe box"
            and b["board"]["default_workdir"] == "/Users/mock-user/Projects/recipe-box"
            and b["board"]["default_workspace_kind"] == "worktree" and st2 == 400,
            "board scoped to the agent's project (another agent's is unknown)", f"{b} {st2} {b2}")
    st, r = _req(h, "POST", "/tasks?board=recipes", body={"title": "Write up grandma's soup"})
    h.check(st == 200 and r["task"]["workspace_kind"] == "worktree" and r["task"]["project_id"] == "prj_recipes"
            and r["task"]["workspace_path"].startswith("/Users/mock-user/Projects/recipe-box/.worktrees/"),
            "a card on a project board inherits the project worktree", str(r.get("task", {}))[:200])
    st, b = _req(h, "PATCH", "/boards/garden", body={"name": "Vegetable garden", "description": ""})
    st2, b2 = _req(h, "PATCH", "/boards/nope", body={"name": "x"})
    h.check(st == 200 and b["board"]["name"] == "Vegetable garden" and b["board"]["description"] == ""
            and st2 == 404 and b2 == {"detail": "board 'nope' does not exist"}, "rename board / unknown 404",
            f"{b} {b2}")
    st, b = _req(h, "POST", "/boards/garden/switch")
    st2, bg = _board(h)
    st3, r = _req(h, "POST", "/tasks", body={"title": "Plant the garlic"})
    st4, bl = _req(h, "GET", "/boards")
    h.check(st == 200 and b == {"current": "garden"} and sum(len(c["tasks"]) for c in bg["columns"]) == 0
            and r["task"]["id"] in _cards(_board(h, "garden")[1]) and bl["current"] == "garden"
            and [x["slug"] for x in bl["boards"] if x["is_current"]] == ["garden"],
            "switch: the current board answers when ?board= is omitted", f"{b} {bl.get('current')}")
    _req(h, "POST", "/boards/default/switch")
    st, b = _req(h, "POST", "/boards/nope/switch")
    h.check(st == 404, "switch to an unknown board -> 404", f"{st} {b}")
    st, b = _req(h, "DELETE", "/boards/default")
    st2, b2 = _req(h, "DELETE", "/boards/nope")
    h.check(st == 400 and b == {"detail": "the 'default' board cannot be removed"} and st2 == 400
            and b2 == {"detail": "board 'nope' does not exist"}, "delete default / unknown -> 400", f"{b} {b2}")
    st, b = _req(h, "DELETE", "/boards/garden")
    st2, b2 = _board(h, "garden")
    arch = {x["slug"]: x for x in _req(h, "GET", "/boards?include_archived=true")[1]["boards"]}
    h.check(st == 200 and b["result"]["action"] == "archived" and "/_archived/garden-" in b["result"]["new_path"]
            and st2 == 404 and b2 == {"detail": "board 'garden' is archived"} and arch["garden"]["archived"] is True,
            "archive board -> tombstone", f"{b} {st2}")
    st, b = _req(h, "POST", "/boards", body={"slug": "garden"})
    h.check(st == 200 and b["board"]["archived"] is False and b["board"]["name"] == "Vegetable garden"
            and sum(len(c["tasks"]) for c in _board(h, "garden")[1]["columns"]) == 0,
            "create an archived slug again -> a fresh empty board", f"{b}")
    st, b = _req(h, "DELETE", "/boards/garden?delete=true")
    arch = [x["slug"] for x in _req(h, "GET", "/boards?include_archived=true")[1]["boards"]]
    h.check(st == 200 and b["result"] == {"slug": "garden", "action": "deleted", "new_path": ""} and "garden" not in arch,
            "hard-delete board", f"{b} {arch}")
    _req(h, "POST", "/boards/recipes/switch")
    st, b = _req(h, "DELETE", "/boards/recipes")
    h.check(st == 200 and b["current"] == "default", "removing the current board falls back to default", str(b))
    st, ex = _req(h, "POST", "/boards/family-site/export", body={})
    st2, im = _req(h, "POST", "/boards/import", body={"archive": ex.get("archive", "")})
    st3, b3 = _req(h, "POST", "/boards/import", body={"archive": "/nope.tar.gz"})
    st4, b4 = _req(h, "POST", "/boards/import", body={"archive": ""})
    st5, _ = _req(h, "POST", "/boards/nope/export", body={})
    h.check(st == 200 and "board-exports/family-site-" in ex["archive"] and ex["counts"]["tasks"] == 3
            and st2 == 200 and im["board"] == "family-site-2" and im["renamed"] is True and im["counts"]["tasks"] == 3
            and len(_cards(_board(h, "family-site-2")[1])) == 3 and st3 == 404
            and b3 == {"detail": "archive not found: /nope.tar.gz"} and st4 == 400
            and b4 == {"detail": "archive path is required"} and st5 == 404,
            "export / import (renamed) / unknown archive / unknown board", f"{ex} {im.get('board')} {b3}")
    home = Path(h.identify()["hermes_home"])
    h.check(not (home / "kanban").exists(), "board writes create no files under the mock home")


# ── 4. faults ─────────────────────────────────────────────────────────────────────────────────

def _faults(h):
    h.admin(f"fail rest GET {B}/board 500 times=1 detail=boom")
    st, b = _board(h)
    st2, _ = _board(h)
    h.check(st == 500 and b == {"detail": "boom"} and st2 == 200, "fail rest on the board read (once)", f"{st} {b}")
    h.admin(f"fail rest POST {B}/tasks 409 times=1 detail=busy")
    st, b = _req(h, "POST", "/tasks", body={"title": "x"})
    h.check(st == 409 and b == {"detail": "busy"}, "fail rest on create", f"{st} {b}")
    h.admin(f"delay rest {B}/workflow 0.4")
    t0 = time.monotonic()
    _req(h, "GET", "/workflow")
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on a kanban route", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")


# ── the event socket ──────────────────────────────────────────────────────────────────────────

def _sockets(h):
    tail = h.plugin_ws(f"{B}/events?profile=default")
    tf = Feed(tail)
    h.check(tail.status == 101 and tf.quiet(0.6) == [], "no since: starts at the tail, quiet while nothing happens")
    m = _latest(h)
    tail.send({"hello": 1})
    h.check(tf.quiet(0.3) == [], "client messages are ignored")
    st, r = _req(h, "POST", "/tasks", body={"title": "Socket probe"})
    probe = r["task"]["id"]
    got = tf.expect(m, [(probe, "created")])
    h.check(bool(got) and got[0]["id"] == m + 1 and tf.frames[-1]["cursor"] == got[-1]["id"],
            "tail socket delivers the next event", str(tf.frames[-1:])[:200])
    bad = h.plugin_ws(f"{B}/events?since=abc&profile=default")
    h.check(Feed(bad).quiet(0.4) == [], "since=garbage -> tail (no replay)")
    bad.close()
    bumble = h.plugin_ws(f"{B}/events?profile=bumble", profile="bumble")
    bf = Feed(bumble)
    m = _latest(h)
    st, r = _req(h, "POST", "/tasks", body={"title": "Shared board probe"})
    got = bf.expect(m, [(r["task"]["id"], "created")])
    h.check(bumble.status == 101 and bool(got), "a bumble socket sees a card the default agent made (shared store)")
    bumble.close()
    odd = h.plugin_ws(f"{B}/events?board=Bad%20Slug&profile=default")
    of = Feed(odd)
    m = _latest(h)
    st, r = _req(h, "POST", "/tasks", body={"title": "Malformed slug probe"})
    h.check(odd.status == 101 and bool(of.expect(m, [(r["task"]["id"], "created")])),
            "a malformed board slug streams the current board (as Hermes)")
    odd.close()
    for q in ("board=nope", "board=old-chores"):
        s = h.plugin_ws(f"{B}/events?{q}&profile=default")
        h.check(s.status == 101 and _closed_with(s) == 1008, f"socket {q} -> 1008 after accept", str(s.status))
    for name, kw in (("Origin", {"origin": "hermes-studio://app"}), ("no ticket", {"ticket": None})):
        s = h.plugin_ws(f"{B}/events?profile=default", **kw)
        h.check(s.status == 403, f"socket with {name} -> 403 handshake", str(s.status))
    s = h.plugin_ws(f"{B}/events?profile=bumble", profile="default")
    h.check(s.status == 403, "socket ?profile= naming another home -> 403", str(s.status))

    h.admin("kanban many 250")
    latest = _latest(h)
    rp = h.plugin_ws(f"{B}/events?since=0&profile=default")
    rf = Feed(rp)
    deadline = time.monotonic() + 8
    while (not rf.frames or rf.frames[-1]["cursor"] < latest) and time.monotonic() < deadline:
        try:
            rf._one(2)
        except TimeoutError:
            break
    sizes = [len(f["events"]) for f in rf.frames]
    ids = [e["id"] for e in rf.events]
    h.check(len(sizes) >= 3 and sizes[0] == 200 and max(sizes) <= 200 and ids == sorted(ids) and ids[0] == 1
            and ids[-1] == latest and rf.frames[0]["cursor"] == ids[199] and all(f["events"] for f in rf.frames),
            "since=0 replays history in 200-row pages", f"{sizes} {latest}")
    h.check(all(list(e) == ["id", "task_id", "run_id", "kind", "payload", "created_at"] for e in rf.events),
            "replayed rows have the socket's column order")
    rp.close()
    m = _latest(h)
    st, r = _req(h, "POST", "/tasks", body={"title": "Delete me"})
    gone = r["task"]["id"]
    _req(h, "DELETE", f"/tasks/{gone}")
    rp2 = h.plugin_ws(f"{B}/events?since={m}&profile=default")
    later = [e for f in Feed(rp2).quiet(0.5) for e in f["events"]]
    h.check(not any(e["task_id"] == gone for e in later), "a deleted card's events are gone from the replay",
            str(later)[:200])
    rp2.close()
    h.admin("reset kanban")
    h.check(_closed_with(tail) == 1012, "reset closes open sockets with 1012 (mock: the store was replaced)")


# ── per-agent Market switch ───────────────────────────────────────────────────────────────────

def _market_switch(h):
    loaded = h.admin("stats")["stage2"]["loaded"]
    if "market" not in loaded:
        st, _ = _board(h, profile="bumble")
        h.check(st == 200, "without the market module kanban counts as on for every agent", str(st))
        return
    ws = h.ws()
    try:
        r = ws.call("plugins.manage", {"action": "toggle", "key": "kanban", "enable": False, "profile": "bumble"})
        st_b, b = _board(h, profile="bumble")
        st_d, _ = _board(h, profile="default")
        s = h.plugin_ws(f"{B}/events?profile=bumble", profile="bumble")
        code = _closed_with(s) if s.status == 101 else s.status
        sd = h.plugin_ws(f"{B}/events", profile="default")
        h.check(r.get("ok") is True and st_b == 404 and b == {"detail": "Plugin not found"} and st_d == 200
                and code == 403 and sd.status == 101,
                "Market switch off for bumble: bumble 404 + 403 handshake (before accept), default unaffected",
                f"{r.get('ok')} {st_b} {st_d} {code} {sd.status}")
        sd.close()
    finally:
        ws.call("plugins.manage", {"action": "toggle", "key": "kanban", "enable": True, "profile": "bumble"})
        ws.close()
    st, _ = _board(h, profile="bumble")
    h.check(st == 200, "Market switch back on", str(st))


# ── 6. empty mode ─────────────────────────────────────────────────────────────────────────────

def _empty(h):
    h.admin("empty kanban on")
    try:
        st, bl = _req(h, "GET", "/boards?include_archived=true")
        st2, b = _board(h)
        st3, s = _req(h, "GET", "/stats")
        _st, p_d = _req(h, "GET", "/projects")
        _st, p_b = _req(h, "GET", "/projects", profile="bumble")
        _st, hc = _req(h, "GET", "/home-channels", profile="bumble")
        _st, dg = _req(h, "GET", "/diagnostics")
        _st, w = _req(h, "GET", "/workers/active")
        _st, a = _req(h, "GET", "/assignees")
        st4, _ = _task(h, "t_7a1e0007")
        state = h.admin("state kanban")
        h.check(st == 200 and [x["slug"] for x in bl["boards"]] == ["default"] and st2 == 200
                and sum(len(c["tasks"]) for c in b["columns"]) == 0 and b["latest_event_id"] == 0 and s["by_status"] == {}
                and p_d["projects"] == [] and p_b["projects"] == [] and hc["home_channels"] == [] and dg["count"] == 0
                and w["count"] == 0 and {x["name"] for x in a["assignees"]} >= {"default", "bumble"}
                and st4 == 404 and state.get("empty") is True,
                "empty mode: only the default board, no cards or events", f"{bl} {b.get('latest_event_id')}")
        st, r = _req(h, "POST", "/tasks", body={"title": "First card"})
        h.check(st == 200 and _latest(h) == 1, "empty mode still takes a new card (event id 1)", f"{st} {r}")
    finally:
        h.admin("empty kanban off")
    h.check(len(_cards(_board(h)[1])) == 12, "empty off reseeds the fixtures")


# ── 7. RPC (none) and the module listing ──────────────────────────────────────────────────────

def _rpc_and_machinery(h):
    ws = h.ws()
    e1 = h.err(ws.request("kanban.board", {}))
    e2 = h.err(ws.request("kanban.list", {"profile": "bumble"}))
    ws.close()
    h.check(e1.get("code") == -32601 and e2.get("code") == -32601,
            "Kanban has no RPC on the native socket: kanban.* -> -32601", f"{e1} {e2}")
    stats = h.admin("stats")["stage2"]
    h.check("kanban" in stats["loaded"] and "/api/plugins/kanban/events" in stats["sockets"],
            "stats list the module and its socket", str(stats)[:200])
    res = h.admin("kanban many 3")
    h.check(res.get("total") == 15, "many on a fresh board", str(res))
