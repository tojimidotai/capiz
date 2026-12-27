"""System (status, host stats, logs, usage analytics, diagnostics actions, backups, gateway restart) for the
Stage 2 System page (group ``system``, unit M-system).

Shapes follow analysis/stage2/system-usage-localmodels-backups.md §1-3, §5 and §8, checked against the Hermes
1.0.7 source (``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as
text only; every handler docstring cites the file:line it imitates). Every fixture is invented: log lines, usage
numbers, doctor and audit output, package names and advisory ids (``MOCK-2026-…``) describe nothing real. Nothing
here contacts any outside service: the debug share answers with a link on an ``.invalid`` host, doctor and the
security audit only print scripted lines. Files are written only under the mock home (backup zips in
``<profile home>/backups/``); a body ``output`` path is never written.

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home)
  GET    /api/status?profile=                      takes over the core route (a superset of its keys, still public):
                                                   the full 1.0.7 body per profile: gateway state/platforms/exit
                                                   reason/heartbeat, active_agents, active_sessions, components +
                                                   overall, memory (with ``boot_id``, the one lib/gateway-restart.mjs
                                                   compares) and disk pressure, optional fts_rebuild, profiles,
                                                   gateway_mode multiplex, host paths (loopback bind), install_id,
                                                   config_unset. Verified callers (a ticket) also get
                                                   config_file_tooling, real_browser_profile, fs_rename; an
                                                   unverified caller gets public platform entries and a coded exit
                                                   reason. ``gateway_platforms`` follows
                                                   ``connections.platform_states`` when that module is loaded (so the
                                                   Messaging cards and the restart sheet agree), else small fixtures.
                                                   While a restart is pending the state reads ``draining``. A boot
                                                   with a parked chat app (any served profile's platform ``fatal``)
                                                   serves as ``degraded`` until the next restart (run_startup.py
                                                   _serving_state). memory.boot_id is per home: the launch home's
                                                   follows restarts, a sibling's is absent (or ``system sentinel
                                                   stale``), as 1.0.7 (memory_status.py 66-75).
  GET    /api/system/stats                         host + gateway process figures (psutil:true; ``system stats
                                                   psutil off`` drops memory/disk/cpu/uptime/process)
  GET    /api/logs?file=&lines=&level=&component=&search=&profile=   {file, lines: ["…\\n"]}: file agent (default),
                                                   errors, gateway, gui, desktop (default only), update, handoff, mcp;
                                                   unknown → 400 "Unknown log file: x"; missing file → lines [];
                                                   lines = min(lines, 500) with Python's ``[-n:]`` (0 = whole file);
                                                   level = minimum level, case-sensitive like 1.0.7 (``warning``
                                                   filters nothing), ALL/empty = none, lines without a level pass,
                                                   traceback lines take the verdict of the record above; component
                                                   all|gateway|agent|tools|cli|cron|gui (else 400 "Unknown component:
                                                   x. Available: …"); search = case-insensitive substring over up to
                                                   2,000 filtered lines, then the last min(lines, 500)
  GET    /api/analytics/usage?days=&profile=       {daily, by_model (+aux_tasks), by_task, totals, period_days,
                                                   skills{summary, top_skills}, tools}; days 1..365 (else 422); an
                                                   empty window gives null token totals and daily []; days with no
                                                   chats are missing (the client fills them); 503 state_db_corrupt
                                                   (``system store corrupt``)
  GET    /api/analytics/models?days=&profile=      {models: [card + capabilities ({} when unknown)], totals (+
                                                   distinct_models), period_days}
  POST   /api/gateway/restart?profile=             {ok, pid, name: "gateway-restart"}: spawns the action, then the
                                                   mock restarts after ``restart-gap`` s × speed (new instance, port and
                                                   boot_id; sockets close 1012). Never refuses while chats run (it is
                                                   the --interrupt path). A second call within 10 s × speed, or while
                                                   the action runs, answers the same pid (coalesced). 500 with
                                                   ``system restart-fail on``. After the restart the action status
                                                   reads exit 0.
  POST   /api/ops/doctor?profile=                  {ok, pid, name: "doctor"}; poll the core's
                                                   GET /api/actions/doctor/status: the tail holds the previous run's
                                                   last lines, a blank line and "=== doctor started <stamp> ===" (cut at
                                                   the last header), then the run; exit 0 = all passed, 1 = issues
  POST   /api/ops/security-audit?profile=          {ok, pid, name: "security-audit"}; exit 1 only when a CRITICAL
                                                   finding is among them (fail-on critical, as 1.0.7)
  POST   /api/ops/prompt-size | /api/ops/dump | /api/ops/config-migrate   simple scripted actions
  POST   /api/ops/debug-share?profile= {nous_consent, lines}   synchronous (~2.5 s × speed) {ok, destination: "nous",
                                                   view_url (https://debug-share.example.invalid/…), upload_id,
                                                   expires_at, redacted: true}; 400 without nous_consent: true; 502
                                                   with ``system share fail``. Kept for completeness: no UI calls it.
  POST   /api/ops/backup?profile= {} | {routines_paused}   {ok, pid, name: "backup", archive:
                                                   "<home>/backups/hermes-backup-<stamp>-<hex>.zip"}; the zip (a few
                                                   invented files) is written when the action ends with exit 0; 409
                                                   when config_file_tooling is off; 422 without a JSON body; a
                                                   concurrent backup exits 2 "another Hermes backup is already running";
                                                   ``output`` is accepted but never written (no ``archive`` key then)
  GET    /api/ops/backup/download?archive=&profile=   application/zip attachment (the real bytes, so the native
                                                   ``gateway.download`` op can be re-run); 404 "Backup not found", 403
                                                   "Backup is outside the dashboard backup directory", 400 "Invalid
                                                   backup path", 422 without ``archive``
  GET    /api/ops/backup/chunk?archive=&offset=&length=&profile=   {data (base64), offset, size, done}; length
                                                   1..8 MiB, offset >= 0, else 400 "offset/length out of range"
  POST   /api/ops/import?profile= {archive, force?, keep_host?, request_key?}   {ok, pid, name: "import",
                                                   action_id} (mock: restores nothing); 400 without ?profile= or with
                                                   an empty archive, 404 "Archive not found: …", 409 config tooling
                                                   off / {code: import_running}; a repeated request_key replays
                                                   ({…, replayed: true})
  POST   /api/ops/import-upload?profile= (multipart file, force?, request_key?)   started + archive (a staging
                                                   name, never written) + uploaded_bytes; 422 "Missing archive file",
                                                   400 "Uploaded archive is not a valid zip file"
  GET    /api/ops/checkpoints?profile=             {sessions: [{session, files, bytes}], total_bytes}
  POST   /api/ops/checkpoints/prune?profile=       {ok, pid, name: "checkpoints-prune"} (400 without ?profile=);
                                                   the profile's checkpoints are gone once it exits 0
RPC (legacy; ``profile`` routes them)
  insights.get {days?, profile?}                   takes over the core verb: {days, sessions, messages} over the same
                                                   session rows as /api/analytics (500 most recent); 5017 when the
                                                   store is corrupt or ``days`` is not a number (the handler's own
                                                   TypeError, as 1.0.7)
  usage.bars {profile?}                            {ok, available: false} unless ``system plan <fixture>``
                                                   (free|healthy|low|topup|depleted, billing_usage.py 203-224)
  system.battery {profile?}                        {available: false, percent: null, plugged: null, category: "dim"}
                                                   (a Mac without a battery) unless ``system battery <pct>``
Events
  platforms.changed {} after ``system state …`` and ``system platform …`` (the gateway runtime record moved,
  tui_gateway/change_watcher.py 865-869). A restart closes every /api/ws socket (1012) like the core restart.
Exports
  status(profile, verified=True) -> the /api/status body · gateway_state() -> running|stopped|startup_failed|
  heartbeat-stale|draining · restart(profile) -> the POST answer (the same coalescing)
Admin (``mock-admin "system <verb> …"``; ``profile=`` defaults to default unless noted)
  state running|degraded|stopped|startup_failed|heartbeat-stale   the gateway state /api/status reports (+
                                    platforms.changed); a restart brings it back to running (or degraded: below)
  sentinel stale|none profile=<sibling>   a sibling home's lifecycle sentinel: stale = an old standalone gateway's
                                    started_at (memory.boot_id never changes again), none = absent (the default)
  logs <LEVEL> <n> [file=agent] [profile=]   append n new lines at that level (DEBUG|INFO|WARNING|ERROR|CRITICAL)
  doctor fail|ok                    the next doctor run finds issues and exits 1
  audit findings <n>                every later audit reports n findings (the 4th is CRITICAL → exit 1); 0 = clean
  backup fail|slow|spawn-fail|ok    next backup exits 1 without a zip / every backup takes ~15 s × speed / the POST
                                    answers 500 / normal
  backup seed <n> [profile=]        write n older invented zips (mtimes 1..n days ago) for the native listing
  config-file-tooling on|off        /api/status.config_file_tooling; off → backup and import answer 409
  usage days <n> [profile=]         regenerate n days of usage history (default 45, bumble 75; without profile=
                                    both default and bumble)
  restart                           an outside restart (terminal, Desktop): the action + a mock restart, never
                                    coalesced · restart-gap <s> (default 1) · restart-fail on|off
  platform <id> connected|connecting|retrying|fatal|paused|clear [profile=]   override one gateway_platforms entry
                                    (+ platforms.changed); clear drops the override
  share fail|ok · store corrupt|ok [profile=] · plan free|healthy|low|topup|depleted|off [profile=] ·
  stats psutil on|off · pressure memory|disk ok|elevated|critical|unknown · fts <indexed> <total> | fts off ·
  history on|off (older runs in the doctor, security-audit and backup tails while their status reads unknown) ·
  battery <pct>|none [plugged=on|off] (≤ 10 % critical, ≤ 20 bad, ≤ 50 warn; good while plugged in)
Fixtures
  default: logs agent 220 / errors 40 (with a traceback) / gateway 120 / gui 60 / mcp 25 / desktop 30 lines over
  the last day; 45 days of usage (sonnet via anthropic, gpt-5 via openrouter; compression, titles and vision as
  background tasks), 3 checkpoint folders. bumble: agent 160 / errors 25 / gateway 70 / gui 30 / mcp 12 (no
  desktop log); 75 days of usage (haiku via anthropic and a local qwen3-8b, zero cost), 1 checkpoint folder.
  Profiles created later: a few agent.log lines, no usage, no checkpoints. Empty mode: no log files, no usage, no
  checkpoints (the status body stays full). Chats run on the mock (sessions with usage) count in the analytics
  and insights; the seeded sidebar chats carry no usage rows.
Fidelity notes: the core owns GET /api/actions/{name}/status; this module registers its runs there (header line
and the previous run's tail first, ``ctx.actions.spawn_steps``) and, after a restart (``reg.on_restart``; a
boot_id change seen by any of its routes as a fallback), leaves its actions in the 1.0.7 "unknown" shape
(running false, exit_code null, pid null, the old tail kept), except gateway-restart. ``reset system`` forgets
its actions. The import status extras (undo_archive, messaging_off …) are not modelled. REST other than
/api/status keeps answering during the restart gap (the core drain is not used). The control socket ``status``
(native gateway.status) stays core and does not follow ``system state``.
"""
from __future__ import annotations

import asyncio
import base64
import datetime
import hashlib
import io
import os
import re
import sys
import time
import zipfile
from pathlib import Path

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "system"

# ─────────────────────────────────────────────────────────────────────────────────────────────
# Constants (from the 1.0.7 source, read as text)
# ─────────────────────────────────────────────────────────────────────────────────────────────

# HA/hermes_cli/logs.py 33-56
LOG_FILES = {"agent": "agent.log", "errors": "errors.log", "gateway": "gateway.log", "gui": "gui.log",
             "desktop": "desktop.log", "update": "update.log", "handoff": "desktop-update-handoff.log",
             "mcp": "mcp-stderr.log"}
# HA/hermes_logging.py 334-351
COMPONENT_PREFIXES = {
    "gateway": ("gateway", "hermes_plugins", "plugins.platforms", "agent.memory_caller_scope"),
    "agent": ("agent", "run_agent", "model_tools", "batch_runner"),
    "tools": ("tools", "browser", "speech", "utils.url_safety", "approval", "bots", "terminal_backends"),
    "cli": ("hermes_cli", "cli"),
    "cron": ("cron",),
    "gui": ("hermes_cli.web_server", "hermes_cli.pty_bridge", "hermes_cli.desktop", "tui_gateway", "uvicorn"),
}
# HA/hermes_cli/logs.py 72-82
_TS_RE = re.compile(r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})")
_LEVEL_RE = re.compile(r"\s(DEBUG|INFO|WARNING|ERROR|CRITICAL)\s")
_LOGGER_NAME_RE = re.compile(r"\s(?:DEBUG|INFO|WARNING|ERROR|CRITICAL)(?:\s+\[.*?\])?\s+(\S+):")
_LEVEL_ORDER = {"DEBUG": 0, "INFO": 1, "WARNING": 2, "ERROR": 3, "CRITICAL": 4}

# Actions this module spawns (HA/hermes_cli/web_server_gateway.py 335-346); gateway-restart is shared with
# the connections module and is never forgotten.
MY_ACTIONS = ("doctor", "security-audit", "backup", "import", "checkpoints-prune", "prompt-size", "dump",
              "config-migrate")
TAIL_KEEP = 6
GW_STATES = ("running", "degraded", "stopped", "startup_failed", "heartbeat-stale")
# HA/gateway/status.py _DRAINABLE_GATEWAY_STATES: the states of a live gateway that is serving (busy/drainable keys).
_SERVING_STATES = ("running", "degraded")
# A stale per-home lifecycle sentinel (``system sentinel stale``): what a sibling home keeps from an old standalone
# gateway (before ``gateway migrate --multiplex``); 1.0.7 never updates it again (lifecycle_ledger.py 30-42).
STALE_SENTINEL = "2026-11-02T09:14:05.118204+00:00"
CHUNK_MAX = 8 * 1024 * 1024                     # HA/hermes_cli/web_routers/transfer.py:31
RESTART_COOLDOWN_S = 10.0                       # HA/hermes_cli/web_server.py:707 GATEWAY_RESTART_COOLDOWN_SECONDS
REQUEST_KEY_MAX = 128                           # HA/hermes_cli/web_routers/import_ops.py:41
_HEALTHY_PLATFORM_STATES = {"connected", "running", "ok"}          # HA/hermes_cli/web_routers/status.py:79
_PUBLIC_PLATFORM_STATES = {"connected", "connecting", "disabled", "disconnected", "fatal", "paused", "retrying",
                           "running", "ok"}                       # HA/gateway/status_report/public.py 20-21
# Card states (connections.platform_states) that are not gateway runtime entries.
_NOT_RUNTIME = {"disabled", "not_configured", "pending_restart", "gateway_stopped", "startup_failed", "unavailable"}
PLATFORM_STATES = ("connected", "connecting", "retrying", "fatal", "paused")
UNSETTABLE_CONFIG_BLOCKS = ("personalities", "agent.personalities")   # HA/hermes_cli/web_models.py:14
CORRUPT_STORE_DETAIL = {                                                # HA/hermes_cli/web_routers/_common.py 217-220
    "error": "state_db_corrupt",
    "message": "state.db corrupt — run `hermes doctor` (then `hermes doctor --fix` or `hermes sessions repair`).",
}
_DESTRUCTIVE = ("{route} requires an explicit profile: this backend serves several profiles, "
                "so an unnamed target would act on the wrong profile's data.")   # _common.py 80-88
_NO_CONFIG_FILE = ("{what} copies the local config.yaml, and the 'remote' config backend has none. "
                   "It is not available with this backend.")   # HA/hermes_cli/config_backend.py 761-766
_SHARE_NEEDS_CONSENT = ("Debug share sends full logs privately to the Nous team and requires explicit "
                        "consent (nous_consent: true); update the app if it still sends consent: true")

# Invented price table (USD per million tokens: input, output, cache read).
PRICES = {"claude-sonnet-4-5": (3.0, 15.0, 0.3), "claude-haiku-4-5": (1.0, 5.0, 0.1),
          "openai/gpt-5": (1.25, 10.0, 0.125), "google/gemini-2.5-flash": (0.3, 2.5, 0.03),
          "qwen3-8b-instruct": (0.0, 0.0, 0.0)}
# Invented capability cards (models.dev-shaped, HA/hermes_cli/web_routers/analytics.py 175-191); a model not
# listed answers {} like an unknown one.
CAPABILITIES = {
    "claude-sonnet-4-5": (True, True, True, 200000, 64000, "claude-sonnet"),
    "claude-haiku-4-5": (True, True, True, 200000, 64000, "claude-haiku"),
    "openai/gpt-5": (True, True, True, 400000, 128000, "gpt"),
    "google/gemini-2.5-flash": (True, True, True, 1048576, 65536, "gemini-flash"),
}
USAGE_PLANS = {   # per profile kind: main models (model, provider, weight), aux tasks, skills, tools
    "default": {
        "main": [("claude-sonnet-4-5", "anthropic", 0.8), ("openai/gpt-5", "openrouter", 0.2)],
        "aux": {"compression": ("claude-haiku-4-5", "anthropic"), "title_generation": ("claude-haiku-4-5", "anthropic"),
                "vision": ("google/gemini-2.5-flash", "openrouter")},
        "skills": ["web-research", "meeting-notes", "code-review", "csv-tools", "pantry-planner", "release-notes"],
        "tools": [("terminal", 6), ("read_file", 5), ("web_search", 4), ("write_file", 3), ("execute_code", 2),
                  ("browser_navigate", 1), ("memory", 1)],
        "gap": 0.3, "per_day": (1, 4), "days": 45,
    },
    "bumble": {
        "main": [("claude-haiku-4-5", "anthropic", 0.7), ("qwen3-8b-instruct", "custom", 0.3)],
        "aux": {"compression": ("claude-haiku-4-5", "anthropic"), "title_generation": ("qwen3-8b-instruct", "custom"),
                "approval": ("claude-haiku-4-5", "anthropic")},
        "skills": ["bin-day", "recipe-scaler", "meeting-notes", "plant-care", "school-run"],
        "tools": [("web_search", 5), ("memory", 4), ("send_message", 3), ("cronjob", 2), ("read_file", 1)],
        "gap": 0.45, "per_day": (1, 3), "days": 75,
    },
}
USAGE_PLANS["fresh"] = dict(USAGE_PLANS["default"], days=0)
AUX_SIZES = {"compression": ((8_000, 30_000), (500, 2_000)), "title_generation": ((200, 1_200), (8, 40)),
             "vision": ((1_000, 4_000), (50, 400)), "approval": ((300, 1_500), (10, 60))}
# HA/agent/billing_usage.py 203-224 (HERMES_DEV_CREDITS_FIXTURE names; renews 2026-07-01, plan total $20)
PLAN_FIXTURES = {
    "free": dict(status="free", plan_name=None),
    "healthy": dict(status="healthy", sub=14.0, total=14.0, plan=(14.0, 6.0)),
    "topup": dict(status="healthy", sub=14.0, topup=12.0, total=26.0, plan=(14.0, 6.0), topup_bar=12.0),
    "low": dict(status="low", sub=3.4, total=3.4, plan=(3.4, 16.6)),
    "depleted": dict(status="depleted", sub=0.0, total=0.0, plan=(0.0, 20.0)),
}
CHECKPOINTS = {
    "default": [("20261218_091502_a1b2c3", 42, 3_604_480), ("20261219_142210_d4e5f6", 17, 1_193_216),
                ("20261220_080145_0a9b8c", 5, 286_720)],
    "bumble": [("20261217_191030_77aa21", 23, 2_048_000)],
    "fresh": [],
}
MAIN_FALLBACK_PLATFORMS = {   # gateway_platforms when the connections module is not loaded (all healthy)
    "default": {"api_server": "connected", "telegram": "connected"},
    "bumble": {"api_server": "connected", "wechat": "connected"},
    "fresh": {"api_server": "connected"},
}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Small helpers
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _kind(prof) -> str:
    return prof.name if prof.name in ("default", "bumble") else "fresh"


def _core_const(ctx: Ctx, name: str, default):
    return getattr(sys.modules.get(type(ctx.gw).__module__), name, default)


def _version(ctx: Ctx) -> str:
    return str(_core_const(ctx, "BASE_VERSION", "1.0.7"))


def _iso(ts: float) -> str:
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat(timespec="seconds")


def _iso_z(ts: float) -> str:
    return _iso(ts).replace("+00:00", "Z")


def _stamp(ts: float) -> str:
    """``%(asctime)s`` of the Hermes log formatter (HA/hermes_logging.py:109): local time + milliseconds."""
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts)) + f",{int((ts % 1) * 1000):03d}"


def _hex(*parts, n: int = 8) -> str:
    return hashlib.sha256("/".join(map(str, parts)).encode()).hexdigest()[:n]


def _size(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}" if unit != "B" else f"{int(n)} B"
        n /= 1024
    return f"{n:.1f} GB"


def _explicit_profile(ctx: Ctx, req: Req, route: str) -> None:
    """HA/hermes_cli/web_routers/_common.py:65-89 (destructive_profile): the mock always serves several profiles
    (multiplex), so an omitted ``?profile=`` is refused."""
    if not (req.query("profile") or "").strip():
        raise ctx.http_error(400, _DESTRUCTIVE.format(route=route))


def _refuse_without_config_file(ctx: Ctx, what: str) -> None:
    """HA/hermes_cli/web_routers/ops.py 605-613 (refuse_without_config_file → 409)."""
    if not _g(ctx)["config_file_tooling"]:
        raise ctx.http_error(409, _NO_CONFIG_FILE.format(what=what))


def _under(root: Path, target: Path) -> bool:
    try:
        target.relative_to(root)
        return True
    except ValueError:
        return False


def _mock_home(ctx: Ctx) -> Path:
    return Path(ctx.gw.home).resolve()


def _backup_dir(prof) -> Path:
    """``<profile home>/backups`` (HA/hermes_cli/web_routers/ops.py 599-602)."""
    return Path(prof.home) / "backups"


def _live_sessions(ctx: Ctx) -> int:
    n = 0
    for prof in ctx.profiles().values():
        for s in prof.sessions.values():
            if getattr(s, "running", False):
                n += 1
    return n


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Actions (registered with the core's /api/actions/{name}/status)
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _is_unknown(job) -> bool:
    """A run this gateway process did not spawn (after a restart, or an older run in the log): the core status route
    reads it as ``{running: false, exit_code: null, pid: null, lines: <tail>}`` (actions.py 809-826)."""
    return getattr(job, "state", None) == "unknown"


def _latest(ctx: Ctx, name: str):
    """The latest run of action *name* the core's status route reads (a Job or an "unknown" tail), or None."""
    return ctx.actions.latest.get(name)


def _forget_actions(ctx: Ctx, *, keep_tail: bool) -> None:
    """After a restart (keep_tail) the 1.0.7 gateway knows nothing it did not spawn but the log tail stays;
    on ``reset system`` the runs are dropped (and running ones cancelled). Through ``ctx.actions.forget``."""
    for name in MY_ACTIONS:
        ctx.actions.forget(name, keep_tail=keep_tail)


def _spawn(ctx: Ctx, name: str, profile, body, *, exit_code: int = 0, step_s: float = 0.4, on_change=None,
           action_id: str | None = None):
    """``spawn_profile_action`` (HA/hermes_cli/web_routers/_common.py:162-169) → ``{ok, pid, name}``, with the log
    the status route tails: the previous run's last lines, then ``\\n=== <name> started <stamp>[ <id>] ===``
    (HA/hermes_cli/web_server_gateway.py 527-545), then this run's lines every ``step_s`` × speed
    (``ctx.actions.spawn_steps``: the tail and header arrive at once)."""
    prev = _latest(ctx, name)
    tail = [str(x) for x in (getattr(prev, "lines", None) or [])][-TAIL_KEEP:]
    header = f"=== {name} started {time.strftime('%Y-%m-%d %H:%M:%S')}{f' {action_id}' if action_id else ''} ==="
    steps = [(0.0, {"line": line}) for line in tail] + [(0.0, {"line": ""}), (0.0, {"line": header})]
    steps += [(step_s, {"line": str(line)}) for line in body]
    out = ctx.actions.spawn_steps(name, profile, steps, exit_code=exit_code, on_change=on_change)
    return out, _latest(ctx, name)


def _sync_boot(ctx: Ctx) -> None:
    """A new gateway process (boot_id moved): state back to running, no pending restart, this module's actions
    forgotten (their log tails stay)."""
    g = _g(ctx)
    boot = ctx.gateway_state().get("boot_id")
    if g["boot_seen"] != boot:
        g["boot_seen"] = boot
        g["restart_pending"] = None
        g["gw_state"] = "running"
        g["parked"] = None          # decided again by the new process (_parked)
        g["state_since"] = ctx.now()
        _forget_actions(ctx, keep_tail=True)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Seeds: logs, usage, checkpoints
# ─────────────────────────────────────────────────────────────────────────────────────────────

_SESS = ("20261219_081200_5f2c1a", "20261219_193045_aa04be", "20261220_071503_c3d9e2", "20261220_094410_e81f07")

LOG_TEMPLATES = {
    "agent": [
        ("INFO", "agent.loop", "turn started (model={model}, {n} tools)", True),
        ("INFO", "agent.loop", "turn finished in {secs}s ({tokens} tokens)", True),
        ("INFO", "tools.terminal_tool", "command finished (exit 0, {ms} ms)", True),
        ("INFO", "tools.web_tools", "search returned {n} results", True),
        ("INFO", "agent.context", "context at {pct}% of the window", True),
        ("INFO", "run_agent", "compression pass kept {n} messages", True),
        ("DEBUG", "model_tools", "toolset resolved ({n} tools)", False),
        ("INFO", "agent.memory", "memory snapshot loaded ({n} entries)", False),
        ("INFO", "cron.scheduler", "tick: {n} routines checked, none due", False),
        ("INFO", "hermes_cli.web_server", "GET /api/sessions 200 ({ms} ms)", False),
        ("WARNING", "tools.browser", "page load took {secs}s", True),
        ("WARNING", "agent.loop", "provider busy, retry {r} of 3 in {secs}s", True),
        ("ERROR", "agent.loop", "turn failed: the model server did not answer within 120 s", True),
    ],
    "gateway": [
        ("INFO", "gateway.run", "multiplexer serving {profiles}", False),
        ("INFO", "gateway.platforms.api_server", "listener ready on 127.0.0.1:{port}", False),
        ("INFO", "plugins.platforms.telegram", "poll ok ({n} updates)", False),
        ("DEBUG", "gateway.housekeeping", "heartbeat written", False),
        ("INFO", "gateway.session_controls", "routed session.list to {profile}", False),
        ("INFO", "gateway.change_watcher", "sessions changed for {profile}", False),
        ("WARNING", "plugins.platforms.slack", "socket closed, reconnecting in {secs}s", False),
        ("ERROR", "gateway.platforms.webhook", "delivery to the local hook failed (HTTP 502)", False),
    ],
    "gui": [
        ("INFO", "hermes_cli.web_server", "GET /api/status 200 ({ms} ms)", False),
        ("INFO", "uvicorn.access", "127.0.0.1 - \"GET /api/profiles HTTP/1.1\" 200", False),
        ("INFO", "tui_gateway.ws", "client connected (interactive)", False),
        ("INFO", "tui_gateway.ws", "client disconnected (1000)", False),
        ("WARNING", "hermes_cli.web_server", "slow request: GET /api/analytics/usage took {ms} ms", False),
    ],
    "desktop": [
        ("INFO", "hermes_cli.desktop", "window opened", False),
        ("INFO", "hermes_cli.desktop", "update check skipped (bundled engine)", False),
        ("WARNING", "hermes_cli.desktop", "renderer reloaded after {secs}s idle", False),
    ],
}
MCP_TEMPLATES = ["[filesystem] server started (pid {pid})", "[filesystem] listing allowed roots",
                 "[filesystem] request read_text_file ok", "[calendar] server started (pid {pid})",
                 "[calendar] token cache warm", "[calendar] request list_events ok"]
TRACEBACK = ["Traceback (most recent call last):", '  File "tools/web_tools.py", line 212, in fetch_page',
             "    body = await client.get(url, timeout=20)", "TimeoutError: the example page did not answer (mock)"]
LOG_SIZES = {"default": {"agent": 220, "errors": 40, "gateway": 120, "gui": 60, "mcp": 25, "desktop": 30},
             "bumble": {"agent": 160, "errors": 25, "gateway": 70, "gui": 30, "mcp": 12},
             "fresh": {"agent": 6}}


def _fill(template: str, rng, prof) -> str:
    return template.format(model=prof.model, n=rng.randint(2, 40), secs=round(rng.uniform(0.4, 9.5), 1),
                           tokens=f"{rng.randint(800, 42000):,}", ms=rng.randint(3, 900), pct=rng.randint(4, 88),
                           r=rng.randint(1, 3), profiles="default, bumble", port=8642,
                           profile=rng.choice(["default", "bumble"]), pid=rng.randint(4000, 9000))


def _log_line(ts: float, level: str, logger: str, message: str, session: str | None = None) -> str:
    """``%(asctime)s %(levelname)s%(session_tag)s %(name)s: %(message)s`` (HA/hermes_logging.py:109)."""
    tag = f" [{session}]" if session else ""
    return f"{_stamp(ts)} {level}{tag} {logger}: {message}\n"


def _seed_logs(ctx: Ctx, prof) -> dict:
    kind = _kind(prof)
    out: dict[str, list[str]] = {}
    for file, count in LOG_SIZES[kind].items():
        rng = ctx.rng(prof.name, "logs", file)
        span = 86400.0
        lines: list[str] = []
        for i in range(count):
            ts = ctx.t0 - span + span * (i + 1) / (count + 1) + rng.uniform(0, 30)
            if file == "mcp":
                lines.append(f"{_stamp(ts)} " + rng.choice(MCP_TEMPLATES).format(pid=rng.randint(4000, 9000)) + "\n")
                continue
            if file == "errors":
                pool = [t for t in LOG_TEMPLATES["agent"] + LOG_TEMPLATES["gateway"] if t[0] in ("WARNING", "ERROR")]
            else:
                pool = LOG_TEMPLATES[file]
            level, logger, msg, sess = rng.choice(pool)
            lines.append(_log_line(ts, level, logger, _fill(msg, rng, prof),
                                   rng.choice(_SESS) if sess and rng.random() < 0.6 else None))
            if file == "errors" and i == count // 2:
                lines[-1] = _log_line(ts, "ERROR", "tools.web_tools", "fetch failed", _SESS[1])
                lines.extend(line + "\n" for line in TRACEBACK)
        out[file] = lines
    return out


def _gen_usage(ctx: Ctx, prof, days: int) -> dict:
    """Synthetic session rows for the analytics (``sessions`` + ``session_model_usage`` shapes,
    HA/persistence/sqlite/conversation/usage_analytics.py 153-210), deterministic per profile and day count."""
    plan = USAGE_PLANS[_kind(prof)]
    rng = ctx.rng(prof.name, "usage", days)
    rows, aux, skills, tools = [], [], [], []
    lo, hi = plan["per_day"]
    for d in range(max(0, days)):
        if d > 0 and rng.random() < plan["gap"]:
            continue
        for k in range(rng.randint(lo, hi)):
            at = ctx.t0 - d * 86400 - rng.uniform(600, 64000 if d else 15000)
            pick = rng.random()
            acc = 0.0
            model, provider = plan["main"][0][:2]
            for m, p, w in plan["main"]:
                acc += w
                if pick <= acc:
                    model, provider = m, p
                    break
            inp, out = rng.randint(2_000, 90_000), rng.randint(300, 9_000)
            cache, reason = rng.randint(0, 60_000), rng.randint(0, 3_000) if rng.random() < 0.5 else 0
            pin, pout, pcache = PRICES.get(model, (0.0, 0.0, 0.0))
            cost = round(inp * pin / 1e6 + out * pout / 1e6 + cache * pcache / 1e6, 6)
            sid = f"use_{prof.name}_{d:03d}_{k}"
            calls = rng.randint(1, 30)
            tool_calls = rng.randint(0, min(15, calls))
            rows.append({"sid": sid, "started_at": at, "model": model, "provider": provider, "input_tokens": inp,
                         "output_tokens": out, "cache_read_tokens": cache, "reasoning_tokens": reason,
                         "estimated_cost": cost, "actual_cost": round(cost * 0.97, 6) if provider == "openrouter" else 0,
                         "api_calls": calls, "message_count": rng.randint(2, 40), "tool_calls": tool_calls})
            for task, (am, ap) in plan["aux"].items():
                if rng.random() < {"compression": 0.35, "title_generation": 0.8}.get(task, 0.15):
                    (ilo, ihi), (olo, ohi) = AUX_SIZES.get(task, ((500, 4_000), (20, 300)))
                    ain, aout = rng.randint(ilo, ihi), rng.randint(olo, ohi)
                    apin, apout, _ = PRICES.get(am, (0.0, 0.0, 0.0))
                    aux.append({"sid": sid, "at": at + 60, "model": am, "provider": ap, "task": task,
                                "input_tokens": ain, "output_tokens": aout,
                                "estimated_cost": round(ain * apin / 1e6 + aout * apout / 1e6, 6),
                                "api_calls": rng.randint(1, 3)})
            if rng.random() < 0.45:
                skills.append({"skill": rng.choice(plan["skills"]), "at": at + 30,
                               "kind": "manage" if rng.random() < 0.15 else "view"})
            names = [t for t, _ in plan["tools"]]
            weights = [w for _, w in plan["tools"]]
            for _ in range(tool_calls):
                tools.append({"tool": rng.choices(names, weights)[0], "at": at + 45})
    return {"rows": rows, "aux": aux, "skills": skills, "tools": tools}


def seed_global(ctx: Ctx, *, empty: bool):
    """Gateway-wide switches (one gateway serves every profile). A reseed also forgets this module's actions."""
    _forget_actions(ctx, keep_tail=False)
    return {"gw_state": "running", "state_since": ctx.now(), "boot_seen": ctx.gateway_state().get("boot_id"),
            "restart_gap": 1.0, "restart_fail": False, "last_restart": None, "restart_pending": None,
            "doctor_fail": False, "audit_findings": 0, "backup_mode": "ok", "config_file_tooling": True,
            "psutil": True, "fts": None, "share_fail": False, "corrupt": [], "platforms": {}, "plans": {},
            "battery": None, "pressure": {"memory": "ok", "disk": "ok"}, "seq": 0,
            "parked": None, "sentinels": {}}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    kind = _kind(profile)
    days = 0 if empty else USAGE_PLANS[kind]["days"]
    return {"logs": {} if empty else _seed_logs(ctx, profile), "usage_days": days,
            "usage": _gen_usage(ctx, profile, days),
            "checkpoints": [] if empty else [{"session": s, "files": f, "bytes": b} for s, f, b in CHECKPOINTS[kind]],
            "imports": {}}


def _seq(ctx: Ctx) -> int:
    g = _g(ctx)
    g["seq"] += 1
    return g["seq"]


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Status
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _platform_entry(ctx: Ctx, pid: str, state: str) -> dict:
    now = ctx.now()
    code = msg = None
    if state == "fatal":
        code, msg = "auth_failed", "The platform refused the saved token (mock)."
    elif state == "retrying":
        code, msg = "network_error", "Connection dropped; retrying (mock)."
    return {"state": state, "error_code": code, "error_message": msg, "updated_at": _iso_z(ctx.t0 + 5),
            "needs_attention": state in ("fatal", "retrying"),
            "retrying_since": _iso_z(now - 95) if state == "retrying" else None,
            "listener_base": ctx.gateway_state().get("api_origin") if pid == "api_server" else None, "metrics": {}}


def _platforms(ctx: Ctx, prof) -> dict:
    """The profile's runtime platform map (status.py 693-699 + 372-393): the Messaging cards' states when the
    connections module is loaded, else fixtures; ``system platform`` overrides win."""
    try:   # /api/status is the app's liveness probe: another module's bug must never turn it into a 500
        src = ctx.call_optional("connections.platform_states", prof, default=None)
    except Exception as exc:
        ctx.log("WARN", f"connections.platform_states failed: {type(exc).__name__}")
        src = None
    if isinstance(src, dict):
        states = {pid: st for pid, st in src.items() if isinstance(st, str) and st not in _NOT_RUNTIME}
    else:
        states = dict(MAIN_FALLBACK_PLATFORMS[_kind(prof)])
    for pid, st in (_g(ctx)["platforms"].get(prof.name) or {}).items():
        states[pid] = st
    return {pid: _platform_entry(ctx, pid, st) for pid, st in states.items()}


def _public_entry(value: dict) -> dict:
    """HA/gateway/status_report/public.py 27-44."""
    entry = {}
    state = value.get("state")
    if state is not None:
        entry["state"] = state if state in _PUBLIC_PLATFORM_STATES else "unknown"
    if isinstance(value.get("error_code"), str):
        entry["error_code"] = value["error_code"]
    if isinstance(value.get("needs_attention"), bool):
        entry["needs_attention"] = value["needs_attention"]
    for key in ("retrying_since", "updated_at"):
        if isinstance(value.get(key), str):
            entry[key] = value[key]
    return entry


def _parked(ctx: Ctx) -> bool:
    """HA/gateway/run_startup.py 128-141 + 1456-1497 + 1764: a configured chat app that failed non-retryably at boot
    is parked, and every "we are serving" stamp of that process says ``degraded`` (``_serving_state``) until the next
    restart. Decided once per process (the first status read after a boot): any served profile's own platform in the
    ``fatal`` state (an auth/config error, never retried) parks it. Retryable failures (``retrying``) do not: the
    reconnect watcher heals them and the final stamp is ``running`` (the :1515 write is overwritten at :1764)."""
    g = _g(ctx)
    if g.get("parked") is None:
        parked = False
        for prof in ctx.profiles().values():
            try:
                plats = _platforms(ctx, prof)
            except Exception:       # status must never fail on another module's bug
                plats = {}
            if any(str(v.get("state") or "") == "fatal" for v in plats.values()):
                parked = True
                break
        g["parked"] = parked
    return bool(g["parked"])


def gateway_state(ctx: Ctx) -> str:
    """Export ``system.gateway_state``."""
    _sync_boot(ctx)
    g = _g(ctx)
    if g["restart_pending"] is not None or ctx.gw.state == "draining":
        return "draining"
    if g["gw_state"] == "running" and _parked(ctx):
        return "degraded"
    return g["gw_state"]


def _boot_id_for(ctx: Ctx, prof) -> str | None:
    """HA/gateway/memory_status.py 66-75 + 131-132: memory.boot_id is the started_at of
    ``<home>/state/gateway.lifecycle.json`` for the home the status names. Only the gateway's own (launch) home is
    stamped at boot (HA/gateway/run_bootstrap.py 866-871, lifecycle_ledger.py 36-42: home=None = the process home), so
    a multiplexed sibling has none, or a stale one left by an old standalone gateway (``system sentinel``)."""
    if prof is None or prof.name == ctx.host.name:
        return ctx.gateway_state().get("boot_id")
    return _g(ctx)["sentinels"].get(prof.name)


def status(ctx: Ctx, profile, verified: bool = True, scoped: bool = True) -> dict:
    """Export ``system.status``; the /api/status body (HA/hermes_cli/web_routers/status.py 666-835)."""
    prof = ctx.profile(profile) if isinstance(profile, str) else profile
    _sync_boot(ctx)
    g = _g(ctx)
    gw = ctx.gateway_state()
    now = ctx.now()
    shown = gateway_state(ctx)
    running = shown in ("running", "degraded", "heartbeat-stale", "draining")
    state_name = "running" if shown == "heartbeat-stale" else shown
    boot_id = _boot_id_for(ctx, prof)
    exit_reason = {"stopped": "Gateway stopped: shutdown requested from the command line (mock)",
                   "startup_failed": "API server could not bind 127.0.0.1:8642: address already in use (mock)"
                   }.get(shown)
    platforms = _platforms(ctx, prof) if running else {}
    active_agents = _live_sessions(ctx)
    recent = sorted((s for s in prof.sessions.values() if getattr(s, "persisted", True)),
                    key=lambda s: s.last_active, reverse=True)[:50]
    active_sessions = sum(1 for s in recent if getattr(s, "running", False) or now - s.last_active <= 300)
    profiles = list(ctx.profiles())
    origin = gw.get("api_origin") or ""
    port = gw.get("port") or 0
    # components (status.py 524-553)
    plat_states = [str(v.get("state") or "").lower() for v in platforms.values()]
    plat_states = [s for s in plat_states if s != "disabled"]
    connected = sum(1 for s in plat_states if s in _HEALTHY_PLATFORM_STATES)
    corrupt = prof.name in g["corrupt"]
    components = {
        "gateway": {"status": "ok" if running and state_name in ("running", "draining") else "degraded",
                    "state": state_name},
        "dashboard": {"status": "ok", "recent_unhandled_errors": 0, "last_error_at": None, "selftest": "ok"},
        "storage": {"status": "degraded", "reason": "corrupt"} if corrupt else {"status": "ok"},
        "platforms": {"status": "ok" if connected == len(plat_states) else "degraded",
                      "configured": len(plat_states), "connected": connected},
    }
    # advisory pressure (status.py 556-576; HA/gateway/memory_status.py 85-117, disk_status.py 43-60)
    mem_p, disk_p = g["pressure"]["memory"], g["pressure"]["disk"]
    avail = {"ok": 30_000, "elevated": 6_000, "critical": 900, "unknown": 30_000}[mem_p]
    free = {"ok": 400_000, "elevated": 3_500, "critical": 200, "unknown": 400_000}[disk_p]
    total_disk = 994_662
    body = {
        "version": _version(ctx), "release_date": "2026-12-01", "import_keep_host": 1, "import_operations": 1,
        "config_version": 30, "latest_config_version": 30, "can_update_hermes": False,
        "gateway_running": running, "gateway_state": state_name, "gateway_platforms": platforms,
        "gateway_exit_reason": exit_reason, "gateway_updated_at": _iso(g["state_since"]),
        "gateway_heartbeat_stale_s": (int(now - g["state_since"]) + 75) if shown == "heartbeat-stale" else None,
        "gateway_shared_with": profiles, "active_agents": active_agents,
        "gateway_busy": bool(running and state_name in _SERVING_STATES and active_agents > 0),
        "gateway_drainable": bool(running and state_name in _SERVING_STATES), "restart_drain_timeout": 60,
        "active_sessions": active_sessions, "auth_required": False, "auth_providers": [], "auth_flows": [],
        "peer_access": 0, "nous_session_valid": "unknown", "bound_host": "127.0.0.1", "auth_provider_issuers": {},
        "install_id": _hex("mock-install", n=32), "config_unset": list(UNSETTABLE_CONFIG_BLOCKS),
        "components": components,
        "overall": "ok" if all(c.get("status") == "ok" for c in components.values()) else "degraded",
        "memory": {"pressure": mem_p, "gateway_rss_mb": 812, "system_total_mb": 65_536,
                   "system_available_mb": avail, "swap_used_mb": 0 if mem_p == "ok" else 2_048,
                   "sampled_at": _iso(now - 7), "last_boot_unclean": False, "last_boot_suspected_oom": False,
                   "last_boot_watchdog_exit": False, "last_boot_memory_starved": False, "last_boot_oom_kill": None,
                   "boot_id": boot_id},
        "disk": {"pressure": disk_p, "total_mb": total_disk, "free_mb": free,
                 "used_percent": round((1 - free / total_disk) * 100, 1)},
        "profiles": profiles, "parked_profiles": [], "isolated_profile": None, "gateway_mode": "multiplex",
        "multiplex_standalone_reason": None,
        # loopback bind, auth not required: host detail is included (status.py 799-807)
        "hermes_home": str(prof.home), "config_path": str(Path(prof.home) / "config.yaml"),
        "env_path": str(Path(prof.home) / ".env"), "gateway_pid": os.getpid(),
        "gateway_health_url": f"{origin}/health",
        "gateways": [{"profile": "default", "ports": {"api_server": port}, "served_profiles": profiles}],
        "boot_id": boot_id,                   # the core mock's top-level key (superset; per home like memory's)
    }
    if g["fts"]:
        indexed, total = g["fts"]
        body["fts_rebuild"] = {"pending": True, "total": total, "indexed": indexed,
                               "percent": min(100, int(100 * indexed / total)) if total else 100}
    if verified:   # status.py 745-776: host detail only for a caller the auth gate would accept
        body["config_file_tooling"] = bool(g["config_file_tooling"])
        body["real_browser_profile"] = True
        body["fs_rename"] = True
    else:          # HA/hermes_cli/web_routers/status_public.py 14-23
        body["gateway_platforms"] = {k: _public_entry(v) for k, v in platforms.items()}
        if exit_reason is not None:
            body["gateway_exit_reason"] = "planned_stop" if shown == "stopped" else "startup_failed"
    return body


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Logs
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _has_ts(line: str) -> bool:
    m = _TS_RE.search(line)
    if not m:
        return False
    try:
        datetime.datetime.strptime(m.group(1).replace("T", " "), "%Y-%m-%d %H:%M:%S")
        return True
    except ValueError:
        return False


def _matches(line: str, min_level, prefixes) -> bool:
    """HA/hermes_cli/logs.py 113-135 (_matches_filters): the level is compared as given (case-sensitive)."""
    if min_level is not None:
        m = _LEVEL_RE.search(line)
        if m and _LEVEL_ORDER.get(m.group(1), 0) < _LEVEL_ORDER.get(min_level, 0):
            return False
    if prefixes is None:
        return True
    m = _LOGGER_NAME_RE.search(line)
    return bool(m) and m.group(1).removeprefix("hermes_agent.").startswith(tuple(prefixes))


class _LineFilter:
    """HA/hermes_cli/logs.py 138-153: an unstamped line continues the record above it."""

    def __init__(self, min_level, prefixes):
        self.min_level, self.prefixes, self.carry = min_level, prefixes, None

    def __call__(self, line: str) -> bool:
        if _has_ts(line):
            self.carry = _matches(line, self.min_level, self.prefixes)
        elif self.carry is None:
            return self.min_level is None and _matches(line, self.min_level, self.prefixes)
        return self.carry


def _read_tail(lines: list, n: int, has_filters: bool, min_level, prefixes) -> list:
    """HA/hermes_cli/logs.py 250-273 (_read_tail / _read_last_n_lines for files ≤ 1 MB, Python ``[-n:]``)."""
    if not has_filters:
        return list(lines[-n:])
    raw = lines[-max(n * 20, 2000):]
    keep = _LineFilter(min_level, prefixes)
    return [line for line in raw if keep(line)][-n:]


def _append_logs(ctx: Ctx, prof, file: str, level: str, count: int) -> int:
    st = ctx.state(prof)
    lines = st["logs"].setdefault(file, [])
    rng = ctx.rng(prof.name, "append", file, len(lines))
    pool = [t for t in LOG_TEMPLATES.get(file if file in LOG_TEMPLATES else "agent", LOG_TEMPLATES["agent"])
            if t[0] == level] or [(level, "agent.loop", "mock line {n}", False)]
    now = ctx.now()
    for i in range(count):
        lvl, logger, msg, _ = rng.choice(pool)
        lines.append(_log_line(now - (count - i) * 0.001, level, logger, _fill(msg, rng, prof)))
    return len(lines)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Usage analytics
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _all_rows(ctx: Ctx, prof) -> list:
    """Synthetic history + chats run on the mock (sessions with usage)."""
    rows = list(ctx.state(prof)["usage"]["rows"])
    for s in prof.sessions.values():
        u = getattr(s, "usage", None) or {}
        if not getattr(s, "persisted", True) or not u.get("calls"):
            continue
        pin, pout, pcache = PRICES.get(s.model, (0.0, 0.0, 0.0))
        rows.append({"sid": s.stored_id, "started_at": s.started_at, "model": s.model, "provider": s.provider,
                     "input_tokens": u.get("input", 0), "output_tokens": u.get("output", 0),
                     "cache_read_tokens": u.get("cache_read", 0), "reasoning_tokens": u.get("reasoning", 0),
                     "estimated_cost": round(u.get("input", 0) * pin / 1e6 + u.get("output", 0) * pout / 1e6
                                             + u.get("cache_read", 0) * pcache / 1e6, 6), "actual_cost": 0,
                     "api_calls": u.get("calls", 0), "message_count": s.message_count,
                     "tool_calls": s.tool_call_count() if hasattr(s, "tool_call_count") else 0})
    return rows


def _sum(rows, key):
    """SQL ``SUM``: None over no rows."""
    return sum(r.get(key) or 0 for r in rows) if rows else None


def _money(rows, key) -> float:
    return round(sum(r.get(key) or 0 for r in rows), 6)


def _totals(rows) -> dict:
    """usage_analytics.py 185-210 (session_usage_totals)."""
    return {"total_input": _sum(rows, "input_tokens"), "total_output": _sum(rows, "output_tokens"),
            "total_cache_read": _sum(rows, "cache_read_tokens"), "total_reasoning": _sum(rows, "reasoning_tokens"),
            "total_estimated_cost": _money(rows, "estimated_cost"), "total_actual_cost": _money(rows, "actual_cost"),
            "total_sessions": len(rows), "total_api_calls": _sum(rows, "api_calls")}


def _volume(row) -> int:
    return (row.get("input_tokens") or 0) + (row.get("output_tokens") or 0)


def _check_store(ctx: Ctx, prof) -> None:
    """corrupt_store_as_status (HA/hermes_cli/web_routers/_common.py 240-270) → 503 state_db_corrupt."""
    if prof.name in _g(ctx)["corrupt"]:
        raise ctx.http_error(503, {**CORRUPT_STORE_DETAIL, "path": str(Path(prof.home) / "state.db")})


def _usage_payload(ctx: Ctx, prof, days: int) -> dict:
    """HA/hermes_cli/web_routers/analytics.py 81-113 with usage_analytics.py 153-183 and
    HA/hermes_cli/web_server_profiles.py 314-365 (aux merge) and HA/agent/insights.py 128-133, 323-342."""
    cutoff = ctx.now() - days * 86400
    data = ctx.state(prof)["usage"]
    rows = [r for r in _all_rows(ctx, prof) if r["started_at"] > cutoff]
    aux = [a for a in data["aux"] if a["at"] > cutoff]
    by_day: dict[str, list] = {}
    for r in rows:
        by_day.setdefault(time.strftime("%Y-%m-%d", time.localtime(r["started_at"])), []).append(r)
    daily = [{"day": day, "input_tokens": _sum(rs, "input_tokens"), "output_tokens": _sum(rs, "output_tokens"),
              "cache_read_tokens": _sum(rs, "cache_read_tokens"), "reasoning_tokens": _sum(rs, "reasoning_tokens"),
              "estimated_cost": _money(rs, "estimated_cost"), "actual_cost": _money(rs, "actual_cost"),
              "sessions": len(rs), "api_calls": _sum(rs, "api_calls")} for day, rs in sorted(by_day.items())]
    models: dict[str, list] = {}
    for r in rows:
        if r.get("model"):
            models.setdefault(r["model"], []).append(r)
    by_model = {m: {"model": m, "input_tokens": _sum(rs, "input_tokens"), "output_tokens": _sum(rs, "output_tokens"),
                    "estimated_cost": _money(rs, "estimated_cost"), "sessions": len(rs),
                    "api_calls": _sum(rs, "api_calls")} for m, rs in models.items()}
    grouped: dict[tuple, dict] = {}
    for a in aux:
        key = (a["model"], a["task"])
        tgt = grouped.setdefault(key, {"model": a["model"], "task": a["task"], "input_tokens": 0, "output_tokens": 0,
                                       "estimated_cost": 0.0, "api_calls": 0})
        for k in ("input_tokens", "output_tokens", "estimated_cost", "api_calls"):
            tgt[k] += a[k]
    by_task: dict[str, dict] = {}
    for row in grouped.values():
        row["estimated_cost"] = round(row["estimated_cost"], 6)
        target = by_model.setdefault(row["model"], {"model": row["model"], "input_tokens": 0, "output_tokens": 0,
                                                    "estimated_cost": 0, "sessions": 0, "api_calls": 0})
        for k in ("input_tokens", "output_tokens", "estimated_cost", "api_calls"):
            target[k] = (target.get(k) or 0) + row[k]
        target["estimated_cost"] = round(target["estimated_cost"], 6)
        target.setdefault("aux_tasks", []).append({"task": row["task"], **{k: row[k] for k in (
            "input_tokens", "output_tokens", "estimated_cost", "api_calls")}})
        d = by_task.setdefault(row["task"], {"task": row["task"], "input_tokens": 0, "output_tokens": 0,
                                             "estimated_cost": 0.0, "api_calls": 0, "models": []})
        for k in ("input_tokens", "output_tokens", "estimated_cost", "api_calls"):
            d[k] += row[k]
        d["estimated_cost"] = round(d["estimated_cost"], 6)
        if row["model"] not in d["models"]:
            d["models"].append(row["model"])
    # skills / tools (insights.py 323-342)
    per_skill: dict[str, dict] = {}
    for e in data["skills"]:
        if e["at"] <= cutoff:
            continue
        s = per_skill.setdefault(e["skill"], {"skill": e["skill"], "view_count": 0, "manage_count": 0,
                                              "last_used_at": None})
        s["view_count" if e["kind"] == "view" else "manage_count"] += 1
        s["last_used_at"] = max(s["last_used_at"] or 0, round(e["at"], 3))
    loads = sum(s["view_count"] for s in per_skill.values())
    edits = sum(s["manage_count"] for s in per_skill.values())
    top = [{"skill": s["skill"], "view_count": s["view_count"], "manage_count": s["manage_count"],
            "total_count": s["view_count"] + s["manage_count"],
            "percentage": ((s["view_count"] + s["manage_count"]) / (loads + edits) * 100) if loads + edits else 0,
            "last_used_at": s["last_used_at"]} for s in per_skill.values()]
    top.sort(key=lambda s: (s["total_count"], s["view_count"], s["manage_count"], s["last_used_at"] or 0, s["skill"]),
             reverse=True)
    counts: dict[str, int] = {}
    for e in data["tools"]:
        if e["at"] > cutoff:
            counts[e["tool"]] = counts.get(e["tool"], 0) + 1
    total_calls = sum(counts.values())
    tools = [{"tool": t, "count": c, "percentage": (c / total_calls * 100) if total_calls else 0}
             for t, c in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {"daily": daily, "by_model": sorted(by_model.values(), key=_volume, reverse=True),
            "by_task": sorted(by_task.values(), key=_volume, reverse=True), "totals": _totals(rows),
            "period_days": days,
            "skills": {"summary": {"total_skill_loads": loads, "total_skill_edits": edits,
                                   "total_skill_actions": loads + edits, "distinct_skills_used": len(per_skill)},
                       "top_skills": top},
            "tools": tools}


def _models_payload(ctx: Ctx, prof, days: int) -> dict:
    """HA/hermes_cli/web_routers/analytics.py 271-330 (+ _merge_aux_into_rows 199-235, _MODEL_CARD_KEYS 237-241)."""
    cutoff = ctx.now() - days * 86400
    data = ctx.state(prof)["usage"]
    rows = [r for r in _all_rows(ctx, prof) if r["started_at"] > cutoff and r.get("model")]
    pairs: dict[tuple, dict] = {}
    for r in rows:
        key = (r["model"], r.get("provider") or "")
        p = pairs.setdefault(key, {"model": r["model"], "billing_provider": key[1], "input_tokens": 0,
                                   "output_tokens": 0, "cache_read_tokens": 0, "reasoning_tokens": 0,
                                   "estimated_cost": 0.0, "actual_cost": 0.0, "sessions": 0, "api_calls": 0,
                                   "tool_calls": 0, "last_used_at": 0.0})
        for k in ("input_tokens", "output_tokens", "cache_read_tokens", "reasoning_tokens", "estimated_cost",
                  "actual_cost", "api_calls", "tool_calls"):
            p[k] += r.get(k) or 0
        p["sessions"] += 1
        p["last_used_at"] = max(p["last_used_at"], round(r["started_at"] + 120, 3))
    for p in pairs.values():
        p["avg_tokens_per_session"] = round(_volume(p) / p["sessions"], 2) if p["sessions"] else 0
    aux_only: dict[tuple, set] = {}
    for a in data["aux"]:
        if a["at"] <= cutoff:
            continue
        key = (a["model"], a["provider"])
        p = pairs.get(key)
        if p is None:
            p = pairs[key] = {"model": a["model"], "billing_provider": a["provider"], "input_tokens": 0,
                              "output_tokens": 0, "cache_read_tokens": 0, "reasoning_tokens": 0,
                              "estimated_cost": 0.0, "actual_cost": 0.0, "sessions": 0, "api_calls": 0,
                              "tool_calls": 0, "last_used_at": 0.0, "avg_tokens_per_session": 0}
            aux_only[key] = set()
        for k in ("input_tokens", "output_tokens", "estimated_cost", "api_calls"):
            p[k] += a[k]
        p["last_used_at"] = max(p["last_used_at"], round(a["at"], 3))
        if key in aux_only:
            aux_only[key].add(a["sid"])
            p["sessions"] = len(aux_only[key])
    cards = []
    for p in sorted(pairs.values(), key=_volume, reverse=True):
        caps = CAPABILITIES.get(p["model"])
        cards.append({"model": p["model"], "provider": p["billing_provider"],
                      **{k: (round(p[k], 6) if k in ("estimated_cost", "actual_cost") else p[k]) for k in (
                          "input_tokens", "output_tokens", "cache_read_tokens", "reasoning_tokens", "estimated_cost",
                          "actual_cost", "sessions", "api_calls", "tool_calls", "last_used_at",
                          "avg_tokens_per_session")},
                      "capabilities": {} if caps is None else dict(zip(
                          ("supports_tools", "supports_vision", "supports_reasoning", "context_window",
                           "max_output_tokens", "model_family"), caps))})
    totals = _totals(rows)
    totals["distinct_models"] = len({c["model"] for c in cards})
    return {"models": cards, "totals": totals, "period_days": days}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Diagnostics, backups, restart
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _doctor_lines(ctx: Ctx, prof, fail: bool) -> list[str]:
    """Invented output in the shape of ``hermes doctor`` (HA/hermes_cli/doctor.py 152-200)."""
    bumble = prof.name == "bumble"
    lines = ["┌─────────────────────────────────────────────┐", "│   Hermes Doctor (mock)                      │",
             "└─────────────────────────────────────────────┘", "", "◆ Configuration",
             f"  ✓ config.yaml found ({Path(prof.home) / 'config.yaml'})", "  ✓ config version 30 (current)",
             "", "◆ Gateway", "  ✓ gateway running (multiplex: default, bumble)", "  ✓ API server listening on loopback",
             "", "◆ Session store", "  ✓ state.db opens read-only", "  ✓ search index up to date",
             "", "◆ API Connectivity", f"  ✓ {prof.provider}: reachable (mock: no request was sent)",
             "", "◆ Tool Availability", "  ✓ 14 of 16 tools ready", "  ⚠ browser: no Chromium found (optional)"]
    if bumble:
        lines += ["", "◆ Memory Provider", "  ✓ hindsight: ready (embedded)"]
    lines += ["", "─" * 50]
    if fail:
        lines += ["  Found 2 issue(s) to address:", "",
                  f"  1. {prof.provider} answered 401 to the mock probe: check the API key",
                  "  2. The search index needs a rebuild (run `hermes sessions repair`)", "",
                  "  Tip: run 'hermes doctor --fix' to auto-fix what's possible."]
    else:
        lines += ["  All checks passed!"]
    return lines


FINDINGS = [("HIGH", "pyexample-http", "2.1.0", "MOCK-2026-0001", "A long header can stall the parser (invented).",
             "2.1.1"),
            ("MODERATE", "mockyaml", "6.0.0", "MOCK-2026-0002", "Deeply nested input uses a lot of memory (invented).",
             "6.0.2"),
            ("LOW", "tinyurlparse", "0.9.4", "MOCK-2026-0003", "Odd ports are accepted in host names (invented).",
             "0.9.5"),
            ("CRITICAL", "fakecrypto-lite", "1.4.0", "MOCK-2026-0004", "A weak default key size (invented).", "1.5.0")]


def _audit_lines(n: int) -> tuple[list[str], int]:
    """Invented output in the shape of ``hermes security audit`` (HA/hermes_cli/security_audit.py 260-317)."""
    total = 212
    lines = ["Discovering installed components ...", f"Found {total} component(s): venv 188, plugins 19, mcp 5",
             "Looking them up (mock: nothing is sent to api.osv.dev) ..."]
    if n <= 0:
        return lines + [f"No known vulnerabilities found across {total} component(s)."], 0
    found = [FINDINGS[i % len(FINDINGS)] for i in range(n)]
    found.sort(key=lambda f: -{"UNKNOWN": 0, "LOW": 1, "MODERATE": 2, "HIGH": 3, "CRITICAL": 4}[f[0]])
    lines += [f"Found {n} known vulnerability finding(s) across {total} component(s):", "", "[venv]"]
    for sev, pkg, ver, vid, summary, fixed in found:
        lines += [f"  {sev.ljust(8)}  {pkg}=={ver}  {vid}", f"           {summary}", f"           fixed in: {fixed}"]
    return lines, int(any(f[0] == "CRITICAL" for f in found))


def _write_zip(ctx: Ctx, path: Path, created: float) -> int:
    """A small invented archive (never anything real); only ever under the mock home."""
    path = Path(path)
    if not _under(_mock_home(ctx), path.resolve()):
        ctx.log("WARN", "backup zip outside the mock home not written")
        return 0
    path.parent.mkdir(parents=True, exist_ok=True)
    buf = io.BytesIO()
    profiles = sorted(ctx.profiles())
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("MOCK-README.txt", "Made by the Capiz mock gateway. Every file in here is invented.\n")
        zf.writestr("manifest.json", '{"mock": true, "created_at": %d, "profiles": [%s]}\n'
                    % (int(created), ", ".join(f'"{p}"' for p in profiles)))
        zf.writestr("config.yaml", "# invented sample\nmodel: claude-sonnet-4-5\n")
        for p in profiles:
            if p != "default":
                zf.writestr(f"profiles/{p}/config.yaml", f"# invented sample for {p}\nmodel: claude-haiku-4-5\n")
    path.write_bytes(buf.getvalue())
    os.chmod(path, 0o600)
    os.utime(path, (created, created))
    return len(buf.getvalue())


def _backup_path(ctx: Ctx, prof, at: float | None = None) -> Path:
    """``hermes-backup-<%Y-%m-%d-%H%M%S>-<8 hex>.zip`` (ops.py 616-626; the hex is deterministic here)."""
    at = at or ctx.now()
    stamp = time.strftime("%Y-%m-%d-%H%M%S", time.localtime(at))
    return _backup_dir(prof) / f"hermes-backup-{stamp}-{_hex(prof.name, 'backup', _seq(ctx))}.zip"


def _resolve_backup(ctx: Ctx, req: Req, archive) -> Path:
    """``_dashboard_backup_path`` (HA/hermes_cli/web_routers/ops.py 636-649)."""
    if archive is None:
        raise ctx.http_422(("query", "archive"), "Field required", type="missing")
    try:
        backup_dir = _backup_dir(req.profile).expanduser().resolve(strict=False)
        target = Path(archive).expanduser().resolve(strict=True)
    except FileNotFoundError:
        raise ctx.http_error(404, "Backup not found") from None
    except (OSError, RuntimeError, ValueError):
        raise ctx.http_error(400, "Invalid backup path") from None
    if not _under(backup_dir, target):
        raise ctx.http_error(403, "Backup is outside the dashboard backup directory")
    if not target.is_file():
        raise ctx.http_error(404, "Backup not found")
    return target


def restart(ctx: Ctx, profile, *, coalesce: bool = True) -> dict:
    """Export ``system.restart``; ``_spawn_gateway_restart`` (HA/hermes_cli/web_server.py 714-755): a served
    profile's restart targets the multiplexer (``-p default``), so every profile coalesces onto one child."""
    _sync_boot(ctx)
    g = _g(ctx)
    if g["restart_fail"]:
        raise ctx.http_error(500, "Failed to restart gateway: could not start `hermes gateway restart` (mock)")
    last = g["last_restart"]
    job = _latest(ctx, "gateway-restart")
    if coalesce and last is not None:
        recent = time.monotonic() - last["t"] < RESTART_COOLDOWN_S * ctx.gw.speed
        if recent or (job is not None and getattr(job, "pid", None) == last["pid"] and job.running):
            ctx.log("NOTE", "gateway restart coalesced onto the last one", pid=last["pid"])
            return {"ok": True, "pid": last["pid"], "name": "gateway-restart"}
    gap = float(g["restart_gap"])
    profiles = ", ".join(ctx.profiles())
    body = [f"Restarting the shared gateway (serves {profiles})", "Interrupting running turns",
            "Stopping messaging adapters", "Stopping the gateway", "Starting the gateway", "Waiting for the listener",
            "Gateway restarted"]
    out, _ = _spawn(ctx, "gateway-restart", ctx.host, body, step_s=(gap + 1.0) / len(body))
    g["last_restart"] = {"t": time.monotonic(), "pid": out["pid"]}
    g["restart_pending"] = {"since": ctx.now(), "boot": ctx.gateway_state().get("boot_id")}
    asyncio.ensure_future(ctx.gateway_restart(delay=gap))
    ctx.log("NOTE", "gateway restart scheduled", gap=gap)
    return out


# ─────────────────────────────────────────────────────────────────────────────────────────────
# usage.bars / battery serialisation
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _usd(v) -> str:
    return f"${(v or 0.0):,.2f}"   # HA/agent/billing_usage.py 36-38


def _bar(kind: str, remaining: float, total: float, spent: float) -> dict:
    """HA/tui_gateway/billing_view.py 154-162 with UsageBar.pct_used / fill_fraction (billing_usage.py 89-97)."""
    pct = max(0, min(100, round(spent / total * 100))) if kind == "plan" and total > 0 else None
    return {"kind": kind, "remaining_display": _usd(remaining), "total_display": _usd(total),
            "spent_display": _usd(spent), "pct_used": pct,
            "fill_fraction": max(0.0, min(1.0, remaining / total)) if total > 0 else 0.0}


def _usage_bars(name: str | None) -> dict:
    """HA/tui_gateway/billing_view.py 165-181 (``_serialize_usage_model``)."""
    spec = PLAN_FIXTURES.get(name or "")
    if spec is None:
        return {"ok": True, "available": False}
    plus = spec.get("plan_name", "Plus") is not None
    plan = spec.get("plan")
    topup = spec.get("topup")
    return {"ok": True, "available": True, "status": spec["status"], "plan_name": "Plus" if plus else None,
            "renews_at": "2026-07-01" if plus else None, "renews_display": "Jul 1, 2026" if plus else None,
            "subscription_remaining_display": _usd(spec["sub"]) if "sub" in spec else None,
            "topup_remaining_display": _usd(topup) if topup is not None else None,
            "total_spendable_display": _usd(spec["total"]) if "total" in spec else None,
            "has_topup": bool(topup and topup > 0),
            "plan_bar": _bar("plan", plan[0], 20.0, plan[1]) if plan else None,
            "topup_bar": _bar("topup", topup, topup, 0.0) if topup else None}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Admin
# ─────────────────────────────────────────────────────────────────────────────────────────────

USAGE = ("system state running|stopped|startup_failed|heartbeat-stale | logs <LEVEL> <n> [file=] [profile=] | "
         "doctor fail|ok | audit findings <n> | backup fail|slow|spawn-fail|ok | backup seed <n> [profile=] | "
         "config-file-tooling on|off | usage days <n> [profile=] | restart | restart-gap <s> | restart-fail on|off | "
         "platform <id> <state>|clear [profile=] | share fail|ok | store corrupt|ok [profile=] | "
         "plan free|healthy|low|topup|depleted|off [profile=] | stats psutil on|off | "
         "pressure memory|disk ok|elevated|critical|unknown | fts <indexed> <total> | fts off | history on|off | "
         "battery <pct>|none [plugged=on|off]")


def _on_off(value: str) -> bool:
    if value not in ("on", "off"):
        raise ValueError(USAGE)
    return value == "on"


def _admin_profile(ctx: Ctx, kw: dict):
    prof = ctx.profile(kw.get("profile", "default"))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    return prof


def _history_lines(name: str, at: float) -> list[str]:
    stamp = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(at))
    body = {"doctor": ["◆ Configuration", "  ✓ config.yaml found", "─" * 50, "  All checks passed!"],
            "security-audit": ["Found 212 component(s): venv 188, plugins 19, mcp 5",
                               "No known vulnerabilities found across 212 component(s)."],
            "backup": ["Backing up 1,190 files ...", "Backup complete: (an older archive)", "  Files:       1190"]}[name]
    return ["", f"=== {name} started {stamp} ===", *body]


async def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    _sync_boot(ctx)
    g = _g(ctx)
    if not args:
        raise ValueError(USAGE)
    verb, rest = args[0], args[1:]
    if verb == "state" and len(rest) == 1 and rest[0] in GW_STATES:
        g["gw_state"], g["state_since"] = rest[0], ctx.now()
        if rest[0] == "running":
            g["parked"] = False     # forced clean until the next boot decides again
        ctx.emit_global("platforms.changed", {})
        return {"gateway_state": rest[0]}
    if verb == "sentinel" and len(rest) == 1 and rest[0] in ("stale", "none"):
        prof = _admin_profile(ctx, kw)
        if prof.name == ctx.host.name:
            raise ValueError("the launch home's sentinel follows the gateway's boots; name a sibling with profile=")
        if rest[0] == "stale":
            g["sentinels"][prof.name] = STALE_SENTINEL
        else:
            g["sentinels"].pop(prof.name, None)
        return {"profile": prof.name, "boot_id": g["sentinels"].get(prof.name)}
    if verb == "logs" and len(rest) == 2 and rest[0].upper() in _LEVEL_ORDER:
        file = kw.get("file", "agent")
        if file not in LOG_FILES:
            raise ValueError(f"unknown log file {file!r}")
        prof = _admin_profile(ctx, kw)
        total = _append_logs(ctx, prof, file, rest[0].upper(), max(0, min(5000, int(rest[1]))))
        return {"profile": prof.name, "file": file, "lines": total}
    if verb == "doctor" and rest in (["fail"], ["ok"]):
        g["doctor_fail"] = rest == ["fail"]
        return {"doctor_fail": g["doctor_fail"]}
    if verb == "audit" and len(rest) == 2 and rest[0] == "findings":
        g["audit_findings"] = max(0, min(40, int(rest[1])))
        return {"audit_findings": g["audit_findings"]}
    if verb == "backup" and rest and rest[0] in ("fail", "slow", "spawn-fail", "ok") and len(rest) == 1:
        g["backup_mode"] = rest[0]
        return {"backup_mode": g["backup_mode"]}
    if verb == "backup" and len(rest) == 2 and rest[0] == "seed":
        prof = _admin_profile(ctx, kw)
        made = []
        for i in range(max(0, min(20, int(rest[1])))):
            at = ctx.now() - (i + 1) * 86400 - 3600
            path = _backup_path(ctx, prof, at)
            if _write_zip(ctx, path, at):
                made.append(str(path))
        return {"profile": prof.name, "written": made}
    if verb == "config-file-tooling" and len(rest) == 1:
        g["config_file_tooling"] = _on_off(rest[0])
        return {"config_file_tooling": g["config_file_tooling"]}
    if verb == "usage" and len(rest) == 2 and rest[0] == "days":
        n = max(0, min(365, int(rest[1])))
        profs = [_admin_profile(ctx, kw)] if "profile" in kw else [p for p in (ctx.profile("default"),
                                                                              ctx.profile("bumble")) if p]
        for prof in profs:
            st = ctx.state(prof)
            st["usage_days"], st["usage"] = n, _gen_usage(ctx, prof, n)
        return {"usage_days": {p.name: n for p in profs}}
    if verb == "restart" and not rest:
        before = ctx.gateway_state().get("boot_id")
        out = restart(ctx, ctx.host, coalesce=False)
        return {"restarting": True, "pid": out["pid"], "old_boot_id": before, "gap": g["restart_gap"]}
    if verb == "restart-gap" and len(rest) == 1:
        g["restart_gap"] = max(0.0, min(120.0, float(rest[0])))
        return {"restart_gap": g["restart_gap"]}
    if verb == "restart-fail" and len(rest) == 1:
        g["restart_fail"] = _on_off(rest[0])
        return {"restart_fail": g["restart_fail"]}
    if verb == "platform" and len(rest) == 2 and (rest[1] in PLATFORM_STATES or rest[1] == "clear"):
        prof = _admin_profile(ctx, kw)
        over = g["platforms"].setdefault(prof.name, {})
        if rest[1] == "clear":
            over.pop(rest[0], None)
        else:
            over[rest[0]] = rest[1]
        ctx.emit_global("platforms.changed", {})
        return {"profile": prof.name, "overrides": dict(over)}
    if verb == "share" and rest in (["fail"], ["ok"]):
        g["share_fail"] = rest == ["fail"]
        return {"share_fail": g["share_fail"]}
    if verb == "store" and rest in (["corrupt"], ["ok"]):
        prof = _admin_profile(ctx, kw)
        if rest == ["corrupt"] and prof.name not in g["corrupt"]:
            g["corrupt"].append(prof.name)
        elif rest == ["ok"] and prof.name in g["corrupt"]:
            g["corrupt"].remove(prof.name)
        return {"corrupt": list(g["corrupt"])}
    if verb == "plan" and len(rest) == 1 and (rest[0] in PLAN_FIXTURES or rest[0] == "off"):
        prof = _admin_profile(ctx, kw)
        if rest[0] == "off":
            g["plans"].pop(prof.name, None)
        else:
            g["plans"][prof.name] = rest[0]
        return {"profile": prof.name, "plan": g["plans"].get(prof.name)}
    if verb == "stats" and len(rest) == 2 and rest[0] == "psutil":
        g["psutil"] = _on_off(rest[1])
        return {"psutil": g["psutil"]}
    if verb == "pressure" and len(rest) == 2 and rest[0] in ("memory", "disk") \
            and rest[1] in ("ok", "elevated", "critical", "unknown"):
        g["pressure"][rest[0]] = rest[1]
        return {"pressure": dict(g["pressure"])}
    if verb == "fts" and rest == ["off"]:
        g["fts"] = None
        return {"fts_rebuild": None}
    if verb == "fts" and len(rest) == 2:
        g["fts"] = (max(0, int(rest[0])), max(0, int(rest[1])))
        return {"fts_rebuild": list(g["fts"])}
    if verb == "history" and len(rest) == 1:
        on = _on_off(rest[0])
        for i, name in enumerate(("doctor", "security-audit", "backup")):
            if on:
                ctx.actions.remember_tail(name, _history_lines(name, ctx.now() - 86400 * (i + 1)))
            elif _is_unknown(_latest(ctx, name)):
                ctx.actions.forget(name, keep_tail=False)
        return {"history": on}
    if verb == "battery" and len(rest) == 1:
        if rest[0] == "none":
            g["battery"] = None
        else:
            g["battery"] = {"percent": max(0, min(100, int(rest[0]))), "plugged": kw.get("plugged", "off") == "on"}
        return {"battery": g["battery"]}
    raise ValueError(USAGE)


def _renamed(ctx: Ctx, profile, old: str) -> None:
    g = _g(ctx)
    if not g:
        return
    for key in ("platforms", "plans"):
        if old in g[key]:
            g[key][profile.name] = g[key].pop(old)
    if old in g["corrupt"]:
        g["corrupt"] = [profile.name if n == old else n for n in g["corrupt"]]


def _removed(ctx: Ctx, profile) -> None:
    g = _g(ctx)
    if not g:
        return
    for key in ("platforms", "plans"):
        g[key].pop(profile.name, None)
    g["corrupt"] = [n for n in g["corrupt"] if n != profile.name]


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Declarations
# ─────────────────────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("status", status)
    reg.export("gateway_state", gateway_state)
    reg.export("restart", restart)
    reg.on_profile_renamed(_renamed)
    reg.on_profile_removed(_removed)
    reg.on_restart(_sync_boot)          # the new process forgets this module's runs at once (not on the next read)

    @reg.rest("GET", "/api/status", override=True)
    def get_status(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py 666-835 (public; ``verified`` = a ticket, status.py 642-656)."""
        return status(ctx, req.profile, verified=req.grant is not None,
                      scoped=bool((req.query("profile") or "").strip()))

    @reg.rest("GET", "/api/system/stats")
    def system_stats(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py 837-891 (machine-wide; psutil figures optional)."""
        _sync_boot(ctx)
        info = {"os": "Darwin", "os_release": "24.0.0", "os_version": "Darwin Kernel Version 24.0.0 (mock)",
                "platform": "macOS-15.0-arm64-arm-64bit", "arch": "arm64", "hostname": "mock-mac.local",
                "python_version": "3.12.8", "python_impl": "CPython", "hermes_version": _version(ctx),
                "cpu_count": 12}
        if _g(ctx)["psutil"]:
            gib = 1024 ** 3
            info.update({"memory": {"total": 64 * gib, "available": 29 * gib, "used": 35 * gib, "percent": 54.7},
                         "disk": {"total": 994_662 * 1024 ** 2, "used": 594_662 * 1024 ** 2,
                                  "free": 400_000 * 1024 ** 2, "percent": 59.8},
                         "cpu_percent": 7.5, "load_avg": [1.42, 1.18, 1.05],
                         "uptime_seconds": int(ctx.now() - ctx.t0) + 186_400,
                         "process": {"pid": os.getpid(), "rss": 851_443_712,
                                     "create_time": int(ctx.gateway_state()["started_at"]),   # resets on restart
                                     "num_threads": 64},
                         "psutil": True})
        else:
            info.update({"load_avg": [1.42, 1.18, 1.05], "psutil": False})
        return info

    @reg.rest("GET", "/api/logs")
    def get_logs(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py 1097-1137 with HA/hermes_cli/logs.py 33-56, 113-153, 250-273."""
        _sync_boot(ctx)
        file = req.query("file")
        file = "agent" if file is None else file
        lines = req.query_int("lines", 100)
        level, component, search = req.query("level"), req.query("component"), req.query("search")
        if file not in LOG_FILES:
            raise ctx.http_error(400, f"Unknown log file: {file}")
        text = ctx.state(req.profile)["logs"].get(file)
        if text is None:
            return {"file": file, "lines": []}
        min_level = level if level and level.upper() != "ALL" else None
        prefixes = None
        if component and component.lower() != "all":
            prefixes = COMPONENT_PREFIXES.get(component)
            if prefixes is None:
                raise ctx.http_error(400, f"Unknown component: {component}. "
                                          f"Available: {', '.join(sorted(COMPONENT_PREFIXES))}")
        result = _read_tail(text, min(lines, 500) if not search else 2000,
                            bool(min_level or prefixes or search), min_level, prefixes)
        if search:
            needle = search.lower()
            result = [line for line in result if needle in line.lower()][-min(lines, 500):]
        return {"file": file, "lines": result}

    @reg.rest("GET", "/api/analytics/usage")
    def analytics_usage(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/analytics.py 116-126 (days 1..365, 422 outside; corrupt store → 503)."""
        _sync_boot(ctx)
        days = req.query_int("days", 30, lo=1, hi=365)
        _check_store(ctx, req.profile)
        return _usage_payload(ctx, req.profile, days)

    @reg.rest("GET", "/api/analytics/models")
    def analytics_models(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/analytics.py 333-340."""
        _sync_boot(ctx)
        days = req.query_int("days", 30, lo=1, hi=365)
        _check_store(ctx, req.profile)
        return _models_payload(ctx, req.profile, days)

    @reg.rest("POST", "/api/gateway/restart")
    async def gateway_restart(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/actions.py 177-183 (the --interrupt path: never refused while chats run),
        HA/hermes_cli/web_server.py 707-755 (10 s coalescing), HA/hermes_cli/web_server_gateway.py 642-657."""
        return restart(ctx, req.profile)

    @reg.rest("POST", "/api/ops/doctor")
    def run_doctor(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 586-589 → ``hermes -p X doctor`` (exit 1 when issues were found,
        HA/hermes_cli/doctor.py:200)."""
        _sync_boot(ctx)
        g = _g(ctx)
        fail, g["doctor_fail"] = g["doctor_fail"], False
        out, _ = _spawn(ctx, "doctor", req.profile, _doctor_lines(ctx, req.profile, fail), exit_code=1 if fail else 0,
                        step_s=0.3)
        return out

    @reg.rest("POST", "/api/ops/security-audit")
    def run_audit(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 592-597 → ``hermes -p X security audit``
        (HA/hermes_cli/security_audit.py 294-317: exit 1 iff a finding meets fail-on critical)."""
        _sync_boot(ctx)
        lines, code = _audit_lines(_g(ctx)["audit_findings"])
        out, _ = _spawn(ctx, "security-audit", req.profile, lines, exit_code=code, step_s=0.35)
        return out

    def simple_action(name: str, lines: list[str]):
        def handler(ctx: Ctx, req: Req):
            """HA/hermes_cli/web_routers/status.py 1051-1063 (prompt-size, dump, config-migrate)."""
            _sync_boot(ctx)
            out, _ = _spawn(ctx, name, req.profile, lines, step_s=0.25)
            return out
        return handler

    reg.rest("POST", "/api/ops/prompt-size")(simple_action("prompt-size", [
        "System prompt: 6,412 tokens", "  identity and rules     1,980", "  memory (2 files)       1,104",
        "  skills index             910", "  tool schemas           2,418", "Fits the model window with room to spare."]))
    reg.rest("POST", "/api/ops/dump")(simple_action("dump", [
        "Hermes 1.0.7 (mock)", "platform: macOS 15.0 arm64", "profiles: default, bumble", "gateway: multiplex, running",
        "(secrets are never printed)"]))
    reg.rest("POST", "/api/ops/config-migrate")(simple_action("config-migrate", [
        "config version 30 is current; nothing to migrate"]))

    @reg.rest("POST", "/api/ops/debug-share")
    async def debug_share(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py 1066-1094 with HA/hermes_cli/web_models.py 276-282: refused (400)
        unless ``nous_consent: true``; lines clamped 10..2000; synchronous. The mock uploads nothing."""
        _sync_boot(ctx)
        body = req.json()
        body = body if isinstance(body, dict) else {}
        lines = body.get("lines", 200)
        if not isinstance(lines, int) or isinstance(lines, bool):
            raise ctx.http_422(("body", "lines"), "Input should be a valid integer", type="int_type")
        if body.get("nous_consent") is not True:
            raise ctx.http_error(400, _SHARE_NEEDS_CONSENT)
        await ctx.sleep(2.5)
        if _g(ctx)["share_fail"]:
            raise ctx.http_error(502, "Upload failed: the upload service did not answer (mock)")
        upload = _hex(req.profile.name, "share", _seq(ctx), n=16)
        ctx.log("NOTE", "debug share answered (mock: nothing uploaded)", lines=max(10, min(lines, 2000)))
        return {"ok": True, "destination": "nous", "view_url": f"https://debug-share.example.invalid/v/{upload}",
                "upload_id": upload, "expires_at": _iso_z(ctx.now() + 7 * 86400), "redacted": True}

    @reg.rest("POST", "/api/ops/backup")
    def run_backup(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 616-633 (409 without a config file, archive under <home>/backups) and
        HA/hermes_cli/backup.py 505-522, 572-576 (output lines; exit 2 while another backup holds the lock)."""
        _sync_boot(ctx)
        g = _g(ctx)
        body = req.require_json(dict)
        _refuse_without_config_file(ctx, "Backup")
        if g["backup_mode"] == "spawn-fail":
            g["backup_mode"] = "ok"
            raise ctx.http_error(500, "Failed to run backup: could not start `hermes backup` (mock)")
        prof = req.profile
        output = (body.get("output") or "").strip() if isinstance(body.get("output"), str) else ""
        archive = None
        if not output:
            archive = _backup_path(ctx, prof)
            if _under(_mock_home(ctx), archive.parent.resolve()):
                archive.parent.mkdir(parents=True, exist_ok=True)
        target = str(archive) if archive else output
        root = _mock_home(ctx)
        prev = _latest(ctx, "backup")
        busy = prev is not None and getattr(prev, "running", False) and not _is_unknown(prev)
        mode = g["backup_mode"]
        if busy:
            lines, code = [f"Scanning {root} ...", "Error: another Hermes backup is already running"], 2
        elif mode == "fail":
            g["backup_mode"] = "ok"
            lines, code = [f"Scanning {root} ...", "Backing up 1,284 files ...",
                           f"Error: cannot write backup to {target}: [Errno 28] No space left on device (mock)"], 1
        else:
            lines = [f"Scanning {root} ...", "Backing up 1,284 files ...", "  500/1284 files ...",
                     "  1000/1284 files ...", "", f"Backup complete: {target}", "  Files:       1284",
                     "  Original:    412.6 MB", "  Compressed:  under 1 KB (mock archive)", "  Time:        3.2s"]
            if body.get("routines_paused") is True:
                lines += ["", "Routines arrive paused on the receiving side: 2"]
            lines += ["", f"Restore with: hermes import {Path(target).name}"]
            code = 0
        created = ctx.now()

        def on_change(job):
            if job.state == "done" and archive is not None and not getattr(job, "_zip_written", False):
                job._zip_written = True
                size = _write_zip(ctx, archive, created)
                ctx.log("NOTE", "backup zip written", bytes=size)
            elif job.state == "done" and output:
                ctx.log("NOTE", "backup output path not written (mock)")

        step = 1.2 if mode == "slow" and not busy else 0.3
        out, _ = _spawn(ctx, "backup", prof, lines, exit_code=code, step_s=step, on_change=on_change)
        if archive is not None:
            out["archive"] = str(archive)
        return out

    @reg.rest("GET", "/api/ops/backup/download")
    def backup_download(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 652-657 (FileResponse, attachment)."""
        target = _resolve_backup(ctx, req, req.query("archive"))
        data = target.read_bytes()
        return Raw(200, data, "application/zip", {"Content-Disposition": f'attachment; filename="{target.name}"'})

    @reg.rest("GET", "/api/ops/backup/chunk")
    def backup_chunk(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/transfer.py 74-91 (one base64 slice, length ≤ 8 MiB)."""
        offset = req.query_int("offset", 0)
        length = req.query_int("length", CHUNK_MAX)
        archive = req.query("archive")
        if archive is None:
            raise ctx.http_422(("query", "archive"), "Field required", type="missing")
        if offset < 0 or not 0 < length <= CHUNK_MAX:
            raise ctx.http_error(400, "offset/length out of range")
        target = _resolve_backup(ctx, req, archive)
        size = target.stat().st_size
        with target.open("rb") as handle:
            handle.seek(offset)
            data = handle.read(length)
        return {"data": base64.b64encode(data).decode("ascii"), "offset": offset, "size": size,
                "done": offset + len(data) >= size}

    def start_import(ctx: Ctx, req: Req, archive: str, request_key, source: str) -> dict:
        """HA/hermes_cli/web_routers/import_ops.py 72-103 (one import at a time, request_key replays)."""
        if request_key is not None and not 0 < len(request_key) <= REQUEST_KEY_MAX:
            raise ctx.http_error(400, f"request_key must be 1 to {REQUEST_KEY_MAX} characters")
        prof = req.profile
        st = ctx.state(prof)
        action_id = (hashlib.sha256(f"{req.query('profile') or ''}\0{request_key}".encode()).hexdigest()[:32]
                     if request_key else _hex(prof.name, "import", _seq(ctx), n=32))
        if request_key and action_id in st["imports"]:
            return {"ok": True, "name": "import", "pid": st["imports"][action_id], "action_id": action_id,
                    "replayed": True}
        prev = _latest(ctx, "import")
        if prev is not None and getattr(prev, "running", False) and not _is_unknown(prev):
            raise ctx.http_error(409, {"code": "import_running", "action_id": getattr(prev, "_action_id", None),
                                       "message": "Another import is still running on this agent; nothing was "
                                                  "started."})
        lines = ["Backup contains 4 files", f"Target: {prof.home}", "", "Checking archive integrity ...", "",
                 "Importing 4 files ...", "(mock: nothing was written)", "", "Import complete."]
        out, job = _spawn(ctx, "import", prof, lines, step_s=0.3, action_id=action_id)
        if job is not None:
            job._action_id = action_id
        st["imports"][action_id] = out["pid"]
        ctx.log("NOTE", f"import started ({source}; mock restores nothing)")
        return {**out, "action_id": action_id}

    @reg.rest("POST", "/api/ops/import")
    def run_import(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 681-689 (destructive_profile, 400/404, then 409 without a config file)."""
        _sync_boot(ctx)
        _explicit_profile(ctx, req, "POST /api/ops/import")
        body = req.require_json(dict)
        if "archive" not in body:
            raise ctx.http_422(("body", "archive"), "Field required", type="missing")
        archive = (body.get("archive") or "").strip() if isinstance(body.get("archive"), str) else ""
        if not archive:
            raise ctx.http_error(400, "archive path is required")
        if not os.path.isfile(archive):
            raise ctx.http_error(404, f"Archive not found: {archive}")
        _refuse_without_config_file(ctx, "Restore")
        key = body.get("request_key")
        return start_import(ctx, req, archive, key if isinstance(key, str) else None, "import")

    @reg.rest("POST", "/api/ops/import-upload")
    def run_import_upload(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 703-745 (the upload is checked in memory and never written here)."""
        _sync_boot(ctx)
        _explicit_profile(ctx, req, "POST /api/ops/import-upload")
        _refuse_without_config_file(ctx, "Restore")
        form = req.form()
        file = form.get("file")
        if not isinstance(file, dict):
            raise ctx.http_error(422, "Missing archive file")
        key = form.get("request_key")
        if key is not None and not isinstance(key, str):
            raise ctx.http_error(422, "request_key must be text")
        if not zipfile.is_zipfile(io.BytesIO(file["data"])):
            raise ctx.http_error(400, "Uploaded archive is not a valid zip file")
        name = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(file.get("filename") or "backup.zip").name).strip(".-") \
            or "backup.zip"
        name = name if name.lower().endswith(".zip") else f"{name}.zip"
        staged = _backup_dir(req.profile) / (f"dashboard-import-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}-"
                                             f"{_hex(req.profile.name, 'upload', _seq(ctx))}-{name}")
        started = start_import(ctx, req, str(staged), key, "upload")
        if started.get("replayed"):
            return started
        return {**started, "archive": str(staged), "uploaded_bytes": len(file["data"])}

    @reg.rest("GET", "/api/ops/checkpoints")
    def list_checkpoints(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 885-911 (count + size per session folder)."""
        _sync_boot(ctx)
        rows = [dict(r) for r in ctx.state(req.profile)["checkpoints"]]
        return {"sessions": rows, "total_bytes": sum(r["bytes"] for r in rows)}

    @reg.rest("POST", "/api/ops/checkpoints/prune")
    def prune_checkpoints(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 915-921 (destructive_profile, spawned ``checkpoints prune``)."""
        _sync_boot(ctx)
        _explicit_profile(ctx, req, "POST /api/ops/checkpoints/prune")
        prof = req.profile
        st = ctx.state(prof)
        rows = st["checkpoints"]
        lines = [f"Pruning {len(rows)} checkpoint folder(s) ...",
                 f"Freed {_size(sum(r['bytes'] for r in rows))}", "Done."]

        def on_change(job):
            if job.state == "done":
                st["checkpoints"] = []

        out, _ = _spawn(ctx, "checkpoints-prune", prof, lines, step_s=0.3, on_change=on_change)
        return out

    @reg.rpc("insights.get", override=True)
    def insights_get(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 1138-1151 (legacy, ``profile`` opens that store; 5017 on a store or
        handler error); contract HA/tui_gateway/contracts/tools_commands.py 347-360."""
        _sync_boot(ctx)
        prof = call.profile
        if prof.name in _g(ctx)["corrupt"]:
            raise ctx.rpc_error(5017, "Session storage is unavailable: the session database is damaged. "
                                      "Run `hermes doctor`.", data={"code": "corrupt", "cause": "malformed",
                                                                    "details": {}})
        days = call.params.get("days", 30)
        if not isinstance(days, (int, float)):   # the handler's own TypeError on ``time.time() - days * 86400``
            kind = type(days).__name__
            if isinstance(days, (str, list, tuple)):   # a sequence repeats, then float - sequence fails
                message = f"unsupported operand type(s) for -: 'float' and '{kind}'"
            else:
                message = f"unsupported operand type(s) for *: '{kind}' and 'int'"
            raise ctx.rpc_error(5017, message)
        cutoff = ctx.now() - days * 86400
        rows = sorted(_all_rows(ctx, prof), key=lambda r: r["started_at"], reverse=True)[:500]
        rows = [r for r in rows if r["started_at"] >= cutoff]
        return {"days": days, "sessions": len(rows), "messages": sum(r.get("message_count") or 0 for r in rows)}

    @reg.rpc("usage.bars")
    def usage_bars(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_session.py 1713-1745 (fail-open {ok, available: false}) with
        HA/tui_gateway/billing_view.py 154-181 and the dev fixtures of HA/agent/billing_usage.py 203-224."""
        return _usage_bars(_g(ctx)["plans"].get(call.profile.name))

    @reg.rpc("system.battery")
    def system_battery(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py 252-261 with HA/agent/battery.py 38, 81-90 (good while plugged in;
        ≤ 10 critical, ≤ 20 bad, ≤ 50 warn)."""
        b = _g(ctx)["battery"]
        if not b:
            return {"available": False, "percent": None, "plugged": None, "category": "dim"}
        pct = b["percent"]
        cat = "good" if b["plugged"] else ("critical" if pct <= 10 else "bad" if pct <= 20 else "warn" if pct <= 50
                                           else "good")
        return {"available": True, "percent": pct, "plugged": b["plugged"], "category": cat}
