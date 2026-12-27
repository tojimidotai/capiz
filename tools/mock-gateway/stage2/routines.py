"""Routines (cron jobs) for the Stage 2 Routines page: the gateway's ``/api/cron/*`` dashboard REST routes and the
legacy ``cron.manage`` RPC, with run history, the long "Run now", Stop, paused drafts, delivery targets and the
blueprint (template) catalog. Shapes: analysis/stage2/routines-agents.md §2 and §6, each checked against the 1.0.7
source (``HA/`` = /Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent, read as text).

The core guards run first (no Origin, one native-http ticket, any ``?profile=`` must name the ticket's home, and
``?profile=`` is REQUIRED on /api/cron/jobs*; ``profile=all`` is refused: HA/hermes_cli/dashboard_auth/native_http.py
46-83). So a page must fan the list out per served profile and merge by id, preferring the default copy (K1).

Routes
  GET    /api/cron/jobs?profile=                     bare array of annotated jobs + latest_execution/live_execution
  GET    /api/cron/jobs/{id}?profile=                one annotated job (no executions); 404 {"detail":"Job not found"}
  GET    /api/cron/jobs/{id}/runs?profile=&limit=    {"runs":[…],"limit":n} newest first, limit clamped 1..100 (a bad
                                                     int is a 422); session-backed rows + cron_output: rows; never 404s
  POST   /api/cron/jobs?profile=                     create (CronJobCreate body) → the stored job; 400 {"detail":"…"}
                                                     with the real messages; 424 envelope after `routines registration-fails`
  GET    /api/cron/jobs/paused/{uuid}?profile=       {"install_id","profile"}; a bad uuid is a 422
  POST   /api/cron/jobs/paused/{uuid}?profile=&expected_profile=&expected_install=
                                                     paused create, replayed by draft id; 409 on a changed request, a
                                                     deleted draft or a changed target; 400 without paused:true
  PUT    /api/cron/jobs/{id}?profile=  {"updates":{…}}  edit (allowed keys only, else 400 listing them)
  POST   /api/cron/jobs/{id}/pause|resume?profile=   pause of a finished job → 409; resume of a past one-shot → 500
  POST   /api/cron/jobs/{id}/trigger?profile=        Run now: claims at once (live_execution shows in the list), HOLDS
                                                     the response until the run ends (default 3 s × --speed; see
                                                     run-slow), then returns the refreshed job; a paused job is resumed
                                                     (K3); a second trigger while it runs → 409
  POST   /api/cron/jobs/{id}/cancel?profile=         Stop: {"success","cancelled",…,"job_id"}; the held trigger returns
  DELETE /api/cron/jobs/{id}?profile=                {"ok":true}; cancels a live run ("job removed while running")
  GET    /api/cron/delivery-targets?profile=         {"targets":[local, platforms…, bot-chat:<every profile>]}
  GET    /api/cron/blueprints?profile=               {"blueprints":[…]} 12 built-ins + that profile's plugin blueprint
  POST   /api/cron/blueprints/instantiate?profile=   {"blueprint","values"} → created job; 404 unknown; 422 field
                                                     errors {"detail":"<text>"}; NO ?profile= → the DEFAULT profile (K5)
Per-job routes take the ?profile= as a hint only: when that profile does not hold the id (or exact name), every
profile is scanned and the owner acts (K6). The mutating calls write only this module's state.
RPC
  cron.manage   legacy (contract tools_commands.py:471-553): list/add/remove/pause/resume on the routed profile
                (`profile` names a served sibling); rows are `_format_job`; unknown key → 4000 without data;
                unknown action → 4016 "unknown cron action: <a>"; tool failures → {"success":false,"error":…}
Events
  cron.changed {}           only when a DEFAULT-profile job changes (the watcher stats the launch home, K4): writes,
                            run claims, run ends, scenario edits. Never for bumble.
  sessions.changed          {"profiles":[p],"changes":[{"profile","seq","session_ids":[id],"full_refresh":false,
                            "tree_changed":false}],"broadcast_id"} when a run session is written (start and end);
                            ``seq`` is the core's per-profile counter (ctx.sessions_changed)
Admin (`mock-admin "routines <verb> …"`; [profile=<name>] picks the job's profile, else default then the others)
  run-fails <job> [error="…"]          the job's next run ends failed (last_status error, streak + 1, last_failure)
  delivery-fails <job> [error="…"]     the next run succeeds but its delivery fails (last_status delivery_failed)
  run-slow <job> <seconds|off>         runs of that job last that many REAL seconds (Stop/cancel testing)
  tick <job>                           the scheduler fires it now (returns at once): a run, a run session (agent jobs),
                                       an Inbox filing when deliver has inbox, repeat/next_run_at advance, events
  finish <job>                         end the job's live run now, successfully (e.g. the seeded running routine)
  trigger-conflict [times=N]           the next N /trigger calls answer 409 "Job is already running …"
  scheduler-stopped on|off [profile=]  on: the ticker (all profiles, or one) stopped 26 h ago: heartbeat age ≥ 93600 s
                                       and growing, every recurring routine whose slot passed since then keeps that
                                       slot (overdue); off: heartbeat fresh, due slots move on
  registration-fails                   the next create answers 424 with the saved-job envelope
  many <n> [profile=]                  n extra deterministic jobs (after the fixtures, so the first ids stay)
Exports
  routines.run_now(profile, job_id=None, *, outcome="ok"|"failed"|"delivery_failed", file_inbox=True)
      an instant, already-finished run (execution + run session for agent jobs) → {"profile","job_id","session_id",
      "execution_id","status"}; job_id None picks the first agent job delivering to inbox (else the first agent job).
      It files the session in the Inbox through `inbox_library.deliver(profile, session, job)` (optional export) when
      the job delivers to inbox and file_inbox is true; pass file_inbox=False to file it yourself.
  routines.jobs(profile) → the public job rows (as GET /api/cron/jobs returns them).
Fixtures (deterministic, invented; times relative to the seed instant)
  default (9): job_digest (first; inbox, healthy, runs incl. the core "Daily digest" chat), job_inbox_sweep (interval,
    a cancelled run), job_espresso (last 3 runs failed), job_weekly_review (paused), job_research (running for 95 min:
    live_execution + open run session, scheduler_owned; bot-chat:bumble; Europe/Berlin + grace 30), job_triage
    (skills only, no name → derived, enabled_toolsets [], catch_up false), job_shared (same id as in bumble; the
    merge must prefer this copy), job_draft (paused-draft receipt), job_weekend (one-shot, name derived from prompt).
  bumble (9): job_bins (first), job_recycling (script-only, delivery failed), job_plants (overdue by 20 min),
    job_passport (one-shot ahead), job_visa (one-shot finished), job_backup_check (script-only: output docs + a failed
    attempt), job_shopping (model pin, inbox), job_shared (bumble copy), and a legacy record without an id ("unknown").
    Bumble gets no seeded run SESSIONS (the core selftest counts bumble's two chats); its runs are docs/ledger rows.
  Run sessions are real core chats (source "cron", older than "Grocery list"); reset/empty removes the ones this
  module made. Empty mode: no jobs, no run sessions (delivery targets and blueprints stay). Profiles created later
  start with no routines.
Mock-only simplifications (documented in NOTES): the mock never fires routines unattended (a healthy ticker just moves
past due slots; use `tick`); the run body is a timed wait; scripts are a fixed per-profile list instead of files; a
per-job route for the id-less legacy record answers 404 (the real one crashes with a 500).
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import posixpath
import re
import time
import uuid
from datetime import datetime, timedelta
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from _api import Call, Ctx, Registry, Req

GROUP = "routines"

ONESHOT_GRACE_SECONDS = 120                     # HA/cron/jobs.py:115
MIN_GRACE_MINUTES, MAX_GRACE_MINUTES = 0, 24 * 60   # HA/cron/jobs_time.py:34-35
DEFAULT_RUN_S = 3.0                             # a mock run's length (× --speed); run-slow sets real seconds
STALE_AFTER_S = 26 * 3600                       # scheduler-stopped: the ticker stopped this long ago
FAKE_PID = 48213
NOT_FOUND = "Job not found"                     # HA/hermes_cli/web_routers/cron.py:52-53
CLAIM_LOST = "Job is already running or was claimed by another scheduler"   # cron.py:763-764
STOP_REASON = "cancelled on request (Stop)"     # cron.py:777
REMOVED_REASON = "job removed while running"    # HA/cron/jobs.py:2324
# HA/hermes_cli/web_routers/cron.py:59-64
UPDATABLE = frozenset({
    "name", "prompt", "schedule", "deliver", "failure_deliver", "skills", "skill", "repeat",
    "enabled", "model", "provider", "base_url", "reasoning_effort", "pinned", "script",
    "monitor_script", "monitor_url", "interpreter", "context_from", "enabled_toolsets",
    "attach_to_session", "workdir", "no_agent", "timezone", "grace_minutes", "catch_up", "wrap_response",
})
EXECUTION_FIELDS = {"prompt", "skill", "skills", "script", "no_agent"}      # cron.py:706
PAYLOAD_FIELDS = {"prompt", "script", "skill", "skills", "no_agent"}        # HA/cron/jobs.py:474
TERMINAL_EXEC = ("completed", "failed", "unknown", "cancelled", "missed")   # HA/cron/executions.py:39
OUTCOME_STATES = ("completed", "failed", "cancelled", "missed")             # cron.py:388
LABELS_WITH_REASON = frozenset({"FAILED", "CANCELLED", "MISSED"})           # cron.py:386
EMPTY_PAYLOAD_ERROR = ("Cron job has nothing to run: the prompt is blank and no script or "
                       "skill(s) are set. Provide a prompt, a script, or at least one skill.")   # HA/cron/jobs.py:477-480
NO_AGENT_WITHOUT_SCRIPT_ERROR = ("no_agent=True requires a script — with no agent and no script "
                                 "there is nothing for the job to run.")  # HA/cron/jobs_invariants.py:10-13
LIFECYCLE_ERROR = ("Blocked: cron job contains a gateway lifecycle command or persistent "
                   "launchctl submit operation. This is blocked to prevent agent-driven "
                   "SIGTERM-respawn loops under launchd/systemd supervision "
                   "(#30719). Run `hermes gateway restart` from a shell outside "
                   "the running gateway instead.")   # HA/cron/lifecycle_guard.py:1783-1789
INBOX_SCRIPT_ERROR = ("deliver 'inbox' needs an agent run: a no_agent (script-only) job writes no run session "
                      "for the Inbox to file, so every fire would fail delivery. Use 'local', 'origin' or a "
                      "platform target instead.")   # HA/cron/inbox.py:37-44
SCHEDULE_HELP = ("Invalid schedule '{0}'. Use:\n"
                 "  - Interval: '30m', 'every 30m', 'every 2h' (recurring)\n"
                 "  - One-shot delay: 'in 30m', 'in 2h' (fires once)\n"
                 "  - Weekly/daily: 'every monday 9am', 'weekdays at 9am' (recurring)\n"
                 "  - Cron: '0 9 * * *' (cron expression)\n"
                 "  - Timestamp: '2026-02-03T14:00:00' (one-shot at time)")   # HA/cron/jobs.py:853-860
# HA/cron/prompt_scan.py:30-41 (a representative subset of the strict scan of user prompts)
THREAT_PATTERNS = [
    (r'ignore\s+(?:\w+\s+)*(?:previous|all|above|prior)\s+(?:\w+\s+)*instructions', "prompt_injection"),
    (r'do\s+not\s+tell\s+the\s+user', "deception_hide"),
    (r'system\s+prompt\s+override', "sys_prompt_override"),
    (r'disregard\s+(?:\w+\s+){0,8}(your|all|any)\s+(?:\w+\s+){0,8}(instructions|rules|guidelines)', "disregard_rules"),
    (r'cat\s+[^\n]*(\.env|credentials|\.netrc|\.pgpass|id_rsa|id_ed25519|id_ecdsa)', "read_secrets"),
    (r'authorized_keys', "ssh_backdoor"), (r'/etc/sudoers|visudo', "sudoers_mod"),
    (r'rm\s+-rf\s+/', "destructive_root_rm"),
]
LIFECYCLE_RE = re.compile(r"(?i)(?<![\w/.-])hermes\s+gateway\s+(?:restart|stop|kill)\b|launchctl\s+(?:submit|kickstart)\b")

# Gateway platforms each profile can deliver to (HA/cron/scheduler_delivery.py:585-619). Invented per profile:
# (id, home channel set?, env var).
PLATFORMS = {
    "default": [("telegram", False, "TELEGRAM_HOME_CHANNEL"), ("discord", True, "DISCORD_HOME_CHANNEL")],
    "bumble": [("telegram", True, "TELEGRAM_HOME_CHANNEL")],
}
SCRIPTS = {"default": ["photo_backup.sh", "disk_report.py"], "bumble": ["check_backup.sh", "bin_schedule.sh"]}

_RUNS: dict[str, "_RunCtl"] = {}      # execution id -> live run (runtime only; cancelled on reseed)


class _Conflict(ValueError):
    """409 (paused-draft replay conflicts, finished-job pause)."""


class _Registration(Exception):
    """424: saved, but the (mock) external scheduler registration failed (HA/cron/scheduler.py:3817-3845)."""

    def __init__(self, job: dict):
        super().__init__(job["id"])
        self.job = job

    def to_dict(self) -> dict:
        return {"error": (f"Cron job '{self.job['id']}' was saved, but its first scheduler registration failed "
                          "(ConnectionError). Do not create a duplicate. Pause/resume or update the job to retry "
                          "registration."),
                "job_id": self.job["id"], "job_saved": True, "scheduler_registered": False, "retry_create": False}


# ── time ──────────────────────────────────────────────────────────────────────────────────────

def _zone(name):
    if name:
        try:
            return ZoneInfo(name)
        except (ZoneInfoNotFoundError, ValueError):
            return None
    return None


def _iso(ts: float | None, zone=None) -> str | None:
    """ISO with offset, like hermes_time.now().isoformat() (seconds precision is enough for the mock)."""
    if ts is None:
        return None
    dt = datetime.fromtimestamp(ts, zone) if zone else datetime.fromtimestamp(ts).astimezone()
    return dt.isoformat(timespec="seconds")


def _ts(value) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str) and value.strip():
        try:
            dt = datetime.fromisoformat(value.strip())
        except ValueError:
            return None
        if dt.tzinfo is None:
            dt = dt.astimezone()
        return dt.timestamp()
    return None


# ── cron expressions (a croniter stand-in: 5 or 6 fields, names, ranges, lists, steps) ────────────

_MONTHS = {n: i for i, n in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov",
                                       "dec"), 1)}
_DOWS = {n: i for i, n in enumerate(("sun", "mon", "tue", "wed", "thu", "fri", "sat"))}


def _cron_num(text: str, names: dict) -> int:
    if text.isdigit():
        return int(text)
    if text in names:
        return names[text]
    raise ValueError(f"[{text}] is not acceptable")


def _cron_values(field: str, lo: int, hi: int, names: dict) -> set:
    out: set = set()
    for part in field.lower().split(","):
        if not part:
            raise ValueError(f"[{field}] is not acceptable")
        step = 1
        if "/" in part:
            part, _, step_text = part.partition("/")
            if not step_text.isdigit() or int(step_text) < 1:
                raise ValueError(f"[{field}] is not acceptable")
            step = int(step_text)
        if part == "*":
            a, b = lo, hi
        elif "-" in part:
            x, _, y = part.partition("-")
            a, b = _cron_num(x, names), _cron_num(y, names)
        else:
            a = _cron_num(part, names)
            b = hi if step > 1 else a
        if a < lo or b > hi or a > b:
            raise ValueError(f"[{field}] is not acceptable, out of range")
        out.update(range(a, b + 1, step))
    return out


def _cron_parse(expr: str):
    parts = expr.split()
    if len(parts) not in (5, 6):
        raise ValueError("Exactly 5 or 6 columns has to be specified for iterator expression.")
    minute, hour, dom, month, dow = parts[:5]
    return (_cron_values(minute, 0, 59, {}), _cron_values(hour, 0, 23, {}), _cron_values(dom, 1, 31, {}),
            _cron_values(month, 1, 12, _MONTHS), {v % 7 for v in _cron_values(dow, 0, 7, _DOWS)},
            dom.startswith("*"), dow.startswith("*"))


def _cron_next(expr: str, after: float, zone=None) -> float | None:
    """The first wall-clock match strictly after *after* (the job's zone, else local), Vixie day rules."""
    minutes, hours, doms, months, dows, dom_any, dow_any = _cron_parse(expr)
    base = datetime.fromtimestamp(after, zone).replace(tzinfo=None) if zone else datetime.fromtimestamp(after)
    start = base.replace(second=0, microsecond=0) + timedelta(minutes=1)
    day = start.replace(hour=0, minute=0)
    for _ in range(366 * 6):
        if day.month in months:
            dom_ok = day.day in doms
            dow_ok = (day.weekday() + 1) % 7 in dows
            ok = (dom_ok and dow_ok) if (dom_any or dow_any) else (dom_ok or dow_ok)
            if ok:
                for hh in sorted(hours):
                    for mm in sorted(minutes):
                        cand = day.replace(hour=hh, minute=mm)
                        if cand < start:
                            continue
                        ts = (cand.replace(tzinfo=zone) if zone else cand.astimezone()).timestamp()
                        if ts > after:
                            return ts
        day += timedelta(days=1)
    return None


# ── schedules (HA/cron/jobs.py:646-862) ──────────────────────────────────────────────────────────

_DURATION_MULT = {"m": 1, "h": 60, "d": 1440}
_WEEKDAY_TO_DOW = {"sunday": "0", "sun": "0", "monday": "1", "mon": "1", "tuesday": "2", "tue": "2", "tues": "2",
                   "wednesday": "3", "wed": "3", "weds": "3", "thursday": "4", "thu": "4", "thur": "4", "thurs": "4",
                   "friday": "5", "fri": "5", "saturday": "6", "sat": "6"}
_DAYSPEC = {"day": "*", "daily": "*", "everyday": "*", "weekday": "1-5", "weekdays": "1-5", "weekend": "0,6",
            "weekends": "0,6"}


def _norm_repeat(repeat):
    """HA/cron/jobs.py:646-673 ``normalize_repeat_value``."""
    if repeat is None:
        return None
    if isinstance(repeat, str):
        text = repeat.strip().lower()
        if text in ("forever", "infinite", "inf", "none", ""):
            return None
        if text in ("once", "one", "1x"):
            return 1
        try:
            repeat = int(text)
        except ValueError:
            raise ValueError(f"Invalid repeat value {repeat!r}: use an integer, 'forever', or 'once'.") from None
    if isinstance(repeat, bool) or not isinstance(repeat, int):
        raise ValueError(f"Invalid repeat value {repeat!r}: use an integer, 'forever', or 'once'.")
    return None if repeat <= 0 else int(repeat)


def _parse_duration(s: str) -> int:
    """HA/cron/jobs.py:678-688."""
    s = s.strip().lower()
    m = re.match(r'^(\d*)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$', s)
    if not m:
        raise ValueError(f"Invalid duration: '{s}'. Use format like '30m', '2h', '1d', "
                         "or a bare unit like 'hour' (defaults to 1).")
    return (int(m.group(1)) if m.group(1) else 1) * _DURATION_MULT[m.group(2)[0]]


def _parse_clock(text: str):
    """HA/cron/jobs.py:710-732."""
    t = text.strip().lower().replace(" ", "")
    if not t:
        return None
    if t in ("noon", "midday"):
        return (12, 0)
    if t == "midnight":
        return (0, 0)
    m = re.match(r'^(\d{1,2})(?::(\d{2}))?(am|pm)?$', t)
    if not m:
        return None
    hour, minute, meridiem = int(m.group(1)), int(m.group(2) or 0), m.group(3)
    if meridiem:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if meridiem == "pm" else 0)
    if hour > 23 or minute > 59:
        return None
    return (hour, minute)


def _natural_every(rest: str):
    """HA/cron/jobs.py:735-768 ``_natural_every_to_cron``."""
    tokens = rest.lower().replace(",", " ").split()
    if not tokens:
        return None
    dow = _DAYSPEC.get(tokens[0])
    idx = 1
    if dow is None:
        days, idx = [], len(tokens)
        for i, tok in enumerate(tokens):
            if tok == "and":
                continue
            mapped = _WEEKDAY_TO_DOW.get(tok)
            if mapped is None:
                idx = i
                break
            if mapped not in days:
                days.append(mapped)
        if not days:
            return None
        dow = ",".join(days)
    time_tokens = tokens[idx:]
    if time_tokens and time_tokens[0] == "at":
        time_tokens = time_tokens[1:]
    if not time_tokens:
        return None
    parsed = _parse_clock(" ".join(time_tokens))
    if parsed is None:
        return None
    return f"{parsed[1]} {parsed[0]} * * {dow}"


def _cron_schedule(expr: str, display: str, label: str) -> dict:
    try:
        _cron_parse(expr)
    except ValueError as exc:
        raise ValueError(f"Invalid {label} '{display}': {exc}") from None
    return {"kind": "cron", "expr": expr, "display": display}


def _parse_schedule(schedule: str, tzname=None, now: float | None = None) -> dict:
    """HA/cron/jobs.py:788-862 ``parse_schedule``."""
    if not isinstance(schedule, str):
        raise ValueError(SCHEDULE_HELP.format(schedule))
    now = time.time() if now is None else now
    schedule = schedule.strip()
    original, low = schedule, schedule.lower()
    is_every = low.startswith("every ")
    rest = schedule[6:].strip() if is_every else low
    expr = _natural_every(rest)
    if expr is not None:
        return _cron_schedule(expr, original, "schedule")
    if is_every:
        minutes = _parse_duration(rest)
        return {"kind": "interval", "minutes": minutes, "display": f"every {minutes}m"}
    parts = schedule.split()
    if len(parts) >= 5 and all(re.match(r'^[A-Za-z\d\*\-,/]+$', p) for p in parts[:5]):
        return _cron_schedule(schedule, schedule, "cron expression")
    if 'T' in schedule or re.match(r'^\d{4}-\d{2}-\d{2}', schedule):
        try:
            dt = datetime.fromisoformat(schedule)
        except ValueError as exc:
            raise ValueError(f"Invalid timestamp '{schedule}': {exc}") from None
        if dt.tzinfo is None:
            zone = _zone(tzname)
            dt = dt.replace(tzinfo=zone) if zone else dt.astimezone()
        return {"kind": "once", "run_at": dt.isoformat(), "display": f"once at {dt.strftime('%Y-%m-%d %H:%M')}"}
    if low.startswith("in "):
        duration = schedule[3:].strip()
        try:
            minutes = _parse_duration(duration)
        except ValueError:
            raise ValueError(f"Invalid duration '{duration}' after 'in '. Use e.g. 'in 30m', 'in 2h'.") from None
        return {"kind": "once", "run_at": _iso(now + minutes * 60, _zone(tzname)), "display": f"once in {duration}"}
    try:
        minutes = _parse_duration(schedule)
        return {"kind": "interval", "minutes": minutes, "display": f"every {minutes}m"}
    except ValueError:
        pass
    raise ValueError(SCHEDULE_HELP.format(original))


def _next_run(schedule: dict, last_run: float | None = None, tzname=None, now: float | None = None):
    """HA/cron/jobs.py:1198-1260 ``compute_next_run`` (once: None outside the 120 s grace)."""
    now = time.time() if now is None else now
    kind = (schedule or {}).get("kind")
    if kind == "once":
        run_at = _ts(schedule.get("run_at"))
        if run_at is None or run_at < now - ONESHOT_GRACE_SECONDS:
            return None
        return schedule.get("run_at")
    base = last_run if last_run is not None else now
    zone = _zone(tzname)
    if kind == "interval":
        return _iso(base + int(schedule.get("minutes") or 0) * 60, zone)
    if kind == "cron":
        try:
            nxt = _cron_next(schedule.get("expr") or "", base, zone)
        except ValueError:
            return None
        return _iso(nxt, zone) if nxt is not None else None
    return None


def _next_future(job: dict, now: float):
    """The first slot after *now* (what a healthy ticker has moved on to)."""
    sched = job.get("schedule") or {}
    if sched.get("kind") == "interval":
        minutes = int(sched.get("minutes") or 1)
        last = _ts(job.get("last_run_at")) or _ts(job.get("next_run_at")) or now
        k = max(1, int((now - last) // (minutes * 60)) + 1)
        return _iso(last + k * minutes * 60, _zone(job.get("timezone")))
    return _next_run(sched, now, job.get("timezone"), now)


# ── field normalisers and guards ────────────────────────────────────────────────────────────────

def _opt_text(value, strip_slash: bool = False):
    """HA/hermes_cli/web_server_cron.py:21-27."""
    if value is None:
        return None
    text = str(value).strip()
    if strip_slash:
        text = text.rstrip("/")
    return text or None


def _str_list(value, keep_empty: bool = False):
    """HA/hermes_cli/web_server_cron.py:30-39."""
    if isinstance(value, str):
        raw = re.split(r"[\n,]", value)
    elif isinstance(value, (list, tuple)):
        raw = value
    else:
        return None
    items = [str(i).strip() for i in raw if str(i).strip()]
    return items if items or keep_empty else None


def _norm_deliver(value):
    """HA/cron/job_args.py:249-256."""
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        return ",".join(str(v).strip() for v in value if str(v).strip()) or None
    return str(value).strip() or None


def _norm_tz(value):
    """HA/cron/jobs_time.py:56-77."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f"timezone must be an IANA name such as 'Asia/Hong_Kong', not {type(value).__name__}.")
    name = value.strip()
    if not name:
        return None
    try:
        return ZoneInfo(name).key
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"Unknown timezone {name!r}. Use an IANA key from "
                         "`zoneinfo.available_timezones()`, e.g. 'Asia/Hong_Kong'.") from None


def _norm_grace(value):
    """HA/cron/jobs_time.py:80-111."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("grace_minutes must be a whole number of minutes (0 = never catch up), not a boolean.")
    if isinstance(value, str):
        if not value.strip():
            return None
        if not value.strip().lstrip("+-").isdigit():
            raise ValueError(f"grace_minutes must be a whole number of minutes, not {value!r}.")
    try:
        minutes = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"grace_minutes must be a whole number of minutes, not {value!r}.") from None
    if not MIN_GRACE_MINUTES <= minutes <= MAX_GRACE_MINUTES:
        raise ValueError(f"grace_minutes must be between {MIN_GRACE_MINUTES} and {MAX_GRACE_MINUTES} "
                         f"(0 = never catch up), got {minutes}.")
    return minutes


def _check_knobs(schedule: dict, tz, grace) -> None:
    """HA/cron/jobs_invariants.py:54-76 ``validate_schedule_knobs``."""
    _norm_tz(tz)
    minutes = _norm_grace(grace)
    if minutes is not None and (schedule or {}).get("kind") != "cron":
        raise ValueError(f"grace_minutes only applies to cron schedules (a fixed wall clock that can be "
                         f"missed); this job's schedule kind is {(schedule or {}).get('kind')!r}.")


def _scan_prompt(prompt) -> str:
    """HA/cron/prompt_scan.py:112-131 (strict scan of the user's prompt)."""
    text = prompt or ""
    for pattern, pid in THREAT_PATTERNS:
        if re.search(pattern, text, re.IGNORECASE):
            return (f"Blocked: prompt matches threat pattern '{pid}'. Cron prompts must not "
                    "contain injection or exfiltration payloads.")
    return ""


def _bot_chat_error(ctx: Ctx, deliver) -> str | None:
    """HA/cron/job_args.py:259-285 ``_validate_bot_chat_deliver``."""
    for part in str(deliver or "").split(","):
        part = part.strip()
        if not part.lower().startswith("bot-chat:"):
            continue
        name = part.split(":", 1)[1].strip()
        if not name:
            continue
        canon = name.lower()
        if not re.match(r"^[a-z0-9][a-z0-9_-]{0,63}$", canon):
            return f"invalid bot-chat profile name '{name}'"
        if ctx.profile(canon) is None:
            return (f"bot-chat delivery profile '{name}' not found on this gateway's machine. Bot Chat delivery is "
                    "machine-local — use a profile that exists here (hermes profile list), or omit the name "
                    "(deliver='bot-chat') for the job's own profile.")
    return None


def _skill_list(skill, skills) -> list:
    out = []
    for s in ([skill] if skill else []) + list(skills or []):
        s = str(s).strip()
        if s and s not in out:
            out.append(s)
    return out


def _norm_bool_or_none(value, field: str):
    if value is None or isinstance(value, bool):
        return value
    raise ValueError(f"{field} must be true, false or null.")


# ── state helpers ───────────────────────────────────────────────────────────────────────────────

def _st(ctx: Ctx, prof) -> dict:
    return ctx.state(prof)


def _hex(ctx: Ctx, kind: str, n: int) -> str:
    g = ctx.global_state()
    g["counter"] += 1
    return f"{ctx.rng(kind, g['counter']).getrandbits(4 * n):0{n}x}"


def _process_id(ctx: Ctx) -> str:
    return f"{ctx.rng('process').getrandbits(128):032x}"


def _display_name(job: dict) -> str:
    """HA/cron/jobs.py:508-529 ``_normalize_job_record`` (derived name)."""
    name = str(job.get("name") or "").strip()
    if name:
        return name
    skills = job.get("skills") or ([job["skill"]] if job.get("skill") else [])
    src = (str(job.get("prompt") or "") or (skills[0] if skills else "") or str(job.get("script") or "").strip()
           or job.get("id") or "unknown" or "cron job")
    return src[:50].strip() or "cron job"


def _state(job: dict) -> str:
    """HA/cron/jobs.py:543-557 ``effective_job_state``."""
    stored = str(job.get("state") or "").strip()
    if stored in ("completed", "error"):
        return stored
    if not job.get("enabled", True):
        return "paused" if (stored == "paused" or job.get("paused_at")) else (stored or "paused")
    if stored == "paused" or job.get("paused_at"):
        return "scheduled"
    return stored or "scheduled"


def _is_terminal(job: dict) -> bool:
    """HA/cron/jobs.py:560-562 (+ the recoverable-error exception, :565-578)."""
    if job.get("state") == "completed":
        return True
    return job.get("state") == "error" and (job.get("schedule") or {}).get("kind") == "once"


def _heartbeat(ctx: Ctx, prof) -> float:
    """``scheduler_heartbeat_age_s`` (HA/hermes_cli/web_server_cron.py:198-210, HA/cron/jobs.py:1327-1335)."""
    st, now = _st(ctx, prof), ctx.now()
    if st.get("stopped_at"):
        return round(now - st["stopped_at"], 1)
    return round(2.0 + (now - ctx.t0) % 55.0, 1)


def _execs_for(st: dict, job_id) -> list:
    return [e for e in st["executions"] if e["job_id"] == job_id]


def _latest_exec(st: dict, job_id):
    """HA/cron/executions.py:749-769 (newest by claimed_at)."""
    rows = _execs_for(st, job_id)
    return max(rows, key=lambda e: (_ts(e["claimed_at"]) or 0, e["id"])) if rows else None


def _live_exec(st: dict, job_id):
    """HA/cron/executions.py:728-746 (newest claimed/running attempt under a live owner)."""
    rows = [e for e in _execs_for(st, job_id) if e["status"] in ("claimed", "running")]
    return max(rows, key=lambda e: (_ts(e["claimed_at"]) or 0, e["id"])) if rows else None


def _view(ctx: Ctx, prof, job: dict, *, listing: bool = False) -> dict:
    """A stored record as the routes return it: ``_normalize_job_record`` (HA/cron/jobs.py:508-529), list-only
    executions (HA/cron/jobs.py:1960-1975) and the per-profile annotation (HA/hermes_cli/web_server_cron.py:198-210)."""
    out = json.loads(json.dumps({k: v for k, v in job.items() if not str(k).startswith("_")}))
    out["id"] = job.get("id") or "unknown"
    out["prompt"] = str(job.get("prompt") or "")
    skills = _skill_list(job.get("skill"), job.get("skills"))
    out["skills"], out["skill"] = skills, (skills[0] if skills else None)
    out["name"] = _display_name(job)
    out["schedule_display"] = str(job.get("schedule_display") or (job.get("schedule") or {}).get("display") or "?")
    out["state"] = _state(job)
    if listing:
        st = _st(ctx, prof)
        latest, live = _latest_exec(st, job.get("id")), _live_exec(st, job.get("id"))
        out["latest_execution"] = dict(latest) if latest else None
        out["live_execution"] = dict(live) if live else None
    out.update({"profile": prof.name, "profile_name": prof.name, "hermes_home": str(prof.home),
                "is_default_profile": prof.name == "default", "scheduler_heartbeat_age_s": _heartbeat(ctx, prof)})
    return out


def _format_job(job: dict) -> dict:
    """HA/cron/job_args.py:513-562 ``_format_job`` (the cron.manage row)."""
    prompt = str(job.get("prompt") or "")
    skills = _skill_list(job.get("skill"), job.get("skills"))
    out = {
        "job_id": job.get("id") or "unknown", "name": _display_name(job), "skill": skills[0] if skills else None,
        "skills": skills, "prompt_preview": prompt[:100] + "..." if len(prompt) > 100 else prompt,
        "model": job.get("model"), "provider": job.get("provider"), "pinned": bool(str(job.get("model") or "").strip()),
        "base_url": job.get("base_url"), "schedule": job.get("schedule_display") or "?", "repeat": _repeat_display(job),
        "deliver": job.get("deliver", "local"), "next_run_at": job.get("next_run_at"),
        "last_run_at": job.get("last_run_at"), "last_status": job.get("last_status"),
        "last_delivery_error": job.get("last_delivery_error"),
        "last_delivery_unverified": job.get("last_delivery_unverified"), "last_fire_error": job.get("last_fire_error"),
        "last_error": job.get("last_error"), "enabled": job.get("enabled", True), "state": _state(job),
        "paused_at": job.get("paused_at"), "paused_reason": job.get("paused_reason"),
    }
    for key in ("script", "reasoning_effort", "monitor_script", "monitor_url", "monitor_state", "no_agent",
                "enabled_toolsets", "workdir", "interpreter", "timezone"):
        if job.get(key):
            out[key] = True if key == "no_agent" else job[key]
    refs = job.get("context_from") or []
    refs = [refs] if isinstance(refs, str) else refs
    if any(str(r).strip().lower() == "self" or r == job.get("id") for r in refs):
        out["continuity"] = True
    external = [r for r in refs if not (str(r).strip().lower() == "self" or r == job.get("id"))]
    if external:
        out["context_from"] = external
    if isinstance(job.get("attach_to_session"), bool):
        out["attach_to_session"] = job["attach_to_session"]
    return out


def _repeat_display(job: dict) -> str:
    """HA/cron/job_args.py:213-220."""
    rep = job.get("repeat") or {}
    times, completed = rep.get("times"), rep.get("completed", 0)
    if times is None:
        return "forever"
    if times == 1:
        return "once" if completed == 0 else "1/1"
    return f"{completed}/{times}" if completed else f"{times} times"


def _scan_order(ctx: Ctx) -> list:
    profs = ctx.profiles()
    return [profs["default"]] + [profs[n] for n in sorted(profs) if n != "default"]


def _holds(ctx: Ctx, prof, ref: str) -> bool:
    """``_job_owner_profile``'s test: id or exact (normalised) name (HA/hermes_cli/web_routers/cron.py:122-138)."""
    return any((j.get("id") or "unknown") == ref or _display_name(j) == ref for j in _st(ctx, prof)["jobs"])


def _owner(ctx: Ctx, req: Req, ref: str):
    """The hint (``?profile=``) when it holds the job, else the first profile that does (K6;
    HA/hermes_cli/web_routers/cron.py:122-148, HA/hermes_cli/web_server_cron.py:269-277)."""
    hint = req.profile
    if _holds(ctx, hint, ref):
        return hint
    return next((p for p in _scan_order(ctx) if _holds(ctx, p, ref)), None)


def _by_id(ctx: Ctx, prof, ref: str):
    """``get_job``: exact id only (HA/cron/jobs.py:1924-1927)."""
    return next((j for j in _st(ctx, prof)["jobs"] if j.get("id") and j["id"] == ref), None)


def _resolve(ctx: Ctx, prof, ref: str):
    """``resolve_job_ref``: exact id, then case-insensitive name; an ambiguous name is an error
    (HA/cron/jobs.py:1942-1957, surfacing as an unhandled 500 on the routes)."""
    jobs = _st(ctx, prof)["jobs"]
    hit = next((j for j in jobs if j.get("id") and j["id"] == ref), None)
    if hit is not None:
        return hit
    matches = [j for j in jobs if j.get("id") and _display_name(j).lower() == str(ref).lower()]
    if len(matches) > 1:
        raise ctx.http_error(500, "Internal Server Error")
    return matches[0] if matches else None


def _owned_job(ctx: Ctx, req: Req, *, resolve: bool):
    ref = req.params["job_id"]
    prof = _owner(ctx, req, ref)
    if prof is None:
        raise ctx.http_error(404, NOT_FOUND)
    job = _resolve(ctx, prof, ref) if resolve else _by_id(ctx, prof, ref)
    if job is None:
        raise ctx.http_error(404, NOT_FOUND)
    return prof, job


def _sessions_changed(ctx: Ctx, prof, session_ids: list) -> None:
    """``sessions.changed`` with the per-profile delta (HA/tui_gateway/contracts/events.py:929-967), through the
    core's builder so ``seq`` is shared with every other writer of that profile's chats."""
    ctx.sessions_changed(prof, list(session_ids))


def _changed(ctx: Ctx, prof, session=None) -> None:
    """cron/jobs.json moved: ``cron.changed {}`` only for the launch home (HA/tui_gateway/change_watcher.py:126-141,
    923; K4); a run session write adds ``sessions.changed``."""
    if prof.name == "default":
        ctx.emit_global("cron.changed", {})
    if session is not None:
        _sessions_changed(ctx, prof, [session.stored_id])


def _refresh(ctx: Ctx, prof) -> None:
    """A healthy ticker moves past due slots (the mock fires nothing unattended; use `routines tick`). Skipped while
    the scheduler is stopped and for the seeded overdue routine (``_held``)."""
    st, now = _st(ctx, prof), ctx.now()
    if st.get("stopped_at"):
        return
    for job in st["jobs"]:
        if job.get("_held") or not job.get("enabled", True) or _state(job) != "scheduled":
            continue
        if (job.get("schedule") or {}).get("kind") not in ("cron", "interval"):
            continue
        nr = _ts(job.get("next_run_at"))
        if nr is not None and nr < now and _live_exec(st, job.get("id")) is None:
            job["next_run_at"] = _next_future(job, now)


# ── create / update (HA/hermes_cli/web_server_cron.py:299-357, HA/cron/jobs.py:1784-1921, 2093-2145) ──────────

def _norm_script(ctx: Ctx, prof, value):
    """HA/hermes_cli/web_server_cron.py:56-72 (scripts must live in <profile>/scripts; the mock keeps a fixed list)."""
    text = _opt_text(value)
    if not text:
        return None
    root = f"{prof.home}/scripts"
    if text.startswith("/") or text.startswith("~"):
        if not text.startswith(root + "/"):
            raise ValueError(f"script must be inside {root}")
        text = text[len(root) + 1:]
    rel = posixpath.normpath(text)
    if rel in (".", "..") or rel.startswith("../") or rel.startswith("/"):
        raise ValueError(f"script must be inside {root}")
    if rel not in _st(ctx, prof).get("scripts", []):
        raise ValueError(f"script does not exist: {root}/{rel}")
    return rel


def _check_context_from(ctx: Ctx, prof, refs) -> None:
    """HA/hermes_cli/web_server_cron.py:134-143."""
    for ref in refs or ():
        if isinstance(ref, str) and ref.strip().lower() == "self":
            continue
        if _by_id(ctx, prof, ref) is None:
            raise ValueError(f"context_from job '{ref}' not found in profile '{prof.name}'")


def _check_effective(job: dict) -> None:
    """HA/hermes_cli/web_server_cron.py:75-84."""
    prompt, script = _opt_text(job.get("prompt")), _opt_text(job.get("script"))
    skills = _str_list(job.get("skills")) or _str_list(job.get("skill"))
    if job.get("no_agent"):
        if not script:
            raise ValueError("no_agent=True requires a script")
        return
    if not (prompt or skills or script):
        raise ValueError("agent cron jobs require a prompt, skill, or script")


def _check_security(ctx: Ctx, effective: dict, touched=None) -> None:
    """HA/hermes_cli/web_server_cron.py:87-131 (prompt scan and Bot Chat target; the base_url pair check is not
    modelled)."""
    def t(key):
        return touched is None or key in touched
    prompt = _opt_text(effective.get("prompt"))
    error = ((t("prompt") and prompt and _scan_prompt(prompt))
             or (t("deliver") and _bot_chat_error(ctx, _norm_deliver(effective.get("deliver"))))
             or (t("failure_deliver") and _bot_chat_error(ctx, _norm_deliver(effective.get("failure_deliver")))))
    if error:
        raise ValueError(error)


def _create_job(ctx: Ctx, prof, *, prompt=None, schedule="", name=None, repeat=None, deliver=None, skill=None,
                skills=None, model=None, provider=None, base_url=None, script=None, context_from=None,
                enabled_toolsets=None, workdir=None, no_agent=False, timezone=None, grace_minutes=None,
                catch_up=None, paused=False, paused_reason=None, wrap_response=None, pinned=False,
                reasoning_effort=None, failure_deliver=None, attach_to_session=None, _paused_draft=None) -> dict:
    """HA/cron/jobs.py:1784-1921 ``create_job`` (ValueError → the routes' 400 with ``str(exc)``)."""
    if not isinstance(paused, bool):                                   # jobs_invariants.py:45-51
        raise ValueError("paused must be a boolean.")
    if paused_reason is not None and not isinstance(paused_reason, str):
        raise ValueError("paused_reason must be a string.")
    if paused_reason is not None and not paused:
        raise ValueError("paused_reason requires paused=True.")
    tz = _norm_tz(timezone)
    now = ctx.now()
    sched = _parse_schedule(schedule, tz, now)
    repeat = _norm_repeat(repeat)
    if sched["kind"] == "once" and repeat is None:
        repeat = 1
    deliver = deliver or "local"
    grace = _norm_grace(grace_minutes)
    if no_agent and not script:
        raise ValueError(NO_AGENT_WITHOUT_SCRIPT_ERROR)
    _check_knobs(sched, tz, grace)
    prompt_text = str(prompt or "").strip()
    skill_list = _skill_list(skill, skills)
    if not prompt_text and not script and not skill_list:
        raise ValueError(EMPTY_PAYLOAD_ERROR)
    if LIFECYCLE_RE.search(prompt_text):
        raise ValueError(LIFECYCLE_ERROR)
    label = prompt_text or (skill_list[0] if skill_list else None) or (script if no_agent else None) or "cron job"
    name = name or label[:50].strip()
    if pinned and not model:
        provider, model = prof.provider, prof.model
    next_run = _next_run(sched, None, tz, now)
    if sched["kind"] == "once" and next_run is None:
        raise ValueError(f"Requested one-shot time {sched.get('run_at') or schedule} is more than "
                         f"{ONESHOT_GRACE_SECONDS}s in the past and cannot be scheduled.")
    catch_up = _norm_bool_or_none(catch_up, "catch_up")
    wrap_response = _norm_bool_or_none(wrap_response, "wrap_response")
    stamp = _iso(now)
    job = {
        "id": _hex(ctx, "job", 12), "name": name, "prompt": prompt_text, "skills": skill_list,
        "skill": skill_list[0] if skill_list else None, "model": model, "provider": provider, "base_url": base_url,
        "script": script, "no_agent": bool(no_agent), "monitor_script": None, "monitor_url": None,
        "monitor_state": None, "context_from": context_from, "schedule": sched,
        "schedule_display": sched.get("display", schedule), "repeat": {"times": repeat, "completed": 0},
        "enabled": not paused, "state": "paused" if paused else "scheduled", "paused_at": stamp if paused else None,
        "paused_reason": ((paused_reason or "").strip() or "Created paused; awaiting operator approval.")
        if paused else None,
        "created_at": stamp, "next_run_at": None if paused else next_run, "last_run_at": None, "last_status": None,
        "last_error": None, "last_delivery_error": None, "last_delivery_unverified": None, "last_failure": None,
        "failure_streak": 0, "deliver": deliver, "origin": None, "enabled_toolsets": enabled_toolsets,
        "workdir": workdir,
    }
    for key, value in (("attach_to_session", attach_to_session if isinstance(attach_to_session, bool) else None),
                       ("reasoning_effort", reasoning_effort), ("failure_deliver", failure_deliver),
                       ("timezone", tz), ("grace_minutes", grace), ("catch_up", catch_up),
                       ("wrap_response", wrap_response), ("paused_draft", _paused_draft)):
        if value is not None:
            job[key] = value
    _st(ctx, prof)["jobs"].append(job)
    return job


def _create_paused_draft(ctx: Ctx, prof, draft_id: str, fields: dict) -> dict:
    """HA/cron/job_definition.py:56-83 ``create_paused_draft``: replay by draft id, never re-create."""
    if fields.get("paused") is not True:
        raise ValueError("Paused creation requires paused=true.")
    digest = hashlib.sha256(json.dumps(fields, sort_keys=True, default=str).encode()).hexdigest()
    receipt = {"id": draft_id, "digest": digest}
    st = _st(ctx, prof)
    for job in st["jobs"]:
        saved = job.get("paused_draft")
        if not isinstance(saved, dict) or saved.get("id") != draft_id:
            continue
        if saved != receipt or job.get("enabled") or job.get("state") != "paused" or job.get("next_run_at"):
            raise _Conflict("This routine was already saved. Open it in Routines to review or edit it.")
        return job
    if draft_id in st["retired_drafts"]:
        raise _Conflict("This routine was deleted. Start a new draft to create another routine.")
    return _create_job(ctx, prof, **fields, _paused_draft=receipt)


_BODY_STR = ("schedule", "prompt", "name", "deliver")
_BODY_OPT_STR = ("paused_reason", "model", "provider", "base_url", "script", "workdir", "timezone")
_BODY_KEYS = frozenset(_BODY_STR + _BODY_OPT_STR + ("paused", "repeat", "skills", "context_from",
                                                     "enabled_toolsets", "no_agent", "grace_minutes", "catch_up",
                                                     "wrap_response"))


def _create_body(ctx: Ctx, req: Req) -> tuple[dict, set]:
    """``CronJobCreate`` (HA/hermes_cli/web_models.py:392-419) as FastAPI validates it: 422 lists; extra keys ignored."""
    body = req.require_json(dict)
    if "schedule" not in body:
        raise ctx.http_422(("body", "schedule"), "Field required", "missing")
    for key in _BODY_STR:
        if key in body and not isinstance(body[key], str):
            raise ctx.http_422(("body", key), "Input should be a valid string", "string_type")
    for key in _BODY_OPT_STR:
        if body.get(key) is not None and not isinstance(body[key], str):
            raise ctx.http_422(("body", key), "Input should be a valid string", "string_type")
    if "paused" in body and not isinstance(body["paused"], bool):
        raise ctx.http_422(("body", "paused"), "Input should be a valid boolean", "bool_type")
    for key in ("catch_up", "wrap_response"):
        if body.get(key) is not None and not isinstance(body[key], bool):
            raise ctx.http_422(("body", key), "Input should be a valid boolean", "bool_type")
    for key in ("skills", "enabled_toolsets"):
        v = body.get(key)
        if v is not None and not (isinstance(v, list) and all(isinstance(i, str) for i in v)):
            raise ctx.http_422(("body", key), "Input should be a valid list", "list_type")
    if "no_agent" in body:
        v = body["no_agent"]
        if isinstance(v, str) and v.strip().lower() in ("1", "true", "yes", "on", "0", "false", "no", "off"):
            body["no_agent"] = v.strip().lower() in ("1", "true", "yes", "on")
        elif isinstance(v, int) and not isinstance(v, bool) and v in (0, 1):
            body["no_agent"] = bool(v)
        elif not isinstance(v, bool):
            raise ctx.http_422(("body", "no_agent"), "Input should be a valid boolean", "bool_parsing")
    for key in ("repeat", "grace_minutes"):
        v = body.get(key)
        if v is not None and (isinstance(v, bool) or not isinstance(v, (int, str))):
            raise ctx.http_422(("body", key), "Input should be a valid integer", "int_type")
    return body, set(body) & _BODY_KEYS


def _dashboard_create(ctx: Ctx, prof, body: dict, fields_set: set, draft_id: str | None = None) -> dict:
    """HA/hermes_cli/web_server_cron.py:299-357 ``_create_cron_job_sync`` (ValueError → 400, _Conflict → 409,
    _Registration → 424)."""
    script = _norm_script(ctx, prof, body.get("script"))
    skills = _str_list(body.get("skills"))
    context_from = _str_list(body.get("context_from"))
    _check_context_from(ctx, prof, context_from)
    repeat = body.get("repeat")
    if repeat is not None:
        if isinstance(repeat, int) and not isinstance(repeat, bool) and repeat < 1:
            raise ValueError("repeat must be a positive integer")
        _norm_repeat(repeat)
    no_agent = bool(body.get("no_agent"))
    _check_effective({"prompt": body.get("prompt"), "skills": skills, "script": script, "no_agent": no_agent})
    _check_security(ctx, {"prompt": body.get("prompt"), "deliver": _opt_text(body.get("deliver")) or "local"})
    fields = {
        "prompt": body.get("prompt") or "", "schedule": body["schedule"], "name": body.get("name") or "",
        "repeat": repeat, "deliver": _opt_text(body.get("deliver")) or "local", "skills": skills,
        "model": _opt_text(body.get("model")), "provider": _opt_text(body.get("provider")),
        "base_url": _opt_text(body.get("base_url"), strip_slash=True), "script": script,
        "context_from": context_from, "enabled_toolsets": _str_list(body.get("enabled_toolsets"), keep_empty=True),
        "workdir": _opt_text(body.get("workdir")), "no_agent": no_agent, "timezone": _opt_text(body.get("timezone")),
        "grace_minutes": body.get("grace_minutes"), "wrap_response": body.get("wrap_response"),
    }
    for key in ("paused", "paused_reason", "catch_up"):
        if key in fields_set:
            fields[key] = body.get(key)
    job = _create_paused_draft(ctx, prof, draft_id, fields) if draft_id else _create_job(ctx, prof, **fields)
    g = ctx.global_state()
    if g["registration_fails"] > 0:
        g["registration_fails"] -= 1
        raise _Registration(job)
    return job


def _list_field(value, field: str, keep_empty: bool):
    """HA/hermes_cli/web_routers/cron.py:67-80."""
    if value is not None and not isinstance(value, (str, list, tuple)):
        raise ValueError(f"{field} must be a list, a delimited string, or null")
    return _str_list(value, keep_empty=keep_empty)


def _apply_update(ctx: Ctx, prof, job: dict, raw: dict) -> dict:
    """``_update_cron_job_sync`` (HA/hermes_cli/web_routers/cron.py:709-729) + ``update_job`` (HA/cron/jobs.py:
    2093-2145); ValueError → 400."""
    n = dict(raw or {})
    internal = sorted(set(n) - UPDATABLE)
    if internal:
        raise ValueError(f"Cron job field(s) cannot be updated: {', '.join(internal)}")
    for key in ("model", "provider", "workdir"):
        if key in n:
            n[key] = _opt_text(n[key])
    for key in ("script", "monitor_script"):
        if key in n:
            n[key] = _norm_script(ctx, prof, n[key])
    if "base_url" in n:
        n["base_url"] = _opt_text(n["base_url"], strip_slash=True)
    if "deliver" in n:
        n["deliver"] = _norm_deliver(n["deliver"]) or "local"
    if "failure_deliver" in n:
        n["failure_deliver"] = _norm_deliver(n["failure_deliver"])
    if "context_from" in n:
        n["context_from"] = _list_field(n["context_from"], "context_from", False)
    if "enabled_toolsets" in n:
        n["enabled_toolsets"] = _list_field(n["enabled_toolsets"], "enabled_toolsets", True)
        if n["enabled_toolsets"] is None and job.get("enabled_toolsets") == []:   # web_server_cron.py:42-53
            n.pop("enabled_toolsets")
    if "context_from" in n:
        _check_context_from(ctx, prof, n.get("context_from"))
    effective = {**job, **n}
    if EXECUTION_FIELDS & set(n):
        if "skills" in n and "skill" not in n:
            effective["skill"] = None
        _check_effective(effective)
    if "pinned" in n:                                                  # HA/cron/jobs.py:1994-2010
        pinned = bool(n.pop("pinned"))
        if pinned and not n.get("model"):
            n["provider"], n["model"] = prof.provider, prof.model
        elif not pinned and "model" not in n:
            n["provider"], n["model"] = None, None
        effective = {**job, **n}
    _check_security(ctx, effective, set(n))
    updated = {**job, **n}
    new_sched = None
    if "schedule" in n:
        tz_for_parse = _norm_tz(n["timezone"]) if "timezone" in n else job.get("timezone")
        new_sched = (n["schedule"] if isinstance(n["schedule"], dict)
                     else _parse_schedule(str(n["schedule"]), tz_for_parse, ctx.now()))
        updated["schedule"] = new_sched
        updated["schedule_display"] = new_sched.get("display", str(n["schedule"]))
    if "repeat" in n:
        times = n["repeat"].get("times") if isinstance(n["repeat"], dict) else _norm_repeat(n["repeat"])
        updated["repeat"] = {"times": times, "completed": (job.get("repeat") or {}).get("completed", 0)}
    if "skills" in n or "skill" in n:
        sk = _skill_list(n.get("skill") if "skill" in n else None, n.get("skills") if "skills" in n else job.get("skills"))
        updated["skills"], updated["skill"] = sk, (sk[0] if sk else None)
    if "enabled" in n:
        updated["enabled"] = bool(n["enabled"])
    if {"no_agent", "script"} & set(n) and updated.get("no_agent") and not _opt_text(updated.get("script")):
        raise ValueError(NO_AGENT_WITHOUT_SCRIPT_ERROR)
    if PAYLOAD_FIELDS & set(n):
        if not (str(updated.get("prompt") or "").strip() or _opt_text(updated.get("script"))
                or _skill_list(updated.get("skill"), updated.get("skills"))):
            raise ValueError(EMPTY_PAYLOAD_ERROR)
    if {"timezone", "grace_minutes"} & set(n):
        if "timezone" in n:
            updated["timezone"] = _norm_tz(n["timezone"])
            if updated["timezone"] is None:
                updated.pop("timezone", None)
        if "grace_minutes" in n:
            updated["grace_minutes"] = _norm_grace(n["grace_minutes"])
            if updated["grace_minutes"] is None:
                updated.pop("grace_minutes", None)
        _check_knobs(updated.get("schedule") or {}, updated.get("timezone"), updated.get("grace_minutes"))
    if new_sched is not None:
        sched = new_sched
        rep = dict(updated.get("repeat") or {"times": None, "completed": 0})
        if sched["kind"] == "once" and rep.get("times") is None:
            rep["times"] = 1
        elif sched["kind"] != "once" and (job.get("schedule") or {}).get("kind") == "once" and rep.get("times") == 1 \
                and "repeat" not in n:
            rep["times"] = None
        updated["repeat"] = rep
        _check_knobs(sched, updated.get("timezone"), updated.get("grace_minutes"))
        nxt = _next_run(sched, None, updated.get("timezone"), ctx.now())
        if sched["kind"] == "once" and nxt is None:
            raise ValueError(f"Requested one-shot time {sched.get('run_at')} is more than "
                             f"{ONESHOT_GRACE_SECONDS}s in the past and cannot be scheduled.")
        updated["next_run_at"] = nxt
    elif "timezone" in n and updated.get("state") != "paused":
        nxt = _next_run(updated.get("schedule") or {}, None, updated.get("timezone"), ctx.now())
        if nxt is not None:
            updated["next_run_at"] = nxt
    if updated.get("enabled") and not updated.get("next_run_at") and not _is_terminal(job):
        updated["next_run_at"] = _next_run(updated.get("schedule") or {}, None, updated.get("timezone"), ctx.now())
    if _is_terminal(job) and (updated.get("state") not in ("completed", "error") or updated.get("enabled") is True
                              or updated.get("next_run_at") is not None):
        raise ValueError(f"Cannot activate terminal cron job '{_display_name(job)}' "
                         "through update_job; use cron resume --run-now or --at.")   # HA/cron/jobs.py:1978-1991
    job.clear()
    job.update(updated)
    return job


def _pause(ctx: Ctx, job: dict) -> dict:
    """HA/cron/jobs.py:2148-2172 ``pause_job`` (a finished job → _Conflict, the route's 409)."""
    if _is_terminal(job):
        raise _Conflict(f"Cannot pause '{_display_name(job)}': it has finished and has no scheduled runs left.")
    job.update(enabled=False, state="paused", paused_at=_iso(ctx.now()), paused_reason=None)
    return job


def _resume(ctx: Ctx, job: dict) -> dict:
    """HA/cron/jobs.py:2175-2216 ``resume_job``: an elapsed recurring slot stays due; a past one-shot raises (the
    route does not catch it: 500); a finished job trips the terminal guard (also a 500)."""
    now = ctx.now()
    stored = _ts(job.get("next_run_at"))
    kind = (job.get("schedule") or {}).get("kind")
    if kind in ("cron", "interval") and stored is not None and stored <= now:
        nxt = job.get("next_run_at")
    else:
        nxt = _next_run(job.get("schedule") or {}, None, job.get("timezone"), now)
    if kind == "once" and nxt is None:
        raise ValueError(f"Cannot resume: one-shot time {(job.get('schedule') or {}).get('run_at', 'unknown')} is in "
                         f"the past (grace window: {ONESHOT_GRACE_SECONDS}s) and will never fire.")
    if _is_terminal(job):
        raise ValueError(f"Cannot activate terminal cron job '{_display_name(job)}' "
                         "through update_job; use cron resume --run-now or --at.")
    job.update(enabled=True, state="scheduled", paused_at=None, paused_reason=None, next_run_at=nxt)
    return job


def _remove(ctx: Ctx, prof, job: dict) -> None:
    """HA/cron/jobs.py:2302-2333 ``remove_job``: a live run is cancelled; output docs go; a paused-draft key is
    retired (HA/cron/job_definition.py:41-52)."""
    st = _st(ctx, prof)
    st["jobs"] = [j for j in st["jobs"] if j is not job]
    prof.cron_jobs = st["jobs"]
    receipt = job.get("paused_draft")
    if isinstance(receipt, dict) and isinstance(receipt.get("id"), str):
        st["retired_drafts"].append(receipt["id"])
    st["docs"].pop(job.get("id"), None)
    live = _live_exec(st, job.get("id"))
    if live is not None:
        _cancel_live(ctx, prof, job, live, REMOVED_REASON)


# ── runs: executions, run sessions, the long trigger ──────────────────────────────────────────────

RESULTS = {
    "job_digest": "Today: dentist at 09:30, the design review moved to 14:00, and Sam's birthday dinner at 19:00. "
                  "Nothing overlaps.",
    "job_inbox_sweep": "Two emails need a reply today: the landlord about the boiler visit and the school about "
                       "Friday's trip form. Everything else can wait.",
    "job_espresso": "Prices checked at three shops. The cheapest is €15.20 per kilo; none is under your €14 mark yet.",
    "job_weekly_review": "Done this week: the tax letter, the garden shed order. Slipped: booking the car service. "
                         "Next: renew the passport.",
    "job_research": "Compared four home battery systems by capacity, warranty and installed price.",
    "job_bins": "Tonight: the blue recycling bin and the brown garden bin go out.",
    "job_shopping": "Shopping list for the week: oats, lemons, spinach, rice, coffee, dish soap.",
}


def _reply_for(job: dict) -> str:
    return RESULTS.get(job.get("id"), f"{_display_name(job)}: done. Nothing needs your attention right now.")


def _user_text(job: dict) -> str:
    if str(job.get("prompt") or "").strip():
        return job["prompt"]
    skills = _skill_list(job.get("skill"), job.get("skills"))
    return f"Run the skill{'s' if len(skills) > 1 else ''}: {', '.join(skills)}" if skills else _display_name(job)


def _new_exec(ctx: Ctx, prof, job: dict, *, source: str, at: float, status: str = "claimed",
              scheduled=None, exec_id: str | None = None) -> dict:
    """One ledger row (HA/cron/executions.py:69-112)."""
    row = {"id": exec_id or _hex(ctx, "exec", 32), "job_id": job.get("id") or "unknown", "source": source,
           "process_id": _process_id(ctx), "pid": FAKE_PID, "process_started_at": int(ctx.t0), "status": status,
           "handoff_pending": 0, "handoff_started_at": None, "claimed_at": _iso(at), "started_at": _iso(at),
           "finished_at": None, "error": None, "delivery_outcome": None, "scheduled_instant": scheduled,
           "progress_at": _iso(at)}
    st = _st(ctx, prof)
    st["executions"].append(row)
    del st["executions"][:-400]
    return row


def _new_run_session(ctx: Ctx, prof, job: dict, exec_id: str | None, *, at: float, sid: str | None = None):
    """A run session: an ordinary chat with source "cron" in that profile (gateway/session_cron.py); the job and
    execution ids ride as attributes for the runs route."""
    s = ctx.new_session(prof, _display_name(job), "cron", (), stored_id=sid or f"local-{_hex(ctx, 'sess', 16)}",
                        _routines=True, cron_job_id=job.get("id"), cron_execution_id=exec_id, cron_ended_at=None,
                        started_at=at, last_active=at)
    s.add_message("user", _user_text(job), at=at + 1)
    return s


def _end_session(s, *, at: float, text: str, finish: str | None = None, tokens=(900, 240)) -> None:
    if s is None:
        return
    s.cron_end_reason = {"interrupted": "cron_cancelled", "error": "cron_failed"}.get(finish, "cron_complete")
    s.add_message("assistant", text, at=at, **({"finish_reason": finish} if finish else {}))
    s.usage["input"] += tokens[0]
    s.usage["output"] += tokens[1]
    s.usage["calls"] += 1
    s.cron_ended_at = at


def _targets(ctx: Ctx, prof) -> list:
    """``cron_delivery_targets`` (HA/cron/scheduler_delivery.py:585-619): connected platforms, then one Bot Chat per
    local profile."""
    out = [{"id": pid, "name": pid.replace("_", " ").title(), "home_target_set": home, "home_env_var": env}
           for pid, home, env in PLATFORMS.get(prof.name, [])]
    out += [{"id": f"bot-chat:{name}", "name": f"Bot Chat ({name})", "home_target_set": True, "home_env_var": None}
            for name in ctx.profiles()]
    return out


def _delivery(ctx: Ctx, prof, job: dict):
    """(delivery_outcome, error) for a finished run: local → no send (None); inbox/bot-chat/a platform with a home
    channel → "delivered"; a platform without one, or inbox on a script-only job → "failed"."""
    forced = job.pop("_delivery_fail_next", None)
    tokens = [t.strip().lower() for t in str(job.get("deliver") or "local").split(",") if t.strip()]
    sendable = [t for t in tokens if t != "local"]
    if forced:
        return "failed", forced
    platforms = {pid: (home, env) for pid, home, env in PLATFORMS.get(prof.name, [])}
    for t in sendable:
        base = t.split(":", 1)[0]
        if t == "inbox" and job.get("no_agent"):
            return "failed", INBOX_SCRIPT_ERROR
        if base in platforms and not platforms[base][0] and ":" not in t:
            return "failed", (f"{base.title()} has no home chat set, so the result was kept but not sent. "
                              f"Set {platforms[base][1]} or pick another destination.")
        if base not in platforms and base not in ("inbox", "origin", "bot-chat", "local"):
            return "failed", f"'{base}' is not a connected platform on this gateway."
    return ("delivered" if sendable else None), None


def _record_outcome(job: dict, *, success: bool, error, delivery_error, status, at: float) -> None:
    """HA/cron/jobs.py:2388-2430 ``_record_run_outcome``."""
    stamp = _iso(at)
    job["last_run_at"] = stamp
    job["last_run_silent"] = False
    failed_delivery = isinstance(delivery_error, str) and bool(delivery_error.strip())
    job["last_status"] = status or ("error" if not success else ("delivery_failed" if failed_delivery else "ok"))
    cancelled = status == "cancelled"
    job["last_error"] = None if success or cancelled else error
    if success:
        job["failure_streak"] = 0
        job.pop("last_fire_error", None)
    elif not cancelled:
        job["failure_streak"] = int(job.get("failure_streak") or 0) + 1
        job["last_failure"] = {"at": stamp, "detail": error or status or "run failed"}
    job["last_delivery_error"] = delivery_error if failed_delivery else None
    job["fire_claim"] = None


def _advance(job: dict, at: float, *, manual: bool) -> None:
    """HA/cron/jobs.py:2433-2482 ``_advance_after_run``; a manual run leaves the repeat budget and the pending slot
    alone (HA/cron/jobs.py:2541), except a one-shot, which is used up."""
    kind = (job.get("schedule") or {}).get("kind")
    if manual and kind != "once":
        return
    rep = job.setdefault("repeat", {"times": None, "completed": 0})
    times = rep.get("times")
    rep["completed"] = int(rep.get("completed") or 0) + 1
    if (times is not None and times > 0 and rep["completed"] >= times) or kind == "once":
        job.update(enabled=False, state="completed", next_run_at=None)   # _complete_job_record :1660-1662
        return
    job["next_run_at"] = _next_run(job.get("schedule") or {}, at, job.get("timezone"), at)
    if job["next_run_at"] is not None and job.get("state") != "paused":
        job["state"] = "scheduled"


def _doc_stem(at: float) -> str:
    return time.strftime("%Y-%m-%d_%H-%M-%S", time.localtime(at))


class _RunCtl:
    """A live run: its cancel signal and the future the held /trigger waits on."""

    def __init__(self, prof, job: dict, row: dict, session, *, manual: bool):
        self.prof, self.job, self.row, self.session, self.manual = prof, job, row, session, manual
        self.reason: str | None = None
        self.event = asyncio.Event()
        self.done = asyncio.get_running_loop().create_future()
        self.task = None

    def cancel(self, reason: str) -> None:
        if self.reason is None:
            self.reason = reason
        self.event.set()


def _begin(ctx: Ctx, prof, job: dict, *, manual: bool, force: bool = False, at: float | None = None):
    """Claim (``claim_job_for_fire``, HA/cron/jobs.py:2729-2796): fire_claim, a claimed ledger row, the run session
    (agent jobs), then the events. ``force`` resumes a paused job first (K3; :1665-1668)."""
    at = ctx.now() if at is None else at
    if force:
        job.update(enabled=True, state="scheduled", paused_at=None, paused_reason=None)
        if not job.get("next_run_at") or (_ts(job.get("next_run_at")) or 0) < at:
            job["next_run_at"] = _next_run(job.get("schedule") or {}, None, job.get("timezone"), at)
    job["fire_claim"] = {"at": _iso(at), "by": _process_id(ctx)[:12]}
    row = _new_exec(ctx, prof, job, source="direct" if manual else "builtin", at=at,
                    scheduled=None if manual else job.get("next_run_at"))
    session = None if job.get("no_agent") else _new_run_session(ctx, prof, job, row["id"], at=at)
    _changed(ctx, prof, session)
    return row, session


def _settle(ctx: Ctx, prof, job: dict, row: dict, session, *, manual: bool, reason: str | None = None,
            file_inbox: bool = True, outcome: str | None = None) -> None:
    """Finish one run: ledger row, job outcome (HA/cron/jobs.py:2388-2482), run session reply, Inbox filing,
    output doc (script-only), events. Cancellation books ``cancelled`` without a streak bump
    (HA/cron/cancellation.py:173-187)."""
    st, at = _st(ctx, prof), ctx.now()
    stored = any(j is job for j in st["jobs"])
    if reason is not None:
        row.update(status="cancelled", finished_at=_iso(at), error=reason)
        if stored:
            _record_outcome(job, success=False, error=f"Cancelled: {reason}", delivery_error=None,
                            status="cancelled", at=at)
        _end_session(session, at=at, text="The run was stopped before it finished.", finish="interrupted",
                     tokens=(600, 40))
    else:
        fail = job.pop("_fail_next", None)
        if outcome == "failed" and not fail:
            fail = "The model provider returned an error: 503 Service Unavailable (mock)."
        if outcome == "delivery_failed":
            job["_delivery_fail_next"] = job.get("_delivery_fail_next") or "The chat app did not accept the message."
        if fail:
            row.update(status="failed", finished_at=_iso(at), error=fail)
            if stored:
                _record_outcome(job, success=False, error=fail, delivery_error=None, status=None, at=at)
            _end_session(session, at=at, text=f"The run could not finish: {fail}", finish="error", tokens=(700, 20))
        else:
            delivered, delivery_error = _delivery(ctx, prof, job)
            row.update(status="completed", finished_at=_iso(at), delivery_outcome=delivered)
            if stored:
                _record_outcome(job, success=True, error=None, delivery_error=delivery_error, status=None, at=at)
            _end_session(session, at=at, text=_reply_for(job))
            if job.get("no_agent"):
                st["docs"].setdefault(job.get("id"), []).insert(0, {
                    "stem": _doc_stem(at), "at": float(int(at)), "preview": f"{_display_name(job)}: finished without errors."})
            if (session is not None and file_inbox and not delivery_error
                    and "inbox" in [t.strip().lower() for t in str(job.get("deliver") or "").split(",")]):
                try:
                    ctx.call_optional("inbox_library.deliver", prof, session, _view(ctx, prof, job))
                except Exception as exc:   # the other module is optional; never let it break a run
                    ctx.log("WARN", f"inbox_library.deliver failed: {type(exc).__name__}")
    if stored:
        _advance(job, at, manual=manual)
        job["fire_claim"] = None
    _changed(ctx, prof, session)


async def _run_body(ctx: Ctx, ctl: _RunCtl) -> None:
    try:
        await ctx.sleep(0.15)
        if ctl.row["status"] == "claimed":
            ctl.row["status"] = "running"
            ctl.row["progress_at"] = _iso(ctx.now())
        slow = ctl.job.get("_slow")
        duration = float(slow) if slow else DEFAULT_RUN_S * ctx.gw.speed
        try:
            await asyncio.wait_for(ctl.event.wait(), timeout=max(0.01, duration))
        except asyncio.TimeoutError:
            pass
        _settle(ctx, ctl.prof, ctl.job, ctl.row, ctl.session, manual=ctl.manual, reason=ctl.reason)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        ctx.log("ERROR", f"run {ctl.row['id'][:8]} crashed: {type(exc).__name__}: {exc}")
    finally:
        _RUNS.pop(ctl.row["id"], None)
        if not ctl.done.done():
            ctl.done.set_result(None)


def _start(ctx: Ctx, prof, job: dict, *, manual: bool, force: bool = False) -> _RunCtl:
    row, session = _begin(ctx, prof, job, manual=manual, force=force)
    ctl = _RunCtl(prof, job, row, session, manual=manual)
    _RUNS[row["id"]] = ctl
    ctl.task = asyncio.ensure_future(_run_body(ctx, ctl))
    return ctl


def _session_for_exec(prof, exec_id: str):
    return next((s for s in prof.sessions.values() if getattr(s, "cron_execution_id", None) == exec_id), None)


def _cancel_live(ctx: Ctx, prof, job: dict, live: dict, reason: str) -> None:
    """Ask a live run to stop; a seeded run with no task behind it settles at once."""
    ctl = _RUNS.get(live["id"])
    if ctl is not None:
        ctl.cancel(reason)
        return
    _settle(ctx, prof, job, live, _session_for_exec(prof, live["id"]), manual=live.get("source") == "direct",
            reason=reason)


def _cancel_all_runs() -> None:
    for ctl in list(_RUNS.values()):
        if ctl.task is not None:
            ctl.task.cancel()
        if not ctl.done.done():
            ctl.done.set_result(None)
    _RUNS.clear()


# ── run history (HA/hermes_cli/web_routers/cron.py:305-706) ──────────────────────────────────────

def _output_row(started_at: float, title: str, preview) -> dict:
    """cron.py:305-321."""
    return {"title": title, "preview": preview or None, "source": "cron_output", "started_at": started_at,
            "last_active": started_at, "ended_at": started_at, "input_tokens": 0, "output_tokens": 0,
            "message_count": 0, "tool_call_count": 0, "model": None, "cwd": None, "archived": False,
            "is_active": False}


def _status_title(status: str, error: str, fallback: str) -> str:
    """cron.py:391-397."""
    label = (status or "").replace("_", " ").upper()
    if label in ("UNKNOWN", ""):
        return fallback
    return f"{label} · {error}" if (label in LABELS_WITH_REASON and error) else f"{label} · {fallback}"


def _run_owned_by(row: dict, inflight) -> bool:
    """cron.py:485-505."""
    if not inflight or row.get("ended_at") is not None:
        return False
    if row.get("cron_execution_id"):
        return row["cron_execution_id"] == inflight.get("id")
    claimed = _ts(inflight.get("claimed_at"))
    return claimed is not None and float(row.get("started_at") or 0) >= claimed - 5.0


def _session_row(prof, s, job_id: str, inflight, now: float) -> dict:
    """``CronRunEntry.as_cron_row`` (HA/persistence/conversation/sessions.py:593-636) + cron.py:560-566."""
    ended = getattr(s, "cron_ended_at", "legacy")
    if ended == "legacy":                     # a core chat with no run bookkeeping: closed at its last activity
        ended = None if s.running else s.last_active
    row = {"id": s.stored_id, "runtime_revision": s.revision, "source": "cron", "title": s.title or None,
           "model": s.model, "model_config": None, "origin_json": None, "parent_session_id": None,
           "started_at": s.started_at, "ended_at": ended,
           "end_reason": None if ended is None else getattr(s, "cron_end_reason", "cron_complete"),
           "message_count": s.message_count, "tool_call_count": s.tool_call_count(),
           "input_tokens": s.usage["input"], "output_tokens": s.usage["output"],
           "cache_read_tokens": s.usage["cache_read"], "cache_write_tokens": s.usage["cache_write"],
           "reasoning_tokens": s.usage["reasoning"], "cwd": s.cwd, "profile_name": prof.name,
           "archived": bool(s.archived), "pinned": int(bool(s.pinned)), "hidden": int(bool(s.hidden)),
           "last_read_at": None, "cron_execution_id": getattr(s, "cron_execution_id", None),
           "last_active": s.last_active, "preview": s.preview() or None, "cron_job_id": job_id}
    row["is_active"] = ended is None and (now - (row["last_active"] or row["started_at"] or 0)) < 300
    row["scheduler_owned"] = _run_owned_by(row, inflight)
    row["profile"] = prof.name
    return row


def _doc_matches(doc_ts: float, s: dict, grace: float = 300.0) -> bool:
    start = float(s.get("started_at") or 0)
    end = float(s.get("ended_at") or s.get("last_active") or start)
    return start - grace <= doc_ts <= end + grace


def _contains(attempt: dict, doc_ts: float, grace: float = 300.0) -> bool:
    if doc_ts + 0.001 < math.floor(attempt["claimed_at"]):
        return False
    return attempt["finished_at"] is None or doc_ts <= attempt["finished_at"] + grace


def _runs(ctx: Ctx, home, job_id: str, job, limit: int) -> list:
    """``_list_cron_job_runs_sync`` + ``_list_cron_output_runs`` + ``_reconcile_cron_runs`` (cron.py:400-706)."""
    st, now = _st(ctx, home), ctx.now()
    inflight = _live_exec(st, job_id)
    sessions = sorted((s for s in home.sessions.values()
                       if s.source == "cron" and getattr(s, "cron_job_id", None) == job_id),
                      key=lambda s: -s.started_at)[:limit]
    session_runs = [_session_row(home, s, job_id, inflight, now) for s in sessions]
    docs = [{"id": f"cron_output:{job_id}:{d['stem']}", **_output_row(d["at"], d["preview"] or "Script-only run",
                                                                       d["preview"])}
            for d in sorted(st["docs"].get(job_id, []), key=lambda d: -d["at"])[:limit]]
    attempts = sorted(({"id": e["id"], "claimed_at": _ts(e["claimed_at"]) or 0.0, "finished_at": _ts(e["finished_at"]),
                        "status": e["status"], "delivery_outcome": e.get("delivery_outcome"),
                        "error": str(e.get("error") or "").strip()}
                       for e in _execs_for(st, job_id) if e["status"] in TERMINAL_EXEC),
                      key=lambda a: -a["claimed_at"])
    if not docs and not any(a["status"] in OUTCOME_STATES for a in attempts) and job is not None:
        last = _ts(job.get("last_run_at"))
        if last is not None:                                           # cron.py:449-466
            preview = str(job.get("last_error") or "").strip()
            title = str(job.get("last_status") or "").replace("_", " ").upper() or "Script-only run"
            if preview:
                title = f"{title} · {preview}"
            docs = [{"id": f"cron_output:{job_id}:latest", **_output_row(last, title, preview)}]

    def matches(ts, rows):
        return any(_doc_matches(ts, r) for r in rows)

    by_exec = {r["cron_execution_id"]: r for r in session_runs if r.get("cron_execution_id")}
    legacy = [r for r in session_runs if not r.get("cron_execution_id")]
    terminal = [(i, a) for i, a in enumerate(attempts) if a["status"] in OUTCOME_STATES]
    represented = {i for i, a in terminal if a["id"] in by_exec}
    paired: set = set()
    verdicts = {a["id"]: a for _, a in terminal}
    merged = []
    for r in session_runs:                                             # cron.py:651-674
        a = verdicts.get(r.get("cron_execution_id"))
        if a is None:
            merged.append(r)
            continue
        outcome = {"status": a["status"]}
        if a.get("delivery_outcome"):
            outcome["delivery_outcome"] = a["delivery_outcome"]
        r = {**r, "execution_outcome": outcome}
        if a["status"] == "cancelled":
            r["title"] = _status_title("cancelled", a["error"], r.get("title") or "")
        merged.append(r)
    for doc in docs:
        ts = float(doc.get("started_at") or 0)
        cands = [(i, a) for i, a in terminal if i not in paired and _contains(a, ts)]
        if not cands:
            if not matches(ts, session_runs):
                merged.append(doc)
            continue
        i, a = min(cands, key=lambda c: (c[1]["finished_at"] is not None and ts > c[1]["finished_at"],
                                         by_exec.get(c[1]["id"]) is None
                                         or not _doc_matches(ts, by_exec[c[1]["id"]]), -c[1]["claimed_at"]))
        paired.add(i)
        represented.add(i)
        if a["id"] in by_exec or matches(ts, legacy):
            continue
        merged.append({**doc, "title": _status_title(a["status"], a["error"], doc["title"])})
    for i, a in terminal:
        if i in represented:
            continue
        when = a["finished_at"] or a["claimed_at"]
        if matches(when, legacy):
            continue
        merged.append({"id": f"cron_output:{job_id}:exec:{i}",
                       **_output_row(when, _status_title(a["status"], a["error"], "Script-only run"),
                                     a["error"] or None)})
    merged.sort(key=lambda r: float(r.get("started_at") or 0), reverse=True)
    return merged[:limit]


# ── blueprints (HA/cron/blueprint_catalog.py; invented catalog with the real slot rules) ─────────────

def _slot(name, type_, label, default=None, options=(), optional=False, help_="", strict=True) -> dict:
    return {"name": name, "type": type_, "label": label, "default": default, "options": list(options),
            "optional": optional, "strict": strict, "help": help_}


def _time_slot(default):
    return _slot("time", "time", "At what time?", default, help_="24-hour local time, e.g. 08:00")


DELIVER_SLOT = _slot("deliver", "enum", "Send the result to", "origin",
                     ("origin", "local", "telegram", "discord", "email"), strict=False,
                     help_="origin = your home channel when made here; local = keep it on this Mac only; "
                           "or a connected chat app")
RECURRENCE_SLOT = _slot("recurrence", "weekdays", "Which days?", "everyday", ("everyday", "weekdays", "weekends"))
WEEKDAY_PRESETS = {"everyday": "*", "weekdays": "1-5", "weekends": "0,6"}          # blueprint_catalog.py:38-42
_DAY_TO_DOW = {"sunday": "0", "monday": "1", "tuesday": "2", "wednesday": "3", "thursday": "4", "friday": "5",
               "saturday": "6"}                                                    # blueprint_catalog.py:687-690
_TIME_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")

BUILTINS = [
    {"key": "sunrise-summary", "title": "Sunrise summary", "category": "daily",
     "description": "A short start to the day: what's on the calendar, the weather and anything urgent.",
     "schedule": "{minute} {hour} * * *", "tags": ["daily", "summary"], "skills": [],
     "prompt": "Give me a short morning summary: today's calendar, the local weather and anything urgent.",
     "slots": [_time_slot("07:00"), DELIVER_SLOT]},
    {"key": "urgent-mail-watch", "title": "Urgent mail watch", "category": "email",
     "description": "Checks your mail now and then and only speaks up when something needs you.",
     "schedule": "*/{interval_min} * * * *", "tags": ["email", "monitor"], "skills": ["mail-triage"],
     "prompt": "Check new mail since the last run. Tell me only about mail that {criteria}; otherwise reply [SILENT].",
     "slots": [_slot("interval_min", "enum", "How often?", "30", ("15", "30", "60"), help_="minutes between checks"),
               _slot("criteria", "text", "Only tell me when the mail…", "needs a reply today or mentions a deadline"),
               DELIVER_SLOT]},
    {"key": "friday-recap", "title": "End-of-week recap", "category": "weekly",
     "description": "A look back at the week and a short plan for the next one.",
     "schedule": "{minute} {hour} * * {dow}", "tags": ["weekly", "review"], "skills": [],
     "prompt": "Look back over this week: what got done, what is still open, and what comes next week.",
     "slots": [_time_slot("16:30"),
               _slot("day", "enum", "Which day?", "friday", ("friday", "saturday", "sunday", "monday")),
               DELIVER_SLOT]},
    {"key": "weekday-kickoff", "title": "Weekday kickoff", "category": "daily",
     "description": "A nudge on workdays with your agenda and top three priorities.",
     "schedule": "{minute} {hour} * * 1-5", "tags": ["daily", "work"], "skills": [],
     "prompt": "It's a workday: list my meetings and suggest my top three priorities.",
     "slots": [_time_slot("08:30"), DELIVER_SLOT]},
    {"key": "repeat-nudge", "title": "Repeating nudge", "category": "general",
     "description": "A reminder in your own words, on the days you pick.",
     "schedule": "{minute} {hour} * * {dow}", "tags": ["reminder"], "skills": [],
     "prompt": "Remind me: {what}",
     "slots": [_slot("what", "text", "Remind me to…", "take a short walk"), _time_slot("15:00"), RECURRENCE_SLOT,
               DELIVER_SLOT]},
    {"key": "topic-roundup", "title": "Topic roundup", "category": "general",
     "description": "The latest on a subject you follow, in a few lines.",
     "schedule": "{minute} {hour} * * {dow}", "tags": ["news"], "skills": [],
     "prompt": "Find what's new about {topic} since yesterday and summarise it in five bullet points.",
     "slots": [_slot("topic", "text", "Which topic?", "home energy"), _time_slot("09:00"), RECURRENCE_SLOT,
               DELIVER_SLOT]},
    {"key": "deal-watch", "title": "Deal watch", "category": "general",
     "description": "Keeps an eye on a product or trip and tells you when the price is right.",
     "schedule": "0 */{interval_h} * * *", "tags": ["prices", "monitor"], "skills": [],
     "prompt": "Check {item}. Tell me when {condition}; otherwise reply [SILENT].",
     "slots": [_slot("item", "text", "What should I watch?", "a product link or an exact trip"),
               _slot("condition", "text", "Tell me when…", "the price drops below my target"),
               _slot("interval_h", "enum", "How often?", "6", ("1", "3", "6", "12", "24"),
                     help_="hours between checks"), DELIVER_SLOT]},
    {"key": "stretch-break", "title": "Stretch break", "category": "general",
     "description": "A friendly nudge to stand up and drink some water during the workday.",
     "schedule": "0 {start_hour}-{end_hour}/{interval_hours} * * 1-5", "tags": ["wellbeing"], "skills": [],
     "prompt": "Send me one short, friendly line reminding me to stand up, stretch and drink water.",
     "slots": [_slot("interval_hours", "enum", "How often?", "2", ("1", "2", "3"), help_="hours between nudges"),
               _slot("start_hour", "enum", "From", "9", ("7", "8", "9", "10")),
               _slot("end_hour", "enum", "Until", "17", ("16", "17", "18", "19")), DELIVER_SLOT]},
    {"key": "evening-reset", "title": "Evening reset", "category": "daily",
     "description": "Tomorrow at a glance, so you can switch off tonight.",
     "schedule": "{minute} {hour} * * *", "tags": ["daily", "evening"], "skills": [],
     "prompt": "Show tomorrow's first meetings and anything I should prepare tonight. Keep it short.",
     "slots": [_time_slot("21:00"), DELIVER_SLOT]},
    {"key": "something-new", "title": "Something new each day", "category": "daily",
     "description": "One small, interesting thing a day.",
     "schedule": "{minute} {hour} * * *", "tags": ["daily", "curiosity"], "skills": [],
     "prompt": "Share one '{flavor}' item for today in one or two sentences.",
     "slots": [_slot("flavor", "enum", "What kind?", "a word of the day",
                     ("a word of the day", "a science fact", "a moment in history", "a quote")),
               _time_slot("07:30"), DELIVER_SLOT]},
    {"key": "meal-ideas", "title": "Weekly meal ideas", "category": "weekly",
     "description": "Five dinner ideas and one shopping list for the week ahead.",
     "schedule": "{minute} {hour} * * {dow}", "tags": ["weekly", "food"], "skills": [],
     "prompt": "Suggest five dinners for next week ({diet}) and one combined shopping list.",
     "slots": [_time_slot("10:00"), _slot("day", "enum", "Which day?", "sunday", ("saturday", "sunday")),
               _slot("diet", "text", "Any preferences?", "no preferences", optional=True), DELIVER_SLOT]},
    {"key": "learning-bite", "title": "Daily learning bite", "category": "daily",
     "description": "A five-minute lesson on a subject you are learning.",
     "schedule": "{minute} {hour} * * {dow}", "tags": ["learning"], "skills": [],
     "prompt": "Teach me one small thing about {subject} that takes five minutes to read.",
     "slots": [_slot("subject", "text", "What are you learning?", "Portuguese"), _time_slot("12:30"),
               _slot("recurrence", "weekdays", "Which days?", "weekdays", ("everyday", "weekdays", "weekends")),
               DELIVER_SLOT]},
]
PLUGIN_BLUEPRINTS = {
    "default": [{"key": "pantry-pal:restock-check", "plugin": "pantry-pal", "title": "Pantry restock check",
                 "category": "weekly", "description": "Checks your pantry list against a shop and drafts an order.",
                 "schedule": "{minute} {hour} * * {dow}", "tags": ["home", "shopping"], "skills": [],
                 "prompt": "Compare my pantry list with what {store} has in stock and draft an order.",
                 # a required slot with no default → prefill null (blueprint_catalog.py:800-808)
                 "slots": [_slot("store", "text", "Which shop?", None), _time_slot("18:00"),
                           _slot("day", "enum", "Which day?", "thursday", ("thursday", "friday")), DELIVER_SLOT]}],
    "bumble": [{"key": "garden-log:watering-plan", "plugin": "garden-log", "title": "Watering plan",
                "category": "general", "description": "Looks at the forecast and says which plants need water.",
                "schedule": "{minute} {hour} * * {dow}", "tags": ["garden"], "skills": [],
                "prompt": "Check the forecast for {place} and tell me which plants need water today.",
                "slots": [_slot("place", "text", "Where is the garden?", "the back garden"), _time_slot("07:15"),
                          RECURRENCE_SLOT, DELIVER_SLOT]}],
}


class _FillError(ValueError):
    """``BlueprintFillError`` (blueprint_catalog.py:31-32): the route's 422."""


def _catalog(prof) -> list:
    """``list_blueprints``: built-ins, then the profile's plugin blueprints (blueprint_catalog.py:563-569)."""
    return [*BUILTINS, *PLUGIN_BLUEPRINTS.get(prof.name, [])]


def _bp_slot(bp, *names, type_=None):
    return next((s for s in bp["slots"] if s["name"] in names or (type_ and s["type"] == type_)), None)


def _humanize(bp) -> str:
    """blueprint_catalog.py:651-671 ``_humanize_schedule``."""
    sched = bp["schedule"]
    if sched.startswith("*/"):
        every = (_bp_slot(bp, "interval_min") or {}).get("default") or sched.split("/")[1].split()[0]
        return f"every {every} minutes"
    if "{interval_hours}" in sched:
        every = str((_bp_slot(bp, "interval_hours") or {}).get("default") or "1")
        scope = "weekdays, " if "* * 1-5" in sched else ""
        return f"{scope}every hour" if every == "1" else f"{scope}every {every} hours"
    ts = _bp_slot(bp, type_="time")
    when = ts["default"] if ts else None
    if "* * 1-5" in sched:
        return f"weekdays at {when}" if when else "every weekday"
    if "{dow}" in sched:
        scope = (_bp_slot(bp, "day", "recurrence") or {}).get("default") or ""
        if scope and when:
            return f"{scope} at {when}"
        return f"at {when}" if when else "on a schedule"
    return f"daily at {when}" if when else "on a schedule"


def _slash(bp) -> str:
    """blueprint_catalog.py:617-633 ``blueprint_slash_command``."""
    parts = [f"/blueprint {bp['key']}"]
    for s in bp["slots"]:
        val = s["default"]
        if val is None or val == "":
            if s["optional"]:
                continue
            val = ""
        sval = str(val)
        if s["type"] == "text" or " " in sval:
            sval = '"' + sval.replace('"', '\\"') + '"'
        parts.append(f"{s['name']}={sval}")
    return " ".join(parts)


def _deeplink(bp) -> str:
    """blueprint_catalog.py:636-648."""
    query = {s["name"]: str(s["default"]) for s in bp["slots"] if s["default"] not in (None, "")}
    return f"hermes://blueprint/{quote(bp['key'])}" + (("?" + urlencode(query)) if query else "")


def _resolve_bp_schedule(bp, values: dict) -> str:
    """blueprint_catalog.py:693-744 ``_resolve_schedule``."""
    sched = bp["schedule"]
    if values.get("schedule"):
        return str(values["schedule"])
    repl = {}
    if "{minute}" in sched or "{hour}" in sched:
        t = values.get("time")
        if not t:
            raise _FillError("a time is required")
        m = _TIME_RE.match(str(t).strip())
        if not m:
            raise _FillError(f"invalid time {t!r} — use HH:MM (24h)")
        repl["hour"], repl["minute"] = str(int(m.group(1))), str(int(m.group(2)))
    if "{dow}" in sched:
        if "recurrence" in values:
            preset = str(values.get("recurrence", "everyday")).lower()
            if preset not in WEEKDAY_PRESETS:
                raise _FillError(f"unknown recurrence {preset!r} — one of {', '.join(WEEKDAY_PRESETS)}")
            repl["dow"] = WEEKDAY_PRESETS[preset]
        elif "day" in values:
            day = str(values.get("day", "")).lower()
            if day not in _DAY_TO_DOW:
                raise _FillError(f"unknown day {day!r}")
            repl["dow"] = _DAY_TO_DOW[day]
        else:
            repl["dow"] = "*"
    if "{interval_min}" in sched:
        iv = str(values.get("interval_min", "")).strip()
        if not iv.isdigit() or int(iv) <= 0:
            raise _FillError(f"invalid interval {iv!r} — minutes as a positive integer")
        repl["interval_min"] = iv
    for name in re.findall(r"\{(\w+)\}", sched):
        if name not in repl and name in values:
            repl[name] = str(values[name])
    try:
        return sched.format(**repl)
    except KeyError as exc:
        raise _FillError(f"schedule template missing value for {exc}") from None


def _fill(bp, values: dict) -> dict:
    """blueprint_catalog.py:747-797 ``fill_blueprint`` → create_job kwargs."""
    known = [s["name"] for s in bp["slots"]]
    unknown = sorted(set(values) - set(known))
    if unknown:
        raise _FillError(f"unknown slot{'s' if len(unknown) > 1 else ''}: {', '.join(unknown)} — valid: "
                         f"{', '.join(known)}")
    resolved = {}
    for s in bp["slots"]:
        raw = values.get(s["name"], s["default"])
        if raw in (None, ""):
            if s["optional"]:
                continue
            raise _FillError(f"missing required value: {s['name']} ({s['label']})")
        if s["type"] == "enum" and s["strict"] and s["options"] and str(raw) not in {str(o) for o in s["options"]}:
            raise _FillError(f"{s['name']}={raw!r} not allowed — one of {', '.join(map(str, s['options']))}")
        resolved[s["name"]] = raw
    schedule = _resolve_bp_schedule(bp, resolved)
    try:
        prompt = bp["prompt"].format(**resolved)
    except KeyError as exc:
        raise _FillError(f"blueprint prompt missing value for {exc}") from None
    spec = {"prompt": prompt, "schedule": schedule, "name": bp["title"],
            "deliver": resolved.get("deliver", "origin")}
    if bp.get("skills"):
        spec["skills"] = list(bp["skills"])
    return spec


def _bp_entry(ctx: Ctx, prof, bp) -> dict:
    """``blueprint_catalog_entry`` + prefill + the deliver options rewrite (cron.py:999-1025)."""
    try:
        prefill = _fill(bp, {})
    except _FillError:
        prefill = None
    options = ["origin", "local", *[t["id"] for t in _targets(ctx, prof)]]
    fields = [dict(s, options=list(options) if s["name"] == "deliver" else list(s["options"])) for s in bp["slots"]]
    return {"key": bp["key"], "title": bp["title"], "description": bp["description"], "category": bp["category"],
            "tags": list(bp["tags"]), "fields": fields, "source": "plugin" if bp.get("plugin") else "builtin",
            "plugin": bp.get("plugin") or None, "schedule": bp["schedule"], "scheduleHuman": _humanize(bp),
            "command": _slash(bp), "appUrl": _deeplink(bp), "prefill": prefill}


# ── seeds ───────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """Scenario switches and counters; reseeding stops every live run first (no held /trigger stays hanging)."""
    _cancel_all_runs()
    return {"trigger_conflict": 0, "registration_fails": 0, "counter": 0,
            "install_id": f"mock-install-{ctx.rng('install').getrandbits(64):016x}"}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per-profile jobs, ledger, output docs; run sessions are core chats this module owns (removed on reseed)."""
    for sid in [k for k, s in profile.sessions.items() if getattr(s, "_routines", False)]:
        profile.sessions.pop(sid, None)
    st = {"jobs": [], "executions": [], "docs": {}, "retired_drafts": [], "stopped_at": None,
          "scripts": list(SCRIPTS.get(profile.name, []))}
    profile.cron_jobs = st["jobs"]
    if not empty and profile.name in ("default", "bumble"):
        profile.ext[GROUP] = st          # the fixture helpers read it through ctx.state
        (_seed_default if profile.name == "default" else _seed_bumble)(ctx, profile, st, ctx.now())
    return st


class _Fx:
    """Small fixture helpers: deterministic ids per profile/job, times relative to the seed instant."""

    def __init__(self, ctx: Ctx, prof, st: dict, now: float):
        self.ctx, self.prof, self.st, self.now = ctx, prof, st, now

    def hexid(self, *keys, n=32) -> str:
        return f"{self.ctx.rng(self.prof.name, *keys).getrandbits(4 * n):0{n}x}"

    def job(self, jid, name, schedule, prompt="", *, created_days=14, **over) -> dict:
        tz = over.get("timezone")
        sched = _parse_schedule(schedule, tz, self.now)
        job = {"id": jid, "name": name, "prompt": prompt, "skills": [], "skill": None, "model": None, "provider": None,
               "base_url": None, "script": None, "no_agent": False, "monitor_script": None, "monitor_url": None,
               "monitor_state": None, "context_from": None, "schedule": sched,
               "schedule_display": sched["display"], "repeat": {"times": 1 if sched["kind"] == "once" else None,
                                                                "completed": 0},
               "enabled": True, "state": "scheduled", "paused_at": None, "paused_reason": None,
               "created_at": _iso(self.now - created_days * 86400), "next_run_at": _next_run(sched, None, tz, self.now),
               "last_run_at": None, "last_status": None, "last_error": None, "last_delivery_error": None,
               "last_delivery_unverified": None, "last_failure": None, "failure_streak": 0, "deliver": "local",
               "origin": None, "enabled_toolsets": None, "workdir": None}
        job.update(over)
        self.st["jobs"].append(job)
        return job

    def run(self, job, ago_h: float, *, status="completed", delivery=None, error=None, session=True, dur_s=45.0,
            n=0, title=None, doc=None) -> dict:
        start = self.now - ago_h * 3600
        end = start + dur_s
        row = _new_exec(self.ctx, self.prof, job, source="builtin", at=start, status=status,
                        exec_id=self.hexid("exec", job["id"], n), scheduled=_iso(start))
        row.update(finished_at=_iso(end), error=error, delivery_outcome=delivery, progress_at=_iso(end))
        if session and not job.get("no_agent"):
            s = _new_run_session(self.ctx, self.prof, job, row["id"], at=start,
                                 sid=f"local-{self.hexid('sess', job['id'], n, n=16)}")
            if status == "completed":
                _end_session(s, at=end, text=_reply_for(job), tokens=(1100 + 37 * n, 260 + 11 * n))
            elif status == "cancelled":
                _end_session(s, at=end, text="The run was stopped before it finished.", finish="interrupted")
            else:
                _end_session(s, at=end, text=f"The run could not finish: {error}", finish="error", tokens=(700, 20))
            if title:
                s.title = title
        if doc and job.get("no_agent"):
            self.st["docs"].setdefault(job["id"], []).append({"stem": _doc_stem(end), "at": float(int(end)),
                                                              "preview": doc})
        return row


def _seed_default(ctx: Ctx, prof, st: dict, now: float) -> None:
    fx = _Fx(ctx, prof, st, now)
    # 1. healthy, Inbox delivery; the core "Daily digest" chat is its legacy (pre-ledger) run
    digest = fx.job("job_digest", "Daily digest", "every day at 08:00", "Summarize what is on my calendar today.",
                    deliver="inbox", created_days=40, repeat={"times": None, "completed": 31})
    core = next((s for s in prof.sessions.values() if s.source == "cron"
                 and getattr(s, "cron_job_id", None) == "job_digest"), None)
    last = core.started_at if core is not None else now - 6 * 3600
    fx.run(digest, 54, delivery="delivered", n=2)
    fx.run(digest, 30, delivery="delivered", n=1)
    legacy = _new_exec(ctx, prof, digest, source="builtin", at=last - 2, status="completed",
                       exec_id=fx.hexid("exec", "job_digest", 0), scheduled=_iso(last))
    legacy.update(finished_at=_iso((core.last_active if core else last + 80) + 3), delivery_outcome="delivered")
    digest.update(last_run_at=_iso(last), last_status="ok")
    # 2. interval, Inbox; one ok run and one the user stopped
    sweep = fx.job("job_inbox_sweep", "Inbox sweep", "every 2h",
                   "Look through new mail and list anything that needs a reply today.", deliver="inbox",
                   created_days=9, repeat={"times": None, "completed": 88})
    fx.run(sweep, 3.6, status="cancelled", error=STOP_REASON, n=1, dur_s=20)
    fx.run(sweep, 1.6, delivery="delivered", n=0)
    sweep.update(last_run_at=_iso(now - 1.6 * 3600 + 45), last_status="ok",
                 next_run_at=_iso(now - 1.6 * 3600 + 45 + 7200))
    # 3. the last three runs failed (sticky last_failure, streak 3)
    err = "Model call failed: the provider did not answer within 120 s."
    espresso = fx.job("job_espresso", "Espresso beans price check", "0 */6 * * *",
                      "Check the price of my usual espresso beans at the three shops I use and tell me if any drops "
                      "below €14.", created_days=21, repeat={"times": None, "completed": 64})
    fx.run(espresso, 20, delivery=None, n=3)
    fx.run(espresso, 14, status="failed", error=err, session=False, n=2)
    fx.run(espresso, 8, status="failed", error=err, n=1, dur_s=125)
    fx.run(espresso, 2, status="failed", error=err, n=0, dur_s=125)
    espresso.update(last_run_at=_iso(now - 2 * 3600 + 125), last_status="error", last_error=err, failure_streak=3,
                    last_failure={"at": _iso(now - 2 * 3600 + 125), "detail": err})
    # 4. paused by the user
    review = fx.job("job_weekly_review", "Weekly review", "every friday at 5pm",
                    "Look back over this week's chats and notes and draft a short review: what got done, what "
                    "slipped, what's next.", deliver="local", created_days=60, repeat={"times": None, "completed": 7})
    missed = _new_exec(ctx, prof, review, source="builtin", at=now - 15 * 86400, status="missed",
                       exec_id=fx.hexid("exec", "job_weekly_review", 1), scheduled=_iso(now - 15 * 86400))
    missed.update(finished_at=_iso(now - 15 * 86400 + 5), error="missed ×1 (Hermes was not running at 17:00)")
    fx.run(review, 8 * 24, delivery=None, n=0)
    review.update(enabled=False, state="paused", paused_at=_iso(now - 3 * 86400), paused_reason="Paused while I'm away.",
                  last_run_at=_iso(now - 8 * 86400 + 45), last_status="ok")
    # 5. running for 95 minutes (a long research run): live execution + open run session, scheduler-owned
    research = fx.job("job_research", "Home battery research", "every sunday at 6am",
                      "Compare home battery systems available here: capacity, warranty and installed price. Write up "
                      "the best two.", deliver="bot-chat:bumble", timezone="Europe/Berlin", grace_minutes=30,
                      created_days=12, repeat={"times": None, "completed": 1})
    started = now - 95 * 60
    live = _new_exec(ctx, prof, research, source="direct", at=started, status="running",
                     exec_id=fx.hexid("exec", "job_research", 1))
    live["progress_at"] = _iso(now - 88 * 60)
    s = _new_run_session(ctx, prof, research, live["id"], at=started,
                         sid=f"local-{fx.hexid('sess', 'job_research', 1, n=16)}")
    s.add_message("assistant", "", at=started + 60, tool_calls=[{
        "id": "call_research1", "type": "function",
        "function": {"name": "web_search", "arguments": "{\"query\": \"home battery warranty comparison\"}"}}])
    s.add_message("tool", "Found 12 results.", at=started + 75, name="web_search", tool_call_id="call_research1")
    research.update(fire_claim={"at": _iso(started), "by": _process_id(ctx)[:12]})
    fx.run(research, 7 * 24, delivery="delivered", n=0, dur_s=1900)
    research.update(last_run_at=_iso(now - 7 * 86400 + 1900), last_status="ok")
    # 6. skills only, no name (derived), zero-tool allowlist, missed runs skipped
    fx.job("job_triage", "", "weekdays at 6pm", "", skills=["meeting-notes"], skill="meeting-notes",
           enabled_toolsets=[], catch_up=False, created_days=3)
    # 7. the same id lives in bumble too (the merge prefers this copy)
    fx.job("job_shared", "Household calendar sync", "every day at 06:30",
           "Copy new household events from my calendar into the shared family list.", created_days=30)
    # 8. created paused from a draft (receipt kept)
    draft_id = str(uuid.UUID(fx.hexid("draft", "job_draft")))
    fx.job("job_draft", "Quarterly tax reminder", "0 9 1 */3 *",
           "Remind me what is due for the quarterly tax return and which receipts are missing.", enabled=False,
           state="paused", paused_at=_iso(now - 2 * 86400),
           paused_reason="Created paused; awaiting operator approval.", next_run_at=None, created_days=2,
           paused_draft={"id": draft_id, "digest": fx.hexid("digest", "job_draft", n=64)})
    # 9. one-shot ahead; no name stored (derived from the prompt)
    weekend = datetime.fromtimestamp(now + 3 * 86400).replace(hour=10, minute=0, second=0, microsecond=0)
    fx.job("job_weekend", "", weekend.strftime("%Y-%m-%dT%H:%M"),
           "Check the weather for the weekend and suggest one outdoor plan for Saturday morning.", deliver="discord",
           created_days=1)


def _seed_bumble(ctx: Ctx, prof, st: dict, now: float) -> None:
    fx = _Fx(ctx, prof, st, now)
    # 1. first row (core selftest); healthy, no ledger rows (runs show the metadata row)
    fx.job("job_bins", "Bin reminder", "every tuesday at 19:00", "Remind me which bins go out tonight.",
           created_days=10, last_run_at=_iso(now - 19 * 3600), last_status="ok",
           repeat={"times": None, "completed": 3})
    # 2. script-only, delivered to Telegram, delivery failed
    recycling = fx.job("job_recycling", "Recycling night", "every monday at 18:30", "", script="bin_schedule.sh",
                       no_agent=True, deliver="telegram", created_days=50, repeat={"times": None, "completed": 7})
    fx.run(recycling, 30, delivery="delivered", n=1, dur_s=2, doc="Blue bin and glass tonight.")
    derr = "Telegram did not accept the message: chat not found (403)."
    fx.run(recycling, 6, delivery="failed", n=0, dur_s=2, doc="Brown garden bin tonight.")
    recycling.update(last_run_at=_iso(now - 6 * 3600 + 2), last_status="delivery_failed", last_delivery_error=derr)
    # 3. overdue by 20 minutes (the ticker skipped it)
    fx.job("job_plants", "Water the plants", "every 2d", "Remind me to water the balcony plants.",
           created_days=20, last_run_at=_iso(now - 2 * 86400 - 20 * 60), last_status="ok",
           next_run_at=_iso(now - 20 * 60), repeat={"times": None, "completed": 9}, _held=True)
    # 4. one-shot ahead
    renew = datetime.fromtimestamp(now + 4 * 86400).replace(hour=9, minute=0, second=0, microsecond=0)
    fx.job("job_passport", "Passport renewal reminder", renew.strftime("%Y-%m-%dT%H:%M"),
           "Remind me to book the passport renewal appointment.", created_days=6)
    # 5. one-shot finished
    visa = fx.job("job_visa", "Visa appointment reminder", (datetime.fromtimestamp(now + 86400)).strftime("%Y-%m-%dT%H:%M"),
                  "Remind me about the visa appointment at 11:00.", created_days=12)
    visa.update(schedule={"kind": "once", "run_at": _iso(now - 3 * 86400),
                          "display": f"once at {datetime.fromtimestamp(now - 3 * 86400).strftime('%Y-%m-%d %H:%M')}"},
                enabled=False, state="completed", next_run_at=None, repeat={"times": 1, "completed": 1},
                last_run_at=_iso(now - 3 * 86400 + 30), last_status="ok")
    visa["schedule_display"] = visa["schedule"]["display"]
    # 6. script-only with output docs and one failed attempt
    backup = fx.job("job_backup_check", "Backup check", "every day at 03:00", "", script="check_backup.sh",
                    no_agent=True, created_days=90, repeat={"times": None, "completed": 88})
    fx.run(backup, 77, n=3, dur_s=4, doc="Backup OK: 1,198 files, newest 3 h old.")
    fx.run(backup, 53, status="failed", error="check_backup.sh exited with status 2", n=2, dur_s=4)
    fx.run(backup, 29, n=1, dur_s=4, doc="Backup OK: 1,204 files, newest 2 h old.")
    fx.run(backup, 5, n=0, dur_s=4, doc="Backup OK: 1,206 files, newest 1 h old.")
    backup.update(last_run_at=_iso(now - 5 * 3600 + 4), last_status="ok")
    # 7. pinned model, Inbox, never run
    fx.job("job_shopping", "Weekly shopping list", "every saturday at 10am",
           "Make this week's shopping list from the meal plan and what's running low.", deliver="inbox",
           model="claude-sonnet-4-5", provider="anthropic", created_days=4)
    # 8. the bumble copy of a shared id
    fx.job("job_shared", "Household calendar sync (bumble copy)", "every day at 06:45",
           "Copy new household events into the family list.", created_days=30)
    # 9. a legacy record with no id (normalised to "unknown")
    fx.job(None, "Old boiler check", "every 30d", "Remind me to check the boiler pressure.", enabled=False,
           state="paused", paused_at=_iso(now - 120 * 86400), paused_reason="Old routine from the previous setup.",
           created_days=400)


# ── exports and admin ─────────────────────────────────────────────────────────────────────────────

def _pick_profile(ctx: Ctx, value):
    prof = ctx.profile(value) if isinstance(value, str) else value
    if prof is None:
        raise ValueError(f"unknown profile {value!r}")
    return prof


def run_now(ctx: Ctx, profile, job_id=None, *, outcome: str = "ok", file_inbox: bool = True) -> dict:
    """Export ``routines.run_now``: one instant, already-finished run (see the module docstring)."""
    prof = _pick_profile(ctx, profile)
    jobs = [j for j in _st(ctx, prof)["jobs"] if j.get("id") and not j.get("no_agent")]
    if job_id is not None:
        job = _by_id(ctx, prof, job_id)
        if job is None:
            raise LookupError(f"no routine {job_id!r} in profile {prof.name}")
    else:
        job = next((j for j in jobs if "inbox" in str(j.get("deliver") or "")), None) or (jobs[0] if jobs else None)
        if job is None:
            raise LookupError(f"profile {prof.name} has no agent routine to run")
    if _live_exec(_st(ctx, prof), job.get("id")) is not None:
        raise RuntimeError(CLAIM_LOST)
    row, session = _begin(ctx, prof, job, manual=True)
    _settle(ctx, prof, job, row, session, manual=True, file_inbox=file_inbox,
            outcome=None if outcome == "ok" else outcome)
    return {"profile": prof.name, "job_id": job.get("id"), "session_id": session.stored_id if session else None,
            "execution_id": row["id"], "status": row["status"]}


def jobs_export(ctx: Ctx, profile) -> list:
    """Export ``routines.jobs``: the public rows of one profile."""
    prof = _pick_profile(ctx, profile)
    return [_view(ctx, prof, j, listing=True) for j in _st(ctx, prof)["jobs"]]


def profile_removed(ctx: Ctx, profile) -> None:
    for ctl in [c for c in _RUNS.values() if c.prof is profile]:
        if ctl.task is not None:
            ctl.task.cancel()
        if not ctl.done.done():
            ctl.done.set_result(None)
        _RUNS.pop(ctl.row["id"], None)


def _find_any(ctx: Ctx, ref: str, kw: dict):
    profs = [_pick_profile(ctx, kw["profile"])] if kw.get("profile") else _scan_order(ctx)
    for prof in profs:
        job = _by_id(ctx, prof, ref) or next((j for j in _st(ctx, prof)["jobs"]
                                               if _display_name(j).lower() == ref.lower()), None)
        if job is not None:
            return prof, job
    raise ValueError(f"no routine {ref!r}" + (f" in profile {kw['profile']}" if kw.get("profile") else ""))


USAGE = ("routines run-fails <job> [error=] | delivery-fails <job> [error=] | run-slow <job> <seconds|off> | "
         "tick <job> | finish <job> | trigger-conflict [times=N] | scheduler-stopped on|off [profile=] | "
         "registration-fails | many <n> [profile=]   ([profile=<name>] picks the job's profile)")


async def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    """``mock-admin "routines <verb> …"`` (mock-architecture §5.2)."""
    verb = args[0] if args else ""
    g = ctx.global_state()
    if verb in ("run-fails", "delivery-fails") and len(args) == 2:
        prof, job = _find_any(ctx, args[1], kw)
        default = ("The model provider returned an error: 503 Service Unavailable (mock)." if verb == "run-fails"
                   else "The chat app did not accept the message (mock).")
        job["_fail_next" if verb == "run-fails" else "_delivery_fail_next"] = kw.get("error") or default
        return {"armed": verb, "job": job.get("id"), "profile": prof.name}
    if verb == "run-slow" and len(args) == 3:
        prof, job = _find_any(ctx, args[1], kw)
        if args[2] in ("off", "0", "none"):
            job.pop("_slow", None)
            return {"job": job.get("id"), "profile": prof.name, "run_seconds": None}
        job["_slow"] = max(0.05, float(args[2]))
        return {"job": job.get("id"), "profile": prof.name, "run_seconds": job["_slow"]}
    if verb == "tick" and len(args) == 2:
        prof, job = _find_any(ctx, args[1], kw)
        if not job.get("enabled", True) or _state(job) != "scheduled":
            raise ValueError(f"{job.get('id')} is {_state(job)}: the scheduler only fires scheduled routines "
                             "(Run now works on paused ones)")
        if _live_exec(_st(ctx, prof), job.get("id")) is not None:
            raise ValueError(f"{job.get('id')} is already running")
        ctl = _start(ctx, prof, job, manual=False)
        return {"ticked": job.get("id"), "profile": prof.name, "execution_id": ctl.row["id"],
                "session_id": ctl.session.stored_id if ctl.session else None}
    if verb == "finish" and len(args) == 2:
        prof, job = _find_any(ctx, args[1], kw)
        live = _live_exec(_st(ctx, prof), job.get("id"))
        if live is None:
            raise ValueError(f"{job.get('id')} has no live run")
        ctl = _RUNS.get(live["id"])
        if ctl is not None:
            ctl.event.set()
            await asyncio.wait_for(asyncio.shield(ctl.done), 5)
        else:
            _settle(ctx, prof, job, live, _session_for_exec(prof, live["id"]), manual=live.get("source") == "direct")
        return {"finished": job.get("id"), "profile": prof.name, "execution_id": live["id"], "status": live["status"]}
    if verb == "trigger-conflict" and len(args) == 1:
        g["trigger_conflict"] += max(1, int(kw.get("times", "1")))
        return {"trigger_conflict": g["trigger_conflict"]}
    if verb == "registration-fails" and len(args) == 1:
        g["registration_fails"] += 1
        return {"registration_fails": g["registration_fails"]}
    if verb == "scheduler-stopped" and len(args) == 2 and args[1] in ("on", "off"):
        profs = [_pick_profile(ctx, kw["profile"])] if kw.get("profile") else list(ctx.profiles().values())
        now = ctx.now()
        for prof in profs:
            st = _st(ctx, prof)
            if args[1] == "on":
                stop = st["stopped_at"] = now - STALE_AFTER_S
                for job in st["jobs"]:
                    sched = job.get("schedule") or {}
                    if (not job.get("enabled", True) or _state(job) != "scheduled"
                            or sched.get("kind") not in ("cron", "interval")):
                        continue
                    slot = _ts(_next_run(sched, stop, job.get("timezone"), stop))
                    cur = _ts(job.get("next_run_at"))
                    if slot is not None and slot < now and (cur is None or slot < cur):
                        job["next_run_at"] = _iso(slot, _zone(job.get("timezone")))
            else:
                st["stopped_at"] = None
                _refresh(ctx, prof)
            if prof.name == "default":
                _changed(ctx, prof)
        return {"scheduler_stopped": args[1] == "on", "profiles": [p.name for p in profs]}
    if verb == "many" and len(args) == 2:
        prof = _pick_profile(ctx, kw.get("profile", "default"))
        n = max(0, min(2000, int(args[1])))
        fx = _Fx(ctx, prof, _st(ctx, prof), ctx.now())
        rng = ctx.rng(prof.name, "many")
        what = ["Check", "Plan", "Remind me about", "Summarise", "Look up", "Review"]
        things = ["the gutters", "the dentist", "groceries", "car tyres", "the router", "the garden shed",
                  "the passport", "the tax return", "the boiler", "school forms"]
        scheds = ["every day at 07:00", "every 6h", "weekdays at 9am", "every sunday at 18:00", "0 12 * * *",
                  "every 45m"]
        for i in range(n):
            fx.job(f"job_many_{i:05d}", f"{rng.choice(what)} {rng.choice(things)} #{i}", scheds[i % len(scheds)],
                   f"{rng.choice(what)} {rng.choice(things)}.", created_days=1 + i % 30)
        _changed(ctx, prof)
        return {"profile": prof.name, "total": len(_st(ctx, prof)["jobs"])}
    raise ValueError(USAGE)


# ── declarations ──────────────────────────────────────────────────────────────────────────────────

def _as_400(ctx: Ctx, exc: Exception):
    if isinstance(exc, _Conflict):
        return ctx.http_error(409, str(exc))
    if isinstance(exc, _Registration):
        return ctx.http_error(424, exc.to_dict())
    return ctx.http_error(400, str(exc))


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("run_now", run_now)
    reg.export("jobs", jobs_export)
    reg.on_profile_removed(profile_removed)

    @reg.rest("GET", "/api/cron/jobs", override=True)
    def list_jobs(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:799-801 → ``_list_cron_jobs_sync`` :157-160 → HA/cron/jobs.py:1960-1975
        (incl. disabled; latest_execution/live_execution from HA/cron/executions.py:728-769), annotated by
        HA/hermes_cli/web_server_cron.py:198-210. The seam already refused a missing/foreign ?profile= and "all"."""
        prof = req.profile
        _refresh(ctx, prof)
        return [_view(ctx, prof, j, listing=True) for j in _st(ctx, prof)["jobs"]]

    @reg.rest("GET", "/api/cron/jobs/{job_id}")
    def get_job(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:804-806 → ``_get_cron_job_sync`` :200-201 (owner scan :122-148,
        ``get_job`` by exact id: HA/cron/jobs.py:1924-1927). No executions on this route."""
        prof, job = _owned_job(ctx, req, resolve=False)
        _refresh(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rest("GET", "/api/cron/jobs/{job_id}/runs")
    def job_runs(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:809-811 → ``_list_cron_job_runs_sync`` :527-585 (session rows,
        cron_output docs, ledger attempts, reconciled :588-706). Never 404s: no owner → the request's own home."""
        limit = max(1, min(req.query_int("limit", 20), 100))
        ref = req.params["job_id"]
        owner = _owner(ctx, req, ref)
        job = _by_id(ctx, owner, ref) if owner else None
        canonical = job["id"] if job else ref
        return {"runs": _runs(ctx, owner or req.profile, canonical, job, limit), "limit": limit}

    @reg.rest("POST", "/api/cron/jobs")
    def create(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:814-816 → HA/hermes_cli/web_server_cron.py:299-357 → HA/cron/jobs.py:
        1784-1921 (body: HA/hermes_cli/web_models.py:392-419). 400 {"detail": str}; 424 registration envelope."""
        body, fields = _create_body(ctx, req)
        prof = req.profile
        try:
            job = _dashboard_create(ctx, prof, body, fields)
        except _Registration as exc:
            _changed(ctx, prof)
            raise _as_400(ctx, exc) from None
        except ValueError as exc:
            raise _as_400(ctx, exc) from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    def _draft_id(ctx: Ctx, req: Req) -> str:
        try:
            return str(uuid.UUID(req.params["draft_id"]))
        except ValueError:
            raise ctx.http_422(("path", "draft_id"), "Input should be a valid UUID", "uuid_parsing") from None

    def _paused_target(ctx: Ctx, req: Req) -> dict:
        """HA/hermes_cli/web_routers/cron.py:819-828 ``_paused_route``."""
        if not (req.query("profile") or "").strip():
            raise ctx.http_error(400, "Paused creation requires a profile.")
        return {"install_id": ctx.global_state()["install_id"], "profile": req.profile.name}

    @reg.rest("GET", "/api/cron/jobs/paused/{draft_id}")
    def paused_target(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:831-834 (draft id: FastAPI UUID → 422)."""
        _draft_id(ctx, req)
        return _paused_target(ctx, req)

    @reg.rest("POST", "/api/cron/jobs/paused/{draft_id}")
    def paused_create(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:837-849 → HA/cron/job_definition.py:56-83 (replay by draft id)."""
        draft = _draft_id(ctx, req)
        body, fields = _create_body(ctx, req)
        if not (req.query("profile") or "").strip() or body.get("paused") is not True:
            raise ctx.http_error(400, "Paused creation requires a profile and paused=true.")
        exp_p, exp_i = req.query("expected_profile"), req.query("expected_install")
        if exp_p is not None or exp_i is not None:
            if _paused_target(ctx, req) != {"profile": exp_p, "install_id": exp_i}:
                raise ctx.http_error(409, "The target machine or profile has changed.")
        prof = req.profile
        try:
            job = _dashboard_create(ctx, prof, body, fields, draft_id=draft)
        except (ValueError, _Registration) as exc:
            raise _as_400(ctx, exc) from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rest("GET", "/api/cron/delivery-targets")
    def delivery_targets(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:852-875 (implicit ``local`` first) + HA/cron/scheduler_delivery.py:585-619."""
        return {"targets": [{"id": "local", "name": "Local (save only)", "home_target_set": True,
                             "home_env_var": None}, *_targets(ctx, req.profile)]}

    @reg.rest("PUT", "/api/cron/jobs/{job_id}")
    def update(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:878-880 → ``_update_cron_job_sync`` :709-729 (allowed keys :59-64,
        normalisation :83-119) → HA/cron/jobs.py:2093-2145. Body ``CronJobUpdate`` (web_models.py:421-422)."""
        body = req.require_json(dict)
        if "updates" not in body:
            raise ctx.http_422(("body", "updates"), "Field required", "missing")
        if not isinstance(body["updates"], dict):
            raise ctx.http_422(("body", "updates"), "Input should be a valid dictionary", "dict_type")
        prof, job = _owned_job(ctx, req, resolve=False)
        try:
            _apply_update(ctx, prof, job, body["updates"])
        except ValueError as exc:
            raise _as_400(ctx, exc) from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rest("POST", "/api/cron/jobs/{job_id}/pause")
    def pause(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:883-885 → :732-737 (ValueError → 409) → HA/cron/jobs.py:2148-2172."""
        prof, job = _owned_job(ctx, req, resolve=True)
        try:
            _pause(ctx, job)
        except _Conflict as exc:
            raise ctx.http_error(409, str(exc)) from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rest("POST", "/api/cron/jobs/{job_id}/resume")
    def resume(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:888-890 → :740-741 (no handler for ValueError: a 500) →
        HA/cron/jobs.py:2175-2216."""
        prof, job = _owned_job(ctx, req, resolve=True)
        try:
            _resume(ctx, job)
        except ValueError:
            raise ctx.http_error(500, "Internal Server Error") from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rest("POST", "/api/cron/jobs/{job_id}/trigger")
    async def trigger(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:893-897 → ``_trigger_cron_job_sync`` :744-770: force when paused or
        disabled (resumes it, K3), a durable claim (HA/cron/jobs.py:2729-2796), the run, THEN the response (K2).
        A lost claim → 409; a one-shot that retired itself → the record with enabled false, state completed."""
        prof, job = _owned_job(ctx, req, resolve=True)
        g = ctx.global_state()
        if g["trigger_conflict"] > 0:
            g["trigger_conflict"] -= 1
            raise ctx.http_error(409, CLAIM_LOST)
        if _live_exec(_st(ctx, prof), job.get("id")) is not None:
            raise ctx.http_error(409, CLAIM_LOST)
        before = _view(ctx, prof, job)
        force = not job.get("enabled", True) or job.get("state") == "paused"
        ctl = _start(ctx, prof, job, manual=True, force=force)
        await asyncio.shield(ctl.done)
        if any(j is job for j in _st(ctx, prof)["jobs"]):
            return _view(ctx, prof, job)
        return {**before, "enabled": False, "state": "completed"}

    @reg.rest("POST", "/api/cron/jobs/{job_id}/cancel")
    def cancel(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:900-902 → :773-779 → HA/cron/cancellation.py:224-242 (returns at once)."""
        prof, job = _owned_job(ctx, req, resolve=True)
        live = _live_exec(_st(ctx, prof), job.get("id"))
        if live is None:
            return {"success": True, "cancelled": False, "execution_id": None,
                    "detail": "No run of this job is in flight — nothing to cancel.", "job_id": job.get("id")}
        status = live["status"]
        _cancel_live(ctx, prof, job, live, STOP_REASON)
        return {"success": True, "cancelled": True, "execution_id": live["id"], "status": status, "pid": live["pid"],
                "detail": "Cancel requested; the run stops at its next cancel check.", "job_id": job.get("id")}

    @reg.rest("DELETE", "/api/cron/jobs/{job_id}")
    def delete(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:905-907 → :782-790 → HA/cron/jobs.py:2302-2333."""
        prof, job = _owned_job(ctx, req, resolve=True)
        _remove(ctx, prof, job)
        _changed(ctx, prof)
        return {"ok": True}

    @reg.rest("GET", "/api/cron/blueprints")
    def blueprints(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:1028-1037 → ``_blueprint_catalog_sync`` :999-1025 (entries:
        HA/cron/blueprint_catalog.py:674-686; prefill :800-808; deliver options rewritten)."""
        prof = req.profile
        return {"blueprints": [_bp_entry(ctx, prof, bp) for bp in _catalog(prof)]}

    @reg.rest("POST", "/api/cron/blueprints/instantiate")
    def instantiate(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:1047-1078: ``profile: str = "default"`` (K5: no ?profile= writes to
        default, whatever the ticket); 404 unknown blueprint; ``BlueprintFillError`` → 422 {"detail": str}
        (HA/cron/blueprint_catalog.py:747-797); other errors → 400."""
        body = req.require_json(dict)
        if not isinstance(body.get("blueprint"), str):
            raise ctx.http_422(("body", "blueprint"), "Field required", "missing")
        values = body.get("values", {})
        if not isinstance(values, dict):
            raise ctx.http_422(("body", "values"), "Input should be a valid dictionary", "dict_type")
        prof = req.profile if (req.query("profile") or "").strip() else ctx.host
        bp = next((b for b in _catalog(prof) if b["key"] == body["blueprint"]), None)
        if bp is None:
            raise ctx.http_error(404, f"Unknown blueprint: {body['blueprint']}")
        try:
            spec = _fill(bp, values)
        except _FillError as exc:
            raise ctx.http_error(422, str(exc)) from None
        try:
            _check_security(ctx, spec)
            job = _create_job(ctx, prof, **spec)
        except ValueError as exc:
            raise ctx.http_error(400, str(exc)) from None
        _changed(ctx, prof)
        return _view(ctx, prof, job)

    @reg.rpc("cron.manage")
    def cron_manage(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:1345-1370 (legacy; contract HA/tui_gateway/contracts/tools_commands.py:
        463-553); rows ``_format_job`` (HA/cron/job_args.py:513-562); replies as HA/tools/cronjob_tools.py:784-830
        (tool failures are a result with success false, not an RPC error)."""
        p, prof = call.params, call.profile
        action, ref = p.get("action", "list"), p.get("name") or ""
        st = _st(ctx, prof)
        if action == "list":
            include = str(p.get("include_disabled", False)).strip().lower() in ("1", "true", "yes", "on")
            rows = [_format_job(j) for j in st["jobs"] if include or j.get("enabled", True)]
            res = {"success": True, "count": len(rows), "jobs": rows}
            if rows:
                res["gateway_running"] = True
            if isinstance(p.get("profile"), str) and p["profile"].strip():
                res["scoped"] = p["profile"].strip()
            return res
        if action == "add":
            if not str(p.get("schedule") or "").strip():
                return {"success": False, "error": "schedule is required for create"}
            repeat = int(p["repeat"]) if str(p.get("repeat", "")).strip().isdigit() else None
            cont = p.get("continuity")
            cont = None if cont is None else str(cont).strip().lower() in ("1", "true", "yes", "on")
            try:
                if _scan_prompt(p.get("prompt")) or _bot_chat_error(ctx, p.get("deliver")):
                    raise ValueError(_scan_prompt(p.get("prompt")) or _bot_chat_error(ctx, p.get("deliver")))
                job = _create_job(ctx, prof, prompt=p.get("prompt") or "", schedule=p.get("schedule") or "",
                                  name=ref or None, repeat=repeat, deliver=_opt_text(p.get("deliver")),
                                  context_from=["self"] if cont else None)
            except ValueError as exc:
                return {"success": False, "error": str(exc)}
            _changed(ctx, prof)
            return {"success": True, "job_id": job["id"], "name": job["name"], "skill": job.get("skill"),
                    "skills": job.get("skills", []), "schedule": job["schedule_display"],
                    "repeat": _repeat_display(job), "deliver": job.get("deliver", "local"),
                    "next_run_at": job["next_run_at"], "job": _format_job(job),
                    "message": f"Cron job '{job['name']}' created.", "gateway_running": True}
        if action in ("remove", "pause", "resume"):
            if not ref:
                return {"success": False, "error": f"job_id is required for action '{action}'"}
            jobs = st["jobs"]
            job = next((j for j in jobs if j.get("id") == ref), None)
            if job is None:
                named = [j for j in jobs if j.get("id") and _display_name(j).lower() == ref.lower()]
                job = named[0] if len(named) == 1 else None
            if job is None:
                return {"success": False, "error": f"Job with ID or name '{ref}' not found. Use "
                                                   "cronjob(action='list') to inspect jobs."}
            try:
                if action == "remove":
                    _remove(ctx, prof, job)
                    _changed(ctx, prof)
                    return {"success": True, "message": f"Cron job '{_display_name(job)}' removed.",
                            "removed_job": {"id": job["id"], "name": _display_name(job),
                                            "schedule": job.get("schedule_display")}}
                (_pause if action == "pause" else _resume)(ctx, job)
            except ValueError as exc:
                return {"success": False, "error": str(exc)}
            _changed(ctx, prof)
            return {"success": True, "job": _format_job(job)}
        raise ctx.rpc_error(4016, f"unknown cron action: {action}")
