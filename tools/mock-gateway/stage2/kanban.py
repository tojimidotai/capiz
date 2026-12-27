"""Kanban for the Stage 2 Kanban page: the bundled ``kanban`` dashboard plugin's REST routes under
``/api/plugins/kanban/*`` and its event WebSocket ``/api/plugins/kanban/events``. Shapes:
analysis/stage2/market-plugins-kanban.md §5-§7, each checked against the 1.0.7 source (``HA/`` =
/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent, read as text only):
``HA/plugins/kanban/dashboard/plugin_api.py`` (routes), ``HA/hermes_cli/kanban_db.py`` (rules, rows, events),
``HA/hermes_cli/kanban_workflow.py`` (columns), ``HA/hermes_cli/kanban_db_boards.py`` (boards).

The board store is GLOBAL, as in Hermes: one DB per board shared by every profile (``kanban_db.py:401-409``), so
``default`` and ``bumble`` see the same cards. ``?profile=`` only changes the profile-scoped reads and writes:
``/config`` (``dashboard.kanban``), ``/orchestration``, ``/projects``, ``/home-channels``, ``/model-options``,
comment/upload attribution and the per-agent plugin switch. Those fixtures differ between the two agents.
The core guards run first (no Origin, one native-http ticket, every ``?profile=`` and JSON-body ``profile`` must
name the ticket's home: ``HA/hermes_cli/dashboard_auth/native_http.py:62-77``), so ``POST …/reassign`` with
``{"profile": <unserved agent>}`` answers 403 ``profile_scope_mismatch`` (market-plugins-kanban §0.9).
Plugin off: ``mock-admin "plugin kanban disable"`` (core gate: REST 404 ``Plugin not found``, socket 403
handshake, open sockets close 1008) or, per agent, Hermes Market's ``plugins.manage toggle kanban`` (this module asks
``market.is_enabled(profile, "kanban")``: REST 404 ``Plugin not found``; a new socket for that agent gets a 403
handshake through the core's per-socket gate, ``reg.ws(…, gate=)``, as web_server_dashboard.py:1172-1177 refuses it
before accept; an already open socket stays open).

Routes (all under /api/plugins/kanban; ``?board=`` omitted = the current board; a bad slug → 400 ``invalid board slug
…``, an unknown one → 404 ``board 'x' does not exist``, an archived one → 404 ``board 'x' is archived``)
  GET    /board?board=&tenant=&include_archived=&workflow_template_id=&current_step_key=
                    {columns:[{name,tasks:[card]}] (8, + archived), tenants, assignees, latest_event_id, now}
  GET    /tasks/{id}?board=&run_state_type=&run_state_name=
                    {task, comments, events, attachments, links, link_tasks, child_results, runs}; 404 ``task t_x not found``
  GET    /tasks/{id}/attachments · GET /attachments/{id} (bytes, Content-Disposition) · GET /tasks/{id}/log?tail=
  GET    /boards?include_archived= · /stats · /assignees · /workflow · /config · /orchestration · /profiles
  GET    /projects?all_agents= · /diagnostics?severity= · /workers/active · /runs/{id} · /runs/{id}/inspect
  GET    /home-channels?task_id= · /model-options (Tier B1 in read-only mode)
  POST   /tasks {title,…}           {task[, warning]}; status ready / todo (open parent) / triage; 422 / 400
  PATCH  /tasks/{id} {status|assignee|priority|title|body|result|block_reason|summary|metadata|overrides…}
                    400 ``Cannot set status to 'running' directly; …`` / ``unknown status: x`` / ``completion blocked: …``;
                    409 ``Cannot move to 'ready': blocked by parent(s) not done — …`` / ``cannot reassign …: currently
                    running (claimed)…`` / ``status transition to 'x' not valid from current state``; leaving Running
                    ends the run as ``reclaimed`` (the mock's workers are fake numbers: nothing is ever signalled)
  DELETE /tasks/{id}                {deleted:true, task_id}; hard delete incl. its events, comments, runs, links; NO event
  POST   /tasks/bulk {ids,…}        {results:[{id, ok, error?}]}; 400 ``ids is required``
  POST   /tasks/{id}/comments {body, author?}   {ok:true}; 400 ``body is required``; event ``commented``
  POST   /links {parent_id, child_id} {ok, gated} · DELETE /links?parent_id=&child_id= {ok}; 400 cycle / self / unknown
  POST   /tasks/{id}/attachments (multipart ``file``, ``uploaded_by``) {attachment}; 413 over 25 MB; 400 bad name
  DELETE /attachments/{id}          {ok, id}
  POST   /tasks/{id}/reassign {profile, reclaim_first, reason}   {ok, task_id, assignee}; 409 when still running
  POST   /tasks/{id}/reclaim {reason} {ok, task_id}; 409 · POST /runs/{id}/terminate {reason} {ok, run_id, task_id}; 409
  POST   /tasks/{id}/specify|decompose {author} · /tasks/{id}/estimate · /estimate {title, body}  (aux model: ok:false inline)
  POST   /tasks/{id}/home-subscribe/{platform} · DELETE same  (404 when the agent has no home channel there)
  POST   /dispatch?dry_run=&max=&board=   DispatchResult; claims ready cards that have an agent (runs, events)
  POST   /boards {slug,…} {board, current} (idempotent) · PATCH /boards/{slug} {board} · DELETE /boards/{slug}?delete=
                    {result:{slug, action, new_path}, current}; 400 for ``default`` · POST /boards/{slug}/switch {current}
  POST   /boards/{slug}/export {output, attachments, logs} · POST /boards/import {archive, slug, switch} (no file is
                    written: an export is remembered in memory and only that path can be imported again)
  PUT    /orchestration {…}         as GET; 400 ``profile 'x' does not exist``
  PATCH  /profiles/{name} {description} · POST /profiles/{name}/describe-auto {overwrite}
Socket
  WS     /events?board=&since=&profile=   header ticket, no subprotocol (core gate: Origin / ticket / ?profile= / plugin
                    off globally or for the ticket's agent → 403 handshake). ``since`` omitted = start at the tail; ``since=N`` replays ``id > N`` in pages of
                    200 per poll (0.3 s × --speed). Frames ``{"events":[{id, task_id, run_id, kind, payload, created_at}],
                    "cursor": n}`` only when there are new rows; client messages are ignored. An unknown or archived
                    board closes 1008 after accept; ``kanban board-archived`` closes open sockets of that board with
                    1008; ``reset``/``empty`` close them with 1012 (mock only, the store was replaced).
RPC     none (``kanban.*`` is not on the native socket; an RPC such as ``kanban.board`` answers -32601).
Events  none on /api/ws: Kanban changes travel only on the plugin socket (plugin_api.py:1891-1936).
Admin (``mock-admin "kanban <verb> …"``; task ids are searched on every live board)
  move <task> <status>          a CLI-style move (``running`` claims it: run + claimed/spawned events); events go out
                                on the socket
  worker <task> heartbeat|completed|blocked|crashed|gave_up|timed_out|block_loop_detected|stale
                                what a running card's worker reports (the card must be running): events + state
  dispatch fail [times=N] | dispatch ok
                                the next N ``POST /dispatch`` answer 500 ``Internal Server Error`` (text, as FastAPI does
                                for an unhandled error) / clear it
  board-archived <slug>         archive the board now (tombstone) and close its open sockets with 1008
  tick [board=<slug>]           one dispatcher tick: promote todo cards whose parents are done, then claim ready cards
                                with an agent (the mock never ticks by itself; Hermes ticks every 60 s)
  dispatcher on|off             off: a new ready card with an agent gets the ``warning`` Hermes adds when the gateway runs
                                with ``kanban.dispatch_in_gateway=false``
  auto-finish <seconds>|off     a worker started by /dispatch or ``tick`` completes after that many seconds × --speed
                                (default 20)
  aux ok|fail                   specify / decompose / estimate / describe-auto succeed or answer ok:false
  many <n> [board=<slug>]       n extra deterministic cards (triage/todo/ready/blocked/done) with their events
  (generic) plugin kanban enable|disable, empty kanban on|off, reset kanban, state kanban, fail/delay rest …
Exports
  kanban.summary(board=None) → {"board", "running", "ready", "total"} (non-archived cards of that board)
Fixtures (invented, deterministic ids; times relative to the seed instant)
  boards: ``default`` (12 cards across all 8 columns + 1 archived; parents/children with progress 1/3, comments, a
  running card with a live run + an earlier crash, a stale running card with a warning diagnostic, a ready card with
  a critical diagnostic, a blocked card with an attachment, a review card, worker logs), ``family-site`` (project board
  with a default workdir: 3 cards, worktree workspace), ``old-chores`` (archived: 404 / socket 1008).
  Roster: the served agents plus ``archivist`` (on disk, not served: reassigning to it is the 403 case).
  Per agent: default = all-default config/orchestration, 2 projects, a Telegram home channel; bumble = lanes off,
  tenant ``home``, orchestrator ``bumble``, default assignee ``default``, 1 project, Discord + Telegram home channels.
  Empty mode: only the ``default`` board, no cards, no events (a fresh install); no projects or home channels.
Mock-only simplifications (see NOTES): diagnostics are seeded (not re-derived from run history) and clear when an
operator acts on the card; ``SCHEDULED_UNTIL`` wakes and the 60 s dispatcher tick only happen on ``kanban tick``;
specify/decompose/estimate/describe-auto return canned results; reopening a done parent does not re-gate children.
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import os
import re
import time
from datetime import datetime, timezone

from _api import Ctx, Raw, Registry, Req

GROUP = "kanban"
BASE = "/api/plugins/kanban"
DEFAULT_BOARD = "default"
ARCHIVED = "archived"
HOST_USER = "mock-user"                # the OS account loopback writes are attributed to (plugin_api.py:56-90)
MAX_ATTACHMENT = 25 * 1024 * 1024      # KANBAN_ATTACHMENT_MAX_BYTES (kanban_db.py:138)
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9\-_]{0,63}$")           # kanban_db.py:374-387
EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent")   # hermes_constants.py:1413
WORKSPACE_KINDS = ("dir", "scratch", "worktree")               # kanban_db.py:118
FAILURE_LIMIT = 2                      # kanban.failure_limit default (config_defaults.py:1825-1845)
BLOCK_RECURRENCE_LIMIT = 2             # kanban_db.py:117
POLL_S = 0.3                           # _EVENT_POLL_SECONDS (plugin_api.py:1789)
PAGE = 200                             # _EventTail._fetch LIMIT 200 (plugin_api.py:1859-1871)
SUMMARY_PREVIEW = 200                  # _CARD_SUMMARY_PREVIEW_CHARS (plugin_api.py:219)
MAX_SPAWN = 4
REVIEW_APPROVED_NOTE = "Review approved without additional evidence."   # kanban_db.py:2696
RUNNING_DIRECT_MSG = "Cannot set status to 'running' directly; use the dispatcher/claim path"   # plugin_api.py:629
DISPATCH_OFF_WARNING = ("Gateway is running but kanban.dispatch_in_gateway=false in config.yaml — the task will sit in "
                        "'ready' until you flip it back on and restart the gateway, OR run the legacy standalone daemon "
                        "(`hermes kanban daemon --force`).")                                  # kanban.py:126-129

# HA/hermes_cli/kanban_workflow.py:114-139 (DEFAULT_WORKFLOW); to_dict at :81-91 sorts the manual lists.
COLUMNS = (("triage", "Triage", "◇", True), ("todo", "Todo", "◻", True), ("scheduled", "Scheduled", "⏱", False),
           ("ready", "Ready", "▶", True), ("running", "Running", "●", False), ("blocked", "Blocked", "⊘", True),
           ("review", "Review", "◎", False), ("done", "Done", "✓", True))
MANUAL = {"triage": ("todo", "ready"), "todo": ("triage", "scheduled", "ready"),
          "scheduled": ("triage", "todo", "ready"),
          "ready": ("triage", "todo", "scheduled", "blocked", "review", "done"),
          "running": ("triage", "todo", "scheduled", "ready", "blocked", "review", "done"),
          "blocked": ("triage", "todo", "scheduled", "ready", "done"), "review": ("triage", "todo", "ready", "done"),
          "done": ("triage", "todo", "ready"), ARCHIVED: ("triage", "todo", "ready")}
STATUSES = tuple(c[0] for c in COLUMNS)
SEVERITY_ORDER = ("warning", "error", "critical")              # kanban_diagnostics.py:20

# kanban_db.py:595-662 (Task dataclass order = asdict order) and :682-716 (Run).
TASK_FIELDS = ("id", "title", "body", "assignee", "status", "priority", "created_by", "created_at", "started_at",
               "completed_at", "workspace_kind", "workspace_path", "claim_lock", "claim_expires", "tenant", "branch_name",
               "project_id", "result", "idempotency_key", "consecutive_failures", "worker_pid", "last_failure_error",
               "max_runtime_seconds", "last_heartbeat_at", "current_run_id", "workflow_template_id", "current_step_key",
               "skills", "model_override", "provider_override", "reasoning_effort", "max_retries", "goal_mode",
               "goal_max_turns", "session_id", "block_kind", "block_recurrences", "completion_contract",
               "scheduled_until")
RUN_FIELDS = ("id", "task_id", "profile", "step_key", "status", "claim_lock", "claim_expires", "worker_pid",
              "max_runtime_seconds", "last_heartbeat_at", "started_at", "ended_at", "outcome", "summary", "metadata",
              "error")
RESUME_KINDS = ("blocked", "block_loop_detected", "dependency_wait", "gave_up", "unblocked", "changes_requested",
                "review_reopened", "status", "reclaimed", "stale", "timed_out", "crashed", "spawn_failed",
                "rate_limited")                                # kanban_db.py:1964-1980

# An agent folder on disk that the gateway does not serve (the roster and /assignees show it; a request naming it is
# refused by the core guard, which is how a reassign to it gets 403).
EXTRA_ON_DISK = {"archivist": {"model": "local-small", "provider": "custom",
                               "description": "Files old paperwork. Not running right now.", "skill_count": 4}}

# Per-agent config (dashboard.kanban, kanban.*), projects.db, gateway home channels, model catalog. Invented.
CONFIG_DEFAULT = {"default_tenant": "", "lane_by_profile": True, "include_archived_by_default": False,
                  "render_markdown": True}
ORCH_DEFAULT = {"orchestrator_profile": "", "default_assignee": "", "auto_decompose": True,
                "auto_promote_children": True}
MODELS_DEFAULT = [{"slug": "anthropic", "label": "Anthropic", "models": ["claude-sonnet-4-5", "claude-haiku-4-5"]},
                  {"slug": "openrouter", "label": "OpenRouter", "models": ["openrouter/auto", "mistral-small"]}]
PROFILE_FIXTURES = {
    "default": {
        "config": dict(CONFIG_DEFAULT),
        "orchestration": dict(ORCH_DEFAULT),
        "projects": [
            {"id": "prj_site", "slug": "family-website", "name": "Family website",
             "primary_path": "/Users/mock-user/Projects/family-website", "icon": "", "color": "#3a7bd5"},
            {"id": "prj_recipes", "slug": "recipe-box", "name": "Recipe box",
             "primary_path": "/Users/mock-user/Projects/recipe-box", "icon": "", "color": ""}],
        "home_channels": [{"platform": "telegram", "chat_id": "-1001000200", "thread_id": "", "name": "Family chat"}],
        "models": MODELS_DEFAULT,
    },
    "bumble": {
        "config": {"default_tenant": "home", "lane_by_profile": False, "include_archived_by_default": False,
                   "render_markdown": True},
        "orchestration": {"orchestrator_profile": "bumble", "default_assignee": "default", "auto_decompose": False,
                          "auto_promote_children": True},
        "projects": [{"id": "prj_house", "slug": "house-admin", "name": "House admin",
                      "primary_path": "/Users/mock-user/Documents/house-admin", "icon": "", "color": "#7a9a3a"}],
        "home_channels": [{"platform": "discord", "chat_id": "880011223", "thread_id": "", "name": "Bumble desk"},
                          {"platform": "telegram", "chat_id": "-1001000999", "thread_id": "42", "name": "Household"}],
        "models": [{"slug": "custom", "label": "Local server", "models": ["local-large", "local-small"]},
                   {"slug": "anthropic", "label": "Anthropic", "models": ["claude-haiku-4-5"]}],
    },
}

_SOCKS: dict[int, tuple] = {}          # open event sockets: id → (PluginSocket, board slug, store)
_BG: set = set()                       # background worker tasks (auto-finish), kept so they are not collected


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Small helpers
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _now(ctx: Ctx) -> int:
    return int(ctx.now())


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _first_line(text, limit: int) -> str:
    lines = (text or "").strip().splitlines()
    return lines[0][:limit] if lines else ""


def _subst(value) -> bool:
    return value is not None and bool(str(value).strip())


def _canon(name):
    """``_canonical_assignee`` (kanban_db.py:1027-1033): lowercase/strip; blank → None."""
    if name is None:
        return None
    name = str(name).strip().lower()
    return name or None


def _norm_slug(slug):
    """``_normalize_board_slug`` (kanban_db.py:377-387)."""
    s = str(slug).strip().lower() if slug is not None else ""
    if not s:
        return None
    if not SLUG_RE.match(s):
        raise ValueError(f"invalid board slug {slug!r}: must be 1-64 chars, lowercase alphanumerics / hyphens / "
                         "underscores, not starting with '-' or '_'")
    return s


def _display_name(slug: str) -> str:
    """``_default_board_display_name`` (kanban_db_boards.py:33-35)."""
    return " ".join(p.capitalize() for p in slug.replace("_", "-").split("-") if p) or slug


def _root(ctx: Ctx):
    return ctx.host.home


def _db_path(ctx: Ctx, slug: str) -> str:
    """``kanban_db_path`` (kanban_db.py:540-566): default at the root, others under kanban/boards/<slug>/."""
    root = _root(ctx)
    return str(root / "kanban.db") if slug == DEFAULT_BOARD else str(root / "kanban" / "boards" / slug / "kanban.db")


def _board_dir(ctx: Ctx, slug: str):
    root = _root(ctx)
    return root / "kanban" if slug == DEFAULT_BOARD else root / "kanban" / "boards" / slug


def _new_store() -> dict:
    return {"tasks": {}, "events": [], "event_seq": 0, "runs": {}, "run_seq": 0, "comments": [], "comment_seq": 0,
            "attachments": {}, "att_seq": 0, "links": [], "logs": {}, "subs": [], "task_seq": 0}


def _new_board(slug: str, *, name=None, description="", icon="", color="", default_workdir=None, project_id=None,
               project_profile=None, created_at=None, archived=False) -> dict:
    """``read_board_metadata`` defaults (kanban_db_boards.py:38-69) + this board's store (None once archived: Hermes
    moves the folder away and leaves a tombstone ``board.json``, kanban_db_boards.py:168-213)."""
    meta = {"slug": slug, "name": name or _display_name(slug), "description": description, "icon": icon,
            "color": color, "default_workdir": default_workdir, "project_id": project_id,
            "project_profile": project_profile, "created_at": created_at, "archived": bool(archived)}
    return {"meta": meta, "db": None if archived else _new_store()}


def _project(profile_name: str, ref, ctx: Ctx | None = None):
    """A project by id or slug in that agent's projects.db: the live per-agent state once seeded, else the
    fixtures (the global seed runs before the per-agent seeds); an agent that is not served has none."""
    if not ref:
        return None
    projects = None
    if ctx is not None:
        prof = ctx.profile(profile_name)
        if prof is None:
            projects = []
        elif prof.ext.get(GROUP) is not None:
            projects = prof.ext[GROUP]["projects"]
    if projects is None:
        projects = PROFILE_FIXTURES.get(profile_name, {}).get("projects", [])
    ref = str(ref).strip()
    return next((p for p in projects if ref in (p["id"], p["slug"])), None)


def _tid(db: dict, slug: str) -> str:
    """A deterministic ``t_`` + 8 hex id (real ids are random, kanban_db.py:993-996)."""
    while True:
        db["task_seq"] += 1
        tid = "t_" + hashlib.sha1(f"kanban/{slug}/{db['task_seq']}".encode()).hexdigest()[:8]
        if tid not in db["tasks"]:
            return tid


def _next_pid(g: dict) -> int:
    g["pid"] += 1
    return g["pid"]


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Rows as Hermes serialises them
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _task_row(**kw) -> dict:
    t = {f: None for f in TASK_FIELDS}
    t.update(priority=0, workspace_kind="scratch", consecutive_failures=0, goal_mode=False, block_recurrences=0)
    t.update(kw)
    t["_diag"] = []
    return t


def _latest_summary(db: dict, tid: str):
    """``latest_summary`` (kanban_db.py:4065-4073): newest non-empty run summary."""
    runs = [r for r in db["runs"].values() if r["task_id"] == tid and r["summary"]]
    if not runs:
        return None
    runs.sort(key=lambda r: ((r["ended_at"] or r["started_at"]), r["id"]), reverse=True)
    return runs[0]["summary"]


def _run_started(db: dict, t: dict):
    r = db["runs"].get(t["current_run_id"]) if t["current_run_id"] else None
    return r["started_at"] if r else None


def _task_dict(ctx: Ctx, db: dict, t: dict, summary: str | None = None) -> dict:
    """``_task_dict`` (plugin_api.py:222-235): asdict(Task) + age + latest_summary + current_run_started_at.
    ``summary``: None (create/patch answers), ``"preview"`` (/board, 200 chars) or ``"full"`` (/tasks/{id})."""
    d = {f: (list(t[f]) if f == "skills" and t[f] is not None else t[f]) for f in TASK_FIELDS}
    now = _now(ctx)
    c, s, co = t["created_at"], t["started_at"], t["completed_at"]
    base = s if s is not None else c
    d["age"] = {"created_age_seconds": now - c if c is not None else None,
                "started_age_seconds": now - s if s is not None else None,
                "time_to_complete_seconds": (co - base) if co is not None and base is not None else None}
    full = _latest_summary(db, t["id"]) if summary else None
    d["latest_summary"] = (full[:SUMMARY_PREVIEW] if full and summary == "preview" else full)
    d["current_run_started_at"] = _run_started(db, t)
    return d


def _run_dict(r: dict) -> dict:
    return {f: copy.deepcopy(r[f]) for f in RUN_FIELDS}


def _event_dict(e: dict) -> dict:
    """asdict(Event) order (kanban_db.py:757-774)."""
    return {"id": e["id"], "task_id": e["task_id"], "kind": e["kind"], "payload": copy.deepcopy(e["payload"]),
            "created_at": e["created_at"], "run_id": e["run_id"]}


def _ws_event(e: dict) -> dict:
    """The socket row (plugin_api.py:1859-1871: SELECT id, task_id, run_id, kind, payload, created_at)."""
    return {"id": e["id"], "task_id": e["task_id"], "run_id": e["run_id"], "kind": e["kind"],
            "payload": copy.deepcopy(e["payload"]), "created_at": e["created_at"]}


def _att_dict(a: dict) -> dict:
    """``_attachment_dict`` (plugin_api.py:238-242)."""
    return {k: a[k] for k in ("id", "task_id", "filename", "content_type", "size", "uploaded_by", "stored_path",
                              "created_at")}


def _comment_dict(c: dict) -> dict:
    return {k: c[k] for k in ("id", "task_id", "author", "body", "created_at")}


def _warnings(diags: list) -> dict | None:
    """``_warnings_summary_from_diagnostics`` (plugin_api.py:289-304)."""
    if not diags:
        return None
    kinds: dict = {}
    count = latest = 0
    highest = -1
    for d in diags:
        n = d.get("count", 1)
        kinds[d["kind"]] = kinds.get(d["kind"], 0) + n
        count += n
        latest = max(latest, d.get("last_seen_at") or 0)
        if d.get("severity") in SEVERITY_ORDER:
            highest = max(highest, SEVERITY_ORDER.index(d["severity"]))
    return {"count": count, "kinds": kinds, "latest_at": latest,
            "highest_severity": SEVERITY_ORDER[highest] if highest >= 0 else None}


def _attach_diag(d: dict, t: dict) -> None:
    """``_attach_diagnostics`` (plugin_api.py:307-311): only when there are some (never for archived cards)."""
    diags = t["_diag"] if t["status"] != ARCHIVED else []
    if diags:
        d["diagnostics"] = copy.deepcopy(diags)
        d["warnings"] = _warnings(diags)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# The store: events, runs, links, the status rules of kanban_db.py
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _event(ctx: Ctx, db: dict, tid: str, kind: str, payload=None, *, run_id=None, at=None) -> dict:
    """``_append_event`` (kanban_db.py:1792-1800)."""
    db["event_seq"] += 1
    ev = {"id": db["event_seq"], "task_id": tid, "run_id": run_id, "kind": kind,
          "payload": copy.deepcopy(payload) if payload is not None else None,
          "created_at": int(at if at is not None else _now(ctx))}
    db["events"].append(ev)
    return ev


def _latest_id(db: dict) -> int:
    return max((e["id"] for e in db["events"]), default=0)


def _task_events(db: dict, tid: str) -> list:
    return sorted((e for e in db["events"] if e["task_id"] == tid), key=lambda e: (e["created_at"], e["id"]))


def _parents(db: dict, tid: str) -> list:
    return sorted(p for p, c in db["links"] if c == tid)


def _children(db: dict, tid: str) -> list:
    return sorted(c for p, c in db["links"] if p == tid)


def _parents_ok(db: dict, tid: str) -> bool:
    """``_parents_satisfied`` (kanban_db.py:2049-2056): every parent done or archived."""
    return all(db["tasks"][p]["status"] in ("done", ARCHIVED) for p in _parents(db, tid) if p in db["tasks"])


def _open_parents(db: dict, tid: str) -> list:
    return [(p, db["tasks"][p]["status"]) for p in _parents(db, tid)
            if p in db["tasks"] and db["tasks"][p]["status"] not in ("done", ARCHIVED)]


def _latest_payload(db: dict, tid: str, kinds, run_id=None) -> dict | None:
    evs = [e for e in db["events"] if e["task_id"] == tid and e["kind"] in kinds
           and (run_id is None or e["run_id"] == run_id)]
    return (evs[-1]["payload"] or {}) if evs else None


def _retry_status(db: dict, t: dict) -> str:
    """``_retry_status_for_run`` (kanban_db.py:2185-2198)."""
    rid = t["current_run_id"]
    if rid is None:
        return "ready"
    p = _latest_payload(db, t["id"], ("claimed",), rid) or {}
    return "review" if p.get("source_status") == "review" else "ready"


def _resume_status(db: dict, tid: str) -> str:
    """``_resume_status_from_events`` (kanban_db.py:1964-1979)."""
    p = _latest_payload(db, tid, RESUME_KINDS) or {}
    return "review" if any(p.get(k) == "review" for k in ("resume_status", "retry_status", "source_status")) else "ready"


def _sticky(db: dict, tid: str) -> bool:
    """``_has_sticky_block`` (kanban_db.py:1924-1949)."""
    evs = [e for e in db["events"] if e["task_id"] == tid and e["kind"] in ("blocked", "unblocked")]
    if evs and evs[-1]["kind"] == "blocked":
        return True
    last_unblock = max((e["id"] for e in evs if e["kind"] == "unblocked"), default=0)
    trips = [e for e in db["events"] if e["task_id"] == tid and e["kind"] == "gave_up" and e["id"] > last_unblock]
    return bool(trips) and bool((trips[-1]["payload"] or {}).get("sticky"))


def _terminate(t: dict) -> dict:
    """The report of ``_terminate_reclaimed_worker`` (kanban_db_dispatch.py:408-454). The mock's worker pids are
    invented numbers: nothing is ever signalled, the report just says it worked."""
    pid, lock = t["worker_pid"], t["claim_lock"]
    info = {"prev_pid": int(pid) if pid else None, "host_local": False, "termination_attempted": False,
            "terminated": False, "sigkill": False}
    if pid and lock:
        info.update(host_local=True, termination_attempted=True, terminated=True)
    return info


def _clear_claim(t: dict) -> None:
    t.update(claim_lock=None, claim_expires=None, worker_pid=None)
    t.pop("_worker_started", None)


def _open_run(ctx: Ctx, g: dict, db: dict, t: dict, *, at=None, pid=None) -> dict:
    """A claim (``_claim_and_open_run``, kanban_db.py:2073-2118) plus the spawn (``_set_worker_pid``,
    kanban_db_dispatch.py:1463-1481): run row, ``claimed`` + ``spawned`` events."""
    at = int(at if at is not None else _now(ctx))
    pid = pid or _next_pid(g)
    db["run_seq"] += 1
    rid = db["run_seq"]
    lock = f"mock-host:{pid}"
    expires = at + 900
    run = {"id": rid, "task_id": t["id"], "profile": t["assignee"], "step_key": t["current_step_key"],
           "status": "running", "claim_lock": lock, "claim_expires": expires, "worker_pid": pid,
           "max_runtime_seconds": t["max_runtime_seconds"], "last_heartbeat_at": None, "started_at": at,
           "ended_at": None, "outcome": None, "summary": None, "metadata": None, "error": None}
    db["runs"][rid] = run
    source = t["status"]
    t.update(status="running", claim_lock=lock, claim_expires=expires, worker_pid=pid, current_run_id=rid)
    t["_worker_started"] = at
    if t["started_at"] is None:
        t["started_at"] = at
    payload = {"lock": lock, "expires": expires, "run_id": rid}
    if source == "review":
        payload["source_status"] = "review"
    _event(ctx, db, t["id"], "claimed", payload, run_id=rid, at=at)
    _event(ctx, db, t["id"], "spawned", {"pid": pid, "started_at": at}, run_id=rid, at=at)
    return run


def _end_run(ctx: Ctx, db: dict, t: dict, *, outcome, status=None, summary=None, error=None, metadata=None,
             at=None, synthesize=False, profile=None):
    """``_end_run`` / ``_end_or_synthesize_run`` (kanban_db.py:1803-1834, 1869-1921)."""
    at = int(at if at is not None else _now(ctx))
    rid = t["current_run_id"]
    run = db["runs"].get(rid) if rid else None
    if run is not None and run["ended_at"] is None:
        run.update(status=status or outcome, outcome=outcome, summary=summary, error=error,
                   metadata=copy.deepcopy(metadata), ended_at=at, claim_expires=None)
        t["current_run_id"] = None
        return rid
    t["current_run_id"] = None
    if not synthesize:
        return None
    db["run_seq"] += 1
    rid = db["run_seq"]
    db["runs"][rid] = {"id": rid, "task_id": t["id"], "profile": profile or t["assignee"],
                       "step_key": t["current_step_key"], "status": status or outcome, "claim_lock": None,
                       "claim_expires": None, "worker_pid": None, "max_runtime_seconds": None,
                       "last_heartbeat_at": None, "started_at": at, "ended_at": at, "outcome": outcome,
                       "summary": summary, "metadata": copy.deepcopy(metadata), "error": error}
    return rid


def _recompute(ctx: Ctx, db: dict, *, at=None) -> int:
    """``recompute_ready`` (kanban_db.py:1982-2046): todo and non-sticky blocked cards whose parents are all done or
    archived are promoted (blocked ones only below the failure limit)."""
    promoted = 0
    for t in list(db["tasks"].values()):
        if t["status"] not in ("todo", "blocked"):
            continue
        if t["status"] == "blocked" and _sticky(db, t["id"]):
            continue
        if not _parents_ok(db, t["id"]):
            continue
        resume = _resume_status(db, t["id"])
        if t["status"] == "blocked":
            limit = t["max_retries"] if t["max_retries"] is not None else FAILURE_LIMIT
            if int(t["consecutive_failures"] or 0) >= int(limit):
                continue
        t["status"] = resume
        _event(ctx, db, t["id"], "promoted", {"status": resume} if resume != "ready" else None, at=at)
        promoted += 1
    return promoted


def _assign(ctx: Ctx, db: dict, t: dict, profile, *, at=None) -> bool:
    """``assign_task`` (kanban_db.py:1401-1430); RuntimeError while running under a claim."""
    profile = _canon(profile)
    if t["claim_lock"] is not None and t["status"] == "running":
        raise RuntimeError(f"cannot reassign {t['id']}: currently running (claimed). "
                           "Wait for completion or reclaim the stale lock first.")
    prev = t["assignee"]
    if prev != profile:
        t.update(consecutive_failures=0, last_failure_error=None)
    t["assignee"] = profile
    t["_diag"] = []
    _event(ctx, db, t["id"], "assigned", {"assignee": profile, "from": prev}, at=at)
    return True


def _complete(ctx: Ctx, db: dict, t: dict, *, result=None, summary=None, metadata=None, at=None) -> bool:
    """``complete_task(force=True)`` (kanban_db.py:2589-2694): open parents → False; no evidence from a non-review
    card → ``completion_blocked_empty_result`` event + ValueError (the dashboard maps it to 400)."""
    at = int(at if at is not None else _now(ctx))
    if not _parents_ok(db, t["id"]):
        return False
    if t["status"] != "review" and not (_subst(result) or _subst(summary) or _subst(t["result"])):
        _event(ctx, db, t["id"], "completion_blocked_empty_result",
               {"result_preview": _first_line(result, 200) or None, "summary_preview": _first_line(summary, 200) or None},
               at=at)
        raise ValueError(f"completion blocked: {t['id']} has no result or summary evidence")
    if t["status"] not in ("running", "ready", "blocked", "review"):
        return False
    prior = t["status"]
    t.update(status="done", completed_at=at, result=result if result is not None else t["result"],
             block_kind=None, block_recurrences=0, consecutive_failures=0, last_failure_error=None)
    _clear_claim(t)
    handoff = summary if summary is not None else result
    rid = _end_run(ctx, db, t, outcome="completed", status="done", summary=handoff, metadata=metadata, at=at)
    if rid is None and (summary or metadata or result or prior == "review"):
        synth_summary, synth_meta = handoff, metadata
        if prior == "review" and not synth_summary and not synth_meta:
            synth_summary, synth_meta = REVIEW_APPROVED_NOTE, {"source_status": "review", "approval": "manual"}
        rid = _end_run(ctx, db, t, outcome="completed", status="done", summary=synth_summary, metadata=synth_meta,
                       at=at, synthesize=True)
    event_summary = handoff if handoff else (REVIEW_APPROVED_NOTE if prior == "review" else None)
    _event(ctx, db, t["id"], "completed", {"result_len": len(result) if result else 0,
                                           "summary": _first_line(event_summary, 400) or None}, run_id=rid, at=at)
    t["_diag"] = []
    _recompute(ctx, db, at=at)
    return True


def _block(ctx: Ctx, db: dict, t: dict, *, reason=None, kind=None, at=None) -> bool:
    """``block_task`` + ``_route_block`` (kanban_db.py:3074-3191): running/ready only; the same block kind twice in a
    row (an un-typed dashboard block included) is a loop and lands in triage with ``block_loop_detected``."""
    at = int(at if at is not None else _now(ctx))
    if t["status"] not in ("running", "ready"):
        return False
    source = _retry_status(db, t) if t["status"] == "running" else "ready"
    recurrences = int(t["block_recurrences"] or 0) + 1 if t["block_kind"] == kind else 1
    payload = {"reason": reason, "kind": kind, "recurrences": recurrences, "source_status": source}
    new_status, event_kind = "blocked", "blocked"
    if recurrences >= BLOCK_RECURRENCE_LIMIT:
        payload["limit"] = BLOCK_RECURRENCE_LIMIT
        new_status, event_kind = "triage", "block_loop_detected"
    t.update(status=new_status, block_kind=kind, block_recurrences=recurrences)
    _clear_claim(t)
    rid = _end_run(ctx, db, t, outcome="blocked", status="blocked", summary=reason, at=at, synthesize=bool(reason))
    _event(ctx, db, t["id"], event_kind, payload, run_id=rid, at=at)
    return True


def _parse_until(reason):
    """A ``SCHEDULED_UNTIL=<ISO8601>`` marker in the reason (kanban_db_schedule.py:156-170); ValueError if bad."""
    m = re.search(r"SCHEDULED_UNTIL=(\S+)", reason or "")
    if not m:
        return None
    raw = m.group(1)
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError(f"could not parse SCHEDULED_UNTIL={raw!r} as an ISO8601 time") from None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp())


def _schedule(ctx: Ctx, db: dict, t: dict, *, reason=None, until=None, at=None) -> bool:
    """``schedule_task`` (kanban_db_schedule.py:156-193): todo/ready/running/blocked → scheduled."""
    at = int(at if at is not None else _now(ctx))
    deadline = until if until is not None else _parse_until(reason)
    if t["status"] not in ("todo", "ready", "running", "blocked"):
        return False
    t.update(status="scheduled", scheduled_until=deadline)
    _clear_claim(t)
    rid = _end_run(ctx, db, t, outcome="scheduled", status="scheduled", summary=reason, at=at, synthesize=bool(reason))
    extra = {"scheduled_until": deadline} if deadline is not None else {}
    _event(ctx, db, t["id"], "scheduled", {"reason": reason, **extra}, run_id=rid, at=at)
    return True


def _review(ctx: Ctx, db: dict, t: dict, *, reviewer=None, summary=None, metadata=None, at=None) -> bool:
    """``request_review(force=True)`` (kanban_db.py:3208-3334): running/ready → review; ``reviewer`` becomes the
    assignee; the implementer is recorded on the event so a reopen can route back."""
    at = int(at if at is not None else _now(ctx))
    if not _parents_ok(db, t["id"]) or t["status"] not in ("running", "ready"):
        return False
    reviewer = _canon(reviewer)
    run = db["runs"].get(t["current_run_id"]) if t["current_run_id"] else None
    implementer = run["profile"] if run else None
    if implementer is None and t["assignee"] != reviewer:
        implementer = t["assignee"]
    t["status"] = "review"
    if reviewer is not None:
        t["assignee"] = reviewer
    _clear_claim(t)
    rid = _end_run(ctx, db, t, outcome="review_requested", status="review", summary=summary, metadata=metadata, at=at,
                   synthesize=bool(summary or metadata), profile=implementer)
    _event(ctx, db, t["id"], "review_requested", {"summary": _first_line(summary, 400) or None,
                                                  "implementer": implementer, "reviewer": reviewer}, run_id=rid, at=at)
    return True


def _unblock(ctx: Ctx, db: dict, t: dict, *, at=None) -> bool:
    """``unblock_task`` (kanban_db.py:3506-3547): blocked/scheduled → ready (todo with open parents, review when it
    left off there); resets the failure counter."""
    if t["status"] not in ("blocked", "scheduled"):
        return False
    resume = _resume_status(db, t["id"]) if t["status"] == "blocked" else "ready"
    landing = "ready" if _parents_ok(db, t["id"]) else "todo"
    new = "review" if landing == "ready" and resume == "review" else landing
    t.update(status=new, current_run_id=None, scheduled_until=None, consecutive_failures=0, last_failure_error=None)
    t["_diag"] = []
    _event(ctx, db, t["id"], "unblocked",
           {"status": new, "resume_status": resume} if new != "ready" or resume != "ready" else None, at=at)
    return True


def _reopen_review(ctx: Ctx, db: dict, t: dict, *, at=None) -> bool:
    """``reopen_review_task`` (kanban_db.py:3550-3583): review → ready/todo (whatever target was asked: the known
    quirk), the implementer from ``review_requested`` gets the card back."""
    if t["status"] != "review":
        return False
    new = "ready" if _parents_ok(db, t["id"]) else "todo"
    implementer = ((_latest_payload(db, t["id"], ("review_requested",)) or {}).get("implementer") or "").strip() or None
    t.update(status=new, current_run_id=None)
    _clear_claim(t)
    if implementer:
        t["assignee"] = implementer
    payload = {"status": new, **({"implementer": implementer} if implementer else {})}
    _event(ctx, db, t["id"], "review_reopened", payload if payload != {"status": "ready"} else None, at=at)
    return True


def _set_direct(ctx: Ctx, db: dict, t: dict, new: str, *, at=None) -> bool:
    """``_set_status_direct`` (plugin_api.py:795-847): a plain move + ``status`` event; leaving Running closes the
    run as ``reclaimed`` (the worker is stopped); never ``ready`` with an open parent."""
    at = int(at if at is not None else _now(ctx))
    effective = new
    if t["status"] == "running" and new == "ready" and _retry_status(db, t) == "review":
        effective = "review" if _parents_ok(db, t["id"]) else "todo"
    if effective == "ready" and not _parents_ok(db, t["id"]):
        return False
    was_running = t["status"] == "running"
    rid = None
    if was_running and effective != "running" and t["current_run_id"]:
        rid = _end_run(ctx, db, t, outcome="reclaimed", status="reclaimed",
                       summary=f"status changed to {effective} (dashboard/direct)", at=at)
    t["status"] = effective
    if effective != "running":
        _clear_claim(t)
    t["_diag"] = []
    _event(ctx, db, t["id"], "status", {"status": effective, "requested_status": new}, run_id=rid, at=at)
    if effective in ("done", "ready", "review"):
        _recompute(ctx, db, at=at)
    return True


def _drag_to(ctx: Ctx, db: dict, t: dict, s: str, *, at=None) -> bool:
    """``_drag_to`` (plugin_api.py:632-641)."""
    if s == "ready" and t["status"] in ("blocked", "scheduled"):
        return _unblock(ctx, db, t, at=at)
    if s != "triage" and t["status"] == "review":
        return _reopen_review(ctx, db, t, at=at)
    return _set_direct(ctx, db, t, s, at=at)


def _archive(ctx: Ctx, db: dict, t: dict, *, at=None) -> bool:
    """``archive_task`` (kanban_db.py:3738-3782): a running card's worker is stopped; run closed ``reclaimed``."""
    at = int(at if at is not None else _now(ctx))
    if t["status"] == ARCHIVED:
        return False
    was_running = t["status"] == "running"
    term = _terminate(t) if was_running else None
    t["status"] = ARCHIVED
    _clear_claim(t)
    rid = _end_run(ctx, db, t, outcome="reclaimed", status="reclaimed", summary="task archived with run still active",
                   at=at)
    _event(ctx, db, t["id"], "archived", None, run_id=rid, at=at)
    if was_running:
        _event(ctx, db, t["id"], "archive_worker_termination", term, run_id=rid, at=at)
    t["_diag"] = []
    _recompute(ctx, db, at=at)
    return True


def _reclaim(ctx: Ctx, db: dict, t: dict, *, reason=None, at=None) -> bool:
    """``reclaim_task`` (kanban_db.py:2424-2457): releases the claim, stops the worker, back to ready (review when
    the run was a review run); a fresh retry budget."""
    at = int(at if at is not None else _now(ctx))
    if t["status"] != "running" and t["claim_lock"] is None:
        return False
    if t["status"] not in ("running", "ready", "blocked"):
        return False
    prev_lock = t["claim_lock"]
    term = _terminate(t)
    retry = _retry_status(db, t)
    t["status"] = retry
    _clear_claim(t)
    error = f"manual_reclaim: {reason}" if reason else f"manual_reclaim lock={prev_lock}"
    rid = _end_run(ctx, db, t, outcome="reclaimed", status="reclaimed", error=error, metadata=term, at=at)
    _event(ctx, db, t["id"], "reclaimed", {"manual": True, "reason": reason, "prev_lock": prev_lock,
                                           "retry_status": retry, **term}, run_id=rid, at=at)
    t.update(consecutive_failures=0, last_failure_error=None)
    t["_diag"] = []
    return True


class _Rejected(Exception):
    """``_StatusRejected`` (plugin_api.py:625-626): a user-facing 400."""


def _apply_status(ctx: Ctx, db: dict, t: dict, s: str, p: dict, unknown: str) -> bool:
    """``_apply_status`` + ``_STATUS_HANDLERS`` (plugin_api.py:643-667)."""
    if s == "running":
        raise _Rejected(RUNNING_DIRECT_MSG)
    if s == "done":
        return _complete(ctx, db, t, result=p.get("result"), summary=p.get("summary"), metadata=p.get("metadata"))
    if s == "blocked":
        return _block(ctx, db, t, reason=p.get("block_reason"))
    if s == "scheduled":
        return _schedule(ctx, db, t, reason=p.get("block_reason"))
    if s == "review":
        return _review(ctx, db, t, reviewer=p.get("assignee") or None, summary=p.get("summary"),
                       metadata=p.get("metadata"))
    if s in ("ready", "todo", "triage"):
        return _drag_to(ctx, db, t, s)
    raise _Rejected(unknown)


def _blocking_ready(db: dict, tid: str) -> list:
    """``_parents_blocking_ready`` (plugin_api.py:780-792): parents that are not ``done`` (archived counts here)."""
    return [{"id": p, "title": db["tasks"][p]["title"], "status": db["tasks"][p]["status"]}
            for p in _parents(db, tid) if p in db["tasks"] and db["tasks"][p]["status"] != "done"]


def _open_parent_refusal(db: dict, tid: str, s: str):
    """``_open_parent_refusal`` (plugin_api.py:711-720)."""
    if s not in ("done", "review"):
        return None
    blockers = _open_parents(db, tid)
    if not blockers:
        return None
    detail = ", ".join(f"{pid} ({status})" for pid, status in blockers)
    return (f"cannot move {tid} to {s!r}: unsatisfied parent dependencies: {detail}; complete the parents first "
            "(done or archived)")


def _new_task(ctx: Ctx, g: dict, slug: str, db: dict, *, title, body=None, assignee=None, created_by=HOST_USER,
              workspace_kind=None, workspace_path=None, tenant=None, priority=0, parents=(), triage=False,
              idempotency_key=None, max_runtime_seconds=None, skills=None, goal_mode=False, goal_max_turns=None,
              model_override=None, provider_override=None, reasoning_effort=None, project_id=None, at=None,
              tid=None, requester=None, fixture=False) -> dict:
    """``create_task`` (kanban_db.py:1116-1288) + ``initial_task_state`` (kanban_db_graph.py:25-51). ValueError for
    the cases Hermes refuses (the dashboard maps them to 400)."""
    at = int(at if at is not None else _now(ctx))
    model_override = (model_override or "").strip() or None
    provider_override = (provider_override or "").strip() or None
    if provider_override and not model_override:
        raise ValueError("provider_override requires a model_override")
    if reasoning_effort is not None and str(reasoning_effort).strip():
        value = str(reasoning_effort).strip().lower()
        if value != "none" and value not in EFFORTS:
            raise ValueError(f"reasoning_effort must be one of {', '.join(('none',) + EFFORTS)}, "
                             f"got {reasoning_effort!r}")
        reasoning_effort = value
    else:
        reasoning_effort = None
    assignee = _canon(assignee)
    if not title or not str(title).strip():
        raise ValueError("title is required")
    meta = g["boards"][slug]["meta"]
    owner = meta.get("project_profile")
    if project_id is None and workspace_kind != "scratch":
        project_id = meta.get("project_id")
    if workspace_kind is None:
        workspace_kind = "worktree" if project_id else "scratch"
    if workspace_kind not in WORKSPACE_KINDS:
        raise ValueError(f"workspace_kind must be one of {sorted(WORKSPACE_KINDS)}, got {workspace_kind!r}")
    proj = None
    if project_id:
        proj = (_project(owner or "default", project_id) if fixture       # seeds: the fixture projects
                else _project(owner or requester or "default", project_id, ctx))
        if proj is None:
            raise ValueError(f"project {project_id!r} does not exist")
        project_id = proj["id"]
    parents = tuple(p for p in (parents or ()) if p)
    missing = [p for p in parents if p not in db["tasks"]]
    if missing:
        raise ValueError(f"unknown parent task(s): {', '.join(missing)}")
    if idempotency_key:
        dup = [x for x in db["tasks"].values() if x["idempotency_key"] == idempotency_key and x["status"] != ARCHIVED]
        if dup:
            return max(dup, key=lambda x: x["created_at"] or 0)
    if tenant is None:
        tenant = next((db["tasks"][p]["tenant"] for p in parents if db["tasks"][p]["tenant"]), None)
    if triage:
        status = "triage"
    elif any(db["tasks"][p]["status"] != "done" for p in parents):
        status = "todo"
    else:
        status = "ready"
    tid = tid or _tid(db, slug)
    branch = None
    if proj is not None and workspace_kind == "worktree":
        workspace_path = workspace_path or f"{proj['primary_path']}/.worktrees/{tid}"
        branch = f"kanban/{tid}"
    elif workspace_path is None and workspace_kind in ("dir", "worktree") and meta.get("default_workdir"):
        workspace_path = meta["default_workdir"]
    t = _task_row(id=tid, title=str(title).strip(), body=body, assignee=assignee, status=status,
                  priority=int(priority or 0), created_by=created_by, created_at=at, workspace_kind=workspace_kind,
                  workspace_path=workspace_path, tenant=tenant, branch_name=branch, project_id=project_id,
                  idempotency_key=idempotency_key, max_runtime_seconds=max_runtime_seconds,
                  skills=list(skills) if skills is not None else None, goal_mode=bool(goal_mode),
                  goal_max_turns=goal_max_turns, model_override=model_override, provider_override=provider_override,
                  reasoning_effort=reasoning_effort)
    db["tasks"][tid] = t
    for p in parents:
        if (p, tid) not in db["links"]:
            db["links"].append((p, tid))
    _event(ctx, db, tid, "created", {
        "assignee": assignee, "status": status, "parents": list(parents), "creator_task_id": None, "tenant": tenant,
        "workspace_kind": workspace_kind, "workspace_path": workspace_path, "branch_name": branch,
        "project_id": project_id, "skills": list(skills) if skills else None, "goal_mode": bool(goal_mode) or None,
        "model_override": model_override, "provider_override": provider_override}, at=at)
    if status == "todo":
        gating = [p for p in parents if db["tasks"][p]["status"] not in ("done", ARCHIVED)]
        if gating:
            _event(ctx, db, tid, "dependency_wait", {"reason": "parent_not_done", "parent": gating[0]}, at=at)
    return t


def _link(ctx: Ctx, db: dict, parent: str, child: str, *, at=None) -> bool:
    """``link_tasks`` (kanban_db.py:1480-1536): returns whether a ready child was gated back to todo."""
    if parent == child:
        raise ValueError("a task cannot depend on itself")
    missing = [x for x in (parent, child) if x not in db["tasks"]]
    if missing:
        raise ValueError(f"unknown task(s): {', '.join(missing)}")
    if db["tasks"][child]["status"] == "running":
        raise ValueError(f"cannot link {parent} -> {child}: child is already running")
    seen, stack = set(), [child]
    while stack:
        node = stack.pop()
        if node == parent:
            raise ValueError(f"linking {parent} -> {child} would create a cycle")
        if node not in seen:
            seen.add(node)
            stack.extend(_children(db, node))
    if (parent, child) not in db["links"]:
        db["links"].append((parent, child))
    gated = False
    if db["tasks"][parent]["status"] not in ("done", ARCHIVED) and db["tasks"][child]["status"] == "ready":
        db["tasks"][child]["status"] = "todo"
        gated = True
        _event(ctx, db, child, "dependency_wait", {"reason": "parent_not_done", "demoted": True, "parent": parent},
               at=at)
    _event(ctx, db, child, "linked", {"parent": parent, "child": child}, at=at)
    return gated


def _find(g: dict, tid: str):
    for slug, b in g["boards"].items():
        if b["db"] is not None and tid in b["db"]["tasks"]:
            return slug, b["db"], b["db"]["tasks"][tid]
    return None


def _live(g: dict, slug: str) -> bool:
    b = g["boards"].get(slug)
    return b is not None and not b["meta"]["archived"]


def _current(g: dict) -> str:
    """``get_current_board`` (kanban_db.py:423-464): the pointer when it names a live board, else ``default``."""
    c = g.get("current") or DEFAULT_BOARD
    return c if c == DEFAULT_BOARD or _live(g, c) else DEFAULT_BOARD


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Workers (dispatcher claims, admin scenarios, auto-finish)
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _workspace(ctx: Ctx, slug: str, t: dict) -> str:
    if not t["workspace_path"]:
        t["workspace_path"] = str(_board_dir(ctx, slug) / "workspaces" / t["id"])
    return t["workspace_path"]


def _worker_outcome(ctx: Ctx, g: dict, slug: str, db: dict, t: dict, outcome: str, *, at=None) -> dict:
    """What a running card's worker reports. Payload shapes: heartbeat kanban_db_dispatch.py:595-606, crashed
    :1029-1115, timed_out :680-697, gave_up :1430-1458, block_loop_detected kanban_db.py:3180-3189."""
    at = int(at if at is not None else _now(ctx))
    tid = t["id"]
    if t["status"] != "running":
        raise ValueError(f"task {tid} is not running (status {t['status']})")
    run = db["runs"].get(t["current_run_id"]) if t["current_run_id"] else None
    pid, lock = t["worker_pid"], t["claim_lock"]
    if outcome == "heartbeat":                 # heartbeat_claim also extends the claim (kanban_db.py:2240-2263)
        t.update(last_heartbeat_at=at, claim_expires=at + 900)
        if run:
            run.update(last_heartbeat_at=at, claim_expires=at + 900)
        _event(ctx, db, tid, "heartbeat", {"note": "still working"}, run_id=t["current_run_id"], at=at)
    elif outcome == "completed":
        if not _complete(ctx, db, t, summary=f"Finished: {t['title']}. Notes are on the card.", at=at):
            raise ValueError(_open_parent_refusal(db, tid, "done") or f"{tid} cannot complete from its state")
    elif outcome == "blocked":
        _block(ctx, db, t, reason="Needs your input: two options look equally good.", kind="needs_input", at=at)
    elif outcome == "block_loop_detected":
        t.update(block_kind="needs_input", block_recurrences=max(1, int(t["block_recurrences"] or 0)))
        _block(ctx, db, t, reason="Still stuck on the same question.", kind="needs_input", at=at)
    elif outcome in ("crashed", "timed_out", "stale"):
        retry = _retry_status(db, t)
        failures = int(t["consecutive_failures"] or 0) + (0 if outcome == "stale" else 1)
        if outcome == "crashed":
            err = f"pid {pid} exited with code 1"
            payload = {"pid": pid, "claimer": lock, "exit_kind": "nonzero_exit", "exit_code": 1, "error": err}
        elif outcome == "timed_out":
            limit = t["max_runtime_seconds"] or 3600
            err = f"worker exceeded max_runtime_seconds={limit}"
            payload = {"pid": pid, "elapsed_seconds": at - (run["started_at"] if run else at), "limit_seconds": limit,
                       "sigkill": False, "retry_status": retry}
        else:
            last = t["last_heartbeat_at"] or (run["started_at"] if run else at)
            err = f"no heartbeat for {at - last}s"
            payload = {"pid": pid, "last_heartbeat_at": last, "stale_seconds": at - last, "retry_status": retry}
        t.update(status=retry, consecutive_failures=failures, last_failure_error=err)
        _clear_claim(t)
        rid = _end_run(ctx, db, t, outcome=outcome, status=outcome if outcome != "stale" else "reclaimed", error=err,
                       at=at)
        _event(ctx, db, tid, outcome, payload, run_id=rid, at=at)
        limit = t["max_retries"] if t["max_retries"] is not None else FAILURE_LIMIT
        if outcome != "stale" and failures >= limit:
            t["status"] = "blocked"
            _event(ctx, db, tid, "gave_up", {"failures": failures, "effective_limit": limit,
                                             "limit_source": "default", "error": err, "trigger_outcome": outcome,
                                             "retry_status": retry}, at=at)
    elif outcome == "gave_up":
        retry = _retry_status(db, t)
        limit = t["max_retries"] if t["max_retries"] is not None else FAILURE_LIMIT
        failures = max(int(t["consecutive_failures"] or 0) + 1, limit)
        err = f"pid {pid} exited with code 1"
        meta = {"failures": failures, "trigger_outcome": "crashed", "effective_limit": limit,
                "limit_source": "default", "retry_status": retry}
        t.update(status="blocked", consecutive_failures=failures, last_failure_error=err)
        _clear_claim(t)
        rid = _end_run(ctx, db, t, outcome="gave_up", status="gave_up", error=err, metadata=meta, at=at)
        _event(ctx, db, tid, "gave_up", {"failures": failures, "effective_limit": limit, "limit_source": "default",
                                         "error": err, "trigger_outcome": "crashed", "retry_status": retry},
               run_id=rid, at=at)
        t["_diag"] = [_diag("repeated_failures", "error", "Gave up after repeated failures",
                            f"The worker failed {failures} times in a row and Hermes stopped retrying.", at,
                            [("unblock", "Try again", {}, True), ("reassign", "Give it to another agent", {}, False),
                             ("comment", "Leave a note", {}, False)], count=failures)]
    else:
        raise ValueError("worker <task> heartbeat|completed|blocked|crashed|gave_up|timed_out|block_loop_detected|stale")
    return {"task": tid, "board": slug, "status": t["status"], "latest_event_id": _latest_id(db)}


async def _auto_finish(ctx: Ctx, g: dict, slug: str, tid: str, rid: int, delay: float) -> None:
    await ctx.sleep(delay)
    if ctx.global_state() is not g:
        return
    b = g["boards"].get(slug)
    db = b["db"] if b else None
    t = db["tasks"].get(tid) if db else None
    if t is None or t["status"] != "running" or t["current_run_id"] != rid:
        return
    _worker_outcome(ctx, g, slug, db, t, "completed")
    ctx.log("NOTE", "worker finished (auto-finish)", task=tid, board=slug)


def _dispatch(ctx: Ctx, g: dict, slug: str, db: dict, *, dry_run=False, max_n=None) -> dict:
    """``dispatch_once`` → ``asdict(DispatchResult)`` (kanban_db_dispatch.py:57-118, 1808-1865): promote, then claim
    ready cards that have an agent (priority first, then oldest), up to ``max``."""
    res = {"reclaimed": 0, "promoted": 0, "reconciled_orphans": [], "reaped_terminal_workers": [], "spawned": [],
           "skipped_unassigned": [], "auto_assigned_default": [], "skipped_nonspawnable": [],
           "skipped_per_profile_capped": [], "crashed": [], "auto_blocked": [], "timed_out": [], "stale": [],
           "respawn_guarded": [], "rate_limited": [], "skipped_locked": False, "memory_pressure": None}
    if not dry_run:
        res["promoted"] = _recompute(ctx, db)
    cap = MAX_SPAWN if max_n is None else max(0, int(max_n))
    ready = sorted((t for t in db["tasks"].values() if t["status"] == "ready"),
                   key=lambda t: (-int(t["priority"] or 0), t["created_at"] or 0))
    for t in ready:
        if not t["assignee"]:
            res["skipped_unassigned"].append(t["id"])
            continue
        if len(res["spawned"]) >= cap:
            break
        path = _workspace(ctx, slug, t) if not dry_run else (t["workspace_path"]
                                                              or str(_board_dir(ctx, slug) / "workspaces" / t["id"]))
        res["spawned"].append([t["id"], t["assignee"], path])
        if dry_run:
            continue
        run = _open_run(ctx, g, db, t)
        if g["auto_finish"]:
            task = asyncio.ensure_future(_auto_finish(ctx, g, slug, t["id"], run["id"], g["auto_finish"]))
            _BG.add(task)
            task.add_done_callback(_BG.discard)
    return res


def _diag(kind, severity, title, detail, at, actions, *, count=1, run_id=None, data=None) -> dict:
    """``Diagnostic.to_dict`` (kanban_diagnostics.py:32-64)."""
    return {"kind": kind, "severity": severity, "title": title, "detail": detail,
            "actions": [{"kind": k, "label": label, "payload": dict(payload), "suggested": bool(s)}
                        for k, label, payload, s in actions],
            "first_seen_at": at, "last_seen_at": at, "count": count, "run_id": run_id, "data": dict(data or {})}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Seeds
# ─────────────────────────────────────────────────────────────────────────────────────────────

LOG_RECEIPTS = "\n".join([
    "worker started for t_7a1e0007 (agent bumble, scratch workspace)",
    "reading the task: Scan the inbox for receipts",
    "tool: mail.search  query='receipt OR invoice' since=2026-11-01",
    "found 31 messages, 14 look like receipts",
    "tool: files.write  receipts/november.csv (14 rows)",
    "two receipts are blurry images; flagging them on the card",
    "heartbeat: still working",
    "matching receipts to the budget categories…",
]) + "\n"
LOG_NOTES = "\n".join([
    "worker started for t_7a1e0009 (agent default, scratch workspace)",
    "reading the task: Summarise the meeting notes",
    "tool: files.read  notes/2026-12-18-planning.md",
    "drafting a summary with three action items",
    "waiting on the model…",
]) + "\n"
LOG_DENTIST = "\n".join([
    "worker started for t_7a1e0006 (agent default, scratch workspace)",
    "tool: calendar.free_slots  range=next 3 weeks",
    "error: the calendar tool timed out after 30 s",
    "worker exiting with code 1",
    "worker started for t_7a1e0006 (agent default, scratch workspace)",
    "tool: calendar.free_slots  range=next 3 weeks",
    "error: the calendar tool timed out after 30 s",
    "worker exiting with code 1",
]) + "\n"

SPEAKER_MANUAL = (b"Pocket speaker, invented model PS-2\n"
                  b"Charging: use the USB-C port on the back. A full charge takes about 2 hours.\n"
                  b"If the sound cuts out on battery, check the charging port for loose contacts.\n")
DUPLICATES_CSV = b"album,duplicates\n2023 Holidays,3\nGarden,1\n"

# (task id, title, body, assignee, tenant, priority, parents, created minutes ago, steps)
# steps: (minutes ago, op, args...)
DEFAULT_TASKS = [
    ("t_7a1e0010", "Pick a date for the garden party", "Check the family calendar and suggest two Saturdays in June.",
     "default", "home", 0, (), 4320,
     [(4300, "claim", 4101), (4290, "hb"),
      (4280, "complete", "Proposed Saturday 14 June, with 21 June as the backup. Everyone is free on both.",
       "14 June (backup 21 June)")]),
    ("t_7a1e000b", "Send the invitations", "Email the guest list; post paper ones to the grandparents.",
     "archivist", "home", 0, ("t_7a1e0010",), 4310,
     [(4250, "comment", HOST_USER, "Use the green card design."), (4200, "claim", 4102),
      (4150, "complete", "Sent 18 invitations by email; 3 people asked for paper ones.", "18 sent")]),
    ("t_7a1e0005", "Order the cake", "Chocolate, enough for 25 people. Pick it up the day before.",
     "bumble", "home", 1, ("t_7a1e0010",), 4305, []),
    ("t_7a1e0008", "Fix the bluetooth speaker", "It cuts out after a few minutes on battery.",
     "default", "home", 0, (), 2880,
     [(2870, "claim", 4103), (2865, "hb"),
      (2860, "block", "Waiting for a replacement charging port to arrive.", "needs_input"),
      (2850, "attach", "speaker-manual.txt", "text/plain", SPEAKER_MANUAL, HOST_USER)]),
    ("t_7a1e0003", "Make a party playlist", "Three hours, mostly upbeat, nothing too loud before 8 pm.",
     "bumble", "home", 0, ("t_7a1e0010", "t_7a1e0008"), 2840, []),
    ("t_7a1e0004", "Renew the car insurance", "Compare the renewal quote with two other insurers.",
     "default", None, 0, (), 1440,
     [(1430, "schedule", "Wait for the renewal letter (due in 3 days).", 3 * 24 * 60)]),
    ("t_7a1e0006", "Book the dentist check-up", "Any weekday morning in the next three weeks.",
     "default", None, 2, (), 900,
     [(880, "claim", 4104), (875, "crash"), (860, "claim", 4105), (855, "crash"), (600, "unblock"),
      (595, "log", LOG_DENTIST)]),
    ("t_7a1e000a", "Tidy the photo library", "Merge duplicates and sort 2024 into monthly albums.",
     "default", None, 0, (), 600,
     [(590, "claim", 4106), (560, "hb"), (535, "attach", "duplicates.csv", "text/csv", DUPLICATES_CSV, "default"),
      (540, "review", "Merged 212 duplicates and sorted 2024 into monthly albums.", "bumble"),
      (300, "comment", "bumble", "Looks good. Two albums still have a few duplicates.")]),
    ("t_7a1e0009", "Summarise the meeting notes", "Three bullet points and the action items, please.",
     "default", "work", 0, (), 75,
     [(70, "claim", 4243), (48, "hb"), (47, "log", LOG_NOTES)]),
    ("t_7a1e0007", "Scan the inbox for receipts", "Collect this month's receipts into one spreadsheet.",
     "bumble", "home", 0, (), 60,
     [(55, "claim", 4241), (50, "comment", HOST_USER, "Only the receipts from November, please."),
      (40, "crash"), (8, "claim", 4242),
      (20, "comment", "bumble", "Found 14 so far. Two are blurry, I'll flag them."), (4, "hb"), (1, "hb"),
      (1, "log", LOG_RECEIPTS)]),
    ("t_7a1e0001", "Plan the summer trip", "Somewhere warm, one week in August, by train if possible.",
     "bumble", None, 0, (), 30, [("triage",)]),
    ("t_7a1e0002", "Sort out the garage shelves", None, None, "home", 0, (), 12, [("triage",)]),
    ("t_7a1e000c", "Clean the gutters", "Before the autumn storms.", "default", "home", 0, (), 10080,
     [(10000, "claim", 4001), (9900, "complete", "Cleared all four gutters; one downpipe needs a new bracket.", None),
      (7000, "archive")]),
]
SITE_TASKS = [
    ("t_5e0f0003", "Fix the contact form", "Messages from the form never arrive.", "bumble", None, 0, (), 3000,
     [(2990, "claim", 4301), (2900, "complete", "The form posts again; the spam filter was rejecting every message.",
                               None)]),
    ("t_5e0f0001", "Update the opening hours page", "New summer hours from June.", "default", None, 1, (), 2000, []),
    ("t_5e0f0002", "Compress the gallery photos", "Keep each photo under 300 KB.", "bumble", None, 0,
     ("t_5e0f0001",), 1990, []),
]


def _seed_board(ctx: Ctx, g: dict, slug: str, specs: list, now: int) -> None:
    """Apply the fixture histories in time order through the same rules the routes use, so events, runs and
    statuses agree."""
    db = g["boards"][slug]["db"]
    steps = []
    for n, (tid, title, body, assignee, tenant, prio, parents, created, ops) in enumerate(specs):
        triage = any(op[0] == "triage" for op in ops)
        steps.append((now - created * 60, n, 0, "create", (tid, title, body, assignee, tenant, prio, parents, triage)))
        for k, op in enumerate(ops):
            if op[0] == "triage":
                continue
            steps.append((now - op[0] * 60, n, k + 1, op[1], (tid,) + tuple(op[2:])))
    steps.sort(key=lambda s: (s[0], s[1], s[2]))
    for at, _n, _k, op, args in steps:
        tid = args[0]
        t = db["tasks"].get(tid)
        if op == "create":
            _, title, body, assignee, tenant, prio, parents, triage = args
            _new_task(ctx, g, slug, db, title=title, body=body, assignee=assignee, tenant=tenant, priority=prio,
                      parents=parents, triage=triage, at=at, tid=tid, created_by=HOST_USER, fixture=True)
        elif op == "claim":
            _open_run(ctx, g, db, t, at=at, pid=args[1])
        elif op == "hb":
            _worker_outcome(ctx, g, slug, db, t, "heartbeat", at=at)
        elif op == "crash":
            _worker_outcome(ctx, g, slug, db, t, "crashed", at=at)
        elif op == "complete":
            _complete(ctx, db, t, summary=args[1], result=args[2], at=at)
        elif op == "block":
            _block(ctx, db, t, reason=args[1], kind=args[2], at=at)
        elif op == "schedule":
            _schedule(ctx, db, t, reason=args[1], until=now + args[2] * 60, at=at)
        elif op == "review":
            _review(ctx, db, t, summary=args[1], reviewer=args[2], at=at)
        elif op == "unblock":
            _unblock(ctx, db, t, at=at)
        elif op == "archive":
            _archive(ctx, db, t, at=at)
        elif op == "comment":
            _add_comment(ctx, db, t, args[1], args[2], at=at)
        elif op == "attach":
            _add_attachment(ctx, slug, db, t, args[1], args[2], args[3], args[4], at=at)
        elif op == "log":
            db["logs"][tid] = args[1]


def _seed_fixtures(ctx: Ctx, g: dict) -> None:
    now = _now(ctx)
    g["boards"]["family-site"] = _new_board(
        "family-site", name="Family website", description="Refresh the family website before the party.",
        icon="", color="#3a7bd5", default_workdir="/Users/mock-user/Projects/family-website", project_id="prj_site",
        project_profile="default", created_at=now - 5 * 86400)
    g["boards"]["old-chores"] = _new_board("old-chores", name="Old chores", description="Last year's chores.",
                                           created_at=now - 30 * 86400, archived=True)
    _seed_board(ctx, g, DEFAULT_BOARD, DEFAULT_TASKS, now)
    _seed_board(ctx, g, "family-site", SITE_TASKS, now)
    db = g["boards"][DEFAULT_BOARD]["db"]
    dentist, notes = db["tasks"]["t_7a1e0006"], db["tasks"]["t_7a1e0009"]
    crashes = [r for r in db["runs"].values() if r["task_id"] == "t_7a1e0006" and r["outcome"] == "crashed"]
    dentist["_diag"] = [_diag(
        "repeated_crashes", "critical", "Keeps crashing",
        "The last 2 runs ended in a crash (exit code 1). Another agent may do better; the worker log has details.",
        crashes[-1]["ended_at"] if crashes else now,
        [("reassign", "Give it to another agent", {}, True), ("comment", "Leave a note for the next run", {}, False),
         ("cli_hint", "Read the worker log", {"command": "hermes kanban log t_7a1e0006"}, False)],
        count=len(crashes) or 2, run_id=crashes[-1]["id"] if crashes else None, data={"exit_code": 1})]
    notes["_diag"] = [_diag(
        "stale_running", "warning", "No heartbeat for a while",
        "The worker has not checked in for 48 minutes. It may be stuck.", now - 47 * 60,
        [("reclaim", "Stop it and put it back in Ready", {}, True), ("comment", "Ask how it is going", {}, False)],
        run_id=notes["current_run_id"], data={"last_heartbeat_at": notes["last_heartbeat_at"]})]


def seed_global(ctx: Ctx, *, empty: bool) -> dict:
    """The shared board store (kanban_db.py:401-409): the ``default`` board always exists."""
    g = {"boards": {DEFAULT_BOARD: _new_board(DEFAULT_BOARD)}, "current": DEFAULT_BOARD, "exports": {},
         "descriptions": {}, "dispatch_fail": 0, "dispatcher": True, "auto_finish": 20.0, "aux": "ok", "pid": 5200}
    if not empty:
        _seed_fixtures(ctx, g)
    return g     # open sockets notice the replaced store on their next poll and close with 1012


def seed_profile(ctx: Ctx, profile, *, empty: bool) -> dict:
    """Per-agent: dashboard.kanban config, kanban orchestration keys, projects.db, gateway home channels, models."""
    base = PROFILE_FIXTURES.get(profile.name)
    st = {"config": dict(CONFIG_DEFAULT), "orchestration": dict(ORCH_DEFAULT), "projects": [], "home_channels": [],
          "models": copy.deepcopy(base["models"] if base else MODELS_DEFAULT)}
    if base and not empty:
        st.update(config=dict(base["config"]), orchestration=dict(base["orchestration"]),
                  projects=copy.deepcopy(base["projects"]), home_channels=copy.deepcopy(base["home_channels"]))
    return st


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Comments, attachments, boards
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _add_comment(ctx: Ctx, db: dict, t: dict, author: str, body: str, *, at=None) -> dict:
    """``add_comment`` (kanban_db.py:1617-1632): stored stripped; event ``commented {author, len}``."""
    at = int(at if at is not None else _now(ctx))
    db["comment_seq"] += 1
    c = {"id": db["comment_seq"], "task_id": t["id"], "author": author.strip(), "body": body.strip(), "created_at": at}
    db["comments"].append(c)
    _event(ctx, db, t["id"], "commented", {"author": author, "len": len(body)}, at=at)
    return c


def _safe_name(raw) -> str:
    """``_safe_attachment_name`` (kanban_db.py:1669-1678)."""
    name = (raw or "").replace("\\", "/").split("/")[-1].strip()
    name = "".join(ch for ch in name if ch.isprintable() and ch != "\x00").strip()
    name = name.lstrip(".").strip()
    if not name:
        raise ValueError("invalid attachment filename")
    return name[:200]


def _add_attachment(ctx: Ctx, slug: str, db: dict, t: dict, filename: str, ctype, data: bytes, by, *, at=None):
    """Upload (plugin_api.py:517-555) + ``add_attachment`` (kanban_db.py:1723-1745): collision-free name
    (``_collision_free_path``, :1681-1689), the bytes stay in memory (no file is written)."""
    at = int(at if at is not None else _now(ctx))
    safe = _safe_name(filename)
    used = {a["filename"] for a in db["attachments"].values() if a["task_id"] == t["id"]}
    stem, dot, ext = safe.partition(".")
    name, n = safe, 1
    while name in used:
        name = f"{stem} ({n}){dot}{ext}"
        n += 1
    db["att_seq"] += 1
    aid = db["att_seq"]
    path = str(_board_dir(ctx, slug) / "attachments" / t["id"] / name)
    a = {"id": aid, "task_id": t["id"], "filename": name, "content_type": ctype, "size": len(data),
         "uploaded_by": by, "stored_path": path, "created_at": at, "_data": bytes(data)}
    db["attachments"][aid] = a
    _event(ctx, db, t["id"], "attached", {"filename": name, "size": len(data), "by": by}, at=at)
    return a


def _board_counts(b: dict) -> dict:
    """``_board_counts`` (plugin_api.py:1449-1458): ``{}`` once the board's DB moved away (archived)."""
    if b["db"] is None:
        return {}
    out: dict = {}
    for t in b["db"]["tasks"].values():
        out[t["status"]] = out.get(t["status"], 0) + 1
    return dict(sorted(out.items()))


def _workspace_kind(meta: dict) -> str:
    """``_default_workspace_kind`` (plugin_api.py:1461-1469): a git repo → worktree (the mock calls every invented
    project path a repo), any other folder → dir, none → scratch."""
    wd = str(meta.get("default_workdir") or "").strip()
    if not wd:
        return "scratch"
    return "worktree" if wd.startswith("/Users/mock-user/Projects/") else "dir"


def _project_name(ctx: Ctx, req_profile, project_id, owner):
    """``_project_names`` lookup (plugin_api.py:1428-1446)."""
    if not project_id:
        return None, False
    if not owner:
        p = _project(req_profile.name, project_id, ctx)
        return (p["name"] if p else None), False
    p = _project(owner, project_id, ctx) if ctx.profile(owner) is not None else None
    return (p["name"], False) if p else (None, True)


def _annotate(ctx: Ctx, req_profile, slug: str, b: dict) -> dict:
    """``read_board_metadata`` + db_path + ``_annotate_board_meta`` (plugin_api.py:1472-1477)."""
    meta = dict(b["meta"])
    meta["db_path"] = _db_path(ctx, slug)
    meta["default_workspace_kind"] = _workspace_kind(meta)
    meta["project_name"], meta["project_owner_missing"] = _project_name(ctx, req_profile, meta.get("project_id"),
                                                                        meta.get("project_profile"))
    return meta


def _ordered_boards(g: dict, include_archived: bool) -> list:
    """``list_boards`` (kanban_db_boards.py:144-165): ``default`` first, then by slug."""
    out = [DEFAULT_BOARD]
    for slug in sorted((s for s in g["boards"] if s != DEFAULT_BOARD), key=str.lower):
        if g["boards"][slug]["meta"]["archived"] and not include_archived:
            continue
        out.append(slug)
    return out


async def _close_board_sockets(slug: str, code: int, reason: str) -> int:
    n = 0
    for sid, (sock, s, _db) in list(_SOCKS.items()):
        if s == slug:
            await sock.close(code, reason)
            n += 1
    return n


def _remove_board(ctx: Ctx, g: dict, slug, *, archive: bool) -> dict:
    """``remove_board`` (kanban_db_boards.py:168-215): archive leaves a tombstone, delete removes it; ``default``
    cannot be removed; the current pointer falls back to ``default``."""
    if not slug or not str(slug).strip():
        raise ValueError("board slug is required")
    normed = _norm_slug(slug)
    if normed == DEFAULT_BOARD:
        raise ValueError("the 'default' board cannot be removed")
    b = g["boards"].get(normed)
    if b is None:
        raise ValueError(f"board {normed!r} does not exist")
    if g["current"] == normed:
        g["current"] = DEFAULT_BOARD
    if archive:
        ts = _now(ctx)
        b["meta"]["archived"] = True
        b["db"] = None
        return {"slug": normed, "action": "archived",
                "new_path": str(_root(ctx) / "kanban" / "boards" / "_archived" / f"{normed}-{ts}")}
    del g["boards"][normed]
    return {"slug": normed, "action": "deleted", "new_path": ""}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Request bodies (Pydantic v2 lax rules: extra keys ignored, type errors listed as FastAPI 422 items)
# ─────────────────────────────────────────────────────────────────────────────────────────────

_REQ = object()
_TRUE = {"1", "true", "on", "yes", "t", "y"}
_FALSE = {"0", "false", "off", "no", "f", "n"}


def _coerce(kind: str, v):
    if kind == "str":
        return (True, v, None) if isinstance(v, str) else (False, None, ("string_type", "Input should be a valid string"))
    if kind == "int":
        if isinstance(v, bool):
            return True, int(v), None
        if isinstance(v, int):
            return True, v, None
        if isinstance(v, float) and v.is_integer():
            return True, int(v), None
        if isinstance(v, str):
            try:
                return True, int(v.strip()), None
            except ValueError:
                return False, None, ("int_parsing", "Input should be a valid integer, unable to parse string as an "
                                                    "integer")
        return False, None, ("int_type", "Input should be a valid integer")
    if kind == "bool":
        if isinstance(v, bool):
            return True, v, None
        if isinstance(v, int) and v in (0, 1):
            return True, bool(v), None
        if isinstance(v, str) and v.strip().lower() in _TRUE | _FALSE:
            return True, v.strip().lower() in _TRUE, None
        if isinstance(v, str):
            return False, None, ("bool_parsing", "Input should be a valid boolean, unable to interpret input")
        return False, None, ("bool_type", "Input should be a valid boolean")
    if kind == "list":
        if not isinstance(v, list):
            return False, None, ("list_type", "Input should be a valid list")
        return True, v, None
    if kind == "dict":
        return (True, v, None) if isinstance(v, dict) else (False, None, ("dict_type", "Input should be a valid "
                                                                                       "dictionary"))
    raise AssertionError(kind)


def _body(req: Req, spec: dict):
    """``(values, errors)`` for a JSON object body; ``spec = {field: (kind[?], default | _REQ)}``."""
    body = req.require_json(dict)
    out, errors = {}, []
    for name, (kind, default) in spec.items():
        if name not in body:
            if default is _REQ:
                errors.append({"type": "missing", "loc": ["body", name], "msg": "Field required", "input": body})
            else:
                out[name] = copy.deepcopy(default)
            continue
        v = body[name]
        optional = kind.endswith("?")
        base = kind.rstrip("?")
        if v is None and optional:
            out[name] = None
            continue
        if base.startswith("list[str]"):
            ok, val, err = _coerce("list", v)
            if ok:
                bad = [i for i, x in enumerate(val) if not isinstance(x, str)]
                for i in bad:
                    errors.append({"type": "string_type", "loc": ["body", name, i],
                                   "msg": "Input should be a valid string", "input": val[i]})
                out[name] = list(val)
                continue
        else:
            ok, val, err = _coerce(base, v)
        if not ok:
            errors.append({"type": err[0], "loc": ["body", name], "msg": err[1], "input": v})
        else:
            out[name] = val
    return out, errors


CREATE_SPEC = {"title": ("str", _REQ), "body": ("str?", None), "assignee": ("str?", None), "tenant": ("str?", None),
               "priority": ("int", 0), "workspace_kind": ("str?", None), "workspace_path": ("str?", None),
               "parents": ("list[str]", []), "triage": ("bool", False), "idempotency_key": ("str?", None),
               "max_runtime_seconds": ("int?", None), "skills": ("list[str]?", None), "goal_mode": ("bool", False),
               "goal_max_turns": ("int?", None), "model_override": ("str?", None),
               "provider_override": ("str?", None), "reasoning_effort": ("str?", None),
               "project_id": ("str?", None)}                                    # plugin_api.py:459-477
UPDATE_SPEC = {"status": ("str?", None), "assignee": ("str?", None), "priority": ("int?", None),
               "title": ("str?", None), "body": ("str?", None), "result": ("str?", None),
               "block_reason": ("str?", None), "summary": ("str?", None), "metadata": ("dict?", None),
               "model_override": ("str?", None), "provider_override": ("str?", None),
               "clear_model_override": ("bool", False), "reasoning_effort": ("str?", None),
               "clear_reasoning_effort": ("bool", False)}                       # plugin_api.py:586-604
BULK_SPEC = {"ids": ("list[str]", _REQ), "status": ("str?", None), "assignee": ("str?", None),
             "priority": ("int?", None), "archive": ("bool", False), "result": ("str?", None),
             "summary": ("str?", None), "metadata": ("dict?", None), "reclaim_first": ("bool", False),
             "model_override": ("str?", None), "provider_override": ("str?", None),
             "clear_model_override": ("bool", False), "reasoning_effort": ("str?", None),
             "clear_reasoning_effort": ("bool", False)}                         # plugin_api.py:607-622
BOARD_CREATE_SPEC = {"slug": ("str", _REQ), "name": ("str?", None), "description": ("str?", None),
                     "icon": ("str?", None), "color": ("str?", None), "default_workdir": ("str?", None),
                     "project_id": ("str?", None), "project_profile": ("str?", None),
                     "switch": ("bool", False)}                                 # plugin_api.py:1360-1372
BOARD_PATCH_SPEC = {"name": ("str?", None), "description": ("str?", None), "icon": ("str?", None),
                    "color": ("str?", None), "default_workdir": ("str?", None), "project_id": ("str?", None),
                    "project_profile": ("str?", None)}                          # plugin_api.py:1375-1384
ORCH_SPEC = {"orchestrator_profile": ("str?", None), "default_assignee": ("str?", None),
             "auto_decompose": ("bool?", None), "auto_promote_children": ("bool?", None)}   # plugin_api.py:1704-1708


def _422(errors):
    return 422, {"detail": errors}


def _400(ctx: Ctx, exc) -> Exception:
    return ctx.http_error(400, str(exc))


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Request context: the per-agent plugin switch, boards, tasks
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _enabled(ctx: Ctx, profile) -> bool:
    """The per-request plugin gate (web_server_dashboard.py:1087-1101, 1263-1284) for one agent: Hermes Market's
    switch for the bundled ``kanban`` row (the global ``plugin kanban disable`` is the core gate)."""
    return bool(ctx.call_optional("market.is_enabled", profile, "kanban", default=True))


def _gate(ctx: Ctx, req: Req) -> None:
    if not _enabled(ctx, req.profile):
        raise ctx.http_error(404, "Plugin not found")


def _board(ctx: Ctx, g: dict, raw) -> str:
    """``_resolve_board`` (plugin_api.py:107-121); omitted → the current board (``kb.connect()``)."""
    if raw is None or raw == "":
        return _current(g)
    try:
        normed = _norm_slug(raw)
    except ValueError as exc:
        raise _400(ctx, exc) from None
    if normed and normed != DEFAULT_BOARD:
        b = g["boards"].get(normed)
        if b is None:
            raise ctx.http_error(404, f"board {normed!r} does not exist")
        if b["meta"]["archived"]:
            raise ctx.http_error(404, f"board {normed!r} is archived")
    return normed or DEFAULT_BOARD


def _store(ctx: Ctx, req: Req):
    g = _g(ctx)
    slug = _board(ctx, g, req.query("board"))
    return g, slug, g["boards"][slug]["db"]


def _task(ctx: Ctx, db: dict, tid: str) -> dict:
    t = db["tasks"].get(tid)
    if t is None:
        raise ctx.http_error(404, f"task {tid} not found")
    return t


def _existing_slug(ctx: Ctx, g: dict, slug: str) -> str:
    """``_existing_board_slug`` (plugin_api.py:124-129): an archived tombstone still exists."""
    try:
        normed = _norm_slug(slug)
    except ValueError as exc:
        raise _400(ctx, exc) from None
    if not normed or normed not in g["boards"]:
        raise ctx.http_error(404, f"board {slug!r} does not exist")
    return normed


def _int_path(ctx: Ctx, req: Req, name: str) -> int:
    raw = req.params[name]
    try:
        return int(raw)
    except ValueError:
        raise ctx.http_422(("path", name), "Input should be a valid integer, unable to parse string as an integer",
                           type="int_parsing") from None


def _on_disk(ctx: Ctx) -> list:
    return sorted(set(ctx.profiles()) | set(EXTRA_ON_DISK))


def _known_assignees(ctx: Ctx, db: dict) -> list:
    """``known_assignees`` (kanban_db.py:4016-4026): on-disk agents ∪ assignees on the board, with counts."""
    on_disk = set(_on_disk(ctx))
    counts: dict = {}
    for t in db["tasks"].values():
        if t["status"] != ARCHIVED and t["assignee"]:
            c = counts.setdefault(t["assignee"], {})
            c[t["status"]] = c.get(t["status"], 0) + 1
    return [{"name": n, "on_disk": n in on_disk, "counts": counts.get(n, {})} for n in sorted(on_disk | set(counts))]


def _roster(ctx: Ctx) -> list:
    """``list_profile_roster`` (plugin_api.py:1642-1653): every agent on disk, default first."""
    g = _g(ctx)
    names = _on_disk(ctx)
    names.sort(key=lambda n: (n != "default", n))
    out = []
    for name in names:
        prof = ctx.profile(name)
        desc = g["descriptions"].get(name)
        if prof is not None:
            skills = ctx.call_optional("skills.list", prof, default=None)
            count = len(skills) if isinstance(skills, list) else len(prof.skills)
            row = {"name": name, "is_default": name == "default", "model": prof.model or "",
                   "provider": prof.provider or "", "description": prof.description or "",
                   "description_auto": False, "skill_count": count}
        else:
            x = EXTRA_ON_DISK[name]
            row = {"name": name, "is_default": False, "model": x["model"], "provider": x["provider"],
                   "description": x["description"], "description_auto": False, "skill_count": x["skill_count"]}
        if desc is not None:
            row.update(description=desc["description"], description_auto=desc["description_auto"])
        out.append(row)
    return out


def _orch_view(ctx: Ctx, profile) -> dict:
    """``get_orchestration_settings`` (plugin_api.py:1722-1748): unset/unknown names resolve to the active agent."""
    o = ctx.state(profile)["orchestration"]
    on_disk = set(_on_disk(ctx))
    active = profile.name
    explicit = {k: (o.get(k) or "").strip() for k in ("orchestrator_profile", "default_assignee")}
    resolved = {k: (v if v and v in on_disk else active) for k, v in explicit.items()}
    return {"orchestrator_profile": explicit["orchestrator_profile"], "default_assignee": explicit["default_assignee"],
            "auto_decompose": bool(o.get("auto_decompose", True)),
            "auto_promote_children": bool(o.get("auto_promote_children", True)),
            "resolved_orchestrator_profile": resolved["orchestrator_profile"],
            "resolved_default_assignee": resolved["default_assignee"], "active_profile": active}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Exports, hooks, admin
# ─────────────────────────────────────────────────────────────────────────────────────────────

def summary(ctx: Ctx, board: str | None = None) -> dict:
    """Export ``kanban.summary``: running/ready/total for a board (default: the current one)."""
    g = _g(ctx)
    slug = board or _current(g)
    b = g["boards"].get(slug)
    tasks = [t for t in (b["db"]["tasks"].values() if b and b["db"] else []) if t["status"] != ARCHIVED]
    return {"board": slug, "running": sum(t["status"] == "running" for t in tasks),
            "ready": sum(t["status"] == "ready" for t in tasks), "total": len(tasks)}


def _profile_removed(ctx: Ctx, profile) -> None:
    """Cards keep the old assignee name (it now shows ``on_disk: false``); the stored description goes."""
    g = _g(ctx)
    if g:
        g["descriptions"].pop(profile.name, None)


def _profile_renamed(ctx: Ctx, profile, old: str) -> None:
    """Assignees, run profiles and board project owners follow the rename (``retarget_project_owner``,
    kanban_db_boards.py:110-119, for boards)."""
    g = _g(ctx)
    if not g:
        return
    if old in g["descriptions"]:
        g["descriptions"][profile.name] = g["descriptions"].pop(old)
    for b in g["boards"].values():
        if b["meta"].get("project_profile") == old:
            b["meta"]["project_profile"] = profile.name
        if b["db"] is None:
            continue
        for t in b["db"]["tasks"].values():
            if t["assignee"] == old:
                t["assignee"] = profile.name
        for r in b["db"]["runs"].values():
            if r["profile"] == old:
                r["profile"] = profile.name


ADMIN_USAGE = ("kanban move <task> <status> | worker <task> heartbeat|completed|blocked|crashed|gave_up|timed_out|"
               "block_loop_detected|stale | dispatch fail [times=N]|ok | board-archived <slug> | tick [board=] | "
               "dispatcher on|off | auto-finish <s>|off | aux ok|fail | many <n> [board=]")


async def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = _g(ctx)
    verb = args[0] if args else ""
    if verb == "move" and len(args) == 3:
        hit = _find(g, args[1])
        if hit is None:
            raise ValueError(f"no live card {args[1]!r}")
        slug, db, t = hit
        s = args[2]
        if s == "running":
            if t["status"] == "running":
                raise ValueError(f"{t['id']} is already running")
            _open_run(ctx, g, db, t)
            ok = True
        elif s == ARCHIVED:
            ok = _archive(ctx, db, t)
        elif s == "done":
            ok = _complete(ctx, db, t, summary="Marked done from the command line.")
        elif s in STATUSES:
            ok = _apply_status(ctx, db, t, s, {"block_reason": "Moved from the command line."}, f"unknown status: {s}")
        else:
            raise ValueError(f"unknown status {s!r} (one of {', '.join(STATUSES + (ARCHIVED,))})")
        if not ok:
            raise ValueError(_open_parent_refusal(db, t["id"], s) or f"move of {t['id']} to {s!r} refused from "
                                                                    "its current state")
        return {"task": t["id"], "board": slug, "status": t["status"], "latest_event_id": _latest_id(db)}
    if verb == "worker" and len(args) == 3:
        hit = _find(g, args[1])
        if hit is None:
            raise ValueError(f"no live card {args[1]!r}")
        slug, db, t = hit
        return _worker_outcome(ctx, g, slug, db, t, args[2])
    if verb == "dispatch" and args[1:] == ["fail"]:
        times = kw.get("times", "1")
        g["dispatch_fail"] = -1 if times == "*" else max(1, int(times))
        return {"dispatch_fail": g["dispatch_fail"]}
    if verb == "dispatch" and args[1:] == ["ok"]:
        g["dispatch_fail"] = 0
        return {"dispatch_fail": 0}
    if verb == "board-archived" and len(args) == 2:
        res = _remove_board(ctx, g, args[1], archive=True)
        closed = await _close_board_sockets(res["slug"], 1008, "board archived")
        return {"result": res, "sockets_closed": closed, "current": _current(g)}
    if verb == "tick" and len(args) == 1:
        slug = _board(ctx, g, kw.get("board")) if kw.get("board") else _current(g)
        return {"board": slug, "result": _dispatch(ctx, g, slug, g["boards"][slug]["db"])}
    if verb == "dispatcher" and args[1:] in (["on"], ["off"]):
        g["dispatcher"] = args[1] == "on"
        return {"dispatcher": g["dispatcher"]}
    if verb == "auto-finish" and len(args) == 2:
        g["auto_finish"] = 0.0 if args[1] == "off" else max(0.0, float(args[1]))
        return {"auto_finish": g["auto_finish"] or "off"}
    if verb == "aux" and args[1:] in (["ok"], ["fail"]):
        g["aux"] = args[1]
        return {"aux": g["aux"]}
    if verb == "many" and len(args) == 2:
        n = max(0, min(5000, int(args[1])))
        slug = _board(ctx, g, kw.get("board")) if kw.get("board") else DEFAULT_BOARD
        db = g["boards"][slug]["db"]
        rng = ctx.rng(slug, "many")
        verbs = ["Check", "Order", "Fix", "Plan", "Clean", "Book", "Sort", "Call", "Draft", "Review"]
        things = ["the gutters", "the dentist", "the groceries", "the car tyres", "the router", "the shed",
                  "the passport", "the taxes", "the bike", "the boiler", "the fridge", "the photos"]
        agents = [None] + sorted(ctx.profiles())
        now = _now(ctx)
        last_blocked = None
        for i in range(n):
            at = now - (n - i) * 30
            t = _new_task(ctx, g, slug, db, title=f"{rng.choice(verbs)} {rng.choice(things)} #{i + 1}",
                          assignee=rng.choice(agents), priority=rng.choice([0, 0, 0, 1, 2]), triage=False, at=at)
            target = rng.choice(["triage", "todo", "ready", "ready", "blocked", "done"])
            if target == "todo" and last_blocked is None:
                target = "triage"
            if target == "todo":                # waits on an open card, so a recompute keeps it in Todo
                db["links"].append((last_blocked, t["id"]))
                t["status"] = "todo"
                _event(ctx, db, t["id"], "dependency_wait", {"reason": "parent_not_done", "parent": last_blocked},
                       at=at)
            elif target == "blocked":           # a "blocked" event makes it sticky (kanban_db.py:1924-1949)
                t.update(status="blocked", block_recurrences=1)
                _event(ctx, db, t["id"], "blocked", {"reason": "Waiting on a reply.", "kind": None, "recurrences": 1,
                                                     "source_status": "ready"}, at=at)
                last_blocked = t["id"]
            elif target != "ready":
                t["status"] = target
                if target == "done":
                    t.update(completed_at=at + 15, result="Done.")
                _event(ctx, db, t["id"], "status", {"status": target, "requested_status": target}, at=at)
        return {"board": slug, "total": sum(1 for t in db["tasks"].values() if t["status"] != ARCHIVED),
                "latest_event_id": _latest_id(db)}
    raise ValueError(ADMIN_USAGE)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Declarations
# ─────────────────────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("summary", summary)
    reg.on_profile_removed(_profile_removed)
    reg.on_profile_renamed(_profile_renamed)

    def route(method: str, path: str):
        """A kanban route: the per-agent plugin gate runs first (plugin off for that agent → 404)."""
        def deco(fn):
            def gated(ctx: Ctx, req: Req):
                _gate(ctx, req)
                return fn(ctx, req)
            gated.__name__, gated.__doc__ = fn.__name__, fn.__doc__
            reg.rest(method, BASE + path)(gated)
            return fn
        return deco

    # ── reads ────────────────────────────────────────────────────────────────────────────────

    @route("GET", "/board")
    def get_board(ctx: Ctx, req: Req):
        """GET /board — plugin_api.py:335-421 (get_board; Desktop's board read). Columns from the workflow; queue
        columns by priority then age (list_tasks, kanban_db.py:1368-1398); done newest first; cards carry
        link_counts, comment_count, progress and (when present) diagnostics + warnings."""
        g = _g(ctx)
        tenant = req.query("tenant")
        include_archived = req.query_bool("include_archived", False)
        wf, step = req.query("workflow_template_id"), req.query("current_step_key")
        slug = _board(ctx, g, req.query("board"))
        db = g["boards"][slug]["db"]
        tasks = [t for t in db["tasks"].values()
                 if (include_archived or t["status"] != ARCHIVED) and (tenant is None or t["tenant"] == tenant)
                 and (wf is None or t["workflow_template_id"] == wf) and (step is None or t["current_step_key"] == step)]
        tasks.sort(key=lambda t: (-int(t["priority"] or 0), t["created_at"] or 0))
        link_counts: dict = {}
        for p, c in db["links"]:
            link_counts.setdefault(p, {"parents": 0, "children": 0})["children"] += 1
            link_counts.setdefault(c, {"parents": 0, "children": 0})["parents"] += 1
        comment_counts: dict = {}
        for c in db["comments"]:
            comment_counts[c["task_id"]] = comment_counts.get(c["task_id"], 0) + 1
        progress: dict = {}
        for p, c in db["links"]:
            if c in db["tasks"]:
                pr = progress.setdefault(p, {"done": 0, "total": 0})
                pr["total"] += 1
                pr["done"] += db["tasks"][c]["status"] == "done"
        columns = {s: [] for s in STATUSES}
        if include_archived:
            columns[ARCHIVED] = []
        for t in tasks:
            d = _task_dict(ctx, db, t, summary="preview")
            d["link_counts"] = dict(link_counts.get(t["id"], {"parents": 0, "children": 0}))
            d["comment_count"] = comment_counts.get(t["id"], 0)
            d["progress"] = dict(progress[t["id"]]) if t["id"] in progress else None
            _attach_diag(d, t)
            columns[t["status"] if t["status"] in columns else "todo"].append(d)
        columns["done"].sort(key=lambda d: d["id"], reverse=True)
        columns["done"].sort(key=lambda d: (d["completed_at"] is None, -(d["completed_at"] or 0)))
        tenants = sorted({t["tenant"] for t in db["tasks"].values() if t["tenant"] is not None})
        return {"columns": [{"name": n, "tasks": columns[n]} for n in columns], "tenants": tenants,
                "assignees": [a["name"] for a in _known_assignees(ctx, db)], "latest_event_id": _latest_id(db),
                "now": _now(ctx)}

    @route("GET", "/tasks/{task_id}")
    def get_task(ctx: Ctx, req: Req):
        """GET /tasks/{id} — plugin_api.py:424-456: the drawer (full summary, comments, events, attachments, links,
        link_tasks, child_results, runs filtered by run_state_type/name)."""
        g, slug, db = _store(ctx, req)
        rtype, rname = req.query("run_state_type"), req.query("run_state_name")
        if (rtype is None) ^ (rname is None):
            raise ctx.http_error(400, "run_state_type and run_state_name must be passed together or omitted")
        if rtype not in (None, "status", "outcome"):
            raise ctx.http_error(400, "run_state_type must be 'status' or 'outcome'")
        t = _task(ctx, db, req.params["task_id"])
        tid = t["id"]
        d = _task_dict(ctx, db, t, summary="full")
        _attach_diag(d, t)
        links = {"parents": _parents(db, tid), "children": _children(db, tid)}
        link_tasks = [{"id": x, "title": db["tasks"][x]["title"], "status": db["tasks"][x]["status"]}
                      for x in dict.fromkeys(links["parents"] + links["children"]) if x in db["tasks"]]
        child_results = [{"id": c, "title": db["tasks"][c]["title"], "status": db["tasks"][c]["status"],
                          "latest_summary": _latest_summary(db, c), "result": db["tasks"][c]["result"]}
                         for c in links["children"] if c in db["tasks"]]
        runs = sorted((r for r in db["runs"].values() if r["task_id"] == tid), key=lambda r: (r["started_at"], r["id"]))
        if rtype:
            runs = [r for r in runs if r[rtype] == rname]
        return {"task": d,
                "comments": [_comment_dict(c) for c in sorted((c for c in db["comments"] if c["task_id"] == tid),
                                                              key=lambda c: c["created_at"])],
                "events": [_event_dict(e) for e in _task_events(db, tid)],
                "attachments": [_att_dict(a) for a in sorted((a for a in db["attachments"].values()
                                                              if a["task_id"] == tid),
                                                             key=lambda a: (a["created_at"], a["id"]))],
                "links": links, "link_tasks": link_tasks, "child_results": child_results,
                "runs": [_run_dict(r) for r in runs]}

    @route("GET", "/tasks/{task_id}/attachments")
    def list_attachments(ctx: Ctx, req: Req):
        """GET /tasks/{id}/attachments — plugin_api.py:510-514."""
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        return {"attachments": [_att_dict(a) for a in sorted((a for a in db["attachments"].values()
                                                              if a["task_id"] == t["id"]),
                                                             key=lambda a: (a["created_at"], a["id"]))]}

    @route("GET", "/attachments/{attachment_id}")
    def download_attachment(ctx: Ctx, req: Req):
        """GET /attachments/{id} — plugin_api.py:558-573 (FileResponse: the bytes, its content type and an
        ``attachment`` Content-Disposition). The id is an int path param (422 otherwise)."""
        aid = _int_path(ctx, req, "attachment_id")
        g, slug, db = _store(ctx, req)
        a = db["attachments"].get(aid)
        if a is None:
            raise ctx.http_error(404, "attachment not found")
        return Raw(200, a["_data"], a["content_type"] or "application/octet-stream",
                   {"Content-Disposition": f'attachment; filename="{a["filename"]}"'})

    @route("GET", "/tasks/{task_id}/log")
    def task_log(ctx: Ctx, req: Req):
        """GET /tasks/{id}/log?tail= — plugin_api.py:1309-1320 + read_worker_log (kanban_db.py:3969-3992): the
        last ``tail`` bytes, skipping a partial first line; ``exists`` false when the card never spawned."""
        tail = req.query_int("tail", None, lo=1, hi=2_000_000)
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        text = db["logs"].get(t["id"])
        raw = text.encode("utf-8") if text is not None else b""
        content = text
        if text is not None and tail is not None and len(raw) > tail:
            chunk = raw[len(raw) - tail:]
            nl = chunk.find(b"\n")
            if 0 <= nl < len(chunk) - 1:
                chunk = chunk[nl + 1:]
            content = chunk.decode("utf-8", "replace")
        path = str(_board_dir(ctx, slug) / "logs" / f"{t['id']}.log")
        return {"task_id": t["id"], "path": path, "exists": text is not None, "size_bytes": len(raw),
                "content": content or "", "truncated": bool(tail and len(raw) > tail)}

    @route("GET", "/boards")
    def list_boards(ctx: Ctx, req: Req):
        """GET /boards?include_archived= — plugin_api.py:1498-1513 (list_boards + counts, total, is_current,
        default_workspace_kind, project_name, project_owner_missing)."""
        g = _g(ctx)
        include_archived = req.query_bool("include_archived", False)
        current = _current(g)
        out = []
        for slug in _ordered_boards(g, include_archived):
            b = g["boards"][slug]
            meta = dict(b["meta"])
            meta["db_path"] = _db_path(ctx, slug)
            meta["is_current"] = slug == current
            meta["counts"] = _board_counts(b)
            meta["total"] = sum(n for s, n in meta["counts"].items() if s != ARCHIVED)
            meta["default_workspace_kind"] = _workspace_kind(meta)
            meta["project_id"] = meta.get("project_id") or None
            meta["project_name"], meta["project_owner_missing"] = _project_name(
                ctx, req.profile, meta["project_id"], meta.get("project_profile"))
            out.append(meta)
        return {"boards": out, "current": current}

    @route("GET", "/stats")
    def stats(ctx: Ctx, req: Req):
        """GET /stats — plugin_api.py:1294-1298 + board_stats (kanban_db.py:3842-3879)."""
        g, slug, db = _store(ctx, req)
        live = [t for t in db["tasks"].values() if t["status"] != ARCHIVED]
        by_status: dict = {}
        by_assignee: dict = {}
        for t in live:
            by_status[t["status"]] = by_status.get(t["status"], 0) + 1
            if t["assignee"]:
                a = by_assignee.setdefault(t["assignee"], {})
                a[t["status"]] = a.get(t["status"], 0) + 1
        ready = [t["created_at"] for t in live if t["status"] == "ready" and t["created_at"] is not None]
        now = _now(ctx)
        return {"by_status": by_status, "by_assignee": by_assignee,
                "oldest_ready_age_seconds": (now - min(ready)) if ready else None, "now": now}

    @route("GET", "/assignees")
    def assignees(ctx: Ctx, req: Req):
        """GET /assignees — plugin_api.py:1301-1306 (known_assignees)."""
        g, slug, db = _store(ctx, req)
        return {"assignees": _known_assignees(ctx, db)}

    @route("GET", "/workflow")
    def workflow(ctx: Ctx, req: Req):
        """GET /workflow — plugin_api.py:1714-1719 → kanban_workflow.DEFAULT_WORKFLOW.to_dict() (:81-91)."""
        return {"columns": [{"key": k, "label": label, "icon": icon, "drag_target": drag}
                            for k, label, icon, drag in COLUMNS],
                "manual": {src: sorted(dsts) for src, dsts in MANUAL.items()}, "archived": ARCHIVED}

    @route("GET", "/config")
    def config(ctx: Ctx, req: Req):
        """GET /config — plugin_api.py:1203-1215 (``dashboard.kanban`` of the scoped agent)."""
        c = ctx.state(req.profile)["config"]
        return {"default_tenant": c.get("default_tenant") or "", "lane_by_profile": bool(c.get("lane_by_profile", True)),
                "include_archived_by_default": bool(c.get("include_archived_by_default", False)),
                "render_markdown": bool(c.get("render_markdown", True))}

    @route("GET", "/orchestration")
    def get_orchestration(ctx: Ctx, req: Req):
        """GET /orchestration — plugin_api.py:1722-1748."""
        return _orch_view(ctx, req.profile)

    @route("GET", "/profiles")
    def profiles(ctx: Ctx, req: Req):
        """GET /profiles — plugin_api.py:1642-1653: the assignee roster (every agent on disk)."""
        return {"profiles": _roster(ctx)}

    @route("GET", "/projects")
    def projects(ctx: Ctx, req: Req):
        """GET /projects?all_agents= — plugin_api.py:1480-1495: the scoped agent's live projects, or every served
        agent's tagged with its owner."""
        if req.query_bool("all_agents", False):
            out = []
            for name in sorted(ctx.profiles()):
                for p in ctx.state(ctx.profile(name))["projects"]:
                    out.append({"id": p["id"], "name": p["name"], "profile": name})
            return {"projects": out}
        return {"projects": [{"id": p["id"], "slug": p["slug"], "name": p["name"],
                              "primary_path": p["primary_path"] or "", "icon": p["icon"] or "",
                              "color": p["color"] or ""} for p in ctx.state(req.profile)["projects"]]}

    @route("GET", "/diagnostics")
    def diagnostics(ctx: Ctx, req: Req):
        """GET /diagnostics?severity= — plugin_api.py:935-971: cards with an active diagnostic, highest severity
        first, then most recent."""
        g, slug, db = _store(ctx, req)
        sev = req.query("severity")
        floor = SEVERITY_ORDER.index(sev) if sev in SEVERITY_ORDER else 0
        rows = []
        for t in db["tasks"].values():
            if t["status"] == ARCHIVED or not t["_diag"]:
                continue
            keep = [copy.deepcopy(d) for d in t["_diag"]
                    if not sev or SEVERITY_ORDER.index(d["severity"]) >= floor]
            if keep:
                keep.sort(key=lambda d: -SEVERITY_ORDER.index(d["severity"]))
                rows.append({"task_id": t["id"], "task_title": t["title"], "task_status": t["status"],
                             "task_assignee": t["assignee"], "diagnostics": keep})
        rows.sort(key=lambda r: (-SEVERITY_ORDER.index(r["diagnostics"][0]["severity"]),
                                 -(r["diagnostics"][0]["last_seen_at"] or 0)))
        return {"diagnostics": rows, "count": sum(len(r["diagnostics"]) for r in rows)}

    @route("GET", "/workers/active")
    def workers(ctx: Ctx, req: Req):
        """GET /workers/active — plugin_api.py:974-987: open runs with a worker pid on running cards."""
        g, slug, db = _store(ctx, req)
        out = []
        for r in sorted(db["runs"].values(), key=lambda r: r["started_at"]):
            t = db["tasks"].get(r["task_id"])
            if r["ended_at"] is None and r["worker_pid"] is not None and t and t["status"] == "running":
                out.append({"run_id": r["id"], "task_id": t["id"], "task_title": t["title"], "task_status": t["status"],
                            "task_assignee": t["assignee"], "profile": r["profile"], "worker_pid": r["worker_pid"],
                            "started_at": r["started_at"], "claim_lock": r["claim_lock"],
                            "claim_expires": r["claim_expires"], "last_heartbeat_at": r["last_heartbeat_at"],
                            "max_runtime_seconds": r["max_runtime_seconds"]})
        return {"workers": out, "count": len(out), "checked_at": _now(ctx)}

    @route("GET", "/runs/{run_id}")
    def get_run(ctx: Ctx, req: Req):
        """GET /runs/{id} — plugin_api.py:990-994; 404 ``run N not found``."""
        rid = _int_path(ctx, req, "run_id")
        g, slug, db = _store(ctx, req)
        r = db["runs"].get(rid)
        if r is None:
            raise ctx.http_error(404, f"run {rid} not found")
        return {"run": _run_dict(r)}

    @route("GET", "/runs/{run_id}/inspect")
    def inspect_run(ctx: Ctx, req: Req):
        """GET /runs/{id}/inspect — plugin_api.py:997-1032: invented psutil numbers for a live run;
        ``{alive:false, reason}`` once it ended."""
        rid = _int_path(ctx, req, "run_id")
        g, slug, db = _store(ctx, req)
        r = db["runs"].get(rid)
        if r is None:
            raise ctx.http_error(404, f"run {rid} not found")
        if r["ended_at"] is not None:
            return {"run_id": rid, "alive": False, "reason": "run already ended"}
        if r["worker_pid"] is None:
            return {"run_id": rid, "alive": False, "reason": "no worker_pid recorded"}
        rng = ctx.rng("inspect", rid)
        return {"run_id": rid, "alive": True, "pid": r["worker_pid"], "cpu_percent": round(rng.uniform(0.5, 9.5), 1),
                "memory_rss_bytes": rng.randint(90, 240) * 1024 * 1024,
                "memory_vms_bytes": rng.randint(400, 900) * 1024 * 1024, "num_threads": rng.randint(6, 14),
                "num_fds": rng.randint(18, 40), "status": "sleeping", "create_time": float(r["started_at"]),
                "cmdline": ["hermes", "--profile", r["profile"] or "default", "kanban", "worker", r["task_id"]]}

    @route("GET", "/home-channels")
    def home_channels(ctx: Ctx, req: Req):
        """GET /home-channels?task_id= — plugin_api.py:1250-1262: the scoped agent's home channels and whether
        the card is subscribed to each."""
        homes = ctx.state(req.profile)["home_channels"]
        subscribed = set()
        tid = req.query("task_id")
        if tid:
            g, slug, db = _store(ctx, req)
            subscribed = {(s["platform"], s["chat_id"], s["thread_id"] or "") for s in db["subs"] if s["task_id"] == tid}
        return {"home_channels": [{**h, "subscribed": (h["platform"], h["chat_id"], h["thread_id"]) in subscribed}
                                  for h in sorted(homes, key=lambda h: h["platform"])]}

    @route("GET", "/model-options")
    def model_options(ctx: Ctx, req: Req):
        """GET /model-options — plugin_api.py:1337-1357: providers with curated models (the real one may refresh
        provider catalogs over the network; Tier B1 under the read-only guard)."""
        return {"providers": copy.deepcopy([p for p in ctx.state(req.profile)["models"] if p["models"]])}

    # ── task writes ──────────────────────────────────────────────────────────────────────────

    @route("POST", "/tasks")
    def create_task(ctx: Ctx, req: Req):
        """POST /tasks — plugin_api.py:480-507 (CreateTaskBody :459-477, create_task kanban_db.py:1116-1288):
        {task[, warning]}; the warning when a ready card with an agent would sit with no dispatcher."""
        vals, errors = _body(req, CREATE_SPEC)
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        try:
            t = _new_task(ctx, g, slug, db, created_by=HOST_USER, requester=req.profile.name, **vals)
        except ValueError as exc:
            raise _400(ctx, exc) from None
        out = {"task": _task_dict(ctx, db, t)}
        if t["status"] == "ready" and t["assignee"] and not g["dispatcher"]:
            out["warning"] = DISPATCH_OFF_WARNING
        ctx.log("NOTE", "card created", board=slug, task=t["id"], status=t["status"])
        return out

    @route("PATCH", "/tasks/{task_id}")
    def update_task(ctx: Ctx, req: Req):
        """PATCH /tasks/{id} — plugin_api.py:745-769 (assignee, status via _patch_status :691-708, overrides,
        priority, title/body). 400 rejected verb, 409 refused transition (blocking parents named)."""
        vals, errors = _body(req, UPDATE_SPEC)
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        tid = t["id"]
        s = vals["status"]
        deferred = s == "review" and vals["assignee"] is not None
        if vals["assignee"] is not None and not deferred:
            try:
                _assign(ctx, db, t, vals["assignee"] or None)
            except RuntimeError as exc:
                raise ctx.http_error(409, str(exc)) from None
        if s is not None:
            if s == ARCHIVED:
                ok = _archive(ctx, db, t)
            else:
                try:
                    ok = _apply_status(ctx, db, t, s, vals, f"unknown status: {s}")
                except (_Rejected, ValueError) as exc:
                    raise _400(ctx, exc) from None
                if s == "review" and ok and deferred and not vals["assignee"]:
                    _assign(ctx, db, t, None)
            if not ok:
                blockers = _blocking_ready(db, tid) if s == "ready" else []
                if blockers:
                    names = ", ".join(f"{p['title']!r} ({p['id']}, status={p['status']})" for p in blockers)
                    raise ctx.http_error(409, f"Cannot move to 'ready': blocked by parent(s) not done — {names}")
                raise ctx.http_error(409, _open_parent_refusal(db, tid, s)
                                     or f"status transition to {s!r} not valid from current state")
        if vals["clear_model_override"] or vals["model_override"] is not None:
            model = None if vals["clear_model_override"] else (vals["model_override"] or "").strip() or None
            provider = (vals["provider_override"] or "").strip() or None
            if provider and not model:
                raise ctx.http_error(400, "provider_override requires a model_override")
            if t["status"] == ARCHIVED:
                raise ctx.http_error(400, f"cannot set model override on archived task {tid}")
            t.update(model_override=model, provider_override=provider if model else None)
            _event(ctx, db, tid, "model_override_set", {"model": model, "provider": provider if model else None})
        if vals["clear_reasoning_effort"] or vals["reasoning_effort"] is not None:
            effort = None if vals["clear_reasoning_effort"] else (vals["reasoning_effort"] or "").strip().lower() or None
            if effort is not None and effort != "none" and effort not in EFFORTS:
                raise ctx.http_error(400, f"reasoning_effort must be one of {', '.join(('none',) + EFFORTS)}, "
                                          f"got {vals['reasoning_effort']!r}")
            if t["status"] == ARCHIVED:
                raise ctx.http_error(400, f"cannot set reasoning effort on archived task {tid}")
            t["reasoning_effort"] = effort
            _event(ctx, db, tid, "reasoning_effort_set", {"reasoning_effort": effort})
        if vals["priority"] is not None:
            t["priority"] = int(vals["priority"])
            _event(ctx, db, tid, "reprioritized", {"priority": int(vals["priority"])})
        if vals["title"] is not None or vals["body"] is not None:
            if vals["title"] is not None:
                if not vals["title"].strip():
                    raise ctx.http_error(400, "title cannot be empty")
                t["title"] = vals["title"].strip()
            if vals["body"] is not None:
                t["body"] = vals["body"]
            _event(ctx, db, tid, "edited", None)
        ctx.log("NOTE", "card updated", board=slug, task=tid, status=t["status"],
                fields=",".join(k for k, v in vals.items() if v not in (None, False)) or "-")
        return {"task": _task_dict(ctx, db, t)}

    @route("DELETE", "/tasks/{task_id}")
    def delete_task(ctx: Ctx, req: Req):
        """DELETE /tasks/{id} — plugin_api.py:772-777 + delete_task (kanban_db.py:3803-3811): hard delete with its
        links, comments, events, runs and notify subscriptions (attachments rows stay, as in Hermes); NO event."""
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        if tid not in db["tasks"]:
            raise ctx.http_error(404, f"task {tid} not found")
        del db["tasks"][tid]
        db["links"] = [(p, c) for p, c in db["links"] if tid not in (p, c)]
        db["comments"] = [c for c in db["comments"] if c["task_id"] != tid]
        db["events"] = [e for e in db["events"] if e["task_id"] != tid]
        db["runs"] = {k: r for k, r in db["runs"].items() if r["task_id"] != tid}
        db["subs"] = [s for s in db["subs"] if s["task_id"] != tid]
        db["logs"].pop(tid, None)
        _recompute(ctx, db)
        ctx.log("NOTE", "card deleted", board=slug, task=tid)
        return {"deleted": True, "task_id": tid}

    @route("POST", "/tasks/bulk")
    def bulk(ctx: Ctx, req: Req):
        """POST /tasks/bulk — plugin_api.py:883-932: the same patch per id; failures inline, never fatal."""
        vals, errors = _body(req, BULK_SPEC)
        if errors:
            return _422(errors)
        ids = [i for i in vals["ids"] if i]
        if not ids:
            raise ctx.http_error(400, "ids is required")
        g, slug, db = _store(ctx, req)
        results = []
        for tid in ids:
            entry = {"id": tid, "ok": True}
            t = db["tasks"].get(tid)
            try:
                if t is None:
                    entry.update(ok=False, error="not found")
                else:
                    if vals["archive"] and not _archive(ctx, db, t):
                        entry.update(ok=False, error="archive refused")
                    if vals["status"] is not None and not vals["archive"]:
                        s = vals["status"]
                        if not _apply_status(ctx, db, t, s, vals, f"unknown status {s!r}"):
                            entry.update(ok=False, error=_open_parent_refusal(db, tid, s) or f"transition to {s!r} refused")
                    if vals["assignee"] is not None:
                        try:
                            if vals["reclaim_first"]:
                                _reclaim(ctx, db, t, reason="reassign")
                            _assign(ctx, db, t, vals["assignee"] or None)
                        except RuntimeError as exc:
                            entry.update(ok=False, error=str(exc))
                    if vals["priority"] is not None:
                        t["priority"] = int(vals["priority"])
                        _event(ctx, db, tid, "reprioritized", {"priority": int(vals["priority"])})
            except Exception as exc:     # one bad id never kills the batch (incl. a rejected status)
                entry.update(ok=False, error=str(exc))
            results.append(entry)
        return {"results": results}

    @route("POST", "/tasks/{task_id}/comments")
    def add_comment(ctx: Ctx, req: Req):
        """POST /tasks/{id}/comments — plugin_api.py:855-862: 400 ``body is required`` (before the board is
        opened); author = the client's name or the host's OS user (loopback)."""
        vals, errors = _body(req, {"body": ("str", _REQ), "author": ("str?", None)})
        if errors:
            return _422(errors)
        if not vals["body"].strip():
            raise ctx.http_error(400, "body is required")
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        author = (vals["author"] or "").strip() or HOST_USER
        _add_comment(ctx, db, t, author, vals["body"])
        ctx.log("NOTE", "comment added", board=slug, task=t["id"], length=len(vals["body"]))
        return {"ok": True}

    @route("POST", "/links")
    def add_link(ctx: Ctx, req: Req):
        """POST /links — plugin_api.py:870-874 + link_tasks (kanban_db.py:1480-1536): {ok, gated}."""
        vals, errors = _body(req, {"parent_id": ("str", _REQ), "child_id": ("str", _REQ)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        try:
            gated = _link(ctx, db, vals["parent_id"], vals["child_id"])
        except ValueError as exc:
            raise _400(ctx, exc) from None
        return {"ok": True, "gated": gated}

    @route("DELETE", "/links")
    def delete_link(ctx: Ctx, req: Req):
        """DELETE /links?parent_id=&child_id= — plugin_api.py:877-880 + unlink_tasks (kanban_db.py:1557-1569)."""
        missing = [n for n in ("parent_id", "child_id") if req.query(n) is None]
        if missing:
            return 422, {"detail": [{"type": "missing", "loc": ["query", n], "msg": "Field required", "input": None}
                                    for n in missing]}
        g, slug, db = _store(ctx, req)
        p, c = req.query("parent_id"), req.query("child_id")
        removed = (p, c) in db["links"]
        if removed:
            db["links"].remove((p, c))
            _event(ctx, db, c, "unlinked", {"parent": p, "child": c})
            _recompute(ctx, db)
        return {"ok": removed}

    @route("POST", "/tasks/{task_id}/attachments")
    def upload(ctx: Ctx, req: Req):
        """POST /tasks/{id}/attachments — plugin_api.py:517-555: multipart ``file`` (+ ``uploaded_by``); 413 over
        25 MB, 400 for a name with nothing usable left, 422 without a file part."""
        ctype = (req.header("content-type") or "").lower()
        form = req.form() if ctype.startswith(("multipart/form-data", "application/x-www-form-urlencoded")) else {}
        f = form.get("file")
        if not isinstance(f, dict):
            return 422, {"detail": [{"type": "missing", "loc": ["body", "file"], "msg": "Field required",
                                     "input": None}]}
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        try:
            _safe_name(f["filename"])
        except ValueError as exc:
            raise _400(ctx, exc) from None
        if len(f["data"]) > MAX_ATTACHMENT:
            raise ctx.http_error(413, f"attachment exceeds {MAX_ATTACHMENT // (1024 * 1024)} MB limit")
        by = form.get("uploaded_by") if isinstance(form.get("uploaded_by"), str) else None
        a = _add_attachment(ctx, slug, db, t, f["filename"], f["content_type"], f["data"],
                            (by or "").strip() or HOST_USER)
        ctx.log("NOTE", "attachment stored (memory)", board=slug, task=t["id"], size=a["size"])
        return {"attachment": _att_dict(a)}

    @route("DELETE", "/attachments/{attachment_id}")
    def remove_attachment(ctx: Ctx, req: Req):
        """DELETE /attachments/{id} — plugin_api.py:576-582 + delete_attachment (kanban_db.py:1757-1774)."""
        aid = _int_path(ctx, req, "attachment_id")
        g, slug, db = _store(ctx, req)
        a = db["attachments"].pop(aid, None)
        if a is None:
            raise ctx.http_error(404, "attachment not found")
        _event(ctx, db, a["task_id"], "attachment_removed", {"filename": a["filename"]})
        return {"ok": True, "id": aid}

    @route("POST", "/tasks/{task_id}/reassign")
    def reassign(ctx: Ctx, req: Req):
        """POST /tasks/{id}/reassign — plugin_api.py:1093-1116 + reassign_task (kanban_db.py:2460-2475). The body's
        ``profile`` is the new assignee and must also be the ticket's home (core guard, market-plugins-kanban
        §0.9), so Capiz sends ``?profile=<assignee>``. 409 for an unknown id or a card still running."""
        vals, errors = _body(req, {"profile": ("str?", None), "reclaim_first": ("bool", False),
                                   "reason": ("str?", None)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        t = db["tasks"].get(tid)
        ok = False
        if t is not None:
            if vals["reclaim_first"]:
                _reclaim(ctx, db, t, reason=vals["reason"] or "reassign")
            try:
                ok = _assign(ctx, db, t, vals["profile"] or None)
            except RuntimeError:
                ok = False
        if not ok:
            raise ctx.http_error(409, f"cannot reassign {tid}: unknown id, or still running (pass reclaim_first=true "
                                      "to release the claim first)")
        return {"ok": True, "task_id": tid, "assignee": vals["profile"] or None}

    @route("POST", "/tasks/{task_id}/reclaim")
    def reclaim(ctx: Ctx, req: Req):
        """POST /tasks/{id}/reclaim — plugin_api.py:1062-1069 (reclaim_task, kanban_db.py:2424-2457)."""
        vals, errors = _body(req, {"reason": ("str?", None)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        t = db["tasks"].get(tid)
        if t is None or not _reclaim(ctx, db, t, reason=vals["reason"]):
            raise ctx.http_error(409, f"cannot reclaim {tid}: not in a claimable state (not running, or unknown id)")
        return {"ok": True, "task_id": tid}

    @route("POST", "/runs/{run_id}/terminate")
    def terminate(ctx: Ctx, req: Req):
        """POST /runs/{id}/terminate — plugin_api.py:1039-1055: reclaim through the run; 409 once it ended."""
        rid = _int_path(ctx, req, "run_id")
        vals, errors = _body(req, {"reason": ("str?", None)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        r = db["runs"].get(rid)
        if r is None:
            raise ctx.http_error(404, f"run {rid} not found")
        if r["ended_at"] is not None:
            raise ctx.http_error(409, f"run {rid} already ended")
        t = db["tasks"].get(r["task_id"])
        if t is None or not _reclaim(ctx, db, t, reason=vals["reason"]):
            raise ctx.http_error(409, f"cannot terminate run {rid}: task {r['task_id']} is no longer in a reclaimable "
                                      "state")
        return {"ok": True, "run_id": rid, "task_id": r["task_id"]}

    @route("POST", "/tasks/{task_id}/specify")
    def specify(ctx: Ctx, req: Req):
        """POST /tasks/{id}/specify — plugin_api.py:1079-1084 + specify_triage_task (kanban_db.py:3681-3735): a
        triage card gets a tighter title/body and moves to todo (then ready when nothing blocks it). Non-OK is a
        200 with ``ok:false`` and a reason. The aux-model text is canned."""
        vals, errors = _body(req, {"author": ("str?", None)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        t = db["tasks"].get(tid)
        if g["aux"] == "fail":
            return {"ok": False, "task_id": tid, "reason": "auxiliary model unavailable", "new_title": None}
        if t is None:
            return {"ok": False, "task_id": tid, "reason": "task not found", "new_title": None}
        if t["status"] != "triage":
            return {"ok": False, "task_id": tid, "reason": f"task is {t['status']!r}, not triage", "new_title": None}
        new_title = f"{t['title']}: first steps agreed"
        t.update(title=new_title, body=((t["body"] or "").rstrip() + "\n\nSteps:\n1. Gather what is needed.\n"
                                        "2. Do the work.\n3. Report back on the card.").lstrip(), status="todo")
        if vals["author"] and vals["author"].strip():
            db["comment_seq"] += 1
            db["comments"].append({"id": db["comment_seq"], "task_id": tid, "author": vals["author"].strip(),
                                   "body": "Specified — updated title, body and promoted to todo.",
                                   "created_at": _now(ctx)})
        _event(ctx, db, tid, "specified", {"changed_fields": ["title", "body"]})
        _recompute(ctx, db)
        return {"ok": True, "task_id": tid, "reason": "", "new_title": new_title}

    @route("POST", "/tasks/{task_id}/decompose")
    def decompose(ctx: Ctx, req: Req):
        """POST /tasks/{id}/decompose — plugin_api.py:1691-1701 (kanban_decompose.py:113-298): a triage card fans
        out into two child cards that it then waits on. Canned plan; ``ok:false`` inline on refusal."""
        vals, errors = _body(req, {"author": ("str?", None)})
        if errors:
            return _422(errors)
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        t = db["tasks"].get(tid)
        base = {"task_id": tid, "fanout": False, "child_ids": [], "new_title": None}
        if g["aux"] == "fail":
            return {"ok": False, **base, "reason": "auxiliary model unavailable"}
        if t is None or t["status"] != "triage":
            return {"ok": False, **base, "reason": "task already decomposed or moved out of triage"}
        orch = _orch_view(ctx, req.profile)
        kids = []
        for n, title in enumerate((f"Research: {t['title']}", f"Do it: {t['title']}")):
            kid = _new_task(ctx, g, slug, db, title=title, assignee=t["assignee"] or orch["resolved_default_assignee"],
                            tenant=t["tenant"], parents=tuple(kids[:1]) if n else (), created_by=vals["author"]
                            or HOST_USER)
            kids.append(kid["id"])
        for kid in kids:
            db["links"].append((kid, tid))
        t.update(status="todo", assignee=orch["resolved_orchestrator_profile"])
        _event(ctx, db, tid, "decomposed", {"child_ids": kids})
        return {"ok": True, "task_id": tid, "reason": f"decomposed into {len(kids)} children", "fanout": True,
                "child_ids": kids, "new_title": None}

    def _estimate(ctx: Ctx, title, body):
        """``_run_estimate`` (plugin_api.py:1144-1192): never raises; a canned, length-based guess."""
        g = _g(ctx)
        if not (title or "").strip():
            return {"ok": False, "reason": "a title is required to estimate"}
        if g["aux"] == "fail":
            return {"ok": False, "reason": "LLM error: APIConnectionError"}
        size = len(title) + len(body or "")
        complexity = "S" if size < 60 else "M" if size < 200 else "L"
        return {"ok": True, "est_tokens": 18000 + size * 240, "complexity": complexity,
                "rationale": {"S": "A small, well-defined job.", "M": "A few steps with some reading.",
                              "L": "Broad; expect several rounds."}[complexity], "model": "mock-aux-small"}

    @route("POST", "/estimate")
    def estimate_text(ctx: Ctx, req: Req):
        """POST /estimate — plugin_api.py:1125-1128 (before a card exists)."""
        vals, errors = _body(req, {"title": ("str", ""), "body": ("str?", None)})
        if errors:
            return _422(errors)
        return _estimate(ctx, vals["title"], vals["body"])

    @route("POST", "/tasks/{task_id}/estimate")
    def estimate_task(ctx: Ctx, req: Req):
        """POST /tasks/{id}/estimate — plugin_api.py:1131-1136; 404 for an unknown card."""
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        return _estimate(ctx, t["title"], t["body"])

    def _home(ctx: Ctx, profile, platform: str, detail: str) -> dict:
        h = next((x for x in ctx.state(profile)["home_channels"] if x["platform"] == platform), None)
        if h is None:
            raise ctx.http_error(404, detail)
        return dict(h)

    @route("POST", "/tasks/{task_id}/home-subscribe/{platform}")
    def subscribe(ctx: Ctx, req: Req):
        """POST /tasks/{id}/home-subscribe/{platform} — plugin_api.py:1265-1279 (idempotent)."""
        platform = req.params["platform"]
        home = _home(ctx, req.profile, platform,
                     f"No home channel configured for platform {platform!r}. Set one from the messenger via /sethome, "
                     f"or configure gateway.platforms.{platform}.home_channel in config.yaml.")
        g, slug, db = _store(ctx, req)
        t = _task(ctx, db, req.params["task_id"])
        key = (t["id"], platform, home["chat_id"], home["thread_id"] or None)
        if not any((s["task_id"], s["platform"], s["chat_id"], s["thread_id"]) == key for s in db["subs"]):
            db["subs"].append({"task_id": t["id"], "platform": platform, "chat_id": home["chat_id"],
                               "thread_id": home["thread_id"] or None, "notifier_profile": req.profile.name})
        return {"ok": True, "task_id": t["id"], "home_channel": home}

    @route("DELETE", "/tasks/{task_id}/home-subscribe/{platform}")
    def unsubscribe(ctx: Ctx, req: Req):
        """DELETE /tasks/{id}/home-subscribe/{platform} — plugin_api.py:1282-1291."""
        platform = req.params["platform"]
        home = _home(ctx, req.profile, platform, f"No home channel configured for platform {platform!r}.")
        g, slug, db = _store(ctx, req)
        tid = req.params["task_id"]
        db["subs"] = [s for s in db["subs"] if not (s["task_id"] == tid and s["platform"] == platform
                                                   and s["chat_id"] == home["chat_id"]
                                                   and s["thread_id"] == (home["thread_id"] or None))]
        return {"ok": True, "task_id": tid, "home_channel": home}

    @route("POST", "/dispatch")
    def dispatch(ctx: Ctx, req: Req):
        """POST /dispatch?dry_run=&max=&board= — plugin_api.py:1323-1334 (dispatch_once): claims ready cards with
        an agent. ``kanban dispatch fail`` → an unhandled error: 500 ``Internal Server Error`` as plain text."""
        dry_run = req.query_bool("dry_run", False)
        max_n = req.query_int("max", None)
        g, slug, db = _store(ctx, req)
        if g["dispatch_fail"]:
            if g["dispatch_fail"] > 0:
                g["dispatch_fail"] -= 1
            ctx.log("NOTE", "dispatch failed (scenario)", board=slug)
            return Raw(500, "Internal Server Error", "text/plain; charset=utf-8")
        res = _dispatch(ctx, g, slug, db, dry_run=dry_run, max_n=max_n)
        ctx.log("NOTE", "dispatch", board=slug, dry_run=dry_run, spawned=len(res["spawned"]))
        return res

    # ── boards ───────────────────────────────────────────────────────────────────────────────

    def _workdir(ctx: Ctx, raw: str) -> str:
        """``_validate_workdir`` (plugin_api.py:1516-1523); invented project folders count as existing."""
        p = os.path.expanduser(raw)
        if not os.path.isabs(p):
            raise ctx.http_error(400, "Project directory must be an absolute path.")
        known = {pr["primary_path"] for fx in PROFILE_FIXTURES.values() for pr in fx["projects"]}
        for prof in ctx.profiles().values():
            st = ctx.state(prof)
            known.update(pr["primary_path"] for pr in (st["projects"] if st else []))
        if p.rstrip("/") not in known and not os.path.isdir(p):
            raise ctx.http_error(400, "Project directory must be an existing directory.")
        return p.rstrip("/") or "/"

    def _resolve_project(ctx: Ctx, req: Req, ref, owner):
        """``_resolve_project`` (plugin_api.py:1406-1425): (id, primary_path, owner) or 400."""
        if not ref or not str(ref).strip():
            return None, None, None
        owner = _canon(owner)
        p = _project(owner or req.profile.name, ref, ctx) if (owner is None or ctx.profile(owner) is not None) else None
        if p is None:
            raise ctx.http_error(400, f"project {ref!r} does not exist")
        return p["id"], p["primary_path"] or None, owner

    @route("POST", "/boards")
    def create_board(ctx: Ctx, req: Req):
        """POST /boards — plugin_api.py:1526-1541 + create_board (kanban_db_boards.py:122-141): idempotent on the
        slug (given fields are written over the existing board; an archived slug is created again, empty)."""
        vals, errors = _body(req, BOARD_CREATE_SPEC)
        if errors:
            return _422(errors)
        g = _g(ctx)
        workdir = _workdir(ctx, vals["default_workdir"]) if vals["default_workdir"] else None
        pid, primary, owner = _resolve_project(ctx, req, vals["project_id"], vals["project_profile"])
        if primary and not workdir:
            workdir = primary
        try:
            if not vals["slug"].strip():
                raise ValueError("board slug is required")
            normed = _norm_slug(vals["slug"])
        except ValueError as exc:
            raise _400(ctx, exc) from None
        b = g["boards"].get(normed)
        if b is None:
            b = g["boards"][normed] = _new_board(normed, created_at=_now(ctx))
        elif b["meta"]["archived"] or b["db"] is None:
            b["meta"]["archived"] = False
            b["db"] = _new_store()
        meta = b["meta"]
        if vals["name"] is not None:
            meta["name"] = vals["name"].strip() or _display_name(normed)
        for k in ("description", "icon", "color"):
            if vals[k] is not None:
                meta[k] = vals[k]
        if workdir is not None:
            meta["default_workdir"] = workdir
        if pid is not None:
            meta["project_id"], meta["project_profile"] = pid, owner or None
        if not meta.get("created_at"):
            meta["created_at"] = _now(ctx)
        if vals["switch"]:
            g["current"] = normed
        ctx.log("NOTE", "board created", board=normed)
        return {"board": _annotate(ctx, req.profile, normed, b), "current": _current(g)}

    @route("PATCH", "/boards/{slug}")
    def rename_board(ctx: Ctx, req: Req):
        """PATCH /boards/{slug} — plugin_api.py:1544-1566 + write_board_metadata (kanban_db_boards.py:72-107):
        ``None`` = unchanged, ``""`` = clear; the slug never changes."""
        vals, errors = _body(req, BOARD_PATCH_SPEC)
        if errors:
            return _422(errors)
        g = _g(ctx)
        normed = _existing_slug(ctx, g, req.params["slug"])
        workdir = None
        if vals["default_workdir"] is not None:
            raw = vals["default_workdir"].strip()
            workdir = _workdir(ctx, raw) if raw else ""
        pid, owner = None, None
        if vals["project_id"] is not None:
            if vals["project_id"].strip():
                pid, primary, owner = _resolve_project(ctx, req, vals["project_id"], vals["project_profile"])
                if primary and workdir is None:
                    workdir = primary
            else:
                pid = ""
        meta = g["boards"][normed]["meta"]
        if vals["name"] is not None:
            meta["name"] = vals["name"].strip() or _display_name(normed)
        for k in ("description", "icon", "color"):
            if vals[k] is not None:
                meta[k] = vals[k]
        if workdir is not None:
            meta["default_workdir"] = workdir or None
        if pid is not None:
            meta["project_id"] = pid or None
            meta["project_profile"] = (owner or None) if pid else None
        return {"board": _annotate(ctx, req.profile, normed, g["boards"][normed])}

    @route("DELETE", "/boards/{slug}")
    def delete_board(ctx: Ctx, req: Req):
        """DELETE /boards/{slug}?delete= — plugin_api.py:1569-1574 + remove_board (kanban_db_boards.py:168-215);
        400 for ``default`` or an unknown board. Open sockets of an archived board stay open and quiet (Hermes's
        tail keeps reading the moved file)."""
        hard = req.query_bool("delete", False)
        g = _g(ctx)
        try:
            res = _remove_board(ctx, g, req.params["slug"], archive=not hard)
        except ValueError as exc:
            raise _400(ctx, exc) from None
        ctx.log("NOTE", "board removed", board=res["slug"], action=res["action"])
        return {"result": res, "current": _current(g)}

    @route("POST", "/boards/{slug}/switch")
    def switch_board(ctx: Ctx, req: Req):
        """POST /boards/{slug}/switch — plugin_api.py:1623-1631 (CLI parity; Desktop and Capiz pick boards
        client-side)."""
        g = _g(ctx)
        normed = _existing_slug(ctx, g, req.params["slug"])
        g["current"] = normed
        return {"current": normed}

    @route("POST", "/boards/{slug}/export")
    def export_board(ctx: Ctx, req: Req):
        """POST /boards/{slug}/export — plugin_api.py:1591-1606 + kanban_transfer.export_board (:114-179). No file
        is written: the export is remembered in memory under the returned path."""
        vals, errors = _body(req, {"output": ("str", ""), "attachments": ("bool", True), "logs": ("bool", False)})
        if errors:
            return _422(errors)
        g = _g(ctx)
        slug = req.params["slug"]
        b = g["boards"].get(slug)
        if b is None or b["db"] is None:
            raise ctx.http_error(404, f"board {slug!r} does not exist")
        output = vals["output"].strip() or str(_root(ctx) / "kanban" / "board-exports" /
                                               f"{slug}-{time.strftime('%Y%m%d-%H%M%S')}.tar.gz")
        db = b["db"]
        counts = {"tasks": len(db["tasks"]), "task_links": len(db["links"]), "task_comments": len(db["comments"]),
                  "task_events": len(db["events"]), "task_runs": len(db["runs"]),
                  "task_attachments": len(db["attachments"]) if vals["attachments"] else 0}
        g["exports"][output] = {"board": slug, "meta": copy.deepcopy(b["meta"]), "db": copy.deepcopy(db),
                                "exported_at": _now(ctx)}
        return {"board": slug, "archive": output, "size": 4096 + 512 * sum(counts.values()), "counts": counts}

    @route("POST", "/boards/import")
    def import_board(ctx: Ctx, req: Req):
        """POST /boards/import — plugin_api.py:1609-1620 + kanban_transfer.import_board (:303-392): a NEW board
        (a taken slug gets ``-2``, ``-3``…); only a path this mock exported can be imported (404 otherwise)."""
        vals, errors = _body(req, {"archive": ("str", _REQ), "slug": ("str?", None), "switch": ("bool", False)})
        if errors:
            return _422(errors)
        g = _g(ctx)
        archive = vals["archive"].strip()
        if not archive:
            raise ctx.http_error(400, "archive path is required")
        src = g["exports"].get(archive)
        if src is None:
            raise ctx.http_error(404, f"archive not found: {archive}")
        try:
            requested = _norm_slug((vals["slug"] or "").strip() or src["board"]) or src["board"]
        except ValueError as exc:
            raise _400(ctx, exc) from None
        target, n = requested, 2
        while target in g["boards"]:
            target = f"{requested}-{n}"
            n += 1
        b = g["boards"][target] = {"meta": dict(copy.deepcopy(src["meta"]), slug=target, archived=False,
                                                created_at=_now(ctx)), "db": copy.deepcopy(src["db"])}
        for t in b["db"]["tasks"].values():
            if t["status"] == "running":
                t["status"] = "ready"
                t["current_run_id"] = None
                _clear_claim(t)
        if vals["switch"]:
            g["current"] = target
        db = b["db"]
        counts = {"tasks": len(db["tasks"]), "task_links": len(db["links"]), "task_comments": len(db["comments"]),
                  "task_events": len(db["events"]), "task_runs": len(db["runs"]),
                  "task_attachments": len(db["attachments"])}
        return {"board": target, "requested_board": requested, "renamed": target != requested,
                "name": b["meta"]["name"], "path": str(_board_dir(ctx, target)), "db_path": _db_path(ctx, target),
                "source": {"board": src["board"], "exported_at": src["exported_at"], "hermes_version": "1.0.7"},
                "counts": counts, "attachments_restored": len(db["attachments"]), "tasks_parked": 0, "warnings": [],
                "current": _current(g)}

    # ── orchestration and the roster ─────────────────────────────────────────────────────────

    @route("PUT", "/orchestration")
    def put_orchestration(ctx: Ctx, req: Req):
        """PUT /orchestration — plugin_api.py:1764-1789: only the fields sent are written (the scoped agent's
        config.yaml); agent names must exist (400 ``profile 'x' does not exist``); answers as GET."""
        vals, errors = _body(req, ORCH_SPEC)
        if errors:
            return _422(errors)
        o = ctx.state(req.profile)["orchestration"]
        on_disk = set(_on_disk(ctx))
        for key in ("orchestrator_profile", "default_assignee"):
            if vals[key] is not None:
                name = vals[key].strip()
                if name and name not in on_disk:
                    raise ctx.http_error(400, f"profile '{name}' does not exist")
        for key in ("orchestrator_profile", "default_assignee"):
            if vals[key] is not None:
                o[key] = vals[key].strip()
        for key in ("auto_decompose", "auto_promote_children"):
            if vals[key] is not None:
                o[key] = bool(vals[key])
        ctx.log("NOTE", "orchestration saved", profile=req.profile.name)
        return _orch_view(ctx, req.profile)

    @route("PATCH", "/profiles/{profile_name}")
    def describe(ctx: Ctx, req: Req):
        """PATCH /profiles/{name} — plugin_api.py:1656-1672: set or clear an agent's description
        (``description_auto: false``); 404 for an agent not on disk."""
        vals, errors = _body(req, {"description": ("str?", None)})
        if errors:
            return _422(errors)
        name = req.params["profile_name"]
        canon = name.strip().lower()            # normalize_profile_name (profiles.py:372-395)
        if canon not in _on_disk(ctx):
            raise ctx.http_error(404, f"profile '{name}' not found")
        text = (vals["description"] or "").strip()
        _g(ctx)["descriptions"][canon] = {"description": text, "description_auto": False}
        return {"ok": True, "profile": canon, "description": text}

    @route("POST", "/profiles/{profile_name}/describe-auto")
    def describe_auto(ctx: Ctx, req: Req):
        """POST /profiles/{name}/describe-auto — plugin_api.py:1675-1684 (profile_describer): an aux-model
        description (canned), ``description_auto: true``; a manual one is kept unless ``overwrite``."""
        vals, errors = _body(req, {"overwrite": ("bool", False)})
        if errors:
            return _422(errors)
        g = _g(ctx)
        name = req.params["profile_name"].strip().lower()
        if name not in _on_disk(ctx):
            return {"ok": False, "profile": name, "reason": f"profile '{name}' does not exist", "description": None}
        if g["aux"] == "fail":
            return {"ok": False, "profile": name, "reason": "auxiliary model unavailable", "description": None}
        row = next(r for r in _roster(ctx) if r["name"] == name)
        if row["description"] and not row["description_auto"] and not vals["overwrite"] \
                and name in g["descriptions"]:
            return {"ok": False, "profile": name, "reason": "has a hand-written description (pass overwrite)",
                    "description": row["description"]}
        model = row["model"] or "its default model"
        text = f"Good at everyday jobs with its {row['skill_count']} skills; runs on {model}."
        g["descriptions"][name] = {"description": text, "description_auto": True}
        return {"ok": True, "profile": name, "reason": "", "description": text}

    # ── the event socket ─────────────────────────────────────────────────────────────────────

    @reg.ws(BASE + "/events", gate=_enabled)
    async def events(ctx: Ctx, sock):
        """WS /events?board=&since= — plugin_api.py:1891-1936 (stream_events), _since_param :1792-1806,
        _ws_board/_ws_board_live :1809-1826, _EventTail :1829-1888. The core gate already checked the header ticket,
        Origin, ?profile= and the per-agent Market switch (403 handshakes, web_server_dashboard.py:1122-1180)."""
        g = _g(ctx)
        raw = sock.query("board")
        try:
            normed = _norm_slug(raw) if raw else None
        except ValueError:
            normed = None                       # a malformed slug is ignored: the current board streams
        if normed is not None and normed != DEFAULT_BOARD and not _live(g, normed):
            await sock.close(1008, "board archived or unknown")
            return
        slug = normed or _current(g)
        db = g["boards"][slug]["db"]
        since_raw = sock.query("since")
        try:
            since = max(0, int(since_raw)) if since_raw is not None and str(since_raw).strip() else None
        except (TypeError, ValueError):
            since = None
        cursor = since if since is not None else _latest_id(db)
        _SOCKS[sock.id] = (sock, slug, db)
        ctx.log("WS", "kanban events open", board=slug, since=since, profile=sock.profile.name)
        interval = max(0.02, POLL_S * ctx.gw.speed)
        try:
            while not sock.closed:
                await sock.recv_json(timeout=interval)          # client messages only show a disconnect
                if ctx.global_state() is not g:
                    await sock.close(1012, "kanban store reset (mock)")
                    return
                b = g["boards"].get(slug)
                if b is None or b["db"] is not db:
                    continue                                    # archived/deleted under us: quiet, like Hermes
                new = [e for e in db["events"] if e["id"] > cursor][:PAGE]
                if new:
                    cursor = new[-1]["id"]
                    await sock.send_json({"events": [_ws_event(e) for e in new], "cursor": cursor})
        finally:
            _SOCKS.pop(sock.id, None)
