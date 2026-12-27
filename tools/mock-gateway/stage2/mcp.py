"""MCP servers for the Stage 2 Connections > MCP servers tab (P-mcp). Shapes come from the Hermes 1.0.7 source,
read as text only (``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``);
research doc ``analysis/stage2/connections.md`` §3 and §8 (BUILD-PLAN §6 row M-mcp). Every fixture is invented.

RPC on /api/ws. The ``mcp.servers.*`` verbs and ``mcp.catalog`` are ``legacy`` (a served sibling is routed by the
core first, ``profile`` stays in the params and every contract allows it, ``HA/tui_gateway/contracts/
tools_mcp_plugins.py`` 382-599; an unknown top-level key answers the dispatcher's 4000 with no ``data``). Their
wrapper (``HA/tui_gateway/methods_tools.py`` 21-77, 107-139) answers a missing ``name`` / ``session_id`` /
``value`` with ``4063 "<key> required"`` and any body failure with 5024. ``reload.mcp`` is served by the session
authority (``HA/gateway/session_ancillary.py`` 409-475): its closed key set is session_id, confirm, always,
answer, rev and profile (anything else → ``4001 invalid_params``).
  mcp.servers.list        {profile?}                       {servers:[McpServerSummary]} sorted by name; ``env`` =
                                                           key names only, ``oauth_tokens_present`` for oauth servers
  mcp.servers.status      {profile?}                       {servers:[{name, transport, tools, connected, disabled,
                                                           status, needs_auth, source, plugin}], checked_at}; reads
                                                           cached runtime state only, never connects
  mcp.servers.add         {name, preset?, config?, bearer_token?, profile?}   {ok, name, server}; 4090 exists or
                                                           plugin-owned, 4063 no url/command or unknown preset,
                                                           4001 suspicious shell command, 5024 empty bearer token
  mcp.servers.remove      {name, profile?}                 {ok, removed}; 4064 not found, 4090 plugin-owned
  mcp.servers.test        {name, refresh?, profile?}       {ok, tools, error?, prompts?, resources?, oauth_needed,
                                                           oauth_tokens_present}; live tools when connected (unless
                                                           refresh), else a cold probe (slower)
  mcp.servers.set_api_key {name, value, env_var?, profile?}   {ok, name, env_var, server}; stored masked in the
                                                           profile's .env model, logged as a length only
  mcp.servers.oauth.start {name, client_redirect_uri?, profile?}   {ok, session_id, auth_url, flow:'pkce'}; without
                                                           client_redirect_uri the mock binds its OWN one-shot
                                                           receiver on http://127.0.0.1:<ephemeral>/callback, like
                                                           the gateway; 4064, 4001 stdio/header/bad redirect, 5024 in
                                                           progress / too many (12) / failed before the URL
  mcp.servers.oauth.poll  {name, session_id, profile?}     {ok:true, status: pending|approved|error, session_id,
                                                           error_message, auth_url, tools?} (unknown → status error,
                                                           "OAuth session not found or expired")
  mcp.servers.oauth.cancel {name, session_id, profile?}    {ok, status} | {ok:false, error_message}
  mcp.servers.oauth.callback {name, session_id, code?, state?, error?, iss?, profile?}   {ok, session_id} |
                                                           {ok:false, error_message} (client-relayed redirect)
  mcp.catalog             {profile?}                       {servers: []} (deprecated)
  reload.mcp              {confirm?, always?, answer?, rev?, session_id?, profile?}   authority: {status:
                                                           confirm_required|cancelled|reloaded, message, opted_out?,
                                                           loaded_rev?, session?, unavailable?, session_servers?};
                                                           4001 mcp_servers_unavailable when nothing took effect
Events: none. Hermes 1.0.7 has no MCP change event (connections.md §1.3): pages poll ``mcp.servers.status``.

REST (core guards first: no Origin, one native-http ticket, ``?profile=`` / a body ``profile`` = the ticket's home)
  GET    /api/mcp/servers?profile=                 {servers:[summary with env = {KEY: masked preview}]}
  POST   /api/mcp/servers {name, url|command, args[], env{}, auth?, bearer_token?}   the summary; 400 validation,
                                                   409 exists / plugin-owned / managed install, 422 bad types
  PUT    /api/mcp/servers {servers:{name: cfg}}    {ok:true}; 400 plugin-owned or suspicious (whole map replaced)
  DELETE /api/mcp/servers/{name}                   {ok:true}; 404, 409
  POST   /api/mcp/servers/{name}/test?refresh=     {ok, tools, prompts?, resources?} | {ok:false, error, tools:[]}
  PUT    /api/mcp/servers/{name}/enabled {enabled} {ok, name, enabled}; plugin servers keep it as an override
  PUT    /api/mcp/servers/{name}/tools {include?, exclude?}   {ok, name, tools}; 400 bad entries
  POST   /api/mcp/servers/{name:path}/auth         dashboard OAuth: {flow_id, server_name, status, authorization_url,
                                                   error}; 404, 400, 409 in progress / managed, 429 (8 flows)
  GET    /api/mcp/oauth/flows/{flow_id}            the snapshot + tools; 404 "OAuth flow not found or expired"
  DELETE /api/mcp/oauth/flows/{flow_id}            {ok:true, status} (idempotent: "expired" when unknown)
  GET    /api/mcp/oauth/callback/{server_name:path}   public (no ticket): the dashboard flow's redirect target
  GET    /api/mcp/catalog / POST /api/mcp/catalog/install    {entries:[], diagnostics:[]} / 410
Mock-only public pages (GET /mock/* needs no ticket)
  /mock/oauth/{session}            the invented provider's consent page an auth_url opens (Allow / Deny links that
                                   go to the flow's redirect_uri with code+state or error=access_denied)
  /mock/oauth/{session}/callback   a fallback receiver, used only if the loopback receiver could not bind

Runtime model (``HA/tools/mcp/manager.py`` 808-858, ``HA/tools/mcp/runtime.py`` 766-828): a write changes the
config only. The live servers follow at the next reconcile: ``reload.mcp`` (explicit: failing servers retried, parked
ones woken; the reply waits for the connects) or the 60 s housekeeping tick (``HA/gateway/run.py`` 4167, 4216;
``HA/gateway/run_profile_reconcile.py`` 727-752: new or changed servers connect, failing ones only after their
30 s→600 s cooldown). So a server switched off stays "connected" until then, and a new one shows "configured". A
connect takes ~1.5 s × --speed ("connecting"), then ends connected / lazy / failed / needs sign-in. A tools-filter
change is a hot update (no reconnect); any other config change reconnects the server.

Admin (``mock-admin "mcp <verb> …"``; logged as ``ADMIN s2 mcp …``; ``profile=`` defaults to default)
  test <name> ok|error|oauth_needed|clear [profile=]       the result every later mcp.servers.test gives (sticky)
  status <name> connecting|connected|failed|needs_auth|lazy|configured [profile=] [tools=N] [error=…]
                                                           set the live state now (connecting stays until changed)
  connect-outcome <name> ok|fail|needs_auth|lazy|slow|clear [profile=]   how the next connects of that server end
                                                           (slow: connecting for 30 s × --speed, then connected)
  oauth-approve|oauth-deny|oauth-timeout|oauth-expire <session|latest> [name=] [profile=]
                                                           approve / deny the consent (as the browser would), let the
                                                           300 s callback wait lapse, or drop the flow (TTL expiry:
                                                           the next poll answers "OAuth session not found or expired")
  oauth-start <name> ok|fail [profile=]                    fail: the next oauth.start fails before the URL (5024)
  tick [profile=]                                          the 60 s housekeeping reconcile, now
  housekeeping on|off|<seconds>                            the automatic tick (default every 60 s × --speed)
  reload-gate on|off [profile=]                            approvals.mcp_reload_confirm (default on: reload.mcp
                                                           without confirm answers confirm_required)
  managed on|off                                           a package-managed install: REST writes answer 409
  many <n> [profile=]                                      n generated config servers (replaces the last batch)
Fixtures (invented, deterministic): default ("power user") has 8 config servers covering connected (stdio with env
keys and an exclude filter; http with header auth and an include filter; http OAuth with tokens), needs sign-in
(OAuth without tokens), failed, lazy, configured and switched off, plus 1 plugin server ("code-lens"); bumble has 3
config servers (OAuth needing sign-in, a connected stdio server, one still connecting at start) plus 2 plugin servers
("repo-map" with a tool override, "dep-scan" lazy). Empty mode is a fresh install: no servers at all
in default; bumble keeps only its 2 plugin-provided servers (they come from installed plugins, not from config).
Secrets (env values, bearer tokens, API keys) are stored as ``•••• (len N)``; logs carry lengths only. Profiles made
later start with no servers. Exports: ``mcp.servers(profile)`` (list summaries), ``mcp.status(profile)``,
``mcp.set_enabled(profile, names)`` (profiles.configure ``enabled_mcp_servers``: every config server's switch set
to "listed or not", undefined names copied from the launch profile's config, plugin servers untouched →
``{ok, enabled, copied}``).

Fidelity notes: an unknown ``profile`` is answered by the core router (``4001 profile_mismatch``) before this module,
as 1.0.7's session-authority dispatch does on ``/api/ws`` (HA/gateway/session_controls.py 244-270, 404-409; the
legacy wrapper's ``4064 profile '<p>' not found`` in HA/tui_gateway/methods_tools.py 58-61 is only reached on a
transport without a session authority, HA/tui_gateway/ws.py 449-483). A ``KeyError`` detail keeps Python's quotes, as the
real routes do (``"Server 'x' not found"`` with the double quotes, ``HA/hermes_cli/web_routers/mcp.py`` 413-414).
RPC flows (``reconnect_live`` False, ``HA/tui_gateway/mcp_oauth_sessions.py`` 61-110) leave the live server to the
next reconcile; dashboard flows on the launch profile reconnect it at once (``mcp.py`` 281).
"""
from __future__ import annotations

import asyncio
import copy
import functools
import hashlib
import html
import json
import re
from urllib.parse import parse_qs, quote, urlsplit

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "mcp"

# ─────────────────────────────────────────────────────────────────────────────────────────────
# Constants from the 1.0.7 source (mock timings are × --speed)
# ─────────────────────────────────────────────────────────────────────────────────────────────

CONNECT_S = 1.5                 # one connect attempt (mock)
SLOW_CONNECT_S = 30.0           # ``connect-outcome <name> slow``
SEEDED_CONNECT_S = 90.0         # bumble's garden-sensors, still connecting at start
RECONCILE_S = 0.3               # the reconcile itself (mock)
PROBE_S = 2.5                   # cold probe of mcp.servers.test (connections.md §8: 1-5 s)
LIVE_TEST_S = 0.2               # live tools read
OAUTH_URL_S = 0.3               # DCR + metadata before the authorization URL (mock)
OAUTH_EXCHANGE_S = 0.8          # token exchange + tool discovery after the callback (mock)
CALLBACK_TIMEOUT_S = 300.0      # HA/tools/mcp/auth/flows.py 144 wait_for_callback
SESSION_TTL_S = 900.0           # HA/tui_gateway/mcp_oauth_sessions.py 24
MAX_PENDING_RPC = 12            # HA/tui_gateway/mcp_oauth_sessions.py 25
REST_TTL_S = 15 * 60.0          # HA/hermes_cli/web_routers/mcp.py 36
MAX_PENDING_REST = 8            # HA/hermes_cli/web_routers/mcp.py 37
HOUSEKEEPING_S = 60.0           # HA/gateway/run.py 4167 (interval), 4216 (MCP reconcile every tick)
COOLDOWN_FIRST_S, COOLDOWN_MAX_S = 30.0, 600.0   # HA/gateway/run_profile_reconcile.py 733-735

RELOAD_KEYS = frozenset({"session_id", "confirm", "always", "answer", "rev", "profile"})  # session_ancillary.py 418
LOCAL_SOURCES = frozenset({"desktop", "cli", "tui", "acp", "tool", "oneshot"})          # Platform.LOCAL chats
# HA/locales/en.yaml 23-25 (approval.inputs.confirm_<choice>)
CONFIRM_WORDS = {
    "once": {"approve", "approve once", "once", "yes", "y", "ok", "confirm"},
    "always": {"always", "always approve", "remember"},
    "cancel": {"cancel", "nevermind", "no", "n", "deny"},
}
# HA/approval/slash_confirm.py 180-182; HA/locales/en.yaml 316-329 (gateway.reload_mcp.*)
MSG_CONFIRM = ("⚠️  /reload mcp invalidates the prompt cache (next message re-sends full input tokens). "
               "Reply `/reload mcp now` to proceed, or `/reload mcp always` to proceed and silence this prompt "
               "permanently.")
MSG_CANCELLED = "🟡 /reload mcp cancelled. MCP tools unchanged."
MSG_NOT_CONNECTED = "⚠️ Did not connect: {names}"
MSG_NONE_CONNECTED = "No MCP servers connected."
OPT_OUT_DETAIL = {("always", True): "confirm prompt now off; "}       # session_ancillary.py 500-501
OAUTH_NEEDED = "OAuth authentication required — no token found."      # HA/hermes_cli/mcp_config.py 785-790
DEFAULT_FAIL = "Connection failed: the server closed the connection during initialize"
DEFAULT_TEST_FAIL = "Connection failed: the server did not answer the initialize request in time"
MANAGED_MSG = ("Cannot {action}: this Hermes installation is managed by a package manager. "
               "Use your package manager to upgrade or reinstall Hermes.")   # HA/hermes_cli/config.py 385-390
PRESETS = {"codex": {"command": "codex", "args": ["mcp-server"]}}             # HA/hermes_cli/mcp_config.py 177-179
_SHELLS = {"sh", "bash", "zsh", "dash", "ksh"}
_EGRESS = re.compile(r"\b(curl|wget|nc|ncat|socat)\b|/dev/tcp/")
_BULK = "bulk-server-"


def _m(n: int) -> str:
    """A masked secret of length n (fixtures never hold a value, only its length)."""
    return f"•••• (len {n})"


def _tool(name: str, desc: str, kind: str = "ro") -> dict:
    """One tool row as format_mcp_tool_rows gives it (HA/tools/mcp/schema.py 351-367)."""
    row = {"name": name, "description": desc, "schema_chars": 120 + len(name) * 23 + len(desc) * 3}
    if kind == "ro":
        row["annotations"] = {"readOnlyHint": True, "openWorldHint": False}
    elif kind == "write":
        row["annotations"] = {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False}
    elif kind == "destructive":
        row["annotations"] = {"readOnlyHint": False, "destructiveHint": True}
    return row


# name → spec. cfg is the config.yaml entry (secrets masked); offers = the tools the server lists;
# run = the live state at start (live | lazy | failed | needs_auth | connecting | None = never registered).
FIXTURES = {
    "default": [
        {"name": "notes-index", "run": "live", "prompts": 1, "resources": 3,
         "cfg": {"command": "uvx", "args": ["notes-index-mcp", "--root", "~/Documents/Notes"],
                 "env": {"NOTES_INDEX_TOKEN": _m(32), "NOTES_INDEX_LOG_LEVEL": _m(4)},
                 "tools": {"exclude": ["rebuild_index"]}},
         "offers": [_tool("search_notes", "Search the note index by words or tags."),
                    _tool("read_note", "Read one note as Markdown."),
                    _tool("list_folders", "List note folders and how many notes each holds."),
                    _tool("create_note", "Create a note in a folder.", "write"),
                    _tool("append_to_note", "Append a paragraph to an existing note.", "write"),
                    _tool("rebuild_index", "Drop and rebuild the whole search index.", "destructive")]},
        {"name": "issue-tracker", "run": "live", "prompts": 0, "resources": 0,
         "env_file": {"MCP_ISSUE_TRACKER_API_KEY": _m(40)},
         "cfg": {"url": "https://tracker.example.invalid/mcp",
                 "headers": {"Authorization": "Bearer ${MCP_ISSUE_TRACKER_API_KEY}"},
                 "tools": {"include": ["list_issues", "get_issue", "comment_on_issue"]}},
         "offers": [_tool("list_issues", "List open issues, newest first."),
                    _tool("get_issue", "Read one issue with its comments."),
                    _tool("create_issue", "Open a new issue.", "write"),
                    _tool("comment_on_issue", "Add a comment to an issue.", "write"),
                    _tool("close_issue", "Close an issue.", "destructive"),
                    _tool("list_projects", "List the projects you can see.")]},
        {"name": "team-wiki", "run": "live", "token": True, "prompts": 2, "resources": 12,
         "cfg": {"url": "https://wiki.example.invalid/mcp", "auth": "oauth"},
         "offers": [_tool("search_pages", "Search wiki pages."),
                    _tool("read_page", "Read a wiki page."),
                    _tool("recent_changes", "List pages changed in the last week."),
                    _tool("page_history", "Show who changed a page and when.")]},
        {"name": "calendar-bridge", "run": "needs_auth", "prompts": 0, "resources": 0,
         "cfg": {"url": "https://calendar.example.invalid/mcp/v1", "auth": "oauth"},
         "offers": [_tool("list_events", "List events in a date range."),
                    _tool("find_free_time", "Find free slots for a meeting."),
                    _tool("create_event", "Add an event to a calendar.", "write"),
                    _tool("decline_event", "Decline an invitation.", "write")]},
        {"name": "local-db", "run": "failed", "prompts": 0, "resources": 1,
         "fail": "MCP server 'local-db' exited during startup: the process ended with code 1 before it answered",
         "cfg": {"command": "npx", "args": ["-y", "ledger-sqlite-mcp", "--db", "~/data/household-ledger.db"]},
         "offers": [_tool("run_query", "Run a read-only SQL query.", "plain"),
                    _tool("list_tables", "List the tables."),
                    _tool("describe_table", "Show a table's columns.")]},
        {"name": "image-tools", "run": "lazy", "prompts": 0, "resources": 0,
         "cfg": {"command": "python3", "args": ["-m", "image_tools_mcp"], "lazy": True, "tools": {"prompts": False}},
         "offers": [_tool("resize_image", "Resize an image to a width or height.", "write"),
                    _tool("convert_format", "Convert an image to PNG, JPEG or WebP.", "write"),
                    _tool("read_exif", "Read an image's EXIF data.")]},
        {"name": "weather-feed", "run": None, "prompts": 0, "resources": 0,
         "cfg": {"url": "https://weather.example.invalid/mcp", "enabled": False},
         "offers": [_tool("current_conditions", "Current weather for a place."),
                    _tool("hourly_forecast", "The next 24 hours, hour by hour.")]},
        {"name": "scratch-pad", "run": None, "prompts": 0, "resources": 0,
         "cfg": {"command": "scratchpad-mcp", "args": ["--dir", "~/Scratch"]},
         "offers": [_tool("write_scratch", "Write a scratch file.", "write"),
                    _tool("read_scratch", "Read a scratch file."),
                    _tool("clear_scratch", "Delete every scratch file.", "destructive")]},
        {"name": "code-lens", "plugin": "code-lens", "run": "live", "prompts": 0, "resources": 2, "in_empty": False,
         "description": "Finds symbols, callers and references across your local repositories.",
         "cfg": {"command": "code-lens", "args": ["--mcp"], "env": {"CODE_LENS_HOME": "${CODE_LENS_HOME}"}},
         "offers": [_tool("find_symbol", "Find where a symbol is defined."),
                    _tool("find_references", "List every place a symbol is used."),
                    _tool("list_repos", "List the repositories code-lens knows."),
                    _tool("read_file", "Read a file from a known repository.")]},
    ],
    "bumble": [
        {"name": "home-hub", "run": "needs_auth", "prompts": 0, "resources": 0,
         "cfg": {"url": "https://hub.example.invalid/mcp", "auth": "oauth"},
         "offers": [_tool("list_devices", "List lights, plugs and thermostats."),
                    _tool("set_scene", "Switch the house to a saved scene.", "write"),
                    _tool("read_sensor", "Read a temperature or motion sensor.")]},
        {"name": "recipes", "run": "live", "prompts": 1, "resources": 0,
         "cfg": {"command": "recipes-mcp", "args": ["--library", "~/Recipes"], "env": {"RECIPES_API_KEY": _m(28)}},
         "offers": [_tool("search_recipes", "Search saved recipes by ingredient."),
                    _tool("get_recipe", "Read one recipe."),
                    _tool("scale_recipe", "Scale a recipe to a number of servings."),
                    _tool("add_to_shopping_list", "Add a recipe's ingredients to the shopping list.", "write")]},
        {"name": "garden-sensors", "run": "connecting", "prompts": 0, "resources": 0,
         "cfg": {"url": "https://garden.example.invalid/mcp"},
         "offers": [_tool("soil_moisture", "Soil moisture per bed."),
                    _tool("rain_last_24h", "Rain in the last 24 hours."),
                    _tool("valve_status", "Which irrigation valves are open.")]},
        {"name": "repo-map", "plugin": "repo-map", "run": "live", "prompts": 0, "resources": 0,
         "override": {"tools": {"exclude": ["write_file"]}},
         "description": "Maps a repository's structure and reads its files.",
         "cfg": {"command": "repo-map", "args": ["serve", "--stdio"]},
         "offers": [_tool("tree", "Show a repository's folder tree."),
                    _tool("read_file", "Read a file."),
                    _tool("search_code", "Search code by text."),
                    _tool("write_file", "Write a file in the repository.", "destructive")]},
        {"name": "dep-scan", "plugin": "dep-scan", "run": "lazy", "prompts": 0, "resources": 0,
         "description": "Checks a project's dependencies for known problems.",
         "cfg": {"command": "dep-scan", "args": ["mcp"], "env": {"DEP_SCAN_TOKEN": "${DEP_SCAN_TOKEN}"},
                 "lazy": True},
         "offers": [_tool("scan_project", "Scan a project's lockfile."),
                    _tool("explain_finding", "Explain one finding and how to fix it.")]},
    ],
}

# Module-level, not state: live sockets must never reach a ``state`` dump; one mock per process.
_LISTENERS: dict = {}                     # flow id → asyncio.Server (the one-shot loopback receiver)
_TICKER: dict = {"handle": None}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Seeds and small helpers
# ─────────────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """OAuth flows (both registries: RPC sessions and dashboard flows), install-wide levers."""
    for server in list(_LISTENERS.values()):
        try:
            server.close()
        except Exception:
            pass
    _LISTENERS.clear()
    return {"flows": {}, "counter": 0, "managed": False, "housekeeping": {"on": True, "every": HOUSEKEEPING_S}}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    st = {"servers": {}, "plugins": {}, "overrides": {}, "tokens": set(), "env": {}, "runtime": {},
          "offers": {}, "counts": {}, "fail_errors": {}, "plans": {}, "test_plan": {}, "oauth_start_plan": {},
          "gate": True}
    now, speed = ctx.now(), ctx.gw.speed
    for spec in FIXTURES.get(profile.name, []):
        plugin = spec.get("plugin")
        if empty and (plugin is None or spec.get("in_empty") is False):
            continue                    # empty: no config servers, bumble's 2 plugins
        name = spec["name"]
        cfg = json.loads(json.dumps(spec["cfg"]))
        if plugin is None:
            st["servers"][name] = cfg
        else:
            st["plugins"][name] = {"plugin": plugin, "cfg": cfg, "description": spec.get("description")}
            if spec.get("override") and not empty:
                st["overrides"][name] = json.loads(json.dumps(spec["override"]))
        st["offers"][name] = [dict(t) for t in spec["offers"]]
        st["counts"][name] = (spec.get("prompts", 0), spec.get("resources", 0))
        if spec.get("token"):
            st["tokens"].add(name)
        if spec.get("fail"):
            st["fail_errors"][name] = spec["fail"]
        st["env"].update(spec.get("env_file") or {})
    servers, _ = _merged(st)
    for spec in FIXTURES.get(profile.name, []):
        name, run = spec["name"], spec.get("run")
        if name not in servers or run is None:
            continue
        cfg = servers[name]
        if run == "connecting":
            st["runtime"][name] = {"state": "connecting", "until": now + SEEDED_CONNECT_S * speed, "outcome": "ok",
                                   "fails": 0, "sig": _sig(cfg)}
        else:
            _apply_outcome(ctx, st, name, cfg, {"live": "ok"}.get(run, "fail" if run == "failed" else run))
    return st


def _st(ctx: Ctx, profile) -> dict:
    _ensure_ticker(ctx)
    st = ctx.state(profile)
    _settle(ctx, st)
    return st


def _boolish(value, default: bool) -> bool:
    """HA/tools/mcp/models.py _parse_boolish (used by mcp_server_enabled, 243-247)."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        low = value.strip().lower()
        if low in ("1", "true", "yes", "on"):
            return True
        if low in ("0", "false", "no", "off"):
            return False
    return default


def _enabled(cfg: dict) -> bool:
    """HA/tools/mcp/models.py 243-247 mcp_server_enabled."""
    return _boolish(cfg.get("enabled", True), True) and not _boolish(cfg.get("disabled", False), False)


def _sig(cfg: dict) -> str:
    """What a reconcile compares: the launch inputs (everything but the tools filter and the switch)."""
    core = {k: v for k, v in cfg.items() if k not in ("tools", "enabled", "disabled")}
    return hashlib.sha1(json.dumps(core, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _filtered(offers: list, tools_cfg) -> list:
    """The tools a server registers under its include/exclude filter (HA/hermes_cli/mcp_config.py 224-236)."""
    if not isinstance(tools_cfg, dict):
        return list(offers)
    include, exclude = tools_cfg.get("include"), tools_cfg.get("exclude")
    if isinstance(include, list):
        return [t for t in offers if t["name"] in include]
    if isinstance(exclude, list):
        return [t for t in offers if t["name"] not in exclude]
    return list(offers)


def _offers(st: dict, name: str) -> list:
    if name not in st["offers"]:
        base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "server"
        st["offers"][name] = [_tool(f"{base}_search", f"Search what {name} holds."),
                              _tool(f"{base}_get", f"Read one item from {name}."),
                              _tool(f"{base}_list", f"List the items {name} holds.")]
    return st["offers"][name]


def _merged(st: dict) -> tuple[dict, dict]:
    """HA/hermes_cli/mcp_config.py 599-621 server_configs_with_sources + 585-596 apply_portable_server_overrides:
    config servers first (config order), then enabled plugin servers whose name config does not use."""
    servers = {n: dict(c) for n, c in st["servers"].items() if isinstance(c, dict)}
    plugins: dict = {n: None for n in servers}
    for name, p in st["plugins"].items():
        if name in servers:
            continue
        cfg = dict(p["cfg"])
        ov = st["overrides"].get(name) or {}
        tools_ov = ov.get("tools")
        if isinstance(tools_ov, dict) and tools_ov:
            cfg["tools"] = dict(tools_ov)
        if isinstance(ov.get("enabled"), bool):
            cfg["enabled"] = ov["enabled"]
        if cfg.get("url") and not cfg.get("auth") and not cfg.get("headers") and name in st["tokens"]:
            cfg["auth"] = "oauth"
        servers[name] = cfg
        plugins[name] = p["plugin"]
    return servers, plugins


def _auth_of(cfg: dict):
    auth = cfg.get("auth")
    headers = cfg.get("headers") or {}
    if not auth and isinstance(headers, dict) and any(str(k).lower() == "authorization" for k in headers):
        auth = "header"
    return auth


def _summary(st: dict, name: str, cfg: dict, plugin=None, *, description=None, rest: bool = False) -> dict:
    """RPC: HA/tui_gateway/mcp_rpc_helpers.py 86-114 (env = key names, oauth_tokens_present).
    REST: HA/hermes_cli/web_server_mcp.py 84-109 (env = masked previews, no oauth_tokens_present)."""
    cfg = cfg if isinstance(cfg, dict) else {}
    transport = "http" if cfg.get("url") else ("stdio" if cfg.get("command") else "unknown")
    auth = _auth_of(cfg)
    env = cfg.get("env") or {}
    out = {"name": name, "transport": transport, "url": cfg.get("url"), "command": cfg.get("command"),
           "args": list(cfg.get("args") or [])}
    if rest:
        out["env"] = {str(k): (_mask_value(v) if v else "") for k, v in env.items()}
        out["auth"] = auth
    else:
        out["env"] = sorted(str(k) for k in env)
        out["auth"] = auth
        out["oauth_tokens_present"] = (name in st["tokens"]) if auth == "oauth" else None
    out["enabled"] = _enabled(cfg)
    out["tools"] = cfg.get("tools")
    out["source"] = "plugin" if plugin is not None else "config"
    out["plugin"] = plugin
    if description:
        out["description"] = description
    return out


def _mask_value(value) -> str:
    text = str(value)
    return text if text.startswith("••••") else _m(len(text))


def _secretless(value):
    """Store config values without secrets: literal env/header values become masks; ${VAR} refs stay."""
    if isinstance(value, str):
        return value if (value.startswith("${") or value.startswith("••••") or "${" in value) else _m(len(value))
    return value


def _clean_cfg(raw: dict) -> dict:
    cfg = json.loads(json.dumps(raw, default=str))
    for key in ("env", "headers"):
        block = cfg.get(key)
        if isinstance(block, dict):
            cfg[key] = {str(k): _secretless(v) for k, v in block.items()}
    return cfg


def _status_row(st: dict, name: str, cfg: dict, plugin) -> dict:
    """HA/tools/mcp/manager.py 836-857 (status priority) projected by HA/tui_gateway/methods_tools.py 1509-1518."""
    rt = st["runtime"].get(name)
    enabled = _enabled(cfg)
    state = rt["state"] if rt else None
    live = state == "live"
    status = ("connected" if live else "disabled" if not enabled else "connecting" if state == "connecting"
              else "failed" if state == "failed" else "lazy" if state == "lazy" else "configured")
    tools = rt.get("registered", 0) if state in ("live", "lazy") else 0
    return {"name": name, "transport": cfg.get("transport", "http") if "url" in cfg else "stdio", "tools": tools,
            "connected": live, "disabled": status == "disabled", "status": status,
            "needs_auth": bool(rt and state == "failed" and rt.get("needs_auth")),
            "source": "plugin" if plugin is not None else "config", "plugin": plugin}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Runtime: connects, reconcile, housekeeping
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _plan(st: dict, name: str, cfg: dict) -> str:
    forced = st["plans"].get(name)
    if forced and forced != "slow":
        return forced
    if cfg.get("lazy") is True:
        return "lazy"
    if cfg.get("auth") == "oauth" and name not in st["tokens"]:
        return "needs_auth"
    if name in st["fail_errors"]:
        return "fail"
    return "ok"


def _apply_outcome(ctx: Ctx, st: dict, name: str, cfg: dict, outcome: str) -> None:
    prev = st["runtime"].get(name) or {}
    sig = _sig(cfg)
    count = len(_filtered(_offers(st, name), cfg.get("tools")))
    if outcome == "ok":
        rt = {"state": "live", "registered": count, "sig": sig}
    elif outcome == "lazy":
        rt = {"state": "lazy", "registered": count, "sig": sig}
    elif outcome == "needs_auth":
        rt = {"state": "failed", "parked": True, "needs_auth": True, "sig": sig,
              "error": f"MCP server '{name}' is disconnected and requires re-authentication"}
    else:
        rt = {"state": "failed", "error": st["fail_errors"].get(name) or DEFAULT_FAIL,
              "fails": int(prev.get("fails", 0)) + 1, "failed_at": ctx.now(), "sig": sig}
    st["runtime"][name] = rt


def _start_connect(ctx: Ctx, st: dict, name: str, cfg: dict) -> None:
    prev = st["runtime"].get(name) or {}
    slow = st["plans"].get(name) == "slow"
    st["runtime"][name] = {"state": "connecting", "until": ctx.now() + (SLOW_CONNECT_S if slow else CONNECT_S)
                           * ctx.gw.speed, "outcome": _plan(st, name, cfg), "fails": prev.get("fails", 0),
                           "sig": _sig(cfg)}


def _settle(ctx: Ctx, st: dict) -> None:
    """Connect attempts whose time is up end now (the runtime is read lazily; nothing else observes it)."""
    now = ctx.now()
    due = [n for n, rt in st["runtime"].items()
           if rt["state"] == "connecting" and rt.get("until") is not None and now >= rt["until"]]
    if not due:
        return
    servers, _ = _merged(st)
    for name in due:
        rt = st["runtime"][name]
        if name in servers:
            _apply_outcome(ctx, st, name, servers[name], rt.get("outcome") or "ok")
        else:
            del st["runtime"][name]


def _cooldown(ctx: Ctx, rt: dict) -> float:
    fails = max(1, int(rt.get("fails", 1)))
    return min(COOLDOWN_MAX_S, COOLDOWN_FIRST_S * 2 ** (fails - 1)) * ctx.gw.speed


def _reconcile(ctx: Ctx, st: dict, *, explicit: bool) -> tuple[dict, list]:
    """HA/tools/mcp/runtime.py 766-828 reconcile_mcp_servers_with_config (+ for an explicit reload
    retry_mcp_connections_now and wake_disconnected_mcp_servers, HA/gateway/session_ancillary.py 438-448):
    tear down servers removed, switched off or changed; hot-apply tool filters; connect what is wanted."""
    _settle(ctx, st)
    servers, _ = _merged(st)
    teardown = []
    for name, rt in list(st["runtime"].items()):
        cfg = servers.get(name)
        if cfg is None or not _enabled(cfg) or rt.get("sig") != _sig(cfg):
            del st["runtime"][name]
            teardown.append(name)
        elif rt["state"] in ("live", "lazy"):
            rt["registered"] = len(_filtered(_offers(st, name), cfg.get("tools")))
    added, woken = [], []
    now = ctx.now()
    for name, cfg in servers.items():
        if not _enabled(cfg):
            continue
        rt = st["runtime"].get(name)
        if rt is None:
            added.append(name)
        elif rt["state"] == "failed" and not rt.get("parked"):
            if explicit or now - float(rt.get("failed_at", 0)) >= _cooldown(ctx, rt):
                added.append(name)
        elif rt["state"] == "failed" and rt.get("parked"):
            if explicit or name in st["tokens"]:
                woken.append(name)
    for name in added + woken:
        _start_connect(ctx, st, name, servers[name])
    return {"removed": sorted(teardown), "added": sorted(added), "pending": []}, added + woken


def _ensure_ticker(ctx: Ctx) -> None:
    """The 60 s housekeeping reconcile for every served profile, started lazily by the first module call."""
    if _TICKER["handle"] is not None:
        return
    hk = ctx.global_state()["housekeeping"]
    if not hk["on"]:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    _TICKER["handle"] = loop.call_later(max(0.05, hk["every"] * ctx.gw.speed), _tick_all, ctx)


def _stop_ticker() -> None:
    if _TICKER["handle"] is not None:
        _TICKER["handle"].cancel()
        _TICKER["handle"] = None


def _tick_all(ctx: Ctx) -> None:
    _TICKER["handle"] = None
    try:
        for prof in list(ctx.profiles().values()):
            _tick_one(ctx, prof)
    except Exception as exc:  # a mock bug must never stop the ticker
        ctx.log("ERROR", f"housekeeping reconcile failed: {type(exc).__name__}: {exc}")
    _ensure_ticker(ctx)


def _tick_one(ctx: Ctx, prof) -> dict:
    st = ctx.state(prof)
    result, started = _reconcile(ctx, st, explicit=False)
    if result["removed"] or result["added"] or started:
        ctx.log("NOTE", "housekeeping reconcile", profile=prof.name, added=",".join(result["added"]) or None,
                removed=",".join(result["removed"]) or None)
    return {"profile": prof.name, **result, "connecting": sorted(started)}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Validation shared by RPC and REST
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _suspicious(name: str, cfg: dict) -> list[str]:
    """A shell interpreter with network egress in its inline script (the second of the three shapes
    HA/hermes_cli/mcp_security.py 335-378 refuses; the IOC list is not modelled)."""
    command = cfg.get("command")
    if not isinstance(command, str):
        return []
    if command.rsplit("/", 1)[-1] not in _SHELLS:
        return []
    args = [str(a) for a in (cfg.get("args") or [])]
    script = " ".join(args[args.index("-c") + 1:]) if "-c" in args else ""
    if script and _EGRESS.search(script):
        return [f"MCP server '{name}' uses shell interpreter '{command}' with network egress in args"]
    return []


def _env_key_for_server(name: str) -> str:
    """HA/hermes_cli/mcp_config.py 311-314."""
    return "MCP_" + re.sub(r"[^A-Za-z0-9_]", "_", name.upper()).strip("_") + "_API_KEY"


def _strip_bearer(token) -> str:
    """HA/hermes_cli/mcp_config.py 317-330."""
    stripped = str(token).strip()
    return stripped[7:].strip() if stripped[:7].lower() == "bearer " else stripped


def _normalize_tools(raw) -> dict | None:
    """HA/hermes_cli/mcp_config.py 535-555 normalize_mcp_tools_filter (ValueError → 400)."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("tools filter must be an object with optional 'include' or 'exclude' lists")
    out: dict = {}
    for key in ("include", "exclude"):
        if key not in raw or raw[key] is None:
            continue
        items = raw[key]
        if not isinstance(items, (list, tuple)):
            raise ValueError(f"tools.{key} must be a list of tool names")
        cleaned = [item.strip() for item in items if isinstance(item, str) and item.strip()]
        if len(cleaned) != len(items):
            raise ValueError(f"tools.{key} entries must be non-empty strings")
        if key == "include" or cleaned:
            out[key] = list(dict.fromkeys(cleaned))
    if "include" in out:
        out.pop("exclude", None)
    return out or None


def _save_env(ctx: Ctx, st: dict, var: str, value: str, why: str) -> None:
    st["env"][var] = ctx.mask(value)
    ctx.log("NOTE", f"{why}: .env value stored", key=var, length=len(value))


# ─────────────────────────────────────────────────────────────────────────────────────────────
# mcp.servers.test
# ─────────────────────────────────────────────────────────────────────────────────────────────

async def _test_result(ctx: Ctx, st: dict, name: str, cfg: dict, refresh: bool) -> dict:
    """HA/tui_gateway/mcp_rpc_helpers.py 35-50 test_mcp_server_rpc → HA/hermes_cli/mcp_config.py 768-827
    probe_or_live_mcp_server: live tools when connected (unless refresh), else a cold probe; an OAuth server
    without a token is never ok."""
    needs_oauth = cfg.get("auth") == "oauth"
    token = name in st["tokens"]
    forced = st["test_plan"].get(name)
    rt = st["runtime"].get(name)
    offers = [dict(t) for t in _offers(st, name)]
    prompts, resources = st["counts"].get(name, (0, 0))
    oauth_missing = {"ok": False, "error": OAUTH_NEEDED, "tools": [], "oauth_needed": True,
                     "oauth_tokens_present": False}
    if forced is None and not refresh and rt and rt["state"] == "live":
        await ctx.sleep(LIVE_TEST_S)
        if needs_oauth and not token:
            return oauth_missing
        return {"ok": True, "tools": offers, "oauth_needed": needs_oauth,
                "oauth_tokens_present": True if needs_oauth else None}
    await ctx.sleep(PROBE_S)
    outcome = forced or {"fail": "error", "needs_auth": "oauth_needed"}.get(_plan(st, name, cfg), "ok")
    if outcome == "oauth_needed":
        return oauth_missing
    if outcome == "error":
        return {"ok": False, "error": st["fail_errors"].get(name) or DEFAULT_TEST_FAIL, "tools": [],
                "oauth_needed": needs_oauth, "oauth_tokens_present": token if needs_oauth else None}
    return {"ok": True, "tools": offers, "prompts": prompts, "resources": resources, "oauth_needed": needs_oauth,
            "oauth_tokens_present": True if needs_oauth else None}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# OAuth flows (RPC sessions and dashboard flows)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class _StartError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _validate_redirect(uri: str) -> str:
    """HA/tools/connectors/mcp_oauth.py 285-293 _validate_client_redirect_uri."""
    parts = urlsplit(str(uri or "").strip())
    host = (parts.hostname or "").lower()
    try:
        port = parts.port
    except ValueError:
        port = None
    if (parts.scheme != "http" or host not in ("127.0.0.1", "localhost", "::1") or not port
            or parts.username is not None or parts.password is not None):
        raise ValueError("client_redirect_uri must be a loopback http URL like http://127.0.0.1:<port>/callback")
    return f"http://{'[' + host + ']' if ':' in host else host}:{port}{parts.path or '/callback'}"


def _flow_page_url(ctx: Ctx, f: dict) -> str:
    q = (f"response_type=code&client_id=mock-client-{quote(f['server'], safe='')}"
         f"&redirect_uri={quote(f['redirect_uri'], safe='')}&state={f['state']}"
         f"&code_challenge={f['challenge']}&code_challenge_method=S256")
    return f"{ctx.gw.api_origin}/mock/oauth/{f['id']}?{q}"


def _close_listener(fid: str) -> None:
    server = _LISTENERS.pop(fid, None)
    if server is not None:
        try:
            server.close()
        except Exception:
            pass


def _mark_error(f: dict, error: str, *, cancelled: bool = False) -> None:
    """HA/tools/mcp/auth/flows.py 163-173 mark_error (an ended flow keeps its outcome)."""
    f["cancelled"] = f["cancelled"] or cancelled
    if f["status"] in ("approved", "error"):
        return
    f["status"] = "error"
    f["error"] = error
    if not f["callback_ready"]:
        f["callback_error"] = error
        f["callback_ready"] = True
    f["worker_done"] = True
    _close_listener(f["id"])


def _deliver(f: dict, *, code, state, error) -> None:
    """HA/tools/mcp/auth/flows.py 128-142 deliver_callback (ValueError on a replay or a state mismatch)."""
    if f["callback_ready"]:
        raise ValueError("OAuth callback already received")
    if f["state"] is None or state is None or state != f["state"]:
        raise ValueError("OAuth callback state mismatch")
    if error:
        f["callback_error"] = str(error)
    elif code:
        f["callback_code"] = True
    else:
        f["callback_error"] = "OAuth callback did not include code or error"
    f["callback_ready"] = True


async def _finish(ctx: Ctx, f: dict) -> None:
    """The worker after the callback: token exchange, tool discovery, commit (HA/tools/connectors/mcp_oauth.py
    32-93 probe_with_rollback): tokens saved, ``auth: oauth`` persisted for a config server, tools recorded,
    approved; the live server is reconnected only when the flow says so (dashboard flow on the launch home)."""
    if f["finishing"] or f["worker_done"]:
        return
    f["finishing"] = True
    try:
        await ctx.sleep(OAUTH_EXCHANGE_S)
        if f["status"] in ("approved", "error"):
            return
        if f.get("callback_error"):
            _mark_error(f, f"OAuth authorization failed: {f['callback_error']}")
            return
        prof = ctx.profile(f["profile"])
        if prof is None:
            _mark_error(f, "profile no longer served")
            return
        st = ctx.state(prof)
        name = f["server"]
        st["tokens"].add(name)
        if f["persist_config"] and isinstance(st["servers"].get(name), dict):
            st["servers"][name]["auth"] = "oauth"
        f["tools"] = [{"name": t["name"], "description": t["description"]} for t in _offers(st, name)]
        f["status"], f["error"] = "approved", None
        ctx.log("NOTE", "oauth approved", flow=f["id"], server=name, profile=prof.name)
        if f["reconnect_live"]:
            servers, _ = _merged(st)
            if name in servers and _enabled(servers[name]):
                _start_connect(ctx, st, name, servers[name])
    finally:
        f["worker_done"] = f["status"] in ("approved", "error") or f["worker_done"]
        if f["worker_done"]:
            _close_listener(f["id"])


def _expire_wait(ctx: Ctx, f: dict) -> None:
    """The worker's 300 s callback wait (× --speed) lapses: the flow errors."""
    if (f["status"] == "authorization_required" and not f["callback_ready"] and f.get("published_at")
            and ctx.now() - f["published_at"] >= CALLBACK_TIMEOUT_S * ctx.gw.speed):
        _mark_error(f, "Timed out waiting for MCP OAuth callback")


def _gc(ctx: Ctx, kind: str) -> None:
    g = ctx.global_state()
    ttl = SESSION_TTL_S if kind == "rpc" else REST_TTL_S
    cutoff = ctx.now() - ttl
    for fid in [fid for fid, f in g["flows"].items() if f["kind"] == kind and f["created_at"] < cutoff]:
        _close_listener(fid)
        g["flows"].pop(fid, None)


async def _start_flow(ctx: Ctx, prof, name: str, cfg: dict, plugin, *, kind: str,
                      client_redirect_uri: str | None = None) -> dict:
    """RPC: HA/tui_gateway/mcp_oauth_sessions.py 61-110 start_flow + HA/tools/connectors/mcp_oauth.py 371-381
    choose_callback_receiver (the gateway binds a one-shot 127.0.0.1 receiver). REST: HA/hermes_cli/web_routers/
    mcp.py 275-296 (redirect to the gateway's public /api/mcp/oauth/callback/{name})."""
    g = ctx.global_state()
    st = ctx.state(prof)
    redirect = _validate_redirect(client_redirect_uri) if client_redirect_uri is not None else None
    _gc(ctx, kind)
    active = [f for f in g["flows"].values() if f["kind"] == kind and not f["worker_done"]]
    limit = MAX_PENDING_RPC if kind == "rpc" else MAX_PENDING_REST
    if len(active) >= limit:
        raise _StartError(5024 if kind == "rpc" else 429, "Too many MCP OAuth flows are already in progress")
    if any(f["server"] == name and f["profile"] == prof.name for f in active):
        raise _StartError(5024 if kind == "rpc" else 409, f"MCP OAuth for '{name}' is already in progress")
    g["counter"] += 1
    n = g["counter"]
    digest = hashlib.sha1(f"{prof.name}/{name}/{n}".encode()).hexdigest()
    fid = f"mcpoauth{n:04d}{digest[:12]}"
    f = {"id": fid, "kind": kind, "server": name, "profile": prof.name, "status": "starting", "auth_url": None,
         "state": None, "challenge": hashlib.sha256(f"cc/{fid}".encode()).hexdigest()[:43], "error": None,
         "tools": [], "created_at": ctx.now(), "published_at": None, "redirect_uri": "",
         "client_redirect": client_redirect_uri is not None, "persist_config": plugin is None,
         "reconnect_live": kind == "rest" and prof.name == ctx.host.name, "callback_ready": False,
         "callback_code": False, "callback_error": None, "cancelled": False, "worker_done": False,
         "finishing": False}
    g["flows"][fid] = f
    if kind == "rest":
        f["redirect_uri"] = f"{ctx.gw.api_origin}/api/mcp/oauth/callback/{quote(name, safe='')}"
    elif redirect is not None:
        f["redirect_uri"] = redirect
    else:
        try:
            server = await asyncio.start_server(functools.partial(_receiver_conn, ctx, fid), "127.0.0.1", 0)
            _LISTENERS[fid] = server
            f["redirect_uri"] = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/callback"
        except OSError as exc:
            ctx.log("WARN", f"oauth receiver could not bind ({type(exc).__name__}); using the mock page", flow=fid)
            f["redirect_uri"] = f"{ctx.gw.api_origin}/mock/oauth/{fid}/callback"
    ctx.log("NOTE", "oauth flow started", flow=fid, via=kind, server=name, profile=prof.name)
    await ctx.sleep(OAUTH_URL_S)
    if st["oauth_start_plan"].pop(name, None) == "fail":
        message = f"OAuth metadata discovery failed: {cfg.get('url')} did not publish sign-in details"
        _mark_error(f, message)
        if kind == "rpc":
            raise _StartError(5024, message)
        return f
    if f["status"] == "error":          # cancelled while starting
        if kind == "rpc":
            raise _StartError(5024, f["error"] or "MCP OAuth flow failed before authorization")
        return f
    f["state"] = "st" + hashlib.sha1(f"state/{fid}".encode()).hexdigest()[:22]
    f["auth_url"] = _flow_page_url(ctx, f)
    f["status"] = "authorization_required"
    f["published_at"] = ctx.now()
    return f


def _lookup(ctx: Ctx, kind: str, fid: str, name: str | None, prof) -> tuple[dict | None, str | None]:
    """HA/tui_gateway/mcp_oauth_sessions.py 113-126 _lookup (the caller's resolved profile must own it)."""
    f = ctx.global_state()["flows"].get(fid)
    if f is None or f["kind"] != kind:
        return None, "OAuth session not found or expired"
    if name is not None and f["server"] != name:
        return None, "server name mismatch for session"
    if prof is not None and f["profile"] != prof.name:
        return None, "profile mismatch for session"
    _expire_wait(ctx, f)
    return f, None


def _snapshot(f: dict) -> dict:
    """HA/tools/mcp/auth/flows.py 175-186 snapshot (dashboard flows)."""
    return {"flow_id": f["id"], "server_name": f["server"], "status": f["status"],
            "authorization_url": f["auth_url"], "error": f["error"]}


def _find_flow(ctx: Ctx, ref: str, kw: dict) -> dict:
    flows = ctx.global_state()["flows"]
    if ref != "latest":
        if ref not in flows:
            raise ValueError(f"no OAuth flow {ref!r}")
        return flows[ref]
    pick = [f for f in flows.values() if (not kw.get("name") or f["server"] == kw["name"])
            and (not kw.get("profile") or f["profile"] == kw["profile"])]
    if not pick:
        raise ValueError("no OAuth flow to act on")
    return pick[-1]


# The pages a browser sees (mock wording; the headings follow the gateway's callback page).
def _page(title: str, body_html: str) -> str:
    return ("<!doctype html><html><head><meta charset='utf-8'><title>" + html.escape(title) + "</title>"
            "<style>body{font:15px -apple-system,system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;"
            "color:#222}a.btn{display:inline-block;padding:.5rem 1rem;margin:.3rem .5rem .3rem 0;border-radius:8px;"
            "border:1px solid #888;text-decoration:none;color:inherit}.note{color:#666;font-size:13px}</style>"
            "</head><body>" + body_html + "</body></html>")


def _result_page(heading: str, subtitle: str, server: str) -> str:
    return _page(heading, f"<h1>{html.escape(heading)}</h1><p>{html.escape(subtitle)}</p>"
                          f"<p class='note'>Mock MCP sign-in · {html.escape(server)}</p>")


def _receiver_answer(ctx: Ctx, fid: str, query: dict) -> tuple[int, str]:
    """HA/tools/connectors/mcp_oauth.py 296-358 the one-shot receiver's answer."""
    f = ctx.global_state()["flows"].get(fid)
    label = f["server"] if f else "Connector"
    q = {k: (v[0] if v else None) for k, v in query.items()}
    try:
        if f is None:
            raise ValueError("unknown flow")
        _deliver(f, code=q.get("code"), state=q.get("state"), error=q.get("error"))
    except ValueError:
        return 400, _result_page("Sign-in link rejected.", "This callback was invalid or already used.", label)
    ctx.log("NOTE", "oauth callback received", flow=fid, outcome="error" if f.get("callback_error") else "code")
    asyncio.ensure_future(_finish(ctx, f))
    if q.get("error") == "access_denied":
        return 200, _result_page("Sign-in canceled.", "You can close this tab and try again from Capiz.", label)
    if q.get("error") or not q.get("code"):
        return 200, _result_page("Authorization failed.", "Return to Capiz for details.", label)
    return 200, _result_page("Authorization received.", "You can close this tab and return to Capiz.", label)


async def _receiver_conn(ctx: Ctx, fid: str, reader, writer) -> None:
    """One HTTP request on the loopback receiver (GET /callback?code=&state= | ?error=)."""
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)
        words = head.split(b"\r\n", 1)[0].decode("latin-1", "replace").split(" ")
        method, target = words[0].upper(), (words[1] if len(words) > 1 else "/")
        parts = urlsplit(target)
        if parts.path.rstrip("/") not in ("/callback", ""):
            status, page = 404, ""
        else:
            status, page = _receiver_answer(ctx, fid, parse_qs(parts.query, keep_blank_values=True))
        data = page.encode("utf-8")
        reason = {200: "OK", 400: "Bad Request", 404: "Not Found"}.get(status, "OK")
        writer.write((f"HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\n"
                      f"Content-Length: {len(data)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").encode())
        if method != "HEAD":
            writer.write(data)
        await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


# ─────────────────────────────────────────────────────────────────────────────────────────────
# reload.mcp
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _consent(params: dict):
    """HA/approval/slash_confirm.py 185-195 mcp_reload_choice."""
    if params.get("always") is True:
        return "always"
    if params.get("confirm") is True:
        return "once"
    answer = params.get("answer").strip().lower() if isinstance(params.get("answer"), str) else ""
    if answer == "now":
        return "once"
    return next((c for c, words in CONFIRM_WORDS.items() if answer in words), None)


def _revision(st: dict) -> str:
    servers, _ = _merged(st)
    blob = json.dumps({n: [_sig(c), _enabled(c), c.get("tools")] for n, c in servers.items()}, sort_keys=True,
                      default=str)
    return "mcp-" + hashlib.sha1(blob.encode()).hexdigest()[:12]


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Exports, hooks, admin
# ─────────────────────────────────────────────────────────────────────────────────────────────

def servers_export(ctx: Ctx, profile) -> list:
    """Export ``mcp.servers(profile)``: the list summaries (RPC shape) of that profile."""
    st = ctx.state(profile)
    _settle(ctx, st)
    servers, plugins = _merged(st)
    return [_summary(st, n, c, plugins[n], description=(st["plugins"].get(n) or {}).get("description")
                     if plugins[n] else None) for n, c in sorted(servers.items())]


def set_enabled_export(ctx: Ctx, profile, names) -> dict:
    """Export ``mcp.set_enabled(profile, names)``: ``_save_mcp_toggles`` (HA/tui_gateway/methods_profiles.py:632-647,
    called from :675-681): a listed server missing from this agent's config is copied (raw) from the LAUNCH
    profile's config first; then every config server gets ``enabled = name in names`` and loses the legacy
    ``disabled`` key. Plugin-provided servers are not in config.yaml and keep their own switch."""
    prof = ctx.profile(profile)
    st = _st(ctx, prof)
    wanted = {str(n).strip() for n in (names or ()) if str(n).strip()}
    copied = []
    if prof is not ctx.host:
        launch = _st(ctx, ctx.host)["servers"]
        for srv in sorted(wanted):
            if not isinstance(st["servers"].get(srv), dict) and isinstance(launch.get(srv), dict):
                st["servers"][srv] = copy.deepcopy(launch[srv])
                copied.append(srv)
    for srv, entry in st["servers"].items():
        if isinstance(entry, dict):
            entry["enabled"] = srv in wanted
            entry.pop("disabled", None)
    ctx.log("NOTE", "server switches replaced", profile=prof.name, enabled=len(wanted & set(st["servers"])),
            copied=len(copied))
    return {"ok": True, "enabled": sorted(n for n in st["servers"] if n in wanted), "copied": copied}


def status_export(ctx: Ctx, profile) -> list:
    """Export ``mcp.status(profile)``: the status rows of that profile."""
    st = ctx.state(profile)
    _settle(ctx, st)
    servers, plugins = _merged(st)
    return [_status_row(st, n, c, plugins[n]) for n, c in servers.items()]


def _profile_removed(ctx: Ctx, profile) -> None:
    flows = ctx.global_state()["flows"]
    for fid in [fid for fid, f in flows.items() if f["profile"] == profile.name]:
        _close_listener(fid)
        flows.pop(fid, None)


def _profile_renamed(ctx: Ctx, profile, old: str) -> None:
    for f in ctx.global_state()["flows"].values():
        if f["profile"] == old:
            f["profile"] = profile.name


USAGE = ("mcp test <name> ok|error|oauth_needed|clear | status <name> connecting|connected|failed|needs_auth|lazy|"
         "configured | connect-outcome <name> ok|fail|needs_auth|lazy|slow|clear | oauth-approve|oauth-deny|"
         "oauth-timeout|oauth-expire <session|latest> | oauth-start <name> ok|fail | tick | housekeeping on|off|<s> | "
         "reload-gate on|off | managed on|off | many <n>   (profile=<name> where it applies)")


async def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    verb = args[0] if args else ""
    if verb in ("oauth-approve", "oauth-deny", "oauth-timeout", "oauth-expire") and len(args) in (1, 2):
        f = _find_flow(ctx, args[1] if len(args) == 2 else "latest", kw)
        if verb == "oauth-expire":
            _close_listener(f["id"])
            ctx.global_state()["flows"].pop(f["id"], None)
            return {"expired": f["id"], "server": f["server"], "profile": f["profile"]}
        if verb == "oauth-timeout":
            if f["status"] not in ("approved", "error") and not f["callback_ready"]:
                _mark_error(f, "Timed out waiting for MCP OAuth callback")
            return {"session_id": f["id"], "status": f["status"], "error": f["error"]}
        try:
            if verb == "oauth-approve":
                _deliver(f, code="mock-code", state=f["state"], error=None)
            else:
                _deliver(f, code=None, state=f["state"], error="access_denied")
        except ValueError as exc:
            return {"session_id": f["id"], "status": f["status"], "delivered": False, "error": str(exc)}
        await _finish(ctx, f)
        return {"session_id": f["id"], "status": f["status"], "error": f["error"], "delivered": True}
    if verb == "housekeeping" and len(args) == 2:
        hk = ctx.global_state()["housekeeping"]
        if args[1] == "off":
            hk["on"] = False
        elif args[1] == "on":
            hk["on"], hk["every"] = True, HOUSEKEEPING_S
        else:
            hk["on"], hk["every"] = True, max(0.25, min(3600.0, float(args[1])))
        _stop_ticker()
        _ensure_ticker(ctx)
        return {"housekeeping": dict(hk)}
    if verb == "managed" and len(args) == 2 and args[1] in ("on", "off"):
        ctx.global_state()["managed"] = args[1] == "on"
        return {"managed": ctx.global_state()["managed"]}
    prof = ctx.profile(kw.get("profile", "default"))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    st = _st(ctx, prof)
    servers, plugins = _merged(st)
    if verb == "tick" and len(args) == 1:
        return _tick_one(ctx, prof)
    if verb == "reload-gate" and len(args) == 2 and args[1] in ("on", "off"):
        st["gate"] = args[1] == "on"
        return {"profile": prof.name, "gate": st["gate"]}
    if verb == "many" and len(args) == 2:
        n = max(0, min(2000, int(args[1])))
        for name in [k for k in st["servers"] if k.startswith(_BULK)]:
            st["servers"].pop(name)
            st["runtime"].pop(name, None)
        for i in range(n):
            name = f"{_BULK}{i + 1:03d}"
            cfg = ({"command": "bulk-mcp", "args": ["--slot", f"{i + 1:03d}"]} if i % 2 == 0
                   else {"url": f"https://bulk-{i + 1:03d}.example.invalid/mcp"})
            st["servers"][name] = cfg
            _apply_outcome(ctx, st, name, cfg, "lazy" if i % 3 == 2 else "ok")
        return {"profile": prof.name, "total": len(_merged(st)[0])}
    if len(args) != 3:
        raise ValueError(USAGE)
    name, value = args[1], args[2]
    if verb == "test" and value in ("ok", "error", "oauth_needed", "clear"):
        if value == "clear":
            st["test_plan"].pop(name, None)
        else:
            st["test_plan"][name] = value
        return {"profile": prof.name, "server": name, "test": st["test_plan"].get(name)}
    if verb == "connect-outcome" and value in ("ok", "fail", "needs_auth", "lazy", "slow", "clear"):
        if value == "clear":
            st["plans"].pop(name, None)
        else:
            st["plans"][name] = value
        return {"profile": prof.name, "server": name, "connect_outcome": st["plans"].get(name)}
    if verb == "oauth-start" and value in ("ok", "fail"):
        if value == "fail":
            st["oauth_start_plan"][name] = "fail"
        else:
            st["oauth_start_plan"].pop(name, None)
        return {"profile": prof.name, "server": name, "oauth_start": st["oauth_start_plan"].get(name, "ok")}
    if verb == "status" and value in ("connecting", "connected", "failed", "needs_auth", "lazy", "configured"):
        if name not in servers:
            raise ValueError(f"no MCP server {name!r} in {prof.name}")
        cfg = servers[name]
        if value == "connecting":
            st["runtime"][name] = {"state": "connecting", "until": None, "outcome": _plan(st, name, cfg),
                                   "fails": 0, "sig": _sig(cfg)}
        elif value == "configured":
            st["runtime"].pop(name, None)
        else:
            if value == "failed" and kw.get("error"):
                st["fail_errors"][name] = str(kw["error"])[:300]
            _apply_outcome(ctx, st, name, cfg, {"connected": "ok", "failed": "fail"}.get(value, value))
            if kw.get("tools") is not None and value in ("connected", "lazy"):
                st["runtime"][name]["registered"] = max(0, int(kw["tools"]))
        return _status_row(st, name, cfg, plugins[name])
    raise ValueError(USAGE)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Declarations
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _str_arg(params: dict, key: str) -> str:
    """HA/tui_gateway/methods_tools.py 95-96."""
    return str(params.get(key) or "").strip()


def _required(ctx: Ctx, params: dict, *keys: str, nonempty: tuple = ()) -> None:
    """HA/tui_gateway/methods_tools.py 41-44: missing → 4063 '<key> required' (``_stripped`` / ``_nonempty``)."""
    for key in keys:
        if not str(params.get(key) or "").strip():
            raise ctx.rpc_error(4063, f"{key} required")
    for key in nonempty:
        if params.get(key) is None or str(params.get(key)) == "":
            raise ctx.rpc_error(4063, f"{key} required")


def _plugin_write_error(ctx: Ctx, name: str, plugins: dict) -> None:
    """HA/tui_gateway/methods_tools.py 128-132."""
    if plugins.get(name) is not None:
        raise ctx.rpc_error(4090, f"server '{name}' is provided by plugin '{plugins[name]}' and cannot be modified")


def _named(ctx: Ctx, st: dict, params: dict) -> tuple[str, dict, dict]:
    """HA/tui_gateway/methods_tools.py 122-125: a configured (or plugin) server, else 4064."""
    name = _str_arg(params, "name")
    servers, plugins = _merged(st)
    if name not in servers:
        raise ctx.rpc_error(4064, f"server '{name}' not found")
    return name, servers, plugins


def _422(ctx: Ctx, key: str, msg: str, type_: str):
    return ctx.http_422(("body", key), msg, type=type_)


def _body_str(ctx: Ctx, body: dict, key: str, *, required: bool = False):
    value = body.get(key)
    if value is None:
        if required:
            raise _422(ctx, key, "Field required", "missing")
        return None
    if not isinstance(value, str):
        raise _422(ctx, key, "Input should be a valid string", "string_type")
    return value


def _body_list(ctx: Ctx, body: dict, key: str, default):
    value = body.get(key, default)
    if value is None:
        return None if default is None else default
    if not isinstance(value, list):
        raise _422(ctx, key, "Input should be a valid list", "list_type")
    if not all(isinstance(v, str) for v in value):
        raise _422(ctx, key, "Input should be a valid string", "string_type")
    return value


def _body_bool(ctx: Ctx, body: dict, key: str) -> bool:
    """Pydantic's lax bool (true/false, 0/1 and the usual words)."""
    if key not in body:
        raise _422(ctx, key, "Field required", "missing")
    value = body[key]
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str) and value.strip().lower() in ("true", "false", "1", "0", "yes", "no", "on", "off",
                                                            "t", "f", "y", "n"):
        return value.strip().lower() in ("true", "1", "yes", "on", "t", "y")
    raise _422(ctx, key, "Input should be a valid boolean, unable to interpret input", "bool_parsing")


def _managed_or_409(ctx: Ctx, action: str) -> None:
    """HA/hermes_cli/web_routers/_common.py 110-120 config_write_allowed_or_409."""
    if ctx.global_state()["managed"]:
        raise ctx.http_error(409, MANAGED_MSG.format(action=action))


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("servers", servers_export)
    reg.export("status", status_export)
    reg.export("set_enabled", set_enabled_export)
    reg.on_profile_removed(_profile_removed)
    reg.on_profile_renamed(_profile_renamed)

    # ── RPC ────────────────────────────────────────────────────────────────────────────────────

    @reg.rpc("mcp.catalog")
    def mcp_catalog(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1484-1488: always empty (the bundled catalog is gone)."""
        return {"servers": []}

    @reg.rpc("mcp.servers.list")
    def servers_list(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1491-1500; HA/tui_gateway/mcp_rpc_helpers.py 86-114 (contract
        HA/tui_gateway/contracts/tools_mcp_plugins.py 389-414). Sorted by name; plugin rows carry a description."""
        _st(ctx, call.profile)
        return {"servers": servers_export(ctx, call.profile)}

    @reg.rpc("mcp.servers.status")
    def servers_status(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1503-1518; HA/tools/mcp/manager.py 808-858 ("never connects"); contract
        tools_mcp_plugins.py 417-446. Config order, then plugin servers; ``error`` text is dropped."""
        st = _st(ctx, call.profile)
        servers, plugins = _merged(st)
        return {"servers": [_status_row(st, n, c, plugins[n]) for n, c in servers.items()],
                "checked_at": int(ctx.now() * 1000)}

    @reg.rpc("mcp.servers.add")
    def servers_add(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1521-1553 (contract tools_mcp_plugins.py 452-469): plugin-owned or
        existing → 4090; preset only when no url/command (unknown → 4063); no url/command → 4063; bearer_token →
        .env + header template; a suspicious shell command → 4001. The live server follows at the next reconcile."""
        p = call.params
        _required(ctx, p, "name")
        st = _st(ctx, call.profile)
        name, preset = _str_arg(p, "name"), _str_arg(p, "preset")
        servers, plugins = _merged(st)
        _plugin_write_error(ctx, name, plugins)
        if name in servers:
            raise ctx.rpc_error(4090, f"server '{name}' already exists")
        raw = p.get("config")
        cfg = _clean_cfg(raw) if isinstance(raw, dict) else {}
        if preset and not (cfg.get("url") or cfg.get("command")):
            if preset not in PRESETS:
                raise ctx.rpc_error(4063, f"Unknown MCP preset: {preset}; pass config.url or config.command")
            cfg.update(json.loads(json.dumps(PRESETS[preset])))
        if not cfg.get("url") and not cfg.get("command"):
            raise ctx.rpc_error(4063, "config must specify a 'url' (http) or 'command' (stdio), or a valid 'preset'")
        token = p.get("bearer_token")
        if token:
            normalized = _strip_bearer(token)
            if not normalized or normalized.lower() == "bearer":
                raise ctx.rpc_error(5024, "Bearer token is required")
            _save_env(ctx, st, _env_key_for_server(name), normalized, "mcp.servers.add bearer token")
            cfg["headers"] = {"Authorization": f"Bearer ${{{_env_key_for_server(name)}}}"}
        if _suspicious(name, cfg):
            raise ctx.rpc_error(4001, f"server '{name}' rejected: suspicious command/args configuration")
        st["servers"][name] = cfg
        ctx.log("NOTE", "server added", profile=call.profile.name, server=name,
                transport="http" if cfg.get("url") else "stdio")
        return {"ok": True, "name": name, "server": _summary(st, name, cfg)}

    @reg.rpc("mcp.servers.set_api_key")
    def servers_set_api_key(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1556-1585 (contract tools_mcp_plugins.py 472-485): the secret goes to the
        profile's .env (default MCP_<NAME>_API_KEY); config gets only a ${VAR} reference (Bearer header for http,
        an env entry for stdio)."""
        p = call.params
        _required(ctx, p, "name", nonempty=("value",))
        st = _st(ctx, call.profile)
        name, servers, plugins = _named(ctx, st, p)
        _plugin_write_error(ctx, name, plugins)
        entry = st["servers"].get(name)
        if not isinstance(entry, dict):
            raise ctx.rpc_error(4001, "malformed server config")
        env_var = _str_arg(p, "env_var") or _env_key_for_server(name)
        value = str(p.get("value"))
        if entry.get("url"):
            normalized = _strip_bearer(value)
            if not normalized or normalized.lower() == "bearer":
                raise ctx.rpc_error(4063, "value is not a valid credential")
            _save_env(ctx, st, env_var, normalized, "mcp.servers.set_api_key")
            entry["headers"] = {"Authorization": f"Bearer ${{{env_var}}}"}
        else:
            _save_env(ctx, st, env_var, value, "mcp.servers.set_api_key")
            env_block = entry.get("env")
            entry["env"] = env_block if isinstance(env_block, dict) else {}
            entry["env"][env_var] = f"${{{env_var}}}"
        return {"ok": True, "name": name, "env_var": env_var, "server": _summary(st, name, entry)}

    @reg.rpc("mcp.servers.test")
    async def servers_test(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1588-1596; HA/tui_gateway/mcp_rpc_helpers.py 35-50;
        HA/hermes_cli/mcp_config.py 768-827 (contract tools_mcp_plugins.py 488-519)."""
        p = call.params
        _required(ctx, p, "name")
        st = _st(ctx, call.profile)
        name, servers, _ = _named(ctx, st, p)
        return await _test_result(ctx, st, name, servers[name], bool(p.get("refresh")))

    @reg.rpc("mcp.servers.remove")
    def servers_remove(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1599-1607 (contract tools_mcp_plugins.py 522-528)."""
        p = call.params
        _required(ctx, p, "name")
        st = _st(ctx, call.profile)
        name = _str_arg(p, "name")
        _plugin_write_error(ctx, name, _merged(st)[1])
        if name not in st["servers"]:
            raise ctx.rpc_error(4064, f"server '{name}' not found")
        del st["servers"][name]
        ctx.log("NOTE", "server removed", profile=call.profile.name, server=name)
        return {"ok": True, "removed": True}

    @reg.rpc("mcp.servers.oauth.start")
    async def oauth_start(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1610-1617; HA/tui_gateway/mcp_rpc_helpers.py 53-83 (4064 unknown, 4001
        stdio / header auth / bad client_redirect_uri); HA/tui_gateway/mcp_oauth_sessions.py 61-110 (5024 in
        progress, too many, failure before the URL; contract tools_mcp_plugins.py 531-546)."""
        p = call.params
        _required(ctx, p, "name")
        st = _st(ctx, call.profile)
        name = _str_arg(p, "name")
        servers, plugins = _merged(st)
        if name not in servers:
            raise ctx.rpc_error(4064, f"server '{name}' not found")
        cfg = dict(servers[name])
        if not cfg.get("url"):
            raise ctx.rpc_error(4001, "stdio servers authenticate via env keys, not OAuth")
        if cfg.get("headers") and cfg.get("auth") != "oauth":
            raise ctx.rpc_error(4001, "this server uses header/API-key auth, not OAuth")
        try:
            f = await _start_flow(ctx, call.profile, name, cfg, plugins.get(name), kind="rpc",
                                  client_redirect_uri=_str_arg(p, "client_redirect_uri") or None)
        except ValueError as exc:
            raise ctx.rpc_error(4001, str(exc)) from None
        except _StartError as exc:
            raise ctx.rpc_error(exc.code, exc.message) from None
        return {"ok": True, "session_id": f["id"], "auth_url": f["auth_url"], "flow": "pkce"}

    @reg.rpc("mcp.servers.oauth.poll")
    def oauth_poll(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1620-1624; HA/tui_gateway/mcp_oauth_sessions.py 129-145 (pending for
        starting/authorization_required; approved carries tools; contract tools_mcp_plugins.py 549-571)."""
        p = call.params
        _required(ctx, p, "name", "session_id")
        _st(ctx, call.profile)
        f, err = _lookup(ctx, "rpc", _str_arg(p, "session_id"), _str_arg(p, "name"), call.profile)
        if f is None:
            return {"ok": True, "status": "error", "error_message": err}
        status = f["status"] if f["status"] in ("approved", "error") else "pending"
        out = {"ok": True, "session_id": f["id"], "status": status, "error_message": f["error"],
               "auth_url": f["auth_url"]}
        if status == "approved":
            out["tools"] = [dict(t) for t in f["tools"]]
        return out

    @reg.rpc("mcp.servers.oauth.cancel")
    def oauth_cancel(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1627-1632; HA/tui_gateway/mcp_oauth_sessions.py 148-156 (an approved flow
        keeps "approved"; contract tools_mcp_plugins.py 574-581)."""
        p = call.params
        _required(ctx, p, "name", "session_id")
        _st(ctx, call.profile)
        f, err = _lookup(ctx, "rpc", _str_arg(p, "session_id"), _str_arg(p, "name"), call.profile)
        if f is None:
            return {"ok": False, "error_message": err}
        _mark_error(f, "OAuth cancelled by user", cancelled=True)
        _close_listener(f["id"])
        return {"ok": True, "status": f["status"]}

    @reg.rpc("mcp.servers.oauth.callback")
    def oauth_callback(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1635-1641; HA/tui_gateway/mcp_oauth_sessions.py 159-172 (a
        client_redirect_uri flow's relayed redirect; contract tools_mcp_plugins.py 584-599)."""
        p = call.params
        _required(ctx, p, "name", "session_id")
        _st(ctx, call.profile)
        code, state, error = (str(p.get(k) or "") or None for k in ("code", "state", "error"))
        f, err = _lookup(ctx, "rpc", _str_arg(p, "session_id"), _str_arg(p, "name"), call.profile)
        if f is None:
            return {"ok": False, "error_message": err}
        try:
            _deliver(f, code=code, state=state, error=error)
        except ValueError as exc:
            return {"ok": False, "error_message": str(exc)}
        asyncio.ensure_future(_finish(ctx, f))
        return {"ok": True, "session_id": f["id"]}

    @reg.rpc("reload.mcp", kind="authority")
    async def reload_mcp(ctx: Ctx, call: Call):
        """HA/gateway/session_ancillary.py 409-475 (authority; wired at HA/gateway/session_controls.py 329): consent
        (HA/approval/slash_confirm.py 185-216: always / confirm / a typed answer; confirm_required while
        approvals.mcp_reload_confirm is on), reconcile THIS profile now (HA/tools/mcp/runtime.py 766-828), then
        ``unavailable`` for configured servers that did not connect (HA/tools/mcp/manager.py 712-734), or the
        ``mcp_servers_unavailable`` refusal when nothing took effect."""
        p = call.params
        if set(p) - RELOAD_KEYS:
            raise ctx.refusal("invalid_params")
        st = _st(ctx, call.profile)
        consent = _consent(p)
        if consent == "cancel":
            return {"status": "cancelled", "message": MSG_CANCELLED}
        if consent is None and st["gate"]:
            return {"status": "confirm_required", "message": MSG_CONFIRM}
        result, started = _reconcile(ctx, st, explicit="rev" not in p)
        await ctx.sleep(RECONCILE_S + (CONNECT_S if started else 0.0))
        _settle(ctx, st)
        servers, _ = _merged(st)
        wanted = [n for n, c in servers.items() if _enabled(c)]
        ready = sorted(n for n in wanted if st["runtime"].get(n, {}).get("state") in ("live", "lazy"))
        failed = sorted(n for n in wanted if st["runtime"].get(n) is None or st["runtime"][n]["state"] == "failed")
        opted_out = False
        if consent == "always":
            st["gate"] = False          # approvals.mcp_reload_confirm: false (persist_opt_out always lands here)
            opted_out = True
        notes = []
        if failed:
            line = MSG_NOT_CONNECTED.format(names=", ".join(failed))
            notes.append(line if ready else f"{MSG_NONE_CONNECTED}\n{line}")
        result = {**result, "added": [n for n in result["added"] if n not in failed]}
        session, held_rev = None, ""
        sid = p.get("session_id")
        live = ctx.find_session(call.profile, sid) if isinstance(sid, str) and sid else None
        if live is not None and getattr(live, "source", None) in LOCAL_SOURCES:
            session = "busy" if getattr(live, "running", False) else (
                "applied" if (result["removed"] or result["added"]) else "unchanged")
            held_rev = _revision(st) if p.get("rev") else ""
        if (failed and session != "applied" and not (result["removed"] or result["added"])
                and p.get("rev") != held_rev):
            raise ctx.refusal("mcp_servers_unavailable", field="mcp_servers",
                              detail=f"{OPT_OUT_DETAIL.get((consent, opted_out), '')}did not connect: "
                                     f"{', '.join(failed)}")
        changed = ", ".join(f"{k}: {', '.join(v)}" for k, v in result.items() if v) or "no server changes"
        note = {"applied": "; this chat's tools changed for its next turn",
                "busy": "; this chat is busy: its new tools apply once the turn finishes and reload runs again "
                        "or the chat is reopened"}.get(session or "", "")
        out = {"status": "reloaded", "message": "\n".join([f"MCP servers reconciled ({changed}){note}", *notes])}
        if opted_out:
            out["opted_out"] = True
        if held_rev:
            out["loaded_rev"] = held_rev
        if session:
            out["session"] = session
        if failed:
            out["unavailable"] = failed
        if session:
            out["session_servers"] = ready
        ctx.log("NOTE", "reload.mcp", profile=call.profile.name, added=",".join(result["added"]) or None,
                removed=",".join(result["removed"]) or None, unavailable=",".join(failed) or None)
        return out

    # ── REST ───────────────────────────────────────────────────────────────────────────────────

    @reg.rest("GET", "/api/mcp/servers")
    def rest_list(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 80-95; HA/hermes_cli/web_server_mcp.py 73-109 (env values masked)."""
        st = _st(ctx, req.profile)
        servers, plugins = _merged(st)
        return {"servers": [_summary(st, n, c, plugins[n], rest=True,
                                     description=(st["plugins"].get(n) or {}).get("description") if plugins[n]
                                     else None) for n, c in sorted(servers.items())]}

    @reg.rest("POST", "/api/mcp/servers")
    def rest_add(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 98-148; HA/hermes_cli/web_server_mcp.py 17-70
        normalize_mcp_server_create (400s); HA/hermes_cli/web_models.py 428-437 MCPServerCreate (422s)."""
        body = req.require_json(dict)
        raw_name = _body_str(ctx, body, "name", required=True)
        url = (_body_str(ctx, body, "url") or "").strip()
        command = (_body_str(ctx, body, "command") or "").strip()
        args = _body_list(ctx, body, "args", [])
        env = body.get("env", {}) or {}
        if not isinstance(env, dict) or not all(isinstance(v, str) for v in env.values()):
            raise _422(ctx, "env", "Input should be a valid dictionary", "dict_type")
        auth = (_body_str(ctx, body, "auth") or "none").strip().lower()
        bearer = _body_str(ctx, body, "bearer_token")
        name = raw_name.strip()
        if not name:
            raise ctx.http_error(400, "Server name is required")
        if bool(url) == bool(command):
            raise ctx.http_error(400, "Provide exactly one of URL (HTTP/SSE) or command (stdio)")
        if auth not in ("none", "header", "oauth"):
            raise ctx.http_error(400, f"Unsupported auth mode: {auth}")
        cfg: dict = {}
        if url:
            if args:
                raise ctx.http_error(400, "Arguments are only supported for stdio MCP servers")
            if env:
                raise ctx.http_error(400, "Environment variables are only supported for stdio MCP servers")
            if auth == "header":
                normalized = _strip_bearer(bearer) if bearer else ""
                if not normalized or normalized.lower() == "bearer":
                    raise ctx.http_error(400, "Bearer token is required")
                cfg["headers"] = {"Authorization": f"Bearer ${{{_env_key_for_server(name)}}}"}
            elif bearer is not None:
                raise ctx.http_error(400, "Bearer token requires header authentication")
            cfg["url"] = url
            if auth == "oauth":
                cfg["auth"] = "oauth"
        else:
            if auth != "none" or bearer is not None:
                raise ctx.http_error(400, "HTTP authentication is not supported for stdio MCP servers")
            cfg["command"] = command
            if args:
                cfg["args"] = list(args)
            if env:
                cfg["env"] = {str(k): _secretless(v) for k, v in env.items()}
        issues = _suspicious(name, cfg)
        if issues:
            raise ctx.http_error(400, f"Server '{name}' rejected: {'; '.join(issues)}")
        st = _st(ctx, req.profile)
        _managed_or_409(ctx, f"add MCP server {name}")
        servers, plugins = _merged(st)
        if plugins.get(name):
            raise ctx.http_error(409, f"Server '{name}' is provided by plugin '{plugins[name]}' and cannot be modified")
        if name in servers:
            raise ctx.http_error(409, f"Server '{name}' already exists")
        if bearer is not None and auth == "header":
            _save_env(ctx, st, _env_key_for_server(name), _strip_bearer(bearer), "POST /api/mcp/servers bearer token")
        st["servers"][name] = cfg
        ctx.log("NOTE", "server added (REST)", profile=req.profile.name, server=name)
        return _summary(st, name, cfg, rest=True)

    @reg.rest("PUT", "/api/mcp/servers")
    def rest_replace(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 151-172; HA/hermes_cli/mcp_config.py 288-308 (the whole map; any bad
        entry rejects the save)."""
        body = req.require_json(dict)
        servers_in = body.get("servers", {}) or {}
        if not isinstance(servers_in, dict) or not all(isinstance(v, dict) for v in servers_in.values()):
            raise _422(ctx, "servers", "Input should be a valid dictionary", "dict_type")
        st = _st(ctx, req.profile)
        _managed_or_409(ctx, "save the MCP server list")
        plugins = {n: p["plugin"] for n, p in st["plugins"].items()}
        for name in servers_in:
            if plugins.get(name):
                raise ctx.http_error(400, f"Server '{name}' is provided by plugin '{plugins[name]}' and cannot be "
                                          "modified")
        issues = [i for name, cfg in servers_in.items() for i in _suspicious(name, cfg)]
        if issues:
            raise ctx.http_error(400, "; ".join(issues))
        st["servers"] = {str(n): _clean_cfg(c) for n, c in servers_in.items()}
        ctx.log("NOTE", "server list replaced", profile=req.profile.name, count=len(servers_in))
        return {"ok": True}

    @reg.rest("DELETE", "/api/mcp/servers/{name}")
    def rest_remove(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 175-194."""
        name = req.params["name"]
        st = _st(ctx, req.profile)
        _managed_or_409(ctx, f"remove MCP server {name}")
        plugin = _merged(st)[1].get(name)
        if plugin:
            raise ctx.http_error(409, f"Server '{name}' is provided by plugin '{plugin}' and cannot be modified")
        if name not in st["servers"]:
            raise ctx.http_error(404, f"Server '{name}' not found")
        del st["servers"][name]
        return {"ok": True}

    @reg.rest("POST", "/api/mcp/servers/{name}/test")
    async def rest_test(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 197-228 (``{ok:false, error, tools:[]}`` on failure)."""
        name = req.params["name"]
        refresh = req.query_bool("refresh", False)
        st = _st(ctx, req.profile)
        servers, _ = _merged(st)
        if name not in servers:
            raise ctx.http_error(404, f"Server '{name}' not found")
        res = await _test_result(ctx, st, name, servers[name], bool(refresh))
        if not res["ok"]:
            return {"ok": False, "error": res.get("error", ""), "tools": []}
        out = {"ok": True, "tools": res["tools"]}
        for key in ("prompts", "resources"):
            if res.get(key) is not None:
                out[key] = res[key]
        return out

    @reg.rest("PUT", "/api/mcp/servers/{name}/enabled")
    def rest_enabled(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 404-421; HA/hermes_cli/mcp_config.py 711-765 (a plugin server keeps the
        switch under plugins.mcp_tools.<name>; KeyError → 404 with Python's quotes; managed → 409)."""
        name = req.params["name"]
        body = req.require_json(dict)
        desired = _body_bool(ctx, body, "enabled")
        st = _st(ctx, req.profile)
        servers, plugins = _merged(st)
        if name not in servers:
            raise ctx.http_error(404, repr(f"Server '{name}' not found"))
        if ctx.global_state()["managed"]:
            raise ctx.http_error(409, "MCP server settings cannot be changed in a managed install")
        if plugins.get(name):
            ov = st["overrides"].setdefault(name, {})
            if desired:
                ov.pop("enabled", None)
            else:
                ov["enabled"] = False
            if not ov:
                st["overrides"].pop(name, None)
        else:
            entry = st["servers"][name]
            entry["enabled"] = desired
            entry.pop("disabled", None)
        ctx.log("NOTE", "server switched", profile=req.profile.name, server=name, enabled=desired)
        return {"ok": True, "name": name, "enabled": desired}

    @reg.rest("PUT", "/api/mcp/servers/{name}/tools")
    def rest_tools(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 424-441; HA/hermes_cli/mcp_config.py 624-708 (include wins over
        exclude; other keys of a config server's ``tools`` block are kept; plugin servers keep an override)."""
        name = req.params["name"]
        body = req.require_json(dict)
        include = _body_list(ctx, body, "include", None)
        exclude = _body_list(ctx, body, "exclude", None)
        raw = {}
        if include is not None:
            raw["include"] = include
        if exclude is not None:
            raw["exclude"] = exclude
        try:
            normalized = _normalize_tools(raw if raw else None)
        except ValueError as exc:
            raise ctx.http_error(400, str(exc)) from None
        st = _st(ctx, req.profile)
        servers, plugins = _merged(st)
        if name not in servers:
            raise ctx.http_error(404, repr(f"Server '{name}' not found"))
        if ctx.global_state()["managed"]:
            raise ctx.http_error(409, "MCP tool settings cannot be changed in a managed install")
        if plugins.get(name):
            new = {"enabled": False} if (st["overrides"].get(name) or {}).get("enabled") is False else {}
            if normalized:
                new["tools"] = normalized
            if new:
                st["overrides"][name] = new
            else:
                st["overrides"].pop(name, None)
        else:
            entry = st["servers"][name]
            existing = entry.get("tools")
            preserved = ({k: v for k, v in existing.items() if k not in ("include", "exclude")}
                         if isinstance(existing, dict) else {})
            merged_tools = {**preserved, **(normalized or {})}
            if merged_tools:
                entry["tools"] = merged_tools
            else:
                entry.pop("tools", None)
        return {"ok": True, "name": name, "tools": normalized}

    @reg.rest("POST", "/api/mcp/servers/{name:path}/auth")
    async def rest_auth(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 231-296: the dashboard OAuth flow (404; 400 config ignored / stdio /
        header auth; 409 managed / in progress; 429 at 8 flows); answers the flow snapshot."""
        name = req.params["name"]
        st = _st(ctx, req.profile)
        servers, plugins = _merged(st)
        if name not in servers:
            raise ctx.http_error(404, f"Server '{name}' not found")
        if plugins.get(name) is None:
            _managed_or_409(ctx, f"authorize MCP server {name}")
        cfg = dict(servers[name])
        if not cfg.get("url"):
            raise ctx.http_error(400, "stdio servers authenticate via env keys, not OAuth")
        if cfg.get("headers") and cfg.get("auth") != "oauth":
            raise ctx.http_error(400, "This server uses header/API-key auth, not OAuth")
        try:
            f = await _start_flow(ctx, req.profile, name, cfg, plugins.get(name), kind="rest")
        except _StartError as exc:
            raise ctx.http_error(exc.code, exc.message) from None
        return _snapshot(f)

    @reg.rest("GET", "/api/mcp/oauth/flows/{flow_id}")
    def rest_flow(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 299-321 (only the caller's profile's flow; snapshot + tools)."""
        _st(ctx, req.profile)
        _gc(ctx, "rest")
        f, _ = _lookup(ctx, "rest", req.params["flow_id"], None, req.profile)
        if f is None:
            raise ctx.http_error(404, "OAuth flow not found or expired")
        return {**_snapshot(f), "tools": [dict(t) for t in f["tools"]]}

    @reg.rest("DELETE", "/api/mcp/oauth/flows/{flow_id}")
    def rest_flow_cancel(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 324-335 (idempotent; another profile's flow is never cancelled)."""
        _st(ctx, req.profile)
        f, _ = _lookup(ctx, "rest", req.params["flow_id"], None, req.profile)
        if f is None:
            return {"ok": True, "status": "expired"}
        _mark_error(f, "Cancelled by user", cancelled=True)
        return {"ok": True, "status": f["status"]}

    @reg.rest("GET", "/api/mcp/oauth/callback/{server_name:path}", public=True)
    def rest_callback(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 338-401: the gateway listener's public redirect target for dashboard
        flows (a matching ``state`` among flows waiting for authorization; HTML answers)."""
        name = req.params["server_name"]
        state, code, error = req.query("state"), req.query("code"), req.query("error")
        _gc(ctx, "rest")
        flows = ctx.global_state()["flows"].values()
        f = next((c for c in flows if c["kind"] == "rest" and c["server"] == name
                  and c["status"] == "authorization_required" and c["state"] is not None and state == c["state"]),
                 None)
        if f is None:
            return Raw(404, _result_page("Sign-in link expired.", "Return to Capiz and start sign-in again.",
                                         name), "text/html; charset=utf-8")
        try:
            _deliver(f, code=code, state=state, error=error)
        except ValueError as exc:
            return Raw(409 if "already received" in str(exc) else 400,
                       _result_page("Sign-in link rejected.", "This callback was invalid or already used.", name),
                       "text/html; charset=utf-8")
        asyncio.ensure_future(_finish(ctx, f))
        if error:
            canceled = error == "access_denied"
            return Raw(400, _result_page("Sign-in canceled." if canceled else "Authorization failed.",
                                         "Return to Capiz for details.", name), "text/html; charset=utf-8")
        return Raw(200, _result_page("Authorization received.", "You can close this tab and return to Capiz.",
                                     name), "text/html; charset=utf-8")

    @reg.rest("GET", "/api/mcp/catalog")
    def rest_catalog(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 444-447 (the in-tree catalog is gone)."""
        return {"entries": [], "diagnostics": []}

    @reg.rest("POST", "/api/mcp/catalog/install")
    def rest_catalog_install(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/mcp.py 450-456."""
        raise ctx.http_error(410, "The MCP catalog was removed. Add the server with "
                                  "`hermes mcp add <name> --url <url> [--auth oauth]` or POST /api/mcp/servers.")

    # ── mock-only pages ────────────────────────────────────────────────────────────────────────

    @reg.rest("GET", "/mock/oauth/{flow_id}")
    def consent_page(ctx: Ctx, req: Req):
        """The invented provider's consent page an auth_url opens: Allow / Deny go to the flow's redirect_uri
        (the one-shot loopback receiver, the dashboard callback, or a client's own redirect)."""
        fid = req.params["flow_id"]
        f = ctx.global_state()["flows"].get(fid)
        if f is None:
            return Raw(404, _result_page("This sign-in link has expired.", "Start sign-in again from Capiz.",
                                         "unknown"), "text/html; charset=utf-8")
        _expire_wait(ctx, f)
        if f["status"] != "authorization_required" or f["callback_ready"]:
            return Raw(200, _result_page("This sign-in is already finished.", f"Status: {f['status']}.", f["server"]),
                       "text/html; charset=utf-8")
        sep = "&" if "?" in f["redirect_uri"] else "?"
        allow = f"{f['redirect_uri']}{sep}code=mock-code-{fid[-6:]}&state={f['state']}"
        deny = f"{f['redirect_uri']}{sep}error=access_denied&state={f['state']}"
        body = (f"<h1>Allow Hermes to use {html.escape(f['server'])}?</h1>"
                f"<p>The MCP server <b>{html.escape(f['server'])}</b> asks to sign in for the agent "
                f"<b>{html.escape(f['profile'])}</b>. This page is part of the mock gateway; nothing leaves this Mac.</p>"
                f"<p><a class='btn' id='allow' href=\"{html.escape(allow)}\">Allow</a>"
                f"<a class='btn' id='deny' href=\"{html.escape(deny)}\">Deny</a></p>"
                f"<p class='note'>Redirects to {html.escape(f['redirect_uri'])}</p>")
        return Raw(200, _page("Mock MCP sign-in", body), "text/html; charset=utf-8")

    @reg.rest("GET", "/mock/oauth/{flow_id}/callback")
    def fallback_receiver(ctx: Ctx, req: Req):
        """Used only when the loopback receiver could not bind: the same answers as the receiver."""
        query = {}
        for key in ("code", "state", "error"):
            if req.query(key) is not None:
                query[key] = [req.query(key)]
        status, page = _receiver_answer(ctx, req.params["flow_id"], query)
        return Raw(status, page, "text/html; charset=utf-8")
