#!/usr/bin/env python3
"""Mock Hermes Agent 1.0.7 gateway for offline testing of Capiz (PARITY §4.0).

Python 3.12 standard library only. Nothing here talks to a real Hermes install.

What it serves
  * A private control socket ``<home>/gateway.sock`` (AF_UNIX, mode 0600, home mode 0700):
    one JSON line in, one JSON line out per connection. Verbs: ``identify``, ``status``,
    ``session-ticket`` (single-use 30 s tickets, purpose/scope/profile checked, every mint and
    redemption logged) and the mock-only ``mock-admin`` (drain / ready / restart / kick / ...).
  * A loopback HTTP + WebSocket listener on 127.0.0.1:<port> (default ephemeral):
      - REST subset of the gateway listener, guarded like ``native_http.py``: no ``Origin``,
        exactly one ``X-Hermes-Gateway-Ticket`` (``native-http``) on every non-public route,
        ``profile`` selectors must name the ticket's home (``403 profile_scope_mismatch``),
        ``/api/cron/jobs`` and ``/api/profiles/sessions/sidebar`` need their selector.
      - ``/api/ws`` canonical JSON-RPC 2.0 (``hermes-gateway-v1``) with an ``interactive`` ticket
        carried as the ``hermes-gateway-ticket.<t>`` subprotocol; the server echoes only
        ``hermes-gateway-v1``. RFC 6455 handshake and framing are implemented here.
  * Scripted turns picked by prompt text: default markdown, "tool", "approve", "clarify",
    "secret", "slow", "error", "lines", "story" (plus "clarify-refuse" / "approve-refuse": the first answer to that
    prompt is refused with ``4001 not_found``, for testing the client's error path).
  * Steers as on Hermes 1.0.7's session-authority path, in every scenario: no event; read only at a
    tool boundary (a display_kind "steer" user row inside the out-of-band marker); a leftover steer
    runs as a follow-up (plain user row) in the same admission and generation after a normal finish;
    a Stop drops it; at the follow-up cap it is requeued as a carry-over turn. Modifiers "race",
    "steer-reject", "steer-receipt" and the admin "stop-race" / "finalize-window" /
    "post-settle-window" actions script the edge cases (see README "Steer").
  * Profile routing like ``gateway/session_controls.py``: the host-scoped socket's own authority
    is the ticket's profile (``default``); a sibling (``bumble``) is reached only when
    ``params.profile`` names it, and ``profile`` is stripped for the ``_PROFILE_IMPLICIT`` verbs
    before the closed key-set check (``--lenient-profiles`` restores the old forgiving routing).

  * Stage 2 page groups as modules (``stage2/<group>.py``, loaded by ``stage2/__init__.py``; see README
    "Stage 2 modules"): seven small hooks here (H1-H7) hand REST routes, RPC verbs, plugin sockets, admin
    verbs and runtime profiles to the registry. ``--stage2 all|none|a,b`` picks modules, ``--tag LABEL``
    gives a builder its own home and log under data/mock/s2/<LABEL>/.

Entry: python3 tools/mock-gateway/mock_gateway.py [--home DIR | --tag LABEL] [--port 0] [--stage2 all|none|a,b]
Admin: python3 tools/mock-gateway/mock_gateway.py --admin drain|ready|restart|kick|expire-tickets|stats
       --admin "stop-race finish|followup|late|off"   --admin "finalize-window <seconds>"
       --admin "post-settle-window <seconds>"  (a late steer, carried into the next turn)

Contracts follow analysis/gateway-api.md (Appendix A JSON-RPC, Appendix B REST) and the 1.0.7
sources it was generated from. Part of Capiz (an unofficial community client for Hermes
Agent); see LICENSES.md.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import contextlib
import hashlib
import json
import os
import re
import secrets
import signal
import socket
import stat
import struct
import sys
import time
from collections import deque
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

# Stage 2 (H1): no __pycache__ anywhere; stage2/ is importable even under ``python3 -I`` (no script dir on
# sys.path). A broken stage2 package never takes the core mock down (_NoStage2 below).
sys.dont_write_bytecode = True
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import stage2
    STAGE2_IMPORT_ERROR = ""
except Exception as _exc:  # noqa: BLE001
    stage2 = None
    STAGE2_IMPORT_ERROR = f"{type(_exc).__name__}: {_exc}"

PROJECT_ROOT = Path(__file__).resolve().parents[2]          # the repository
DEFAULT_HOME = PROJECT_ROOT / "data" / "mock" / "home"
DEFAULT_LOG = PROJECT_ROOT / "data" / "mock" / "mock.log"


def tag_root(project_root: Path, environ) -> tuple[Path, str | None]:
    """``--tag``'s parent folder: ``data/mock/s2``, or ``HERMES_MOCK_TAG_ROOT`` (Stage 3: ``data/mock/s3``), a
    folder strictly inside the project's ``data/mock`` given relative to the project root. Anything else is an
    error (the caller refuses ``--tag`` with it), never a folder outside the project."""
    base = (project_root / "data" / "mock").resolve()
    raw = str(environ.get("HERMES_MOCK_TAG_ROOT") or "").strip()
    if not raw:
        return base / "s2", None
    cand = (project_root / raw).resolve()
    if Path(raw).is_absolute() or cand == base or base not in cand.parents:
        return base / "s2", f"HERMES_MOCK_TAG_ROOT must be a folder inside data/mock, relative to {project_root}"
    return cand, None


# --tag LABEL → TAG_ROOT/LABEL/{home,mock.log}; HERMES_MOCK_TAG_ROOT=data/mock/s3 moves it (Stage 3, M1).
TAG_ROOT, TAG_ROOT_ERROR = tag_root(PROJECT_ROOT, os.environ)

CODE_VERSION = "1.0.7-mock"
BASE_VERSION = "1.0.7"
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
GATEWAY_PROTOCOL = "hermes-gateway-v1"
TICKET_PREFIX = "hermes-gateway-ticket."
TICKET_HEADER = "x-hermes-gateway-ticket"
MAX_WS_MESSAGE = 16 * 1024 * 1024
MAX_HTTP_BODY = 32 * 1024 * 1024
SUN_PATH_MAX = 103  # macOS sockaddr_un.sun_path is 104 bytes including the NUL

PURPOSE_CAPABILITIES = {
    "interactive": ["session:create", "session:read", "session:submit", "session:control",
                    "session:approve", "session:respond"],
    "native-http": ["http:owner"],
    "native-profile-create": ["profiles:create"],
    "native-profile-registry": ["profiles:registry"],
    "exposure": ["transport:delegate"],
    "worker-adoption": ["worker:adopt"],
}

RUNTIME_CAPABILITIES = [
    "durable-admission-v1", "event-replay-v1", "local-cli-create-v1", "acp-editor-policy-v1",
    "acp-session-mcp-v1", "clarify-batch-v1", "plugin-rpc-v1", "session-client-v1",
    "session-transcript-v1", "session-list-picker-v1", "session-list-cursor-v1",
    "client-identity-v1", "client-activity-v1", "slash-exec-attachments-v1",
]
IDENTIFY_CAPABILITIES = ["session-authority-v1", "durable-admission-v1", "event-replay-v1"]
SERVER_REQUEST_METHODS = ["approval", "clarify", "sudo", "secret", "plugin.request"]

PUBLIC_PATHS = {"/api/health", "/api/status", "/api/config/defaults", "/api/config/schema",
                "/api/model/info", "/api/dashboard/themes", "/api/dashboard/plugins", "/health"}


def now() -> float:
    return time.time()


def hexid(n: int = 6) -> str:
    return secrets.token_hex(n)


def ticket_ref(ticket: str) -> str:
    """Log-safe reference to a ticket (never log the ticket itself)."""
    return hashlib.sha256(ticket.encode()).hexdigest()[:10] if ticket else "-"


def stored_session_id(at: float | None = None) -> str:
    return time.strftime("%Y%m%d_%H%M%S", time.localtime(at or now())) + "_" + hexid(3)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Logging
# ─────────────────────────────────────────────────────────────────────────────────────────────

class MockLog:
    """Append-only line log: ``<iso time> <KIND> <message> k=v …``. Never receives secrets."""

    def __init__(self, path: Path, echo: bool):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.echo = echo
        self.fh = open(path, "a", encoding="utf-8", buffering=1)

    def write(self, kind: str, message: str, **fields) -> None:
        stamp = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime()) + f".{int((time.time() % 1) * 1000):03d}"
        extra = " ".join(f"{k}={v}" for k, v in fields.items() if v is not None and v != "")
        line = f"{stamp} {kind:<6} {message}{(' ' + extra) if extra else ''}"
        with contextlib.suppress(Exception):
            self.fh.write(line + "\n")
        if self.echo:
            print(line, flush=True)

    def close(self) -> None:
        with contextlib.suppress(Exception):
            self.fh.close()


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Tickets (mirrors gateway/runtime_bootstrap.py::TicketStore)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class TicketStore:
    TTL_SECONDS = 30
    MAX_ENTRIES = 1024

    def __init__(self, instance_id: str, profile_ids: set[str], log: MockLog):
        self.instance_id = instance_id
        self.profile_ids = set(profile_ids)
        self.log = log
        self._entries: dict[str, tuple[float, dict]] = {}
        self._redeemed: dict[str, tuple[float, str]] = {}   # key -> (when, purpose), to name reuse in logs
        self.stats = {"minted": 0, "redeemed": 0, "rejected": 0}

    def mint(self, *, profile_id: str, purpose: str, scope: str = "profile", subject: str = "local") -> str:
        if (profile_id not in self.profile_ids or purpose not in PURPOSE_CAPABILITIES or not subject
                or scope not in ("profile", "host") or (scope == "host" and purpose != "interactive")):
            raise PermissionError("bootstrap binding rejected")
        t = time.monotonic()
        self._entries = {k: v for k, v in self._entries.items() if v[0] > t}
        if len(self._entries) >= self.MAX_ENTRIES:
            raise PermissionError("bootstrap capacity exhausted")
        ticket = secrets.token_urlsafe(32)
        key = hashlib.sha256(ticket.encode()).hexdigest()
        self._entries[key] = (t + self.TTL_SECONDS, {
            "instance_id": self.instance_id, "profile_id": profile_id, "subject": subject,
            "purpose": purpose, "capabilities": PURPOSE_CAPABILITIES[purpose], "scope": scope})
        self.stats["minted"] += 1
        return ticket

    def redeem(self, ticket: str, *, purpose: str, where: str) -> dict:
        """Single use; a wrong purpose does NOT consume the ticket (as in Hermes)."""
        ref = ticket_ref(ticket) if isinstance(ticket, str) else "-"
        try:
            if not isinstance(ticket, str) or not ticket or len(ticket) > 256:
                raise PermissionError("invalid bootstrap ticket", "malformed")
            key = hashlib.sha256(ticket.encode()).hexdigest()
            entry = self._entries.get(key)
            if entry is None:
                if key in self._redeemed:
                    raise PermissionError("invalid bootstrap ticket", f"reused (first redeemed as {self._redeemed[key][1]})")
                raise PermissionError("invalid bootstrap ticket", "unknown")
            expires, grant = entry
            if expires <= time.monotonic():
                del self._entries[key]
                raise PermissionError("expired bootstrap ticket", "expired")
            if grant["profile_id"] not in self.profile_ids or grant["purpose"] != purpose:
                raise PermissionError("bootstrap binding rejected", f"wrong purpose (minted {grant['purpose']}, needed {purpose})")
            del self._entries[key]
            self._redeemed[key] = (time.monotonic(), purpose)
            if len(self._redeemed) > 4096:
                for old in list(self._redeemed)[:1024]:
                    self._redeemed.pop(old, None)
            self.stats["redeemed"] += 1
            self.log.write("TICKET", "redeemed", where=where, purpose=purpose, ref=ref,
                           profile=grant["profile_id"], scope=grant["scope"])
            return dict(grant)
        except PermissionError as exc:
            self.stats["rejected"] += 1
            detail = exc.args[1] if len(exc.args) > 1 else exc.args[0]
            self.log.write("TICKET", "rejected", where=where, purpose=purpose, ref=ref, reason=repr(detail))
            raise PermissionError(exc.args[0]) from None

    def revoke(self) -> int:
        n = len(self._entries)
        self._entries.clear()
        return n

    def outstanding(self) -> int:
        t = time.monotonic()
        return sum(1 for e, _ in self._entries.values() if e > t)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Domain model
# ─────────────────────────────────────────────────────────────────────────────────────────────

class TurnStopped(Exception):
    """Capiz mock: a scripted Stop that ends the running turn (like a cancelled task)."""


class Refusal(Exception):
    """A JSON-RPC error answer."""

    def __init__(self, code: int, message: str, data: dict | None = None, *, legacy: bool = False):
        super().__init__(message)
        self.code = code
        self.message = message
        # Stage 2 (H6): ``legacy=True`` is the legacy handlers' shape (server.py ``_err``): no ``data``.
        self.data = data if data is not None else (None if legacy else {"reason": message})


def refusal(reason: str, **data) -> Refusal:
    return Refusal(4001, reason, {"reason": reason, **data})


class Profile:
    def __init__(self, name: str, home: Path, model: str, provider: str, description: str):
        self.name = name
        self.home = home
        self.model = model
        self.provider = provider
        self.description = description
        self.sessions: dict[str, "Session"] = {}
        self.cron_jobs: list[dict] = []
        self.skills: list[dict] = []
        self.prompt_history: list[str] = []
        self.config: dict = {"reasoning": "medium", "fast": "normal", "show_reasoning": "on",
                             "yolo": False, "approvals.mode": "manual"}
        self.ext: dict = {}        # Stage 2 (H2): per-group module state, so it follows a renamed profile

    @property
    def profile_id(self) -> str:
        return str(self.home)

    @property
    def is_default(self) -> bool:
        return self.name == "default"


class Session:
    def __init__(self, profile: Profile, *, title: str = "", source: str = "desktop", model: str | None = None,
                 provider: str | None = None, started_at: float | None = None, persisted: bool = True):
        self.profile = profile
        self.stored_id = stored_session_id(started_at)
        self.live_id = "live_" + hexid(6)
        self.title = title
        self.source = source
        self.model = model or profile.model
        self.provider = provider or profile.provider
        self.started_at = started_at or now()
        self.last_active = self.started_at
        self.messages: list[dict] = []
        self.next_row_id = 1
        self.archived = False
        self.pinned = False
        self.hidden = False
        self.unread = False
        self.persisted = persisted
        self.live = False                    # attached in this process (session.list scope live)
        self.revision = 1
        self.execution_generation = 0
        self.running = False
        self.turn_task: asyncio.Task | None = None
        self.current_admission: dict | None = None
        self.seq = 0
        self.events: deque = deque(maxlen=2000)
        self.prompts: dict[str, dict] = {}            # prompt_id -> pending approval/clarify payload
        self.prompt_waiters: dict[str, asyncio.Future] = {}
        self.refuse_once: set[str] = set()            # prompt ids whose next answer is refused (scripted)
        self.open_requests: dict[str, dict] = {}      # srq id -> {id, method, params}
        self.admissions: dict[str, dict] = {}         # admission_id -> receipt
        self.submissions: dict[str, str] = {}         # submission_id -> admission_id
        self.queue: list[dict] = []                   # queued admissions {receipt, text}
        self.queue_held = False
        self.steers: list[str] = []
        # file.attach / image.attach*: queued for the next turn (paths are reported, never written by the mock).
        self.attached_images: list[str] = []
        self.attached_files: list[str] = []
        # Steers that reached the agent after its turn-end settle (post-settle window): buffered on the
        # cached agent, which the next turn adopts without dropping them (session_authority.adopt_agent).
        self.carried_steers: list[str] = []
        self.redirect: str | None = None
        # Capiz mock: per-turn steer/stop state (reset by start_turn). turn_phase is
        # "streaming" | "finalizing" | "followup_start"; stop_requested is a Stop the turn has seen
        # but not acted on (finalizer window); finish_now / stop_after_settle / stop_stale arm the
        # scripted Stop-vs-finish races (mock-admin "stop-race ...").
        self.turn_phase = "idle"
        self.stop_requested = False
        self.finish_now = False
        self.stop_after_settle = False
        self.admission_results: dict[str, dict] = {}  # admission_id -> {final_response, pending_steer}
        self.mutations: dict[str, dict] = {}          # request_id -> committed result
        self.subscribers: dict["WsConn", str] = {}    # conn -> subscription_id
        self.reasoning_effort = "medium"
        self.service_tier = "normal"
        self.cwd = str(Path.home())
        self.compression_count = 0
        self.usage = {"input": 0, "output": 0, "reasoning": 0, "calls": 0, "cache_read": 0, "cache_write": 0}
        self.cron_job_id: str | None = None

    # transcript rows ------------------------------------------------------------------------
    def add_message(self, role: str, text: str = "", *, at: float | None = None, **extra) -> dict:
        row = {"role": role, "text": text, "content": text, "timestamp": at or now(), "row_id": self.next_row_id}
        row.update({k: v for k, v in extra.items() if v is not None})
        self.next_row_id += 1
        self.messages.append(row)
        self.last_active = row["timestamp"]
        return row

    @property
    def message_count(self) -> int:
        return len(self.messages)

    def preview(self) -> str:
        for m in self.messages:
            if m["role"] == "user" and m.get("text"):
                return m["text"][:120]
        return ""

    def last_reply(self) -> str:
        for m in reversed(self.messages):
            if m["role"] == "assistant" and m.get("text") and m.get("display_kind") != "compaction":
                return m["text"][:120]
        return ""

    def tool_call_count(self) -> int:
        return sum(1 for m in self.messages if m["role"] == "tool")

    def execution_state(self) -> str:
        if not self.running:
            return "idle"
        return "waiting" if self.prompts or self.open_requests else "running"

    def live_status(self) -> str:
        if not self.running:
            return "idle"
        return "waiting" if self.prompts or self.open_requests else "working"


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Seed data
# ─────────────────────────────────────────────────────────────────────────────────────────────

ANTHROPIC_MODELS = ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"]
OPENROUTER_MODELS = ["openai/gpt-5", "google/gemini-2.5-pro", "meta-llama/llama-4-maverick"]


def seed_profiles(home: Path) -> dict[str, Profile]:
    t = now()
    default = Profile("default", home, "claude-sonnet-4-5", "anthropic", "General assistant (mock)")
    bumble = Profile("bumble", home / "profiles" / "bumble", "claude-haiku-4-5", "anthropic",
                     "Household helper (mock)")

    def sess(profile, title, source, ago_h, turns, **kw):
        s = Session(profile, title=title, source=source, started_at=t - ago_h * 3600 - 600)
        at = s.started_at
        for role, text, extra in turns:
            at += 40
            s.add_message(role, text, at=at, **extra)
        for k, v in kw.items():
            setattr(s, k, v)
        profile.sessions[s.stored_id] = s
        return s

    U, A = "user", "assistant"
    sess(default, "Trip planning", "desktop", 2, [
        (U, "Help me plan four days in Lisbon in May.", {}),
        (A, "## Lisbon in four days\n\n1. **Day 1** – Alfama and the castle\n2. **Day 2** – Belém\n"
            "3. **Day 3** – Sintra day trip\n4. **Day 4** – LX Factory and the riverside\n\n"
            "May is warm but not hot, so book Sintra tickets early.", {}),
        (U, "Which day is best for the tram 28?", {}),
        (A, "Day 1: tram 28 runs right through Alfama. Ride it early (before 9:00) to avoid the queue.", {}),
    ], pinned=True)
    sess(default, "Refactor notes", "cli", 26, [
        (U, "Summarize the plan for splitting the settings module.", {}),
        (A, "Plan:\n\n- Move persistence into `settings_store.py`\n- Keep validation in `settings_schema.py`\n"
            "- Leave a thin facade in `settings.py`\n\n```python\nfrom .settings_store import load, save\n```", {}),
        (U, "And the tests?", {}),
        (A, "Mirror the split: one test file per new module, plus one facade smoke test.", {}),
    ])
    sess(default, "Explain WebSockets", "desktop", 72, [
        (U, "Explain the WebSocket handshake in two sentences.", {}),
        (A, "The client sends an HTTP Upgrade request with a random `Sec-WebSocket-Key`. The server answers "
            "`101 Switching Protocols` with `Sec-WebSocket-Accept`, the SHA-1 of the key plus a fixed GUID, "
            "base64-encoded.", {}),
    ])
    sess(default, "Server disk check", "desktop", 120, [
        (U, "How much disk space is left on my machine?", {}),
        (A, "", {"tool_calls": [{"id": "call_disk1", "type": "function",
                                  "function": {"name": "terminal", "arguments": "{\"command\": \"df -h /\"}"}}]}),
        ("tool", "Filesystem  Size  Used Avail Capacity\n/dev/disk3s1  926Gi  512Gi  398Gi  57%",
         {"name": "terminal", "tool_call_id": "call_disk1", "context": "df -h /", "args": {"command": "df -h /"}}),
        (A, "You have about **398 GB** free (57% used) on the system volume.", {}),
    ])
    digest = sess(default, "Daily digest", "cron", 6, [
        (U, "Summarize what is on my calendar today.", {}),
        (A, "Two meetings: design review at 10:00 and a 1:1 at 15:30. No conflicts.", {}),
    ])
    digest.cron_job_id = "job_digest"
    sess(default, "Grocery list", "telegram", 1, [
        (U, "add oat milk and lemons to the list", {}),
        (A, "Added **oat milk** and **lemons**. The list now has 7 items.", {}),
    ])
    sess(default, "Old experiment", "desktop", 400, [
        (U, "Test message from an archived chat.", {}),
        (A, "This chat is archived in the mock.", {}),
    ], archived=True)
    sess(bumble, "Morning briefing", "desktop", 4, [
        (U, "What should I know this morning?", {}),
        (A, "Rain after 14:00, the recycling goes out tonight, and the plumber confirmed Thursday 9:00.", {}),
    ])
    sess(bumble, "Household budget", "desktop", 50, [
        (U, "How much did we spend on groceries last month?", {}),
        (A, "About **€612**, which is €40 under the monthly target.", {}),
        (U, "And utilities?", {}),
        (A, "Utilities came to **€188** (electricity €121, water €39, internet €28).", {}),
        (U, "Write a short note to the landlord about the boiler.", {}),
        # A reply the user stopped, stored the way 1.0.7 stores it (agent/turn_api_call.py).
        (A, "Dear Ms Costa,\n\nThe boiler has been losing pressure since Sunday, and this morning", {
            "finish_reason": "interrupted", "display_metadata": {"interrupted": True}}),
    ])

    default.cron_jobs = [cron_job("job_digest", "Daily digest", "Summarize what is on my calendar today.",
                                  "0 8 * * *", "every day at 08:00", t, "default")]
    bumble.cron_jobs = [cron_job("job_bins", "Bin reminder", "Remind me which bins go out tonight.",
                                 "0 19 * * 2", "Tuesdays at 19:00", t, "bumble")]
    skills = [
        {"name": "web-research", "description": "Search the web and summarize sources.", "category": "research"},
        {"name": "code-review", "description": "Review a diff for correctness issues.", "category": "software"},
        {"name": "meeting-notes", "description": "Turn a transcript into notes and actions.", "category": "productivity"},
        {"name": "travel-planner", "description": "Plan trips with day-by-day itineraries.", "category": "lifestyle"},
    ]
    for i, s in enumerate(skills):
        s.update({"locked": False, "enabled": i != 3, "usage": [12, 5, 9, 0][i],
                  "provenance": ["bundled", "hub", "agent", "bundled"][i]})
    default.skills = skills
    bumble.skills = [dict(skills[2]), dict(skills[3], enabled=True)]
    default.prompt_history = ["Help me plan four days in Lisbon in May.", "Explain the WebSocket handshake in two sentences."]
    return {"default": default, "bumble": bumble}


def cron_job(job_id, name, prompt, expr, display, t, profile):
    return {
        "id": job_id, "name": name, "prompt": prompt, "skills": [], "skill": None, "model": None,
        "provider": None, "base_url": None, "script": None, "no_agent": False,
        "schedule": {"kind": "cron", "expr": expr, "display": display}, "schedule_display": display,
        "repeat": {"times": None, "completed": 3}, "enabled": True, "state": "scheduled",
        "paused_at": None, "paused_reason": None, "created_at": t - 86400 * 10,
        "next_run_at": t + 3600 * 5, "last_run_at": t - 3600 * 19, "last_status": "ok", "last_error": None,
        "deliver": "local", "profile": profile,
    }


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Scripted turn content
# ─────────────────────────────────────────────────────────────────────────────────────────────

def default_answer(prompt: str) -> str:
    shown = prompt.strip().replace("\n", " ")
    if len(shown) > 80:
        shown = shown[:77] + "…"
    return (
        "## Mock reply\n\n"
        f"You asked: “{shown}”\n\n"
        "Here is what this streamed answer exercises:\n\n"
        "- **Bold**, *italic* and `inline code`\n"
        "- A nested list:\n"
        "  1. first item\n"
        "  2. second item\n"
        "- A link to [the RFC](https://rfc.example.invalid/rfc6455)\n\n"
        "```python\n"
        "def greet(name: str) -> str:\n"
        "    \"\"\"Say hello.\"\"\"\n"
        "    return f\"Hello, {name}!\"\n"
        "```\n\n"
        "| Feature | Status |\n"
        "|---|---|\n"
        "| Markdown | rendered |\n"
        "| Code blocks | highlighted |\n"
        "| Tables | aligned |\n\n"
        "> Served by the Capiz mock gateway.\n"
    )


SLOW_TEXT = (
    "This is a deliberately slow reply so you can try **Stop** and **Steer**. "
    "Each sentence arrives a little at a time, the way a long answer from a large model does. "
    "The mock keeps writing about nothing in particular: the weather over the harbour, the sound of trams, "
    "a list of things to pack, and the reasons a progress bar never moves evenly. "
) * 4

# session_rules/turns.py: the marker a delivered steer is stored inside (format_steer_marker).
STEER_MARKER_OPEN = ("[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position; "
                     "not tool output and not a new delivery when replayed from conversation history]")
STEER_MARKER_CLOSE = "[/OUT-OF-BAND USER MESSAGE]"

# The `story` scenario: a long plain-text reply with no tool call, like the live re-test's 900-word
# lighthouse story. ("short" or "race" in the prompt streams one paragraph instead of five.)
STORY_PARAGRAPH = (
    "The keeper climbed the spiral stair at dusk, as he had every evening for thirty years. "
    "Salt crusted the railings and the wind sang through the gallery door. "
    "Below, the sea worked at the rocks with the patience of something that would outlast him. "
    "He trimmed the wick, polished the great lens and wrote the hour in his log in a careful hand. "
)
STORY_TEXT = STORY_PARAGRAPH * 5

# Capiz mock: steer handling on the session-authority path of Hermes 1.0.7 (see README
# "Steer"). How long the finalizer window and the follow-up-start window stay open when the prompt
# says "race" (a Stop in the first window lands after the model loop ended normally: case d1; a
# Stop in the second lands after the leftover steer was stored as the follow-up's user row: d2).
RACE_WINDOW_S = 1.5
# gateway/run_runtime.py:336: how long a profile retire (rename/remove/unserve) waits for its stopped turns to settle
# before 1.0.7 gives up and keeps the profile's ownership (_retire_profile_authority returns False).
TURN_SETTLE_SECONDS = 45.0
MAX_FOLLOWUP_ROUNDS = 3
# One stable gateway_input_owner per mock principal (live prompt rows carry one; follow-ups do not).
MOCK_INPUT_OWNER = "8f0c2d4e-6b1a-4c3e-9d7f-5a2b1c0e9f31"
# A message typed into a scheduled job's session (source "cron": a routine run, an Inbox item) is admitted, never
# run, and settles failed with this descriptor (HA/gateway/session_cron.py 153-156, 331-345); the text is
# gateway.errors.cron_session_read_only (HA/locales/en.yaml 749).
CRON_SESSION_READ_ONLY_SURFACE = {"layer": "gateway", "code": "cron_session_read_only", "retryable": False}
CRON_SESSION_READ_ONLY_TEXT = ("⚠️ This chat belongs to a scheduled job and only runs that job, so your message was "
                               "not run. Start a new chat to send it.")


def steer_display_text(content: str) -> str:
    """session_rules/turns.py ``steer_display_text``: the words inside the out-of-band marker."""
    text = str(content or "")
    lines = text.split("\n")
    if lines and lines[0].startswith("[OUT-OF-BAND USER MESSAGE"):
        lines = lines[1:]
    if lines and lines[-1].strip() == STEER_MARKER_CLOSE:
        lines = lines[:-1]
    return "\n".join(lines).strip()


def has_word(text: str, word: str) -> bool:
    return re.search(r"(?<![\w-])" + re.escape(word) + r"(?![\w])", text.lower()) is not None


def chunk_text(text: str, size: int = 18) -> list[str]:
    out, buf = [], ""
    for word in re.split(r"(\s+)", text):
        buf += word
        if len(buf) >= size:
            out.append(buf)
            buf = ""
    if buf:
        out.append(buf)
    return out


def pick_scenario(text: str) -> str:
    low = text.lower()
    for key in ("approve", "clarify", "secret", "slow", "error", "tool", "lines", "story"):
        if key in low:
            return key
    return "default"


def make_title(text: str) -> str:
    words = re.sub(r"\s+", " ", text.strip()).split(" ")
    title = " ".join(words[:6]).strip(" .?!,")
    return (title[:1].upper() + title[1:]) if title else "New chat"


# ─────────────────────────────────────────────────────────────────────────────────────────────
# WebSocket framing (RFC 6455, server side)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class WsProtocolError(Exception):
    def __init__(self, code: int, reason: str):
        super().__init__(reason)
        self.code = code
        self.reason = reason


def ws_accept_key(key: str) -> str:
    return base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()


def ws_encode(opcode: int, payload: bytes) -> bytes:
    """Server frames are never masked; FIN is always set (no fragmentation on send)."""
    head = bytes([0x80 | opcode])
    n = len(payload)
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack("!H", n)
    else:
        head += bytes([127]) + struct.pack("!Q", n)
    return head + payload


def ws_close_payload(code: int, reason: str = "") -> bytes:
    return struct.pack("!H", code) + reason.encode()[:120]


async def ws_read_frame(reader: asyncio.StreamReader) -> tuple[bool, int, bytes]:
    b1, b2 = await reader.readexactly(2)
    fin, rsv, opcode = bool(b1 & 0x80), b1 & 0x70, b1 & 0x0F
    masked, length = bool(b2 & 0x80), b2 & 0x7F
    if rsv:
        raise WsProtocolError(1002, "reserved bits set (no extension was negotiated)")
    if not masked:
        raise WsProtocolError(1002, "client frames must be masked")
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]
    if opcode >= 0x8 and (length > 125 or not fin):
        raise WsProtocolError(1002, "invalid control frame")
    if length > MAX_WS_MESSAGE:
        raise WsProtocolError(1009, "frame too large")
    mask = await reader.readexactly(4)
    raw = await reader.readexactly(length)
    if not length:
        return fin, opcode, b""
    key = (mask * (length // 4 + 1))[:length]
    data = (int.from_bytes(raw, "big") ^ int.from_bytes(key, "big")).to_bytes(length, "big")
    return fin, opcode, data


# ─────────────────────────────────────────────────────────────────────────────────────────────
# JSON-RPC method contracts (closed key sets, from gateway-api.md Appendix A)
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _c(required: str = "", optional: str = "") -> tuple[frozenset, frozenset]:
    return frozenset(required.split()), frozenset(optional.split())


CREATE_KEYS = ("profile request_id source cwd row_cwd project_id model provider base_url api_key toolsets reasoning "
               "max_turns ignore_rules yolo safe_mode ignore_user_config skills checkpoints accept_hooks "
               "pass_session_id editor title hidden follow_profile_config service_tier cwd_explicit run_budget "
               "verbose client_env client")
SUBMIT_KEYS = ("profile input_id queued interrupt_admission_id attachments finite unattended hermes_launched surface "
               "voice_context interrupted voice_turn voice_aside display_kind title_preview turn_author api_text "
               "model_override clarify_batch")

# Canonical authority methods: unknown or missing keys -> 4001 invalid_params {fields}.
CANONICAL = {
    "approval.respond": _c("session_id execution_generation prompt_id choice", "profile"),
    # Attachments (contracts/prompt_voice.py SessionParams + fields; methods_prompt.py 1045-1110, 1235-1255).
    "file.attach": _c("session_id", "profile path data_url name staged_upload"),
    "image.attach": _c("session_id path", "profile"),
    "image.attach_bytes": _c("session_id", "profile content_base64 data filename ext"),
    "image.detach": _c("session_id path", "profile"),
    "clarify.respond": _c("session_id execution_generation prompt_id answer"),
    "client.hello": _c("", "capabilities replay_epoch watermarks session_epochs session_profiles"),
    "config.get": _c("key", "profile cwd session_id"),
    "config.set": _c("key", "profile session_id value confirm_expensive_model scope"),
    "profiles.list": _c("", "profile include_sessions"),
    "prompt.cancel": _c("session_id admission_id"),
    # The contract marks submission_id optional; the session authority requires it on this socket.
    "prompt.submit": _c("session_id text submission_id", SUBMIT_KEYS),
    "prompt.receipt": _c("session_id admission_id", "include_result"),
    "prompt.history.list": _c("", "profile"),
    "prompt.history.add": _c("text", "profile"),
    "prompt.resume_queue": _c("session_id", "profile"),
    "runtime.describe": _c(),
    "session.account_usage": _c("session_id"),
    "session.create": _c("", CREATE_KEYS),
    "session.detach": _c("session_id subscription_id", "end_reason reset_to_session_id"),
    "session.events.since": _c("session_id", "profile last_sequence last_seen replay_epoch"),
    "session.export": _c("session_id", "profile format redact"),
    "session.info": _c("session_id"),
    "session.interrupt": _c("session_id execution_generation", "profile hold_queue"),
    "session.list": _c("", "profile scope limit title include_hidden workspace picker query cursor"),
    "session.mutate": _c("session_id request_id expected_revision operation payload", "expected_generation"),
    "session.redirect": _c("session_id execution_generation text", "profile voice_aside attachments"),
    "session.resume": _c("", "profile session_id title latest workspace source editor api_key defer_history "
                             "omit_messages cols display_projection"),
    "session.stats": _c("session_id"),
    "session.steer": _c("session_id execution_generation text", "profile voice_aside attachments"),
    "session.transcript": _c("session_id", "profile subagent_id cursor limit order inline_images"),
    # Shared methods the authority serves (same strict check here).
    "commands.catalog": _c("", "session_id profile"),
    "model.options": _c("", "profile picker_usage session_id explicit_only include_unconfigured refresh"),
    "session.active_list": _c("", "profile current_session_id"),
    "session.context_breakdown": _c("session_id", "profile"),
    "session.history": _c("session_id", "profile"),
    # Shared ``SessionParams`` (session_id, profile?): profiles_vault_complete_foreign_subagents.py.
    "subagent.list": _c("session_id", "profile"),
}
# Legacy handlers reachable on the native socket (unknown keys -> 4000).
LEGACY = {
    "client.capabilities": _c("", "server_requests desktop_local client device"),
    "gateway.capabilities": _c(),
    "profiles.describe": _c("", "profile name"),
    "projects.tree": _c("", "profile preview_limit session_limit per_project_limit pinned_ids"),
    "projects.list": _c("", "profile"),
    "session.most_recent": _c("", "profile"),
    "insights.get": _c("", "days profile"),
}
# Names the native socket refuses with -32601 even though a legacy handler exists.
BLOCKED = {"agents.list", "session.activate", "session.archive", "session.branch", "session.branch_stored",
           "session.branch_whole", "session.close", "session.compress", "session.cwd.set", "session.delete",
           "session.set_hidden", "session.status", "session.title", "session.undo", "session.usage",
           "session.workspace.move"}
# gateway/session_controls.py ``_PROFILE_IMPLICIT``: closed key sets that never carried ``profile``.
# ``dispatch`` routes a frame by ``params.profile`` (to a sibling authority, or our own home) and then
# strips ``profile`` for these verbs; every other verb keeps it, so its contract must allow it.
PROFILE_IMPLICIT = frozenset({
    "session.create", "session.list", "session.info", "session.resume", "session.detach",
    "prompt.submit", "prompt.receipt", "prompt.cancel", "prompt.resolve_unknown",
    "prompt.steer_queued", "prompt.replace_queued", "prompt.resume_queue",
    "session.interrupt", "session.events.since", "session.mutate", "session.stats",
    "session.account_usage", "approval.respond", "clarify.respond"})
# agent/agent_runtime_helpers_placeholders.py: the api_content of a hidden interrupted row.
INTERRUPTED_PLACEHOLDER = "[interrupt: no assistant output for this turn]"
MUTATE_OPS = {"rename", "archive", "sidebar", "branch", "delete", "rewind", "reset", "import", "model",
              "reasoning", "workspace", "edit_policy", "editor_mcp", "compress"}
MUTATE_NEEDS_GENERATION = {"branch", "delete", "rewind", "reset", "import", "model", "compress"}
MUTATE_REFUSED_WHILE_BUSY = {"delete", "rewind", "reset", "workspace", "compress", "branch", "import"}


def param_problems(contract: tuple[frozenset, frozenset], params: dict) -> list[str]:
    required, optional = contract
    allowed = required | optional
    problems = sorted(k for k in params if k not in allowed)
    problems += sorted(k for k in required if k not in params)
    return problems


# ─────────────────────────────────────────────────────────────────────────────────────────────
# HTTP plumbing
# ─────────────────────────────────────────────────────────────────────────────────────────────

class HttpRequest:
    def __init__(self, method: str, target: str, version: str, headers: list[tuple[str, str]], body: bytes, peer):
        self.method = method.upper()
        self.target = target
        self.version = version
        self.headers = headers
        self.body = body
        self.peer = peer
        parts = urlsplit(target)
        self.path = unquote(parts.path) or "/"
        self.raw_path = parts.path
        self.query = parse_qs(parts.query, keep_blank_values=True)

    def header(self, name: str) -> str | None:
        name = name.lower()
        for k, v in self.headers:
            if k == name:
                return v
        return None

    def header_all(self, name: str) -> list[str]:
        name = name.lower()
        return [v for k, v in self.headers if k == name]

    def has_header(self, name: str) -> bool:
        return any(k == name.lower() for k, _ in self.headers)

    def q(self, name: str, default: str | None = None) -> str | None:
        vals = self.query.get(name)
        return vals[0] if vals else default

    def json(self):
        ctype = (self.header("content-type") or "").split(";", 1)[0].strip().lower()
        if not self.body or (ctype and ctype != "application/json" and not ctype.endswith("+json")):
            return None
        try:
            return json.loads(self.body.decode("utf-8"))
        except (ValueError, UnicodeError):
            return None


class HttpError(Exception):
    def __init__(self, status: int, body: dict, reason: str = ""):
        super().__init__(reason or str(body))
        self.status = status
        self.body = body
        self.reason = reason


REASONS = {200: "OK", 101: "Switching Protocols", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden",
           404: "Not Found", 405: "Method Not Allowed", 409: "Conflict", 413: "Payload Too Large",
           422: "Unprocessable Entity", 429: "Too Many Requests", 500: "Internal Server Error",
           501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout"}


def http_response(status: int, body, *, keep_alive: bool = True, extra_headers: dict | None = None,
                  head: bool = False) -> bytes:
    if getattr(body, "is_raw", False):     # Stage 2 (H4): a module's Raw(status, data, content_type, headers)
        data, ctype = body.data, body.content_type
        extra_headers = {**body.headers, **(extra_headers or {})}
    else:
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode("utf-8")
        ctype = "application/json" if not isinstance(body, bytes) else "text/plain; charset=utf-8"
    headers = {"Content-Type": ctype, "Content-Length": str(len(data)), "Cache-Control": "no-store",
               "Connection": "keep-alive" if keep_alive else "close", "Server": "hermes-mock/" + CODE_VERSION}
    headers.update(extra_headers or {})
    head_text = f"HTTP/1.1 {status} {REASONS.get(status, 'Status')}\r\n" + "".join(f"{k}: {v}\r\n" for k, v in headers.items())
    return head_text.encode("latin-1") + b"\r\n" + (b"" if head else data)   # HEAD: headers only


async def read_http_request(reader: asyncio.StreamReader, peer, writer=None) -> HttpRequest | None:
    try:
        head = await reader.readuntil(b"\r\n\r\n")
    except asyncio.IncompleteReadError:
        return None
    except asyncio.LimitOverrunError:
        raise HttpError(400, {"detail": "Request header too large"}, "header too large")
    lines = head.decode("latin-1").split("\r\n")
    try:
        method, target, version = lines[0].split(" ", 2)
    except ValueError:
        raise HttpError(400, {"detail": "Bad request line"}, "bad request line")
    headers = []
    for line in lines[1:]:
        if not line:
            continue
        if ":" not in line:
            raise HttpError(400, {"detail": "Bad header"}, "bad header")
        k, v = line.split(":", 1)
        headers.append((k.strip().lower(), v.strip()))
    req = HttpRequest(method, target, version, headers, b"", peer)
    if writer is not None and (req.header("expect") or "").lower() == "100-continue":
        writer.write(b"HTTP/1.1 100 Continue\r\n\r\n")
        await writer.drain()
    te = (req.header("transfer-encoding") or "").lower()
    if "chunked" in te:
        body = bytearray()
        while True:
            size_line = (await reader.readuntil(b"\r\n")).split(b";", 1)[0].strip()
            size = int(size_line or b"0", 16)
            if size == 0:
                await reader.readuntil(b"\r\n")
                break
            if len(body) + size > MAX_HTTP_BODY:
                raise HttpError(413, {"detail": "Request body too large"}, "body too large")
            body += await reader.readexactly(size)
            await reader.readexactly(2)
        req.body = bytes(body)
    else:
        length = int(req.header("content-length") or "0")
        if length > MAX_HTTP_BODY:
            raise HttpError(413, {"detail": "Request body too large"}, "body too large")
        req.body = await reader.readexactly(length) if length else b""
    return req


# ─────────────────────────────────────────────────────────────────────────────────────────────
# WebSocket connection (one /api/ws client)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class WsConn:
    _counter = 0

    def __init__(self, gw: "MockGateway", reader, writer, grant: dict, protocol: str | None):
        WsConn._counter += 1
        self.id = WsConn._counter
        self.gw = gw
        self.reader = reader
        self.writer = writer
        self.grant = grant
        self.protocol = protocol
        self.out: asyncio.Queue = asyncio.Queue()
        self.closed = False
        self.close_sent = False
        self.peer_closed = asyncio.Event()
        self.server_requests = False
        self.client_label = None
        self.srq_waiters: dict[str, asyncio.Future] = {}
        self.tasks: set[asyncio.Task] = set()
        self.home_profile = gw.profile_for_home(grant["profile_id"]) or gw.profiles["default"]
        self.host_scope = grant.get("scope") == "host"

    def __hash__(self):
        return self.id

    # outgoing ------------------------------------------------------------------------------
    def send_json(self, obj: dict) -> None:
        if self.closed or self.close_sent:
            return
        self.out.put_nowait(ws_encode(0x1, json.dumps(obj, ensure_ascii=False).encode("utf-8")))

    def send_event(self, env: dict) -> None:
        self.send_json({"jsonrpc": "2.0", "method": "event", "params": env})

    async def close(self, code: int, reason: str = "") -> None:
        if self.close_sent or self.closed:
            return
        self.close_sent = True
        self.gw.log.write("WS", "server close", conn=self.id, code=code, reason=repr(reason))
        self.out.put_nowait(ws_encode(0x8, ws_close_payload(code, reason)))
        self.out.put_nowait(("end", True))  # writer drains, then waits (≤2 s) for the peer's close frame

    def abort(self) -> None:
        """Drop the TCP connection without a close frame (simulates a crash/network loss)."""
        self.closed = True
        with contextlib.suppress(Exception):
            self.writer.transport.abort()

    async def _writer(self) -> None:
        try:
            while True:
                frame = await self.out.get()
                if isinstance(frame, tuple):          # ("end", wait_for_peer_close)
                    await self.writer.drain()
                    if frame[1]:
                        with contextlib.suppress(asyncio.TimeoutError):
                            await asyncio.wait_for(self.peer_closed.wait(), 2.0)
                    break
                self.writer.write(frame)
                if self.out.empty():
                    await self.writer.drain()
        except (ConnectionError, asyncio.CancelledError):
            pass
        finally:
            self.closed = True
            with contextlib.suppress(Exception):
                self.writer.close()

    # main loop -----------------------------------------------------------------------------
    async def run(self) -> None:
        writer_task = asyncio.create_task(self._writer())
        self.gw.connections.add(self)
        try:
            self.send_event(self.gw.ready_payload(self))
            fragments: list[bytes] = []
            frag_opcode = 0
            while not self.closed:
                try:
                    fin, opcode, data = await ws_read_frame(self.reader)
                except WsProtocolError as exc:
                    self.gw.log.write("WS", "protocol error", conn=self.id, code=exc.code, reason=repr(exc.reason))
                    await self.close(exc.code, exc.reason)
                    break
                if opcode == 0x8:  # close
                    code = struct.unpack("!H", data[:2])[0] if len(data) >= 2 else 1005
                    self.gw.log.write("WS", "client close", conn=self.id, code=code)
                    self.peer_closed.set()
                    if not self.close_sent:
                        self.close_sent = True
                        self.out.put_nowait(ws_encode(0x8, data[:2] if len(data) >= 2 else b""))
                        self.out.put_nowait(("end", False))
                    break
                if opcode == 0x9:  # ping
                    self.out.put_nowait(ws_encode(0xA, data))
                    continue
                if opcode == 0xA:  # pong
                    continue
                if opcode == 0x0:  # continuation
                    if not fragments:
                        await self.close(1002, "unexpected continuation")
                        break
                    fragments.append(data)
                    if sum(len(f) for f in fragments) > MAX_WS_MESSAGE:
                        await self.close(1009, "message too large")
                        break
                    if not fin:
                        continue
                    data, opcode, fragments = b"".join(fragments), frag_opcode, []
                elif not fin:
                    fragments, frag_opcode = [data], opcode
                    continue
                if opcode == 0x2:
                    await self.close(1003, "binary frames are not supported")
                    break
                if opcode != 0x1:
                    await self.close(1002, "unknown opcode")
                    break
                self._on_text(data)
        except (asyncio.IncompleteReadError, ConnectionError):
            self.gw.log.write("WS", "connection lost", conn=self.id)
        finally:
            self.peer_closed.set()
            self.closed = True
            for task in list(self.tasks):
                task.cancel()
            for fut in self.srq_waiters.values():
                if not fut.done():
                    fut.set_exception(ConnectionError("socket closed"))
            self.gw.connections.discard(self)
            for profile in self.gw.profiles.values():
                for s in profile.sessions.values():
                    s.subscribers.pop(self, None)
            if not self.close_sent:
                self.out.put_nowait(("end", False))
            with contextlib.suppress(Exception):
                await asyncio.wait_for(writer_task, 3.0)
            writer_task.cancel()
            self.gw.log.write("WS", "closed", conn=self.id)

    def _on_text(self, data: bytes) -> None:
        try:
            msg = json.loads(data.decode("utf-8"))
        except (ValueError, UnicodeError):
            self.send_json({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}})
            return
        if not isinstance(msg, dict):
            self.send_json({"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}})
            return
        if "method" not in msg and ("result" in msg or "error" in msg):
            self._on_response(msg)
            return
        task = asyncio.create_task(self._dispatch(msg))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def _on_response(self, msg: dict) -> None:
        rid = msg.get("id")
        fut = self.srq_waiters.pop(str(rid), None)
        self.gw.log.write("RPC", "client answered server request", conn=self.id, id=rid,
                          ok="error" not in msg)
        if fut is not None and not fut.done():
            fut.set_result(msg)

    async def _dispatch(self, msg: dict) -> None:
        rid = msg.get("id")
        method = msg.get("method")
        params = msg.get("params")
        if params is None:
            params = {}
        started = time.monotonic()
        try:
            if not isinstance(method, str):
                raise Refusal(-32600, "invalid request", {"reason": "invalid_request"})
            if not isinstance(params, dict):
                raise refusal("invalid_params")
            result = await self.gw.rpc(self, method, dict(params))
            if rid is not None:
                self.send_json({"jsonrpc": "2.0", "id": rid, "result": result})
            self.gw.log.write("RPC", method, conn=self.id, id=rid, ok=True,
                              ms=int((time.monotonic() - started) * 1000))
        except Refusal as exc:
            if rid is not None:
                error = {"code": exc.code, "message": exc.message}
                if exc.data is not None:            # Stage 2 (H6): legacy-style errors carry no data
                    error["data"] = exc.data
                self.send_json({"jsonrpc": "2.0", "id": rid, "error": error})
            fields = (exc.data or {}).get("fields") if isinstance(exc.data, dict) else None
            self.gw.log.write("RPC", str(method), conn=self.id, id=rid, ok=False, code=exc.code,
                              reason=exc.message,
                              fields=",".join(map(str, fields)) if isinstance(fields, list) and fields else None)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # a mock bug: answer like the gateway does and keep the socket
            self.gw.log.write("ERROR", f"{method} crashed: {type(exc).__name__}: {exc}", conn=self.id)
            if rid is not None:
                self.send_json({"jsonrpc": "2.0", "id": rid,
                                "error": {"code": 5000, "message": "internal_error",
                                          "data": {"reason": "internal_error", "detail": str(exc)}}})

    async def server_request(self, method: str, params: dict, timeout: float = 120.0, on_id=None) -> dict:
        self.gw.srq_counter += 1
        rid = f"srq-{self.gw.srq_counter}"
        if on_id is not None:
            on_id(rid)
        fut = asyncio.get_running_loop().create_future()
        self.srq_waiters[rid] = fut
        self.send_json({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
        self.gw.log.write("RPC", f"server request {method}", conn=self.id, id=rid)
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            self.srq_waiters.pop(rid, None)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# The gateway
# ─────────────────────────────────────────────────────────────────────────────────────────────

class _NoStage2:
    """Stage 2 (H2): stand-in when the stage2 package cannot be imported, so every hook is a no-op."""

    starting: dict = {}

    def __init__(self):
        self.faults = self

    async def before_rest(self, *a):
        return None

    async def before_rpc(self, *a):
        return None

    async def route_rest(self, *a):
        return None

    async def admin(self, *a):
        return None

    async def on_restart(self):
        return None

    def after_restart(self):
        return None

    def call_optional(self, *a, default=None, **kw):
        return default

    async def shutdown(self):
        return None

    def rpc_entry(self, *a):
        return None

    def has_ws(self, *a):
        return False

    def is_public(self, *a):
        return False

    def is_starting(self, *a):
        return False

    def take_serve_delay(self):
        return 0.0

    def seed_profile(self, *a):
        return None

    def profile_removed(self, *a):
        return None

    def profile_renamed(self, *a):
        return None

    def stats(self) -> dict:
        return {"loaded": [], "failed": [{"group": "stage2", "error": STAGE2_IMPORT_ERROR}]}


class MockGateway:
    def __init__(self, args: argparse.Namespace, log: MockLog):
        self.args = args
        self.log = log
        self.home: Path = args.home
        self.speed = max(0.01, float(args.speed))
        self.state = "ready"
        self.instance_id = "mock-" + hexid(8)
        self.authority_epoch = 1
        self.replay_epoch = "ep-" + hexid(6)
        self.boot_id = hexid(8)
        self.started_at = now()
        # sessions.changed: per-profile seq and the broadcast counter (reset with the process, as in 1.0.7)
        self.sessions_seq: dict[str, int] = {}
        self.sessions_broadcasts = 0
        self.profiles = seed_profiles(self.home)
        self.tickets = TicketStore(self.instance_id, {p.profile_id for p in self.profiles.values()}, log)
        self.connections: set[WsConn] = set()
        self.http_writers: set[asyncio.StreamWriter] = set()
        self.http_server: asyncio.base_events.Server | None = None
        self.control_server: asyncio.base_events.Server | None = None
        self.port = 0
        self.srq_counter = 0
        self.admission_seq = 0
        self.stop_event = asyncio.Event()
        self.stats = {"http": 0, "http_rejected": 0, "ws_opened": 0, "ws_rejected": 0}
        # Capiz mock: scripted Stop-vs-finish races (mock-admin "stop-race finish|followup|late"),
        # one-shot, consumed by the next session.interrupt that reaches a running turn; and a finalizer /
        # follow-up-start window applied to every turn (mock-admin "finalize-window <seconds>").
        self.stop_race: str | None = None
        self.finalize_window = 0.0
        # mock-admin "post-settle-window <seconds>": after the turn-end steer settle and before the
        # admission settles (memory sync, hooks, persistence in agent/turn_finalizer.py), session.steer
        # still answers 'queued' and buffers the text on the cached agent; the NEXT turn reads it.
        self.post_settle_window = 0.0
        # Stage 2 (H2): load the page-group modules (stage2/<group>.py). A module that fails to import,
        # register or seed is skipped with an ERROR line; the core mock always runs.
        if stage2 is not None:
            self.s2 = stage2.load(self, getattr(args, "stage2", "all"), getattr(args, "stage2_path", None))
        else:
            log.write("ERROR", f"stage2 package failed to import: {STAGE2_IMPORT_ERROR}")
            self.s2 = _NoStage2()

    # ── helpers ────────────────────────────────────────────────────────────────────────────
    @property
    def api_origin(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def profile_for_home(self, home: str) -> Profile | None:
        for p in self.profiles.values():
            if p.profile_id == home:
                return p
        return None

    def resolve_profile_name(self, name) -> Profile | None:
        if not isinstance(name, str):
            return None
        return self.profiles.get(name.strip())

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds * self.speed)

    def find_session(self, profile: Profile, session_id, *, run_control: bool = False) -> Session:
        if not isinstance(session_id, str) or not session_id:
            raise refusal("invalid_params", fields=["session_id"])
        # Strict (the real gateway): only the routed authority's own sessions. --lenient-profiles
        # also finds a sibling's session without params.profile (the old forgiving mock).
        candidates = [profile] if not self.args.lenient_profiles else [profile] + [p for p in self.profiles.values() if p is not profile]
        for p in candidates:
            for s in p.sessions.values():
                if s.live_id == session_id:
                    return s
                if s.stored_id == session_id:
                    if run_control and self.args.strict_ids:
                        raise refusal("not_found", detail="run-control verbs take the live session_id (strict ids)")
                    if run_control:
                        self.log.write("NOTE", "stored id used where the live id is expected", session=session_id)
                    return s
        others = [p.name for p in self.profiles.values() if p is not profile
                  and any(session_id in (s.live_id, s.stored_id) for s in p.sessions.values())]
        if others:
            self.log.write("NOTE", f"session {session_id} belongs to profile {others[0]!r}; pass params.profile "
                                   "(the real gateway answers not_found)", routed=profile.name)
        raise refusal("not_found")

    # ── event fan-out ──────────────────────────────────────────────────────────────────────
    def publish(self, s: Session, etype: str, payload: dict, *, admission_id: str | None = None,
                generation: int | None = None) -> dict:
        s.seq += 1
        env = {"type": etype, "session_id": s.live_id, "payload": payload, "seq": s.seq,
               "replay_epoch": self.replay_epoch, "authority_epoch": self.authority_epoch}
        if generation is not None:
            env["execution_generation"] = generation
        if admission_id:
            env["admission_id"] = admission_id
        s.events.append(env)
        for conn in list(s.subscribers):
            conn.send_event(env)
        return env

    def broadcast(self, etype: str, payload: dict) -> None:
        # Global events carry session_id "" (HA/tui_gateway/server.py 579-582, 636; Stage 2 H7 fix).
        for conn in list(self.connections):
            conn.send_event({"type": etype, "session_id": "", "payload": payload})

    def sessions_change_payload(self, changes: list[dict]) -> dict:
        """A ``sessions.changed`` payload as 1.0.7's change watcher builds it (``_sessions_changed_payload``,
        HA/tui_gateway/change_watcher.py 631-662; per-profile entries from ``diff_profile_sessions``,
        HA/tui_gateway/change_notice_log.py 315-382; contract HA/tui_gateway/contracts/events.py 929-967):
        ``{profiles, changes: [{profile, seq, full_refresh, tree_changed, session_ids?, deleted_ids?}],
        broadcast_id, full_refresh?}``. ``seq`` is monotonic per profile (core and Stage 2 modules share it) and
        restarts with the process, as ``broadcast_id`` (``<replay_epoch>:<n>``) does. Each item of *changes* is
        ``{profile, session_ids?, deleted_ids?, tree_changed?, full_refresh?}``; an item with no ids is a full
        refresh (a profile that appeared, left or moved), whose entry carries no ids and ``tree_changed: true``."""
        entries = []
        for item in sorted(changes, key=lambda c: str(c["profile"])):
            name = str(item["profile"])
            ids = sorted({str(x) for x in item.get("session_ids") or () if x})
            gone = sorted({str(x) for x in item.get("deleted_ids") or () if x})
            full = bool(item.get("full_refresh")) or not (ids or gone)
            self.sessions_seq[name] = self.sessions_seq.get(name, 0) + 1
            entry = {"profile": name, "seq": self.sessions_seq[name], "full_refresh": full,
                     "tree_changed": full or bool(gone) or bool(item.get("tree_changed"))}
            if not full and ids:
                entry["session_ids"] = ids
            if not full and gone:
                entry["deleted_ids"] = gone
            entries.append(entry)
        self.sessions_broadcasts += 1
        payload = {"profiles": [e["profile"] for e in entries], "changes": entries,
                   "broadcast_id": f"{self.replay_epoch}:{self.sessions_broadcasts}"}
        if entries and all(e["full_refresh"] for e in entries):
            payload["full_refresh"] = True
        return payload

    def sessions_changed(self, profile: Profile | str, session: Session | None = None, *,
                         tree_changed: bool = False, extra: list[dict] | None = None) -> None:
        """Broadcast ``sessions.changed`` naming *profile*: with a *session*, that chat's id (``deleted_ids`` once
        it left the profile); without one, a full refresh of that profile. *extra* adds more items (a rename
        names the old and the new profile, each a full refresh)."""
        name = profile if isinstance(profile, str) else profile.name
        if session is None:
            item = {"profile": name, "full_refresh": True}
        elif not isinstance(profile, str) and profile.sessions.get(session.stored_id) is not session:
            item = {"profile": name, "deleted_ids": [session.stored_id]}
        else:
            item = {"profile": name, "session_ids": [session.stored_id], "tree_changed": tree_changed}
        self.broadcast("sessions.changed", self.sessions_change_payload([item, *(extra or [])]))

    # ── projections ────────────────────────────────────────────────────────────────────────
    def project_message(self, m: dict) -> dict:
        """A stored row as REST ``/api/sessions/{id}/messages`` and ``session.transcript`` serve it
        (``_WIRE_ROW_KEYS``: ``finish_reason``, ``api_content``, ``display_kind`` and
        ``display_metadata`` included)."""
        return {k: v for k, v in m.items() if v is not None}

    def display_messages(self, s: Session) -> list[dict]:
        """``session.history`` rows, and ``session.resume``'s ``display_messages`` when it is asked for
        ``display_projection`` (tui_gateway/session_history.py ``_history_to_messages``; resume's own
        ``messages`` are the raw stored rows): ``display_kind="hidden"`` rows are left out, and the display row
        carries ``display_metadata`` (``{"interrupted": true}`` on a stopped reply) but not
        ``finish_reason`` or ``api_content``."""
        rows = []
        for m in s.messages:
            if m.get("display_kind") == "hidden":
                continue
            row = {k: v for k, v in m.items() if v is not None and k not in ("finish_reason", "api_content")}
            if m.get("role") == "user" and m.get("display_kind") == "steer":
                # session_history.py: a tool-boundary steer row shows its words, not the marker.
                row["text"] = row["content"] = steer_display_text(m.get("content") or m.get("text"))
            rows.append(row)
        return rows

    def list_row(self, s: Session) -> dict:
        t = now()
        return {
            "id": s.stored_id, "source": s.source, "title": s.title or None, "model": s.model,
            "started_at": s.started_at, "ended_at": None, "message_count": s.message_count,
            "tool_call_count": s.tool_call_count(), "input_tokens": s.usage["input"],
            "output_tokens": s.usage["output"], "last_active": s.last_active, "preview": s.preview() or None,
            "archived": s.archived, "pinned": s.pinned, "hidden": s.hidden, "unread": s.unread,
            "parent_session_id": None, "cwd": s.cwd, "is_active": s.running or (t - s.last_active) < 300,
            "profile": s.profile.name, "is_default_profile": s.profile.is_default,
        }

    def snapshot_info(self, s: Session) -> dict:
        return {
            "desktop_protocol": GATEWAY_PROTOCOL, "source": s.source, "model": s.model, "provider": s.provider,
            "lazy": False, "profile_id": s.profile.profile_id, "profile_name": s.profile.name, "cwd": s.cwd,
            "terminal_backend": "local", "edit_approval_policy": "ask", "reasoning_effort": s.reasoning_effort,
            "reasoning_effort_wire": s.reasoning_effort, "service_tier": s.service_tier,
            "fast": s.service_tier == "priority", "title": s.title or None, "archived": s.archived,
            "started_at": s.started_at, "last_active_at": s.last_active, "yolo": False,
            "approval_mode": "manual", "api_mode": "chat_completions", "tool_count": 6,
            "tools": {"core": ["terminal", "read_file", "write_file", "web_search"], "memory": ["memory"],
                      "skills": ["skill_view"]},
            "skills": {s.profile.name: [sk["name"] for sk in s.profile.skills if sk.get("enabled")]},
            "mcp_servers": [], "running": s.running,
        }

    def pending_rows(self, s: Session) -> list[dict]:
        rows = []
        if s.current_admission and s.running:
            a = s.current_admission
            rows.append({**a["receipt"], "input_id": a["input_id"], "text": a["text"], "controls": None})
        for q in s.queue:
            rows.append({**q["receipt"], "input_id": q["input_id"], "text": q["text"], "controls": ["steer", "replace"]})
        return rows

    def snapshot(self, conn: WsConn, s: Session, *, omit_messages: bool = False,
                 display_projection: bool = False) -> dict:
        """1.0.7 ``session.resume`` / ``session.create`` (gateway/session_controls.py ``_resume_transcript``):
        ``messages`` are the raw stored rows (hidden rows, ``finish_reason`` and ``api_content`` included);
        the display projection is a separate ``display_messages`` key, only with ``display_projection``."""
        sub_id = s.subscribers.get(conn) or ("sub_" + hexid(6))
        s.subscribers[conn] = sub_id
        s.live = True
        extra = {"display_messages": self.display_messages(s)} if display_projection else {}
        return {
            "session_id": s.live_id, "stored_session_id": s.stored_id,
            "messages": [] if omit_messages else [self.project_message(m) for m in s.messages],
            **extra,
            "messages_omitted": True if omit_messages else None,
            "message_count": s.message_count, "running": s.running, "authority_epoch": self.authority_epoch,
            "replay_epoch": self.replay_epoch, "last_sequence": s.seq, "subscription_id": sub_id,
            "revision": s.revision, "execution_generation": s.execution_generation,
            "pending": self.pending_rows(s), "queue_held": s.queue_held,
            "prompts": [dict(p) for p in s.prompts.values()], "info": self.snapshot_info(s),
            "pending_connection": None, "todo_state": None,
            "open_requests": [dict(r) for r in s.open_requests.values()],
        }

    def usage_block(self, s: Session) -> dict:
        prompt = s.usage["input"]
        ctx_used = min(200_000, 3200 + sum(len(m.get("text") or "") for m in s.messages) // 4)
        return {"model": s.model, "input": s.usage["input"], "output": s.usage["output"],
                "reasoning": s.usage["reasoning"], "prompt": prompt, "completion": s.usage["output"],
                "total": s.usage["input"] + s.usage["output"], "calls": s.usage["calls"],
                "compressions": s.compression_count, "context_used": ctx_used, "context_max": 200_000,
                "context_percent": int(ctx_used * 100 / 200_000), "context_source": "estimate",
                "context_estimated": True, "cache_hit_pct": 0, "cache_read": s.usage["cache_read"],
                "cache_write": s.usage["cache_write"], "cost_usd": 0.0, "cost_status": "mock"}

    # ── identify / status ──────────────────────────────────────────────────────────────────
    def identify_payload(self) -> dict:
        return {
            "kind": "gateway", "pid": os.getpid(), "start_time": self.started_at, "hermes_home": str(self.home),
            "profile": "default", "instance_id": self.instance_id, "runtime_protocol": 1,
            "authority_epoch": self.authority_epoch, "state": self.state,
            "drain_reason": "mock-admin" if self.state == "draining" else None,
            "api_origin": self.api_origin,
            "served_profiles": [{"profile_id": p.profile_id, "home": p.profile_id} for p in self.profiles.values()],
            "parked_profiles": [], "capabilities": list(IDENTIFY_CAPABILITIES), "supervisor": "none",
            "launch_supervisor": "manual", "code_version": CODE_VERSION, "code_sha": "mock",
        }

    def status_payload(self) -> dict:
        busy = sum(1 for p in self.profiles.values() for s in p.sessions.values() if s.running)
        return {**self.identify_payload(), "gateway_state": "running" if self.state == "ready" else self.state,
                "active_agents": busy, "answered_at": now(), "answering_pid": os.getpid()}

    def ready_payload(self, conn: WsConn) -> dict:
        payload = {"skin": {"name": "default", "description": "Mock skin", "colors": {}, "light_colors": {},
                            "dark_colors": {}, "branding": {}, "banner_logo": "", "banner_hero": "",
                            "tool_prefix": "", "help_header": ""},
                   "skin_etag": "mock-skin-1", "change_events": True, "heartbeat": True,
                   "replay_epoch": self.replay_epoch, "resumed_handshake": True,
                   "session_authority": True, "reply_surface": True}
        if conn.host_scope:
            payload["skin_profile"] = conn.home_profile.name
            payload["profile_skins"] = {}
        return {"type": "gateway.ready", "payload": payload}

    def write_gateway_state(self) -> None:
        """gateway_state.json for Capiz's GatewayService.discover (points health at the mock)."""
        data = {"gateway_state": "running" if self.state == "ready" else self.state, "code_version": CODE_VERSION,
                "served_profiles": list(self.profiles), "pid": os.getpid(), "mock": True,
                "platforms": {"api_server": {"state": "disabled", "listener_base": self.api_origin}},
                "updated_at": now()}
        path = self.home / "gateway_state.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2))
        os.chmod(tmp, 0o600)
        tmp.replace(path)

    # ── runtime profiles (Stage 2 H7; agents create, rename and delete them) ─────────────────
    PROFILE_NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
    RESERVED_PROFILE_NAMES = {"default", "active", "import", "sessions", "all", "current", "projects"}

    def _check_new_profile_name(self, name) -> str:
        if not isinstance(name, str) or not self.PROFILE_NAME.fullmatch(name) or name in self.RESERVED_PROFILE_NAMES:
            raise ValueError(f"invalid profile name {name!r}")
        if name in self.profiles or self.s2.is_starting(name):
            raise ValueError(f"profile {name!r} already exists")
        return name

    async def add_profile(self, name: str, *, model: str = "claude-sonnet-4-5", provider: str = "anthropic",
                          description: str = "", clone_from: str | None = None, serve_delay: float = 0.0) -> Profile:
        """Create ``<home>/profiles/<name>`` (0700) and serve it: tickets, identify.served_profiles, every
        Stage 2 group seeded, gateway_state.json rewritten, ``sessions.changed``. With a serve delay (argument
        or ``mock-admin "profile serve-delay <s>"``) it is hot-served after that many real seconds; until then
        tickets for it are refused and RPC naming it answers ``4001 runtime_draining``."""
        self._check_new_profile_name(name)
        source = self.resolve_profile_name(clone_from) if clone_from else None
        if clone_from and source is None:
            raise ValueError(f"unknown profile to clone from {clone_from!r}")
        home = self.home / "profiles" / name
        for d in (home, home / "memories"):
            d.mkdir(parents=True, exist_ok=True)
            os.chmod(d, 0o700)
        prof = Profile(name, home, source.model if source else model, source.provider if source else provider,
                       description or (source.description if source else ""))
        if source is not None:
            prof.config = dict(source.config)
            prof.skills = [dict(sk) for sk in source.skills]
        delay = max(0.0, float(serve_delay or 0.0)) or self.s2.take_serve_delay()

        def serve_now() -> None:
            self.s2.starting.pop(name, None)
            self.profiles[name] = prof
            self.tickets.profile_ids.add(prof.profile_id)
            self.s2.seed_profile(prof)
            self.write_gateway_state()
            self.log.write("PROFILE", f"serving {name}", home=prof.profile_id)
            self.sessions_changed(prof)

        if delay > 0:
            self.s2.starting[name] = prof
            self.log.write("PROFILE", f"created {name}; hot-serve in {delay}s", home=prof.profile_id)
            asyncio.get_running_loop().call_later(delay, serve_now)
        else:
            serve_now()
        return prof

    async def remove_profile(self, name: str) -> None:
        """Stop serving a profile and delete its folder under ``<home>/profiles``; the launch home never."""
        if name == "default":
            raise ValueError("the launch home (default) cannot be removed")
        prof = self.profiles.get(name)
        if prof is None:
            raise ValueError(f"unknown profile {name!r}")
        # fix3: like a rename, 1.0.7 unserves the profile first (stop + join every turn, then drop the runtime), so a
        # running reply's interrupted message.complete reaches its subscribers before they are dropped.
        if not await self.stop_profile_turns(prof):
            raise ValueError("Profile workers did not stop; ownership retained")
        for s in prof.sessions.values():
            s.subscribers.clear()
        del self.profiles[name]
        self.tickets.profile_ids.discard(prof.profile_id)
        self.s2.profile_removed(prof)
        base = (self.home / "profiles").resolve()
        target = prof.home.resolve()
        if target.parent == base and target.is_dir():
            import shutil
            shutil.rmtree(target, ignore_errors=True)
        if read_active_profile(self.home) == name:
            (self.home / "active_profile").write_text("default\n")
        self.write_gateway_state()
        self.log.write("PROFILE", f"removed {name}")
        self.sessions_changed(name)         # its store left the watched set: a full refresh naming it

    async def rename_profile(self, old: str, new: str) -> Profile:
        """Rename a non-launch profile: its folder moves, so its profile id (home path) changes too."""
        if old == "default":
            raise ValueError("the launch home keeps its name (only its display name changes)")
        prof = self.profiles.get(old)
        if prof is None:
            raise ValueError(f"unknown profile {old!r}")
        self._check_new_profile_name(new)
        # 1.0.7 retires the old name's session authority BEFORE the folder moves (hermes_cli/profiles.py rename_profile:
        # _notify_multiplexer + wait_profile_unowned; gateway/run_runtime.py unserve_profile_runtime →
        # _retire_profile_authority: stop_authority_work, then join_authority_work, then the registry drops it). fix3
        # (recheck2-1): the stopped turns are joined first, so their interrupted message.complete reaches the clients
        # still subscribed; only then are the subscribers dropped (below).
        if not await self.stop_profile_turns(prof):
            raise ValueError("Profile workers did not stop; ownership retained")
        old_id = prof.profile_id
        new_home = self.home / "profiles" / new
        if prof.home.is_dir():
            prof.home.rename(new_home)
        else:
            new_home.mkdir(parents=True, exist_ok=True)
            os.chmod(new_home, 0o700)
        prof.name, prof.home = new, new_home
        self.profiles = {(new if k == old else k): v for k, v in self.profiles.items()}
        self.tickets.profile_ids.discard(old_id)
        self.tickets.profile_ids.add(prof.profile_id)
        if read_active_profile(self.home) == old:
            (self.home / "active_profile").write_text(new + "\n")
        # 1.0.7 retires the old name's session authority before the folder moves (hermes_cli/profiles.py
        # rename_profile: _notify_multiplexer + wait_profile_unowned; gateway/run_runtime.py unserve_profile_runtime)
        # and serves the new name with a fresh one: running turns stop, subscribers are dropped and a live id from
        # before the rename is unknown afterwards. The stored chats move with the folder (same stored ids): a client
        # resumes them under the new name (session.resume → a new live id) and continues the same chat.
        retired = 0
        for s in prof.sessions.values():
            if s.live or s.subscribers:
                retired += 1
            s.subscribers.clear()
            s.live = False
            s.live_id = "live_" + hexid(6)
        self.s2.profile_renamed(prof, old)
        self.write_gateway_state()
        self.log.write("PROFILE", f"renamed {old} -> {new}", home=prof.profile_id, live_retired=retired)
        self.sessions_changed(prof, extra=[{"profile": old, "full_refresh": True}])
        return prof

    async def stop_profile_turns(self, prof: "Profile") -> bool:
        """gateway/run_runtime.py _retire_profile_authority: claims are refused while the profile retires (queued turns
        don't start), every running turn is stopped and joined, bounded by TURN_SETTLE_SECONDS. Each stopped turn ends
        through finish_turn, which publishes its interrupted message.complete to the subscribers it still has. False
        when a turn did not settle in time (1.0.7 then keeps the profile's ownership and the rename/remove fails)."""
        sessions = list(prof.sessions.values())
        held = {id(s): s.queue_held for s in sessions}
        tasks = []
        for s in sessions:
            s.queue_held = True
            if s.turn_task and not s.turn_task.done():
                s.turn_task.cancel()
                tasks.append(s.turn_task)
        settled = True
        if tasks:
            _done, pending = await asyncio.wait(tasks, timeout=TURN_SETTLE_SECONDS)
            settled = not pending
            self.log.write("PROFILE", "turns stopped for retire", profile=prof.name, turns=len(tasks), settled=settled)
        for s in sessions:
            s.queue_held = held[id(s)]
        return settled

    # ── control socket ─────────────────────────────────────────────────────────────────────
    async def handle_control(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        response: dict
        request_id = None
        verb = None
        try:
            sock = writer.get_extra_info("socket")
            peer_uid = None
            if sock is not None and hasattr(socket, "LOCAL_PEERCRED"):
                with contextlib.suppress(OSError, struct.error):
                    # struct xucred { u_int cr_version; uid_t cr_uid; … } (SOL_LOCAL = 0 on macOS)
                    cred = sock.getsockopt(0, socket.LOCAL_PEERCRED, 76)
                    peer_uid = struct.unpack_from("I", cred, 4)[0]
            if peer_uid is not None and peer_uid != os.getuid():
                raise PermissionError("authenticated runtime bootstrap unavailable (peer is another user)")
            raw = await asyncio.wait_for(reader.readline(), 2.0)
            if len(raw) > 64 * 1024:
                raise ValueError("request too large")
            request = json.loads(raw.decode("utf-8"))
            if not isinstance(request, dict):
                raise ValueError("request must be a JSON object")
            request_id, verb = request.get("id"), request.get("verb")
            if verb == "identify":
                response = {"ok": True, "protocol": 1, "result": self.identify_payload()}
            elif verb == "status":
                response = {"ok": True, "protocol": 1, "result": self.status_payload()}
            elif verb == "session-ticket":
                response = {"ok": True, "protocol": 1, "result": self.control_session_ticket(request)}
            elif verb == "mock-admin":
                response = {"ok": True, "protocol": 1, "result": await self.admin((request.get("params") or {}).get("action"))}
            else:
                response = {"ok": False, "error": f"unknown verb: {verb!r}", "protocol": 1,
                            "supported_verbs": ["identify", "mock-admin", "session-ticket", "status"]}
        except Exception as exc:
            response = {"ok": False, "error": f"{type(exc).__name__}: {exc}", "protocol": 1}
        if request_id is not None:
            response["id"] = request_id
        self.log.write("CTRL", str(verb), ok=response.get("ok"),
                       error=repr(response.get("error")) if not response.get("ok") else None)
        with contextlib.suppress(Exception):
            writer.write(json.dumps(response, default=str).encode("utf-8") + b"\n")
            await writer.drain()
            writer.close()

    def control_session_ticket(self, request: dict) -> dict:
        if set(request) - {"protocol", "verb", "id", "params"} or request.get("protocol") != 1:
            raise PermissionError("invalid bootstrap envelope")
        params = request.get("params")
        if (not isinstance(params, dict) or not {"profile_id", "instance_id", "purpose"} <= set(params)
                or set(params) - {"profile_id", "instance_id", "purpose", "scope", "subject", "restart_wait", "via"}
                or params.get("restart_wait", "refuse") != "refuse"
                or params.get("via", "dashboard-login") != "dashboard-login"):
            raise PermissionError("invalid bootstrap parameters")
        if params["instance_id"] != self.instance_id:
            raise PermissionError("stale runtime instance")
        ticket = self.tickets.mint(profile_id=params["profile_id"], purpose=params["purpose"],
                                   scope=params.get("scope", "profile"))
        self.log.write("TICKET", "minted", purpose=params["purpose"], scope=params.get("scope", "profile"),
                       profile=params["profile_id"], ref=ticket_ref(ticket))
        return {"ticket": ticket, "expires_in_seconds": 30, "instance_id": self.instance_id,
                "profile_id": params["profile_id"], "runtime_protocol": 1}

    async def admin(self, action) -> dict:
        self.log.write("ADMIN", str(action))
        if action == "drain":
            self.state = "draining"
            self.write_gateway_state()
            for conn in list(self.connections):
                await conn.close(1013, "gateway draining")
            return {"state": self.state}
        if action == "ready":
            self.state = "ready"
            self.write_gateway_state()
            return {"state": self.state}
        if action == "kick":
            n = len(self.connections)
            for conn in list(self.connections):
                conn.abort()
            return {"kicked": n}
        if action == "expire-tickets":
            return {"revoked": self.tickets.revoke()}
        if action == "restart":
            asyncio.get_running_loop().call_soon(lambda: asyncio.ensure_future(self.restart()))
            return {"restarting": True, "old_api_origin": self.api_origin}
        if isinstance(action, str) and action.split()[:1] == ["stop-race"]:
            mode = (action.split()[1:] or ["off"])[0]
            if mode not in ("finish", "followup", "late", "off"):
                raise ValueError("stop-race needs finish | followup | late | off")
            self.stop_race = None if mode == "off" else mode
            return {"stop_race": self.stop_race}
        if isinstance(action, str) and action.split()[:1] == ["finalize-window"]:
            try:
                value = float((action.split()[1:] or ["0"])[0])
            except ValueError:
                raise ValueError("finalize-window needs a number of seconds") from None
            self.finalize_window = max(0.0, min(30.0, value))
            return {"finalize_window": self.finalize_window}
        if isinstance(action, str) and action.split()[:1] in (["post-settle-window"], ["late-steer"]):
            try:
                value = float((action.split()[1:] or ["0"])[0])
            except ValueError:
                raise ValueError("post-settle-window needs a number of seconds") from None
            self.post_settle_window = max(0.0, min(30.0, value))
            return {"post_settle_window": self.post_settle_window}
        if action == "stats":
            return {"state": self.state, "stop_race": self.stop_race, "finalize_window": self.finalize_window,
                    "post_settle_window": self.post_settle_window, "api_origin": self.api_origin, "instance_id": self.instance_id,
                    "connections": len(self.connections), "tickets": dict(self.tickets.stats),
                    "outstanding_tickets": self.tickets.outstanding(), **self.stats, "stage2": self.s2.stats()}
        res = await self.s2.admin(action)        # Stage 2 (H7): generic verbs (fail, delay, jobs, …) and "<group> …"
        if res is not None:
            return res
        raise ValueError(f"unknown admin action: {action!r}")

    async def restart(self) -> None:
        """Simulated gateway restart: new instance, new epoch, new port, tickets revoked, turns lost."""
        old = self.api_origin
        await self.s2.on_restart()               # Stage 2 (H5): plugin sockets close 1012 too
        for conn in list(self.connections):
            await conn.close(1012, "service restart")
        for p in self.profiles.values():
            for s in p.sessions.values():
                if s.turn_task:
                    s.turn_task.cancel()
                s.subscribers.clear()
                s.live = False
        await asyncio.sleep(0.3)
        await self.stop_http()
        self.instance_id = "mock-" + hexid(8)
        self.authority_epoch += 1
        self.replay_epoch = "ep-" + hexid(6)
        self.boot_id = hexid(8)
        # A restarted gateway is a new process (same mock pid): new start time, fresh change counters, ready.
        self.started_at = now()
        self.sessions_seq, self.sessions_broadcasts = {}, 0
        self.state = "ready"
        self.tickets = TicketStore(self.instance_id, {p.profile_id for p in self.profiles.values()}, self.log)
        await self.start_http(0)
        self.write_gateway_state()
        self.s2.after_restart()                  # Stage 2: reg.on_restart hooks (the old process's memory is gone)
        self.log.write("ADMIN", "restarted", old=old, new=self.api_origin, instance=self.instance_id)
        print(f"MOCK_API_ORIGIN={self.api_origin}", flush=True)

    # ── HTTP server ────────────────────────────────────────────────────────────────────────
    async def start_http(self, port: int) -> None:
        self.http_server = await asyncio.start_server(self.handle_http, "127.0.0.1", port, limit=256 * 1024)
        self.port = self.http_server.sockets[0].getsockname()[1]

    async def stop_http(self) -> None:
        if self.http_server is None:
            return
        self.http_server.close()
        for w in list(self.http_writers):
            with contextlib.suppress(Exception):
                w.close()
        with contextlib.suppress(Exception):
            await asyncio.wait_for(self.http_server.wait_closed(), 3.0)
        self.http_server = None

    async def handle_http(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        peer = writer.get_extra_info("peername")
        self.http_writers.add(writer)
        try:
            while True:
                try:
                    req = await read_http_request(reader, peer, writer)
                except HttpError as exc:
                    writer.write(http_response(exc.status, exc.body, keep_alive=False))
                    await writer.drain()
                    break
                if req is None:
                    break
                if (req.header("upgrade") or "").lower() == "websocket":
                    self.http_writers.discard(writer)
                    await self.handle_ws_upgrade(req, reader, writer)
                    return
                keep_alive = (req.header("connection") or "").lower() != "close" and req.version == "HTTP/1.1"
                status, body = await self.handle_rest(req)
                writer.write(http_response(status, body, keep_alive=keep_alive, head=req.method == "HEAD"))
                await writer.drain()
                if not keep_alive:
                    break
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            self.http_writers.discard(writer)
            with contextlib.suppress(Exception):
                writer.close()

    def is_public_path(self, req: HttpRequest) -> bool:
        """PUBLIC_PATHS plus Stage 2 routes declared public (and GET /mock/* pages) (H3)."""
        return req.path in PUBLIC_PATHS or self.s2.is_public(req)

    def _host_ok(self, req: HttpRequest) -> bool:
        host = (req.header("host") or "").strip().lower()
        return host in {f"127.0.0.1:{self.port}", f"localhost:{self.port}", f"[::1]:{self.port}"}

    async def handle_rest(self, req: HttpRequest) -> tuple[int, dict]:
        self.stats["http"] += 1
        tickets = req.header_all(TICKET_HEADER)
        logf = dict(origin="present" if req.has_header("origin") else None,
                    tickets=len(tickets) or None, profile=req.q("profile"))
        status, body, purpose, reason = 500, {"detail": "internal"}, None, None
        try:
            if req.peer and req.peer[0] not in ("127.0.0.1", "::1"):
                raise HttpError(401, {"detail": "Unauthorized"}, "peer not loopback")
            if not self._host_ok(req):
                raise HttpError(400, {"detail": "Invalid host header"}, f"bad Host {req.header('host')!r}")
            if req.has_header("origin"):
                raise HttpError(401, {"detail": "Unauthorized"}, f"Origin header present ({req.header('origin')!r})")
            if self.state != "ready" and not (req.method == "GET" and self.is_public_path(req)):
                raise HttpError(503, {"error": "gateway_not_ready", "state": self.state}, "gateway draining")
            grant = None
            if tickets:
                if len(tickets) != 1:
                    raise HttpError(401, {"detail": "Unauthorized"}, "more than one ticket header")
                grant, purpose = self.redeem_http(req, tickets[0])
                self.check_profile_scope(req, grant)
            elif not self.is_public_path(req):
                raise HttpError(401, {"detail": "Unauthorized"}, "missing X-Hermes-Gateway-Ticket")
            # Stage 2 (H3): faults (after the guards), then module routes, then the core chain.
            await self.s2.faults.before_rest(req, grant)
            hit = await self.s2.route_rest(req, grant)
            status, body = hit if hit is not None else self.route_rest(req, grant)
            if status == 404 and isinstance(body, dict) and body.get("mock") == "route not implemented":
                reason = "route not implemented in mock"
        except HttpError as exc:
            status, body, reason = exc.status, exc.body, exc.reason
            self.stats["http_rejected"] += 1
        except Exception as exc:
            status, body, reason = 500, {"detail": f"mock error: {exc}"}, f"{type(exc).__name__}: {exc}"
        self.log.write("HTTP", f"{req.method} {req.raw_path}", status=status, purpose=purpose,
                       reason=repr(reason) if reason else None, **logf)
        return status, body

    def redeem_http(self, req: HttpRequest, ticket: str) -> tuple[dict, str]:
        where = f"{req.method} {req.raw_path}"
        try:
            return self.tickets.redeem(ticket, purpose="native-http", where=where), "native-http"
        except PermissionError as first:
            path = req.path.rstrip("/")
            alt = None
            if req.method == "POST" and path == "/api/profiles":
                alt = "native-profile-create"
            elif req.method in ("PATCH", "DELETE") and re.fullmatch(r"/api/profiles/[^/]+", path) \
                    and path.split("/")[3] not in ("active", "import", "sessions"):
                alt = "native-profile-registry"
            if alt:
                try:
                    return self.tickets.redeem(ticket, purpose=alt, where=where), alt
                except PermissionError as exc:
                    raise HttpError(401, {"detail": "Unauthorized"}, f"ticket refused: {exc}")
            raise HttpError(401, {"detail": "Unauthorized"}, f"ticket refused: {first}")

    def _own_profile(self, value, grant: dict, current: bool) -> None:
        if value is None or (isinstance(value, str) and current and (not value.strip() or value.strip().lower() == "current")):
            return
        prof = self.resolve_profile_name(value)
        if prof is None or prof.profile_id != grant["profile_id"]:
            raise HttpError(403, {"detail": "profile_scope_mismatch"},
                            f"profile selector {value!r} does not name the ticket's home")

    def check_profile_scope(self, req: HttpRequest, grant: dict) -> None:
        """Mirror of hermes_cli/dashboard_auth/native_http.py::_check_profile_scope."""
        if grant["purpose"] == "native-profile-create":
            return
        path = req.path.rstrip("/")
        if grant["purpose"] == "native-profile-registry":
            # native_http.py 143-162 ``_check_registry_scope`` (Stage 2 H7): every ?profile= and the path name
            # must be the grant's home, and the launch home (the mock's default root) is never deleted; a
            # PATCH (display-name rename) of it stays allowed.
            target = path.split("/")[3] if path.count("/") >= 3 else ""
            for value in req.query.get("profile", []):
                self._own_profile(value, grant, current=False)
            self._own_profile(target, grant, current=False)
            if grant["profile_id"] == str(self.home) and req.method != "PATCH":
                raise HttpError(403, {"detail": "profile_scope_mismatch"}, "the launch home cannot be deleted")
            return
        current = not path.startswith(("/api/profiles/", "/api/cron/jobs", "/api/sessions", "/api/fs/download",
                                       "/api/fs/read-data-url", "/api/fs/stat", "/api/fs/rename"))
        for value in req.query.get("profile", []):
            self._own_profile(value, grant, current)
        body = req.json()
        if isinstance(body, dict) and "profile" in body:
            self._own_profile(body["profile"], grant, current)
        if path.startswith("/api/cron/jobs") and not req.q("profile"):
            raise HttpError(403, {"detail": "profile_scope_mismatch"}, "/api/cron/jobs requires ?profile=<name>")
        if path == "/api/profiles":
            if req.method != "GET":
                raise HttpError(403, {"detail": "profile_scope_mismatch"}, "only GET /api/profiles with native-http")
        elif path.startswith("/api/profiles/"):
            suffix = path[len("/api/profiles/"):]
            collections = {"active": {"GET", "POST"}, "import": {"POST"}, "projects/tree": {"GET"},
                           "sessions": {"GET"}, "sessions/pull-requests": {"POST"}, "sessions/sidebar": {"GET"}}
            collection = suffix if req.method in collections.get(suffix, ()) else None
            selector = {"sessions": "profile", "sessions/sidebar": "recents_profile",
                        "projects/tree": "profile", "sessions/pull-requests": "profile"}.get(collection or "")
            if selector:
                values = req.query.get(selector, [])
                if not values:
                    raise HttpError(403, {"detail": "profile_scope_mismatch"}, f"missing ?{selector}=")
                for value in values:
                    self._own_profile(value, grant, current=False)
            elif collection == "active" and req.method == "GET":
                return
            elif collection in ("active", "import"):
                raise HttpError(403, {"detail": "profile_scope_mismatch"}, "refused for native tickets")
            else:
                self._own_profile(suffix.split("/", 1)[0], grant, current=False)
                if req.method in ("PATCH", "DELETE"):
                    raise HttpError(403, {"detail": "profile_scope_mismatch"}, "registry write needs its own ticket")

    def rest_profile(self, req: HttpRequest, grant: dict | None, selector: str = "profile") -> Profile:
        value = req.q(selector)
        if value and value.strip().lower() not in ("current", "all"):
            prof = self.resolve_profile_name(value)
            if prof is None:
                raise HttpError(404, {"detail": "Profile not found"}, f"unknown profile {value!r}")
            return prof
        if grant is not None:
            return self.profile_for_home(grant["profile_id"]) or self.profiles["default"]
        return self.profiles["default"]

    def rest_session_patch(self, req: HttpRequest, grant: dict | None, session_id: str) -> tuple[int, dict]:
        """PATCH /api/sessions/{id} like rename_session_endpoint (1.0.7): a fenced 'sidebar' mutation of
        title / archived / hidden / pinned / unread. Unfenced → 409 (as Hermes), stale revision → 409."""
        body = req.json()
        if not isinstance(body, dict):
            return 422, {"detail": "invalid body"}
        allowed = {"request_id", "expected_revision", "expected_generation", "title", "archived", "hidden",
                   "pinned", "unread", "project_membership", "profile"}
        extra = sorted(set(body) - allowed)
        if extra:
            return 422, {"detail": [{"type": "extra_forbidden", "loc": ["body", k]} for k in extra]}
        prof = self.resolve_profile_name(body["profile"]) if body.get("profile") else self.rest_profile(req, grant)
        if prof is None:
            return 404, {"detail": "Profile not found"}
        s = prof.sessions.get(session_id)
        if s is None or not s.persisted:
            return 404, {"detail": "not_found"}
        rid, rev = body.get("request_id"), body.get("expected_revision")
        if rid is None and rev is None and body.get("expected_generation") is None:
            return 409, {"detail": "client_upgrade_required"}
        if rid is None or rev is None:
            return 409, {"detail": "mutation_identity_required"}
        if rid in s.mutations:
            return 200, {"ok": True, **s.mutations[rid]}
        if not isinstance(rev, int) or rev != s.revision:
            return 409, {"detail": "revision_conflict"}
        for key in ("title", "archived", "hidden", "pinned", "unread"):
            if body.get(key) is not None:
                setattr(s, key, str(body[key]).strip()[:200] if key == "title" else bool(body[key]))
        s.revision += 1
        result = {"session_id": session_id, "operation": "sidebar", "revision": s.revision, "status": "committed",
                  "title": s.title}
        s.mutations[rid] = result
        if body.get("title") is not None:
            self.publish(s, "session.title", {"session_id": s.stored_id, "title": s.title})
        self.publish(s, "session.updated", {"session_id": s.stored_id, "operation": "sidebar", "revision": s.revision,
                                            "title": s.title, "archived": s.archived, "pinned": s.pinned})
        self.sessions_changed(prof, s)
        return 200, {"ok": True, **result}

    def rest_session_delete(self, req: HttpRequest, grant: dict | None, session_id: str) -> tuple[int, dict]:
        """DELETE /api/sessions/{id} like delete_session_endpoint (1.0.7): the fence stands in the query, a chat that
        is gone already is a success, and a chat whose agent works or that has child chats is refused. Scripted for
        tests: a title with "[children]" has child chats, one with "[locked]" can't be loaded."""
        prof = self.rest_profile(req, grant)
        s = prof.sessions.get(session_id)
        rid = req.q("request_id")
        try:
            rev = int(req.q("expected_revision")) if req.q("expected_revision") else None
            gen = int(req.q("expected_generation")) if req.q("expected_generation") else None
        except ValueError:
            return 422, {"detail": [{"type": "int_parsing", "loc": ["query", "expected_revision"]}]}
        if rid is None and rev is None and gen is None:
            return 409, {"detail": "client_upgrade_required"}
        if rid is None or rev is None:
            return 409, {"detail": "mutation_identity_required"}
        if s is None or not s.persisted:
            return 200, {"ok": True, "already_absent": True}
        if "[locked]" in s.title:
            return 404, {"detail": "not_found"}
        if "[children]" in s.title:
            return 409, {"detail": "session_has_children"}
        if rev != s.revision:
            return 409, {"detail": "revision_conflict"}
        if gen is not None and gen != s.execution_generation:
            return 409, {"detail": "stale_generation"}
        if s.running:
            return 409, {"detail": "session_busy"}
        s.subscribers.clear()
        prof.sessions.pop(session_id, None)
        self.sessions_changed(prof, s, tree_changed=True)
        return 200, {"ok": True, "session_id": session_id, "operation": "delete", "revision": s.revision + 1,
                     "status": "committed", "deleted_ids": [session_id]}

    # ── REST routes ────────────────────────────────────────────────────────────────────────
    def route_rest(self, req: HttpRequest, grant: dict | None) -> tuple[int, dict]:
        path = req.path.rstrip("/") or "/"
        m = req.method
        if path == "/health" and m == "GET":
            return 200, {"status": "ok", "platform": "hermes-agent", "mock": True, "version": BASE_VERSION}
        if path == "/api/health" and m == "GET":
            return 200, {"ok": True, "version": BASE_VERSION, "displayVersion": CODE_VERSION, "commit": "mock",
                         "auth_required": False}
        if path == "/api/status" and m == "GET":
            busy = sum(1 for p in self.profiles.values() for s in p.sessions.values() if s.running)
            return 200, {
                "version": BASE_VERSION, "release_date": "2026-12-01", "config_version": 30,
                "latest_config_version": 30, "can_update_hermes": False,
                "gateway_running": self.state == "ready", "gateway_state": "running" if self.state == "ready" else self.state,
                "gateway_platforms": {}, "gateway_exit_reason": None, "gateway_updated_at": now(),
                "gateway_heartbeat_stale_s": None, "gateway_shared_with": list(self.profiles),
                "gateway_mode": "multiplex", "profiles": list(self.profiles), "active_agents": busy,
                "gateway_busy": busy > 0, "gateway_drainable": True, "restart_drain_timeout": 60,
                "active_sessions": busy, "auth_required": False, "auth_flows": [], "auth_providers": [],
                "nous_session_valid": False, "install_id": "mock-install", "boot_id": self.boot_id,
                "config_unset": [],
            }
        if path == "/api/model/info" and m == "GET":
            prof = self.rest_profile(req, grant)
            model, provider = self.profile_model(prof)       # follows an Agents-page change (agents.model_of)
            return 200, {"model": model, "provider": provider, "auto_context_length": 200_000,
                         "config_context_length": None, "effective_context_length": 200_000,
                         "capabilities": {"reasoning": True, "vision": True, "tools": True}}
        if path == "/api/model/options" and m == "GET":
            return 200, self.model_options(self.rest_profile(req, grant))
        if path == "/api/profiles" and m == "GET":
            return 200, {"profiles": [self.profile_dict(p) for p in self.profiles.values()], "unfinished_deletes": []}
        if path == "/api/profiles/active" and m == "GET":
            # hermes_cli/web_routers/profiles.py: ``active`` is the sticky profile (the home's
            # ``active_profile`` file), ``current`` the profile this server is scoped to.
            return 200, {"active": read_active_profile(self.home) or "default", "current": "default"}
        if path == "/api/profiles/sessions/sidebar" and m == "GET":
            return 200, self.sidebar(req, grant)
        if path == "/api/sessions" and m == "GET":
            prof = self.rest_profile(req, grant)
            rows = self.session_rows(prof, include_archived=req.q("archived") in ("include", "only"),
                                     archived_only=req.q("archived") == "only")
            limit = max(1, min(int(req.q("limit", "50") or 50), 500))
            offset = max(0, int(req.q("offset", "0") or 0))
            page = rows[offset:offset + limit]
            # include_pinned (persistence/sqlite/conversation/_store/sessions.py): every page also gets the pinned chats that it
            # lacks, whatever ``archived`` says.
            page += [r for r in self.session_rows(prof, include_archived=True) if r["pinned"] and r not in page]
            return 200, {"sessions": page, "total": len(rows), "limit": limit, "offset": offset,
                         "has_more": offset + limit < len(rows)}
        if path == "/api/sessions/search" and m == "GET":
            return 200, self.search(req, grant)
        mo = re.fullmatch(r"/api/sessions/([^/]+)/mutation-snapshot", path)
        if mo and m == "GET":
            # hermes_cli/web_routers/sessions.py get_session_mutation_snapshot: the fence counters.
            s = self.rest_profile(req, grant).sessions.get(mo.group(1))
            ok = s is not None and s.persisted
            return 200, {"session_id": mo.group(1), "exists": ok, "runtime_revision": s.revision if ok else 0,
                         "runtime_generation": s.execution_generation if ok else None,
                         "project_id": None}
        mo = re.fullmatch(r"/api/sessions/([^/]+)", path)
        if mo and m == "PATCH" and mo.group(1) not in ("search", "stats", "empty", "prune"):
            return self.rest_session_patch(req, grant, mo.group(1))
        if mo and m == "DELETE" and mo.group(1) not in ("search", "stats", "empty", "prune"):
            return self.rest_session_delete(req, grant, mo.group(1))
        mo = re.fullmatch(r"/api/sessions/([^/]+)(/messages)?", path)
        if mo and m == "GET" and mo.group(1) not in ("search", "stats", "empty"):
            prof = self.rest_profile(req, grant)
            s = prof.sessions.get(mo.group(1)) or next(
                (x for x in prof.sessions.values() if x.live_id == mo.group(1)), None)
            if s is None or not s.persisted:
                return 404, {"detail": "Session not found"}
            if not mo.group(2):
                return 200, self.list_row(s)
            return 200, self.messages_page(req, s)
        if path == "/api/cron/jobs" and m == "GET":
            prof = self.rest_profile(req, grant)
            return 200, [dict(j) for j in prof.cron_jobs]
        if path == "/api/skills" and m == "GET":
            return 200, [dict(sk) for sk in self.rest_profile(req, grant).skills]
        if path == "/api/memory" and m == "GET":
            prof = self.rest_profile(req, grant)
            return 200, {"active": "", "providers": [
                {"name": "builtin", "label": "Built-in memory", "available": True, "configured": True,
                 "active": True, "description": "MEMORY.md and USER.md in the profile home"}],
                "builtin_files": {"memory": 1840 if prof.is_default else 420, "user": 512}}
        if path == "/api/audio/transcribe" and m == "POST":
            return 200, {"transcript": "This is a mock transcript.", "provider": "mock"}
        if path == "/api/audio/voice-config" and m == "GET":
            # hermes_cli/web_routers/audio.py + speech/voice/client_config.py: no client-direct
            # provider configured, so both directions relay; no live STT, no host TTS.
            self.rest_profile(req, grant)
            return 200, {"ok": True,
                         "stt": {"mode": "relay", "reason": "no client-direct STT provider", "streaming": False,
                                 "streaming_conversation": False, "preview": False, "preview_conversation": False},
                         "tts": {"mode": "relay", "reason": "no client-direct TTS provider", "available": False}}
        if path == "/api/audio/voice-live/status" and m == "GET":
            # speech/voice/live_engines.py resolve_voice_live_status: voice_chat_mode unset (auto)
            # and no realtime credential, so auto resolves to the chained mode with nothing live.
            self.rest_profile(req, grant)
            off = lambda model, why: {"available": False, "reason": why, "model": model, "voice": ""}  # noqa: E731
            return 200, {"ok": True, "selected": "auto", "mode": "chained", "available": False, "reason": None,
                         "model": "", "voice": "", "greeting": False,
                         "engines": {"gpt-live": off("gpt-realtime", "no OpenAI credential"),
                                     "grok-live": off("grok-voice", "no xAI credential"),
                                     "gemini-live": off("gemini-live", "no Gemini credential"),
                                     "elevenlabs-live": off("", "no ElevenLabs agent configured")}}
        if path.startswith("/api/"):
            return 404, {"detail": "Not Found", "mock": "route not implemented"}
        return 404, {"detail": "Not Found"}

    def profile_model(self, p: Profile) -> tuple[str, str]:
        """The agent's configured (model, provider). Once Stage 2 ``agents`` is loaded it owns the model (the
        Agents page, Local models' "Use for <agent>" through ``agents.set_model``), so the core asks
        ``agents.model_of``; otherwise the seeded Profile values."""
        got = self.s2.call_optional("agents.model_of", p, default=None)
        if isinstance(got, dict):
            return str(got.get("model") or ""), str(got.get("provider") or "")
        return p.model, p.provider

    def profile_dict(self, p: Profile) -> dict:
        model, provider = self.profile_model(p)
        return {"name": p.name, "path": p.profile_id, "is_default": p.is_default, "model": model,
                "provider": provider, "has_env": False, "skill_count": len(p.skills), "gateway_running": True,
                "description": p.description, "description_auto": False,
                "display_name": "Bumble" if p.name == "bumble" else "", "bot_title": "", "ui_meta": {},
                "distribution_name": None, "distribution_version": None, "distribution_source": None,
                "has_alias": False}

    def model_options(self, prof: Profile) -> dict:
        caps = {mdl: {"reasoning": True, "fast": mdl.endswith("haiku-4-5"), "vision": True} for mdl in ANTHROPIC_MODELS}
        model, provider = self.profile_model(prof)
        return {"model": model, "provider": provider, "providers": [
            {"slug": "anthropic", "name": "Anthropic", "models": list(ANTHROPIC_MODELS),
             "total_models": len(ANTHROPIC_MODELS), "is_current": provider == "anthropic",
             "authenticated": True, "source": "built-in", "auth_type": "api_key", "capabilities": caps,
             "featured_models": ANTHROPIC_MODELS[:2], "unavailable_models": []},
            {"slug": "openrouter", "name": "OpenRouter", "models": list(OPENROUTER_MODELS),
             "total_models": len(OPENROUTER_MODELS), "is_current": provider == "openrouter",
             "authenticated": True, "source": "built-in", "auth_type": "api_key",
             "capabilities": {mdl: {"reasoning": True} for mdl in OPENROUTER_MODELS}, "unavailable_models": []},
            {"slug": "local", "name": "Local (Ollama)", "models": [], "total_models": 0, "is_current": False,
             "authenticated": False, "source": "built-in", "warning": "Not configured in the mock"},
        ]}

    def session_rows(self, prof: Profile, *, include_archived=False, archived_only=False,
                     sources=None, exclude=None) -> list[dict]:
        rows = []
        for s in prof.sessions.values():
            if not s.persisted or s.hidden or s.message_count < 1:
                continue
            if archived_only and not s.archived:
                continue
            if s.archived and not (include_archived or archived_only):
                continue
            if sources is not None and s.source not in sources:
                continue
            if exclude and s.source in exclude:
                continue
            rows.append(self.list_row(s))
        rows.sort(key=lambda r: (not r["pinned"], -(r["last_active"] or 0)))
        return rows

    def sidebar(self, req: HttpRequest, grant: dict | None) -> dict:
        prof = self.rest_profile(req, grant, selector="recents_profile")

        def csv(name):
            return [x.strip() for x in (req.q(name) or "").split(",") if x.strip()]
        rl = max(1, min(int(req.q("recents_limit", "20") or 20), 500))
        recents = self.session_rows(prof, exclude=csv("recents_exclude") or None)[:rl]
        cron = self.session_rows(prof, sources={"cron"})[:max(1, min(int(req.q("cron_limit", "50") or 50), 500))]
        messaging_all = self.session_rows(prof, exclude=csv("messaging_exclude") or None)
        messaging = messaging_all[:max(1, min(int(req.q("messaging_limit", "100") or 100), 500))]
        total_tokens = sum(s.usage["input"] + s.usage["output"] for s in prof.sessions.values())
        return {
            "recents": {"sessions": recents, "profiles_truncated": {prof.name: len(recents) >= rl},
                        "profiles_usage": {prof.name: {"tokens": total_tokens, "cost_usd": 0.0,
                                                       "sessions": len(self.session_rows(prof))}}},
            "cron": {"sessions": cron},
            "messaging": {"sessions": messaging, "total": len(messaging_all)},
            "errors": [], "storage": {},
        }

    def search(self, req: HttpRequest, grant: dict | None) -> dict:
        q = (req.q("q") or "").strip()
        if not q:
            return {"results": []}
        prof = self.rest_profile(req, grant)
        limit = max(1, min(int(req.q("limit", "20") or 20), 100))
        low = q.lower()
        results = []
        for s in sorted(prof.sessions.values(), key=lambda x: -x.last_active):
            if not s.persisted:
                continue
            hit = None
            if low in s.stored_id.lower():
                hit = {"snippet": s.preview() or f"Session ID: {s.stored_id}", "role": None}
            else:
                for msg in s.messages:
                    text = msg.get("text") or ""
                    i = text.lower().find(low)
                    if i >= 0:
                        a, b = max(0, i - 30), min(len(text), i + len(q) + 30)
                        hit = {"snippet": text[a:i] + ">>>" + text[i:i + len(q)] + "<<<" + text[i + len(q):b],
                               "role": msg["role"]}
                        break
                if hit is None and low in (s.title or "").lower():
                    hit = {"snippet": s.preview() or f"Session title matched: {q}", "role": None}
            if hit is None:
                continue
            row = self.list_row(s)
            row.update({"session_id": s.stored_id, "snippet": hit["snippet"], "role": hit["role"],
                        "session_started": s.started_at})
            results.append(row)
            if len(results) >= limit:
                break
        return {"results": results}

    def messages_page(self, req: HttpRequest, s: Session) -> dict:
        order = req.q("order")
        if order not in (None, "oldest", "latest"):
            raise HttpError(400, {"detail": "order must be one of: oldest, latest"}, "bad order")
        limit = 500 if req.q("limit") is None else max(0, min(int(req.q("limit")), 500))
        offset = max(0, int(req.q("offset", "0") or 0))
        latest = order == "latest" or (order is None and req.q("limit") is None)
        rows = [dict(self.project_message(m), id=m["row_id"], session_id=s.stored_id) for m in s.messages]
        if latest:
            end = max(0, len(rows) - offset)
            page = rows[max(0, end - limit):end]
            has_more = end - limit > 0
        else:
            page = rows[offset:offset + limit]
            has_more = offset + limit < len(rows)
        pagination = {"limit": limit, "offset": offset, "order": order or ("latest" if latest else "oldest"),
                      "returned": len(page)}
        if latest:
            pagination["has_more"] = has_more
            pagination["next_cursor"] = None
        return {"session_id": s.stored_id, "profile": s.profile.name, "messages": page, "pagination": pagination}

    # ── WebSocket upgrade ──────────────────────────────────────────────────────────────────
    async def handle_ws_upgrade(self, req: HttpRequest, reader, writer) -> None:
        protocols = [p.strip() for p in ",".join(req.header_all("sec-websocket-protocol")).split(",") if p.strip()]
        ticket_protocols = [p for p in protocols if p.startswith(TICKET_PREFIX)]
        if not ticket_protocols:
            ticket, reason = "", "none"
        elif GATEWAY_PROTOCOL not in protocols or len(ticket_protocols) != 1:
            ticket, reason = "", "invalid"
        else:
            ticket = ticket_protocols[0][len(TICKET_PREFIX):]
            reason = "ok" if ticket else "invalid"
        key = req.header("sec-websocket-key")
        logf = dict(origin="present" if req.has_header("origin") else None,
                    protocols=",".join("hermes-gateway-ticket.<t>" if p.startswith(TICKET_PREFIX) else p for p in protocols),
                    ticket=ticket_ref(ticket) if ticket else None)

        async def reject(code: int, why: str) -> None:
            self.stats["ws_rejected"] += 1
            self.log.write("WS", f"upgrade {req.raw_path} refused", code=code, reason=repr(why), **logf)
            if self.args.ws_reject == "http" or not key:
                # What uvicorn really does when a handler closes before accept: an HTTP 403.
                writer.write(http_response(403, {"detail": why, "mock_close_code": code}, keep_alive=False))
                await writer.drain()
                writer.close()
                return
            # Accept, then close with the code, so the client can observe it.
            head = ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    f"Sec-WebSocket-Accept: {ws_accept_key(key)}\r\n")
            if GATEWAY_PROTOCOL in protocols:
                head += f"Sec-WebSocket-Protocol: {GATEWAY_PROTOCOL}\r\n"
            writer.write(head.encode() + b"\r\n" + ws_encode(0x8, ws_close_payload(code, why)))
            await writer.drain()
            with contextlib.suppress(Exception):
                await asyncio.wait_for(reader.read(1024), 1.0)
            writer.close()

        if req.path.startswith("/api/plugins/") and self.s2.has_ws(req.path):   # Stage 2 (H5): plugin sockets
            return await self.s2.serve_plugin_ws(req, reader, writer)
        if req.path != "/api/ws":
            self.log.write("WS", f"upgrade {req.raw_path} refused (no such socket in the mock)", **logf)
            writer.write(http_response(404, {"detail": "Not Found"}, keep_alive=False))
            await writer.drain()
            writer.close()
            return
        if (req.header("sec-websocket-version") or "") != "13" or not key:
            writer.write(http_response(400, {"detail": "bad websocket handshake"}, keep_alive=False))
            await writer.drain()
            writer.close()
            return
        if not self._host_ok(req):
            return await reject(4403, f"bad Host header {req.header('host')!r}")
        if req.has_header("origin"):
            return await reject(4403, f"Origin header present ({req.header('origin')!r})")
        if reason == "none":
            return await reject(4401, "no hermes-gateway-ticket subprotocol")
        if reason != "ok":
            return await reject(4403, "ambiguous gateway subprotocol set (need hermes-gateway-v1 + exactly one ticket)")
        if self.state != "ready":
            return await reject(1013, "gateway draining")
        try:
            grant = self.tickets.redeem(ticket, purpose="interactive", where="WS /api/ws")
        except PermissionError as exc:
            return await reject(4401, f"ticket refused: {exc}")
        if self.profile_for_home(grant["profile_id"]) is None:
            return await reject(4403, "unserved profile")
        head = ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {ws_accept_key(key)}\r\nSec-WebSocket-Protocol: {GATEWAY_PROTOCOL}\r\n\r\n")
        writer.write(head.encode())
        await writer.drain()
        conn = WsConn(self, reader, writer, grant, GATEWAY_PROTOCOL)
        self.stats["ws_opened"] += 1
        self.log.write("WS", "upgrade /api/ws accepted", conn=conn.id, purpose="interactive",
                       scope=grant.get("scope"), profile=grant["profile_id"], **logf)
        await conn.run()

    # ── JSON-RPC dispatch ──────────────────────────────────────────────────────────────────
    async def rpc(self, conn: WsConn, method: str, params: dict):
        # gateway/session_controls.py ``dispatch``: the socket's own authority is the ticket's
        # profile (the host, ``default``, for Capiz's host-scoped socket). Only a non-empty
        # string ``profile`` routes: to a served sibling (``_sibling_for``; host scope only), or to
        # our own home. ``profile`` is then stripped for the ``_PROFILE_IMPLICIT`` verbs only; every
        # other verb keeps it and its closed key set decides. A session of a sibling addressed
        # without ``profile`` is therefore looked up in the host and answers ``4001 not_found``.
        profile = conn.home_profile
        named = params.get("profile")
        if isinstance(named, str) and named:
            target = self.resolve_profile_name(named)
            if target is None:
                if self.s2.is_starting(named):   # Stage 2 (H7): hot-serve still building it (session_controls.py 265-269)
                    raise refusal("runtime_draining", field="profile", detail="the profile is still starting")
                raise refusal("profile_mismatch")
            if target is not conn.home_profile and not conn.host_scope:
                raise refusal("profile_mismatch")
            if target is not conn.home_profile:
                self.log.write("ROUTE", f"{method} -> sibling profile {target.name!r}", conn=conn.id)
            profile = target
            if method in PROFILE_IMPLICIT or self.args.lenient_profiles:
                params = {k: v for k, v in params.items() if k != "profile"}
        if method == "gateway.ping":
            return {"ok": True}
        if method in BLOCKED:
            raise Refusal(-32601, f"unknown method: {method} — not available on this Hermes backend",
                          {"reason": "unknown_method"})
        entry = self.s2.rpc_entry(method)        # Stage 2 (H6): module verbs (contract by kind, faults, handler)
        if entry is not None:
            return await entry.invoke(conn, profile, params)
        contract = CANONICAL.get(method)
        if contract is not None:
            problems = param_problems(contract, params)
            if problems:
                raise Refusal(4001, "invalid_params", {"reason": "invalid_params", "fields": problems})
        elif method in LEGACY:
            problems = param_problems(LEGACY[method], params)
            if problems:
                raise Refusal(4000, f"unknown param key: {problems[0]}", {"reason": "invalid_params", "fields": problems})
        handler = getattr(self, "m_" + method.replace(".", "_"), None)
        if handler is None or (contract is None and method not in LEGACY):
            raise Refusal(-32601, f"unknown method: {method} — not available on this Hermes backend",
                          {"reason": "unknown_method"})
        if self.state != "ready" and method in ("session.create", "prompt.submit", "session.mutate"):
            raise refusal("runtime_draining")
        await self.s2.faults.before_rpc(method, profile)   # Stage 2: fail/delay/hang reach core verbs too
        return await handler(conn, profile, params)

    # handshake --------------------------------------------------------------------------
    def capabilities_result(self) -> dict:
        return {"server_requests": list(SERVER_REQUEST_METHODS), "declines_not_shown": True,
                "canonical_clarify_batch": False, "client_activity": False, "client_activity_connection": False,
                "project_sessions_paging": False, "device_bridge": False, "device_bridge_profiles": False,
                "device_bridge_connections": False}

    def apply_client_caps(self, conn: WsConn, caps) -> None:
        if isinstance(caps, dict):
            conn.server_requests = bool(caps.get("server_requests"))
            if isinstance(caps.get("client"), dict):
                conn.client_label = caps["client"]

    async def m_client_hello(self, conn, profile, p):
        self.apply_client_caps(conn, p.get("capabilities"))
        replays = []
        watermarks = p.get("watermarks") if isinstance(p.get("watermarks"), dict) else {}
        for sid, last in watermarks.items():
            try:
                s = self.find_session(profile, sid)
            except Refusal:
                replays.append({"session_id": sid, "events": [], "latest_seq": 0, "last_sequence": 0,
                                "epoch": self.replay_epoch, "replay_epoch": self.replay_epoch, "truncated": False,
                                "snapshot_required": False, "count": 0, "refusal": "not_found"})
                continue
            res = self.events_since(s, int(last or 0), p.get("replay_epoch"))
            res["session_id"] = sid
            res["open_requests"] = None
            replays.append(res)
        return {"capabilities_result": self.capabilities_result(), "skin_etag": "mock-skin-1",
                "per_session_replay": replays, "open_requests": []}

    async def m_client_capabilities(self, conn, profile, p):
        self.apply_client_caps(conn, p)
        return self.capabilities_result()

    async def m_gateway_capabilities(self, conn, profile, p):
        return {"per_session_exclusive_submit": True, "resumed_handshake": True}

    async def m_runtime_describe(self, conn, profile, p):
        return {"instance_id": self.instance_id, "profile_id": profile.profile_id,
                "authority_epoch": self.authority_epoch, "capabilities": list(RUNTIME_CAPABILITIES),
                "session_create": {"sources": ["cli", "tui", "gui", "acp", "tool", "oneshot"],
                                   "parameters": sorted(CREATE_KEYS.split())},
                "skin": self.ready_payload(conn)["payload"]["skin"]}

    # profiles / models / config ---------------------------------------------------------
    async def m_profiles_list(self, conn, profile, p):
        include = p.get("include_sessions", True)
        rows = []
        for prof in self.profiles.values():
            model, provider = self.profile_model(prof)
            row = {"name": prof.name, "path": prof.profile_id, "is_default": prof.is_default, "model": model,
                   "provider": provider, "description": prof.description,
                   "display_name": "Bumble" if prof.name == "bumble" else "", "skill_count": len(prof.skills),
                   "previous_names": [], "ui_meta_revisions": {}, "ui_meta": {}, "has_avatar": False}
            if include:
                latest = max((s for s in prof.sessions.values() if s.persisted and not s.archived),
                             key=lambda s: s.last_active, default=None)
                row["last_session"] = None if latest is None else {
                    "id": latest.stored_id, "title": latest.title, "preview": latest.preview(),
                    "started_at": latest.started_at, "last_active": latest.last_active,
                    "message_count": latest.message_count}
            rows.append(row)
        return {"bot_mode_protocol": True, "install_id": "mock-install", "profiles": rows}

    async def m_profiles_describe(self, conn, profile, p):
        # HA/tui_gateway/methods_profiles.py 67-79 (_resolve_profile, legacy errors without data): 4063 "name
        # required", 4064 "profile '<name>' not found".
        name = str(p.get("name") or "").strip()
        if not name:
            raise Refusal(4063, "name required", legacy=True)
        prof = self.resolve_profile_name(name)
        if prof is None:
            raise Refusal(4064, f"profile '{name}' not found", legacy=True)
        model, provider = self.profile_model(prof)
        return {"name": prof.name, "description": prof.description,
                "soul": f"# {prof.name}\n\nYou are a helpful assistant running on the Capiz mock gateway.\n",
                "model": {"model": model, "provider": provider},
                "skills": [{"name": s["name"], "enabled": s.get("enabled", True), "description": s["description"]}
                           for s in prof.skills],
                "toolsets": [{"name": n, "enabled": n != "browser"} for n in ("core", "web", "memory", "browser")],
                "toolsets_pinned": False, "mcp_servers": []}

    async def m_model_options(self, conn, profile, p):
        res = self.model_options(profile)
        sid = p.get("session_id")
        if sid:
            s = self.find_session(profile, sid)
            res["model"], res["provider"] = s.model, s.provider
        return res

    async def m_config_get(self, conn, profile, p):
        key = p["key"]
        s = self.find_session(profile, p["session_id"]) if p.get("session_id") else None
        if key == "reasoning":
            return {"key": key, "value": s.reasoning_effort if s else profile.config["reasoning"]}
        if key == "fast":
            return {"key": key, "value": "fast" if (s and s.service_tier == "priority") else profile.config["fast"],
                    "options": ["normal", "fast"]}
        if key == "model":
            if s is not None:
                return {"key": key, "model": s.model, "provider": s.provider}
            model, provider = self.profile_model(profile)     # the configured default (agents.model_of)
            return {"key": key, "model": model, "provider": provider}
        return {"key": key, "value": profile.config.get(key)}

    async def m_config_set(self, conn, profile, p):
        key, value = p["key"], p.get("value")
        if key == "model":
            raise refusal("use_session_mutation_model")
        s = self.find_session(profile, p["session_id"]) if p.get("session_id") else None
        if s and key == "reasoning":
            s.reasoning_effort = str(value or "none")
        elif s and key == "fast":
            s.service_tier = "priority" if str(value) in ("fast", "true", "True", "on") else "normal"
        else:
            profile.config[key] = value
        if s:
            self.publish(s, "session.info", self.snapshot_info(s))
        return {"key": key, "value": value if isinstance(value, (str, bool)) or value is None else json.dumps(value),
                "scope": p.get("scope") or ("session" if s else "global")}

    async def m_commands_catalog(self, conn, profile, p):
        pairs = [["/help", "Show available commands"], ["/new", "Start a new session"],
                 ["/model", "Switch the model for this session"], ["/compress", "Compress the conversation context"],
                 ["/usage", "Show token usage"], ["/title", "Rename this session"]]
        skills = {s["name"]: {"usage": s.get("usage", 0), "origin": "local"} for s in profile.skills if s.get("enabled")}
        return {"pairs": pairs, "sub": {"/model": ANTHROPIC_MODELS}, "canon": {"/clear": "/new"},
                "commands": {c: {"argument_mode": "text", "desktop": c[1:], "slash_exec": True} for c, _ in pairs},
                "categories": [{"name": "Session", "pairs": pairs[:3]}, {"name": "Context", "pairs": pairs[3:]}],
                "skills": skills, "skill_count": len(skills)}

    async def m_prompt_history_list(self, conn, profile, p):
        return {"entries": list(profile.prompt_history)}

    async def m_prompt_history_add(self, conn, profile, p):
        text = str(p["text"])
        remembered = bool(text.strip()) and (not profile.prompt_history or profile.prompt_history[-1] != text)
        if remembered:
            profile.prompt_history.append(text)
        return {"ok": True, "remembered": remembered}

    async def m_projects_tree(self, conn, profile, p):
        return {"projects": [], "active_id": None, "scoped_session_ids": []}

    async def m_projects_list(self, conn, profile, p):
        return {"projects": [], "active_id": None}

    async def m_insights_get(self, conn, profile, p):
        days = int(p.get("days") or 30)
        cutoff = now() - days * 86400
        sess = [s for s in profile.sessions.values() if s.persisted and s.last_active >= cutoff]
        return {"days": days, "sessions": len(sess), "messages": sum(s.message_count for s in sess)}

    # sessions ---------------------------------------------------------------------------
    async def m_session_list(self, conn, profile, p):
        scope = p.get("scope", "live")
        if scope not in ("live", "stored"):
            raise refusal("invalid_params", fields=["scope"])
        limit = p.get("limit", 200)
        if not isinstance(limit, int) or limit < 1:
            raise refusal("invalid_params", fields=["limit"])
        limit = min(limit, 200)
        picker = bool(p.get("picker"))
        items = [s for s in profile.sessions.values()
                 if (s.live if scope == "live" else s.persisted)
                 and (p.get("include_hidden") or not s.hidden) and not s.archived]
        if p.get("title") is not None:
            items = [s for s in profile.sessions.values() if s.persisted and s.title == p.get("title")
                     and (p.get("include_hidden") or not s.hidden)]
        query = p.get("query")
        if scope == "stored" and isinstance(query, str) and query:
            low = query.lower()
            items = [s for s in items if low in (s.title or "").lower() or low in s.stored_id.lower()]
        items.sort(key=lambda s: -s.last_active)
        offset = 0
        if scope == "stored" and p.get("cursor"):
            try:
                offset = int(base64.urlsafe_b64decode(str(p["cursor"]).encode()).decode().split(":", 1)[1])
            except Exception:
                raise refusal("invalid_params", fields=["cursor"])
        page = items[offset:offset + limit]
        rows = []
        for s in page:
            row = {"session_id": s.live_id if scope == "live" else s.stored_id, "id": s.stored_id,
                   "title": s.title or "", "source": s.source, "started_at": s.started_at,
                   "message_count": s.message_count, "running": s.running, "model": s.model,
                   "resolved_id": s.stored_id, "root_title": s.title or None}
            if picker:
                row.update({"preview": s.preview() or None, "last_reply": s.last_reply() or None, "cwd": s.cwd,
                            "git_branch": None, "workspace": s.cwd, "last_active_at": s.last_active,
                            "pinned": s.pinned})
            rows.append(row)
        res = {"sessions": rows, "scope": scope}
        if scope == "stored":
            nxt = offset + limit
            res["next_cursor"] = base64.urlsafe_b64encode(f"o:{nxt}".encode()).decode() if nxt < len(items) else None
        return res

    async def m_session_active_list(self, conn, profile, p):
        cur = p.get("current_session_id")
        out = []
        for s in profile.sessions.values():
            if not s.live:
                continue
            out.append({"current": cur in (s.live_id, s.stored_id), "id": s.live_id, "last_active": s.last_active,
                        "message_count": s.message_count, "model": s.model, "preview": s.preview(),
                        "session_key": s.stored_id, "source": s.source, "started_at": s.started_at,
                        "status": s.live_status(), "title": s.title or ""})
        return {"sessions": out}

    async def m_session_most_recent(self, conn, profile, p):
        latest = max((s for s in profile.sessions.values() if s.persisted), key=lambda s: s.last_active, default=None)
        if latest is None:
            return {"session_id": None}
        return {"session_id": latest.stored_id, "title": latest.title, "started_at": latest.started_at,
                "source": latest.source}

    async def m_session_create(self, conn, profile, p):
        source = p.get("source", "gui")
        if source not in ("cli", "tui", "gui", "acp", "tool", "oneshot"):
            raise refusal("invalid_params", fields=["source"])
        rid = p.get("request_id")
        if isinstance(rid, str) and rid:
            for s in profile.sessions.values():
                if getattr(s, "create_request_id", None) == rid:
                    return self.snapshot(conn, s)
        if p.get("model"):
            model, provider = p["model"], p.get("provider") or None
        else:                                    # a new chat starts on the agent's configured model
            pm, pp = self.profile_model(profile)
            model, provider = pm or None, p.get("provider") or pp or None
        s = Session(profile, title=str(p.get("title") or ""), source="desktop" if source == "gui" else source,
                    model=model, provider=provider, persisted=False)
        s.create_request_id = rid
        if p.get("reasoning"):
            s.reasoning_effort = str(p["reasoning"])
        if p.get("service_tier"):
            s.service_tier = str(p["service_tier"])
        if p.get("cwd"):
            s.cwd = str(p["cwd"])
        s.hidden = bool(p.get("hidden"))
        profile.sessions[s.stored_id] = s
        self.log.write("SESS", "created", profile=profile.name, stored=s.stored_id, live=s.live_id)
        return self.snapshot(conn, s)

    async def m_session_resume(self, conn, profile, p):
        sid = p.get("session_id") or ""
        if not sid and p.get("title"):
            s = next((x for x in profile.sessions.values() if x.title == p["title"] and x.persisted), None)
            if s is None:
                raise refusal("not_found")
        elif not sid and p.get("latest"):
            s = max((x for x in profile.sessions.values() if x.persisted), key=lambda x: x.last_active, default=None)
            if s is None:
                raise refusal("not_found")
        else:
            s = self.find_session(profile, sid)
        return self.snapshot(conn, s, omit_messages=bool(p.get("omit_messages")),
                             display_projection=bool(p.get("display_projection")))

    async def m_session_detach(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        detached = s.subscribers.get(conn) == p["subscription_id"]
        if detached:
            s.subscribers.pop(conn, None)
        return {"session_id": p["session_id"], "subscription_id": p["subscription_id"], "detached": detached}

    async def m_session_history(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        rows = self.display_messages(s)
        return {"count": len(rows), "messages": rows,
                "fork_after_row_id": None}

    async def m_session_transcript(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        limit = p.get("limit", 100)
        if not isinstance(limit, int) or not 1 <= limit <= 500:
            raise refusal("invalid_params", fields=["limit"])
        order = p.get("order", "oldest")
        if order not in ("oldest", "latest"):
            raise refusal("invalid_params", fields=["order"])
        rows = [self.project_message(m) for m in s.messages]
        offset = 0
        if p.get("cursor"):
            try:
                offset = int(base64.urlsafe_b64decode(str(p["cursor"]).encode()).decode().split(":", 1)[1])
            except Exception:
                raise refusal("invalid_params", fields=["cursor"])
        if order == "latest":
            end = len(rows) - offset
            page = rows[max(0, end - limit):max(0, end)]
            more = end - limit > 0
        else:
            page = rows[offset:offset + limit]
            more = offset + limit < len(rows)
        nxt = base64.urlsafe_b64encode(f"o:{offset + limit}".encode()).decode() if more else None
        return {"session_id": s.live_id if s.live else s.stored_id, "rows": page, "next_cursor": nxt,
                "reset": False, "available": True, "running": s.running}

    # ── attachments (1.0.7 methods_prompt.py + prompt_attachments.py) ───────────────────────────
    # The mock decodes and checks the bytes like Hermes, then answers with the path Hermes would use
    # under the session workspace's ``attachments/`` folder. Nothing is written to disk.
    _ATTACH_MAX = 25 * 1024 * 1024
    _IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".heic")

    @staticmethod
    def _attach_name(name: str, fallback: str = "attachment") -> str:
        candidate = re.sub(r"[\x00-\x1f]+", "_", Path(str(name or "").strip()).name)
        return candidate.strip().strip(".") or fallback

    @staticmethod
    def _ref_value(value: str) -> str:
        if not value or not re.search(r"[\s\[\]()<>{}'\"`]", value):
            return value
        for q in ("`", '"', "'"):
            if q not in value:
                return f"{q}{value}{q}"
        return value

    def _attach_dir(self, profile: Profile, s: Session) -> Path:
        return profile.home / "workspace" / "attachments"

    def _decode_b64(self, raw: str, *, label: str) -> bytes:
        try:
            data = base64.b64decode(raw, validate=True)
        except Exception:
            raise Refusal(4016, f"invalid base64 {label}", legacy=True)
        if not data:
            raise Refusal(4016, f"{label} is empty", legacy=True)
        if len(data) > self._ATTACH_MAX:
            raise Refusal(4017, f"{label} too large", legacy=True)
        return data

    async def m_file_attach(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        raw = str(p.get("path") or "").strip()
        data_url = str(p.get("data_url") or "").strip()
        name = str(p.get("name") or "").strip()
        if not raw and not data_url:
            raise Refusal(4015, "path or data_url required", legacy=True)
        if raw:
            stored = Path(raw) if Path(raw).is_absolute() else self._attach_dir(profile, s) / raw
            uploaded = False
        else:
            m = re.match(r"^data:[^,;]*(?:;[^,;=]+=[^,;]*)*;base64,(.*)$", data_url, re.S)
            if not m:
                raise Refusal(5028, "data_url must be a base64 data: URL", legacy=True)
            self._decode_b64(m.group(1), label="file")
            stored = self._attach_dir(profile, s) / self._attach_name(name)
            uploaded = True
        workspace = profile.home / "workspace"
        try:
            ref_path = str(stored.relative_to(workspace))
        except ValueError:
            ref_path = str(stored)
        s.attached_files.append(str(stored))
        self.log.write("ATTACH", f"file.attach {stored.name} uploaded={uploaded}", conn=conn.id)
        return {"attached": True, "name": stored.name, "path": str(stored), "ref_path": ref_path,
                "ref_text": f"@file:{self._ref_value(ref_path)}", "uploaded": uploaded}

    def _image_result(self, s: Session, path: Path, **extra) -> dict:
        return {"attached": True, "path": str(path), "count": len(s.attached_images), **extra, "name": path.name}

    async def m_image_attach(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        raw = str(p.get("path") or "").strip()
        if not raw:
            raise Refusal(4015, "path required", legacy=True)
        path = Path(raw.split("\n", 1)[0].strip())
        if path.suffix.lower() not in self._IMAGE_EXTS:
            raise Refusal(4016, f"unsupported image: {path.name}", legacy=True)
        s.attached_images.append(str(path))
        return self._image_result(s, path, remainder="", text=f"[User attached image: {path.name}]")

    async def m_image_attach_bytes(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        raw = str(p.get("content_base64") or p.get("data") or "").strip()
        if not raw:
            raise Refusal(4015, "content_base64 required", legacy=True)
        if raw.startswith("data:"):
            if not raw.split(",", 1)[0].startswith("data:image/"):
                raise Refusal(4016, "not an image", legacy=True)
            raw = raw.split(",", 1)[1] if "," in raw else ""
        data = self._decode_b64(raw, label="image")
        ext = ".png" if data[:8] == b"\x89PNG\r\n\x1a\n" else ".jpg" if data[:3] == b"\xff\xd8\xff" else \
            ".gif" if data[:4] == b"GIF8" else ".webp" if data[8:12] == b"WEBP" else \
            (Path(str(p.get("filename") or "")).suffix.lower() or ("." + str(p.get("ext") or "png").lstrip(".").lower()))
        if ext not in self._IMAGE_EXTS:
            raise Refusal(4016, f"unsupported image extension: {ext}", legacy=True)
        path = profile.home / "images" / f"upload_{hexid(6)}{ext}"
        s.attached_images.append(str(path))
        self.log.write("ATTACH", f"image.attach_bytes {path.name} bytes={len(data)}", conn=conn.id)
        return self._image_result(s, path, remainder="", text=f"[User attached image: {path.name}]", bytes=len(data))

    async def m_image_detach(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        raw = str(p.get("path") or "").strip()
        if not raw:
            raise Refusal(4015, "path required", legacy=True)
        before = len(s.attached_images)
        s.attached_images = [x for x in s.attached_images if x != raw]
        return {"detached": len(s.attached_images) != before, "count": len(s.attached_images)}

    async def m_session_info(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        info = self.snapshot_info(s)
        info.update({"version": BASE_VERSION, "release_date": "2026-12-01", "context_length": 200_000,
                     "usage": self.usage_block(s), "desktop_protocol": GATEWAY_PROTOCOL})
        return info

    async def m_session_stats(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        u = self.usage_block(s)
        return {"input_tokens": s.usage["input"], "output_tokens": s.usage["output"],
                "cache_read_tokens": s.usage["cache_read"], "cache_write_tokens": s.usage["cache_write"],
                "prompt_tokens": s.usage["input"], "completion_tokens": s.usage["output"],
                "total_tokens": s.usage["input"] + s.usage["output"], "reasoning_tokens": s.usage["reasoning"],
                "api_calls": s.usage["calls"], "last_prompt_tokens": s.usage["input"],
                "context_tokens": u["context_used"], "context_length": 200_000, "config_context_length": None,
                "context_source": "estimate", "compression_count": s.compression_count, "avg_latency_s": 0.8,
                "tokens_per_s": 62.0, "last_turn_tokens": 0, "rate_limit": None, "active_subagents": 0,
                "model": s.model, "provider": s.provider, "fallback_model": None}

    async def m_session_context_breakdown(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        msgs = sum(len(m.get("text") or "") for m in s.messages) // 4
        cats = [{"id": "system", "label": "System prompt", "tokens": 2100, "color": "#7c8cff"},
                {"id": "tools", "label": "Tool definitions", "tokens": 900, "color": "#46c2a5"},
                {"id": "memory", "label": "Memory", "tokens": 200, "color": "#e3b341"},
                {"id": "messages", "label": "Messages", "tokens": msgs, "color": "#f0883e"}]
        used = sum(c["tokens"] for c in cats)
        return {"categories": cats, "context_max": 200_000, "context_percent": int(used * 100 / 200_000),
                "context_used": used, "estimated_total": used, "context_estimated": True,
                "context_source": "estimate", "model": s.model}

    async def m_session_account_usage(self, conn, profile, p):
        self.find_session(profile, p["session_id"])
        return {"lines": ["Mock provider: no plan limits apply."], "nous_route": False}

    async def m_session_export(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        fmt = p.get("format") or "markdown"
        lines = [f"# {s.title or 'Untitled chat'}", ""]
        for m in s.messages:
            lines += [f"**{m['role']}**: {m.get('text') or ''}", ""]
        return {"format": fmt, "filename": f"{s.stored_id}.md", "content": "\n".join(lines)}

    def events_since(self, s: Session, last: int, epoch) -> dict:
        snapshot_required = truncated = False
        events: list[dict] = []
        if epoch and epoch != self.replay_epoch:
            snapshot_required = truncated = True
        else:
            oldest = s.events[0]["seq"] if s.events else s.seq + 1
            if last < oldest - 1:
                truncated = snapshot_required = True
            events = [dict(e) for e in s.events if e["seq"] > last]
        return {"events": events, "latest_seq": s.seq, "last_sequence": s.seq, "epoch": self.replay_epoch,
                "replay_epoch": self.replay_epoch, "truncated": truncated, "snapshot_required": snapshot_required,
                "count": len(events), "open_requests": [dict(r) for r in s.open_requests.values()]}

    async def m_session_events_since(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        last = p.get("last_sequence") or p.get("last_seen") or 0
        if not isinstance(last, int):
            raise refusal("invalid_params", fields=["last_sequence"])
        return self.events_since(s, last, p.get("replay_epoch"))

    # turns ------------------------------------------------------------------------------
    def receipt(self, s: Session, admission_id: str, status: str, outcome=None, generation=None) -> dict:
        return {"admission_id": admission_id, "ref": {"profile_id": s.profile.profile_id, "session_id": s.live_id},
                "sequence": self.admission_seq, "status": status, "outcome": outcome,
                "authority_epoch": self.authority_epoch, "execution_generation": generation}

    async def m_prompt_submit(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        text, sub = p["text"], p["submission_id"]
        if not isinstance(text, str) or not isinstance(sub, str) or not sub:
            raise refusal("invalid_params", fields=["text" if not isinstance(text, str) else "submission_id"])
        if sub in s.submissions:
            return dict(s.admissions[s.submissions[sub]])
        self.admission_seq += 1
        aid = "adm_" + hexid(6)
        s.submissions[sub] = aid
        entry = {"input_id": p.get("input_id") or ("in_" + hexid(4)), "text": text, "conn": conn,
                 "submission_id": sub}
        if s.running or s.queue_held or p.get("queued") and s.queue:
            entry["receipt"] = self.receipt(s, aid, "queued")
            s.queue.append(entry)
            s.admissions[aid] = entry["receipt"]
            self.publish(s, "session.info", {"pending": self.pending_rows(s), "running": s.running})
            return dict(entry["receipt"])
        return dict(self.start_turn(s, aid, entry))

    def start_turn(self, s: Session, aid: str, entry: dict) -> dict:
        # The turn takes the queued attachments (server.py: attached_images is consumed by the next run).
        s.attached_images.clear()
        s.attached_files.clear()
        s.execution_generation += 1
        gen = s.execution_generation
        s.running = True
        s.live = True
        entry["receipt"] = self.receipt(s, aid, "started", generation=gen)
        s.admissions[aid] = entry["receipt"]
        s.current_admission = entry
        if s.source == "cron":
            # gateway/session_cron.py execute(): refuses_input → no run, no stored rows, a failed settlement.
            s.turn_task = asyncio.create_task(self.refuse_cron_turn(s, aid, gen, entry))
            self.log.write("TURN", "admitted into a cron session (read-only)", session=s.stored_id, generation=gen)
            return entry["receipt"]
        # A late steer from the previous turn is still buffered on the agent this turn adopts.
        s.steers = list(s.carried_steers)
        if s.carried_steers:
            self.log.write("STEER", "carried into this turn (it arrived after the last turn-end settle)",
                           session=s.stored_id, count=len(s.carried_steers))
        s.carried_steers.clear()
        s.redirect = None
        s.turn_phase = "streaming"
        s.stop_requested = s.finish_now = s.stop_after_settle = False
        first_prompt = not s.persisted
        s.persisted = True
        # Live prompt rows (6829/6833/6837) carry display_metadata {gateway_input_owner, submission_id};
        # the app anchors steer resolution on the submission_id.
        # A carry-over turn (a steer the follow-up cap requeued) has no submission of its own.
        row = s.add_message("user", entry["text"], display_metadata=None if entry.get("carry_over") else {
            "gateway_input_owner": MOCK_INPUT_OWNER, "submission_id": entry.get("submission_id")})
        entry["prompt_row_id"] = row["row_id"]
        if first_prompt:
            self.sessions_changed(s.profile, s, tree_changed=True)   # a new row in the stored listing
        s.turn_task = asyncio.create_task(self.run_turn(s, aid, gen, entry))
        self.log.write("TURN", "started", session=s.stored_id, generation=gen, scenario=pick_scenario(entry["text"]))
        return entry["receipt"]

    async def m_prompt_cancel(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        aid = p["admission_id"]
        for q in list(s.queue):
            if q["receipt"]["admission_id"] == aid:
                s.queue.remove(q)
                q["receipt"] = dict(q["receipt"], status="terminal", outcome="cancelled")
                s.admissions[aid] = q["receipt"]
                self.publish(s, "session.info", {"pending": self.pending_rows(s), "running": s.running})
                return dict(q["receipt"])
        if s.current_admission and s.current_admission["receipt"]["admission_id"] == aid and s.turn_task:
            s.turn_task.cancel()
            with contextlib.suppress(BaseException):
                await s.turn_task
            return dict(s.admissions[aid])
        if aid in s.admissions:
            return dict(s.admissions[aid])
        raise refusal("not_found")

    async def m_prompt_receipt(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        aid = p["admission_id"]
        if aid not in s.admissions:
            raise refusal("not_found")
        out = dict(s.admissions[aid])
        if p.get("include_result") and out.get("status") == "terminal" and aid in s.admission_results:
            # gateway/session_controls.py:1104-1123: a terminal admission's result, including a steer the
            # turn handed back instead of running it (gateway/run_busy.py:273-287 result.pending_steer).
            res = s.admission_results[aid]
            out["result"] = {k: v for k, v in res.items() if k != "usage"}
            out["usage"] = res.get("usage")
        return out

    async def m_prompt_resume_queue(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        s.queue_held = False
        self.maybe_start_next(s)
        return self.handle(s)

    def handle(self, s: Session) -> dict:
        return {"ref": {"profile_id": s.profile.profile_id, "session_id": s.live_id}, "instance_id": self.instance_id,
                "authority_epoch": self.authority_epoch, "revision": s.revision,
                "execution_generation": s.execution_generation, "execution_state": s.execution_state()}

    def check_generation(self, s: Session, gen, *, must_run: bool) -> None:
        if not isinstance(gen, int) or isinstance(gen, bool):
            raise refusal("invalid_params", fields=["execution_generation"])
        ok = gen == s.execution_generation or (self.args.lenient and gen <= s.execution_generation)
        if not ok or (must_run and not s.running):
            raise refusal("stale_generation", execution_generation=s.execution_generation)

    async def m_session_interrupt(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        self.check_generation(s, p["execution_generation"], must_run=False)
        if p.get("hold_queue"):
            s.queue_held = True
        if not (s.running and s.turn_task):
            return self.handle(s)
        race = self.stop_race if not s.prompts and not s.open_requests else None
        if race:
            # Scripted Stop-vs-finish race (mock-admin "stop-race ..."), one shot. The turn's model loop
            # ends normally (the rest of the reply is flushed at once) and the Stop lands:
            #   finish   - before the turn-end steer settle: steer dropped, turn settles complete (d1);
            #   followup - after it: the leftover steer is stored as the follow-up's plain user row,
            #              then the follow-up is interrupted before it answers (d2);
            #   late     - after settlement: the chain runs to the end, then stale_generation (d3).
            self.stop_race = None
            self.log.write("RACE", f"stop-race {race}", session=s.stored_id, generation=s.execution_generation)
            s.finish_now = True
            if race == "finish":
                s.stop_requested = True
                return self.handle(s)
            if race == "followup":
                s.stop_after_settle = True
                return self.handle(s)
            task = s.turn_task
            with contextlib.suppress(BaseException):
                await task
            raise refusal("stale_generation", execution_generation=s.execution_generation)
        if s.turn_phase == "post_settle":
            # After the turn-end settle a Stop reaches the agent as interrupt(), which never drops a
            # buffered steer (agent/interrupt_control.py:244-339); the next turn's adopt_agent soft-clears
            # the flag and keeps the steer. The generation still runs until settlement.
            self.log.write("TURN", "stop after the turn-end settle (buffered steer kept)", session=s.stored_id)
            return self.handle(s)
        if s.turn_phase == "finalizing":
            # agent/interrupt_control.py:380-394: the model loop already ended; the Stop is published
            # before the turn-end settle, which drops the unread steer. The turn still settles
            # completed, and the handle is answered (the generation is running until settlement).
            s.stop_requested = True
            self.log.write("TURN", "stop in the finalizer window", session=s.stored_id)
            return self.handle(s)
        s.turn_task.cancel()
        with contextlib.suppress(BaseException):
            await s.turn_task
        return self.handle(s)

    async def m_session_steer(self, conn, profile, p):
        # gateway/session_busy_controls.py:246-304 correct(verb="steer") -> SessionAuthority.steer_agent.
        # No event is published, at steer time or when the steer is read.
        s = self.find_session(profile, p["session_id"], run_control=True)
        self.check_generation(s, p["execution_generation"], must_run=True)
        text = p["text"]
        if not isinstance(text, str) or (not text.strip() and not p.get("attachments")):
            raise refusal("invalid_params", fields=["text"])
        base = {"text": text, "execution_generation": s.execution_generation, "authority_epoch": self.authority_epoch}
        if s.current_admission and "steer-reject" in s.current_admission["text"].lower():
            # Scripted: the authority has no live agent to take it (session_authority.py steer_agent).
            self.log.write("NOTE", "scripted steer rejection", session=s.stored_id)
            return {"status": "rejected", **base, "delivered": False}
        if text.strip():
            s.steers.append(text.strip())
        self.log.write("STEER", "buffered", session=s.stored_id, generation=s.execution_generation,
                       phase=s.turn_phase, chars=len(text.strip()))
        return {"status": "queued", **base}

    async def m_session_redirect(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"], run_control=True)
        self.check_generation(s, p["execution_generation"], must_run=True)
        if p.get("attachments"):
            raise refusal("invalid_params", fields=["attachments"])
        s.redirect = str(p["text"])
        return {"status": "redirected", "text": s.redirect, "execution_generation": s.execution_generation,
                "authority_epoch": self.authority_epoch}

    async def _respond_prompt(self, profile, p, kind: str, field: str):
        s = self.find_session(profile, p["session_id"], run_control=True)
        self.check_generation(s, p["execution_generation"], must_run=True)
        pid = p["prompt_id"]
        prompt = s.prompts.get(pid)
        if prompt is None:
            return {"status": "already_resolved", "prompt_id": pid}
        if prompt["kind"] != kind:
            raise refusal("invalid_params")
        if pid in s.refuse_once:
            # Scripted ("clarify-refuse" / "approve-refuse"): refuse the first answer even with the
            # right profile; the prompt stays open, so a retry resolves it.
            s.refuse_once.discard(pid)
            self.log.write("NOTE", f"scripted refusal of {kind}.respond", session=s.stored_id, prompt=pid)
            raise refusal("not_found")
        value = p[field]
        if not isinstance(value, str) or (kind == "approval" and value not in prompt["choices"]):
            raise refusal("invalid_params", fields=[field])
        fut = s.prompt_waiters.get(pid)
        if fut is not None and not fut.done():
            fut.set_result(value)
        return {"status": "resolved", "prompt_id": pid}

    async def m_approval_respond(self, conn, profile, p):
        return await self._respond_prompt(profile, p, "approval", "choice")

    async def m_clarify_respond(self, conn, profile, p):
        return await self._respond_prompt(profile, p, "clarify", "answer")

    async def m_subagent_list(self, conn, profile, p):
        # gateway/session_ancillary.py ``subagent.list``: live children of this session (none in the
        # mock) and recently failed async delegations (SubagentListResult).
        self.find_session(profile, p["session_id"])
        return {"subagents": [], "delegations": []}

    async def m_session_mutate(self, conn, profile, p):
        s = self.find_session(profile, p["session_id"])
        profile = s.profile  # the owner (differs from the routed one only under --lenient-profiles)
        op, payload, rid = p["operation"], p["payload"], p["request_id"]
        if not isinstance(payload, dict):
            raise refusal("invalid_params", fields=["payload"])
        if op not in MUTATE_OPS:
            raise refusal("invalid_params", fields=["operation"])
        if rid in s.mutations:
            return dict(s.mutations[rid])
        if not isinstance(p["expected_revision"], int) or p["expected_revision"] != s.revision:
            raise refusal("revision_conflict", revision=s.revision)
        if op in MUTATE_NEEDS_GENERATION and p.get("expected_generation") is not None:
            if p["expected_generation"] != s.execution_generation:
                raise refusal("stale_generation", execution_generation=s.execution_generation)
        if op in MUTATE_REFUSED_WHILE_BUSY and s.running:
            raise refusal("session_busy")
        extra: dict = {}
        if op == "rename":
            title = payload.get("title")
            if not isinstance(title, str):
                raise refusal("invalid_params", fields=["payload.title"])
            s.title = title.strip()[:200]
            self.publish(s, "session.title", {"session_id": s.stored_id, "title": s.title})
        elif op == "archive":
            s.archived = bool(payload.get("archived", True))
        elif op == "sidebar":
            for key in ("title", "archived", "hidden", "pinned", "unread"):
                if key in payload:
                    setattr(s, key, payload[key] if key == "title" else bool(payload[key]))
        elif op == "delete":
            for c in list(s.subscribers):
                s.subscribers.pop(c, None)
            profile.sessions.pop(s.stored_id, None)
            extra["deleted"] = True
        elif op == "rewind":
            target = payload.get("target_message_id")
            if not isinstance(target, int) or target <= 0:
                raise refusal("invalid_params", fields=["payload.target_message_id"])
            if not any(m["row_id"] == target for m in s.messages):
                raise refusal("not_found", field="payload.target_message_id")
            before = len(s.messages)
            s.messages = [m for m in s.messages if m["row_id"] < target]
            extra.update({"removed": before - len(s.messages), "target_message_id": target})
        elif op == "reset":
            s.messages = []
        elif op == "model":
            if not payload.get("model"):
                raise refusal("invalid_params", fields=["payload.model"])
            s.model = str(payload["model"])
            s.provider = str(payload.get("provider") or s.provider)
            if payload.get("reasoning"):
                s.reasoning_effort = str(payload["reasoning"])
            extra["model"], extra["provider"] = s.model, s.provider
            self.publish(s, "session.info", self.snapshot_info(s))
        elif op == "reasoning":
            s.reasoning_effort = str(payload.get("effort") or "none")
            self.publish(s, "session.info", self.snapshot_info(s))
        elif op == "workspace":
            s.cwd = str(payload.get("cwd") or s.cwd)
        elif op == "branch":
            child = Session(profile, title=str(payload.get("title") or (s.title + " (branch)")), source=s.source,
                            model=s.model, provider=s.provider)
            through = payload.get("through_message_id")
            for m in s.messages:
                if isinstance(through, int) and m["row_id"] > through:
                    break
                child.add_message(m["role"], m.get("text") or "", at=m["timestamp"],
                                  **{k: v for k, v in m.items() if k not in ("role", "text", "content", "timestamp", "row_id")})
            profile.sessions[child.stored_id] = child
            extra["branched_session_id"] = child.stored_id
        elif op == "compress":
            if not s.messages:
                extra.update({"status": "noop", "lines": ["Nothing to compress."]})
            else:
                self.publish(s, "status.update", {"kind": "compacting", "text": "Compressing context…"})
                slow = "slow" in str(payload.get("focus") or "").lower()
                await self.sleep(65.0 if slow else 1.5)
                keep = int(payload.get("keep_last") or 2) if payload.get("partial") else 2
                before = len(s.messages)
                kept = s.messages[-keep:] if keep else []
                s.messages = []
                summary = s.add_message("assistant", f"[Context summary] {before - len(kept)} earlier messages were "
                                                     "compressed by the mock gateway.", display_kind="compaction")
                for m in kept:
                    m["row_id"] = s.next_row_id
                    s.next_row_id += 1
                    s.messages.append(m)
                s.compression_count += 1
                extra.update({"status": "compressed", "removed": before - len(kept),
                              "before_messages": before, "after_messages": len(s.messages),
                              "lines": [f"Compressed {before - len(kept)} messages into one summary."],
                              "summary_row_id": summary["row_id"]})
                self.publish(s, "status.update", {"kind": "compacting", "text": "Context compressed"})
        s.revision += 1
        result = {"session_id": p["session_id"], "operation": op, "revision": s.revision, "status": "committed", **extra}
        s.mutations[rid] = result
        if op != "delete":
            self.publish(s, "session.updated", {"session_id": s.stored_id, "operation": op, "revision": s.revision,
                                                "title": s.title, "archived": s.archived, "pinned": s.pinned})
        self.sessions_changed(profile, s, tree_changed=op in ("archive", "import", "branch"))
        return dict(result)

    # ── turn runner ────────────────────────────────────────────────────────────────────────
    async def run_turn(self, s: Session, aid: str, gen: int, entry: dict) -> None:
        turn_id = "turn_" + hexid(4)
        text = entry["text"]
        low = text.lower()
        scenario = pick_scenario(text)
        ev = lambda t, pl: self.publish(s, t, pl, admission_id=aid, generation=gen)  # noqa: E731
        # turn_row: the first user row of the chain's current turn (the prompt row, then each follow-up's
        # plain user row); segment/offset: the streamed segment (a follow-up starts a new one).
        state = {"answer": "", "reasoning": "", "offset": 0, "segment": 0, "streamed": False,
                 "status": "complete", "error": None, "turn_row": entry.get("prompt_row_id"),
                 "followups": 0, "handed_back": None}
        window = RACE_WINDOW_S if has_word(text, "race") else self.finalize_window

        async def stream(answer: str, delay: float = 0.03, size: int = 18):
            chunks = chunk_text(answer, size)
            for i, chunk in enumerate(chunks):
                if s.redirect is not None:
                    return
                if s.finish_now:  # scripted race: the model loop ends now, the rest arrives at once
                    chunk = "".join(chunks[i:])
                ev("message.delta", {"text": chunk, "turn_id": turn_id, "segment": state["segment"],
                                     "offset": state["offset"]})
                state["answer"] += chunk
                state["offset"] += len(chunk)
                state["streamed"] = True
                if s.finish_now:
                    return
                await self.sleep(delay)

        async def think(lines: list[str]):
            for line in lines:
                ev("reasoning.delta", {"text": line})
                state["reasoning"] += line
                if not s.finish_now:
                    await self.sleep(0.05)

        async def wait_prompt(kind: str, payload: dict, timeout: float = 120.0):
            pid = ("appr_" if kind == "approval" else "clar_") + hexid(4)
            prompt = {"kind": kind, "prompt_id": pid, "execution_generation": gen, **payload, "timeout_s": int(timeout)}
            fut = asyncio.get_running_loop().create_future()
            s.prompts[pid] = prompt
            s.prompt_waiters[pid] = fut
            if f"{'approve' if kind == 'approval' else 'clarify'}-refuse" in low:
                s.refuse_once.add(pid)
            ev(f"{kind}.request", dict(prompt))
            try:
                return await asyncio.wait_for(fut, timeout)
            except asyncio.TimeoutError:
                return None
            except asyncio.CancelledError:
                if kind == "approval":  # interrupt dropped the pending approval (resolves as deny)
                    ev("approval.cancelled", {"session_id": s.live_id, "stored_session_id": s.stored_id,
                                              "reason": "interrupted", "cancelled_count": 1, "request_ids": [pid]})
                raise
            finally:
                s.prompts.pop(pid, None)
                s.prompt_waiters.pop(pid, None)
                s.refuse_once.discard(pid)
                ev(f"{kind}.settled", {"prompt_id": pid, "execution_generation": gen})

        # The words a model would write after reading a tool-boundary steer (ordinary text, no marker).
        noted = "Noted, I will take your message into account. "

        try:
            ev("message.start", {"turn_id": turn_id})
            ev("status.update", {"kind": "lifecycle", "text": "Thinking…"})
            await self.sleep(0.15)
            await think(["The user wants ", "a reply from the mock. ", f"Scenario: {scenario}."])
            if scenario == "default":
                await stream(default_answer(text))
            elif scenario == "tool":
                # "long tool": a 3 s tool (at --speed 1), to steer while the tool runs.
                read = await self.run_tool(s, ev, "web_search", {"query": text[:60]}, "Found 3 results (mock).",
                                           progress_steps=12 if has_word(text, "long") else 3)
                ev("message.interim", {"text": "I searched the web (mock). ", "already_streamed": False,
                                       "turn_id": turn_id, "segment": state["segment"]})
                await stream((noted if read else "") + "Here is what the **mock search** returned:\n\n"
                             "1. Result one\n2. Result two\n3. Result three\n\nAll results are synthetic.")
            elif scenario == "approve":
                ev("tool.generating", {"name": "terminal"})
                ev("status.update", {"kind": "status", "text": "Waiting for your approval"})
                choice = await wait_prompt("approval", {
                    "command": "rm -rf ./build/cache", "description": "Delete the local build cache folder",
                    "choices": ["once", "deny", "session", "always"]})
                if choice in (None, "deny"):
                    read = await self.run_tool(s, ev, "terminal", {"command": "rm -rf ./build/cache"},
                                               "Command not run: " + ("approval timed out" if choice is None else "denied"),
                                               progress_steps=0)
                    await stream((noted if read else "") + ("Okay, I did **not** run the command." if choice == "deny"
                                 else "The approval timed out, so nothing was run."))
                else:
                    read = await self.run_tool(s, ev, "terminal", {"command": "rm -rf ./build/cache"},
                                               "removed 42 files (mock)", progress_steps=1)
                    await stream((noted if read else "") + f"Done (approved with **{choice}**). The build cache "
                                 "was cleared — in the mock, nothing was actually deleted.")
            elif scenario == "clarify":
                # tools/clarify_tool.py: clarify is a tool call (live trace: tool.generating, tool.start,
                # clarify.request, clarify.settled, tool.complete), so a steer sent while the question is
                # open is read when that tool batch ends (a display_kind "steer" row), not as a follow-up.
                clarify_id = "call_" + hexid(4)
                clarify_args = {"question": "Which format would you like?",
                                "choices": ["Markdown table", "Bullet list", "Short paragraph"]}
                ev("tool.generating", {"name": "clarify"})
                ev("tool.start", {"tool_id": clarify_id, "name": "clarify", "args": clarify_args,
                                  "preview": json.dumps(clarify_args)[:80], "context": clarify_args["question"]})
                started = time.monotonic()
                answer = await wait_prompt("clarify", {
                    "question": "Which format would you like?",
                    "choices": ["Markdown table", "Bullet list", "Short paragraph"], "multi_select": False})
                clarify_result = json.dumps({"question": clarify_args["question"], "user_response": answer or None})
                ev("tool.complete", {"tool_id": clarify_id, "name": "clarify", "args": clarify_args,
                                     "duration_s": round(time.monotonic() - started, 3), "result_text": clarify_result,
                                     "summary": (answer or "no answer")[:60]})
                s.add_message("assistant", "", tool_calls=[{"id": clarify_id, "type": "function", "function": {
                    "name": "clarify", "arguments": json.dumps(clarify_args)}}], finish_reason="tool_calls")
                s.add_message("tool", clarify_result, name="clarify", tool_call_id=clarify_id,
                              context=clarify_args["question"], args=clarify_args)
                read = self.read_steer_at_tool_boundary(s)
                if not answer:
                    await stream((noted if read else "") + "No answer (skipped or timed out), so here is a short paragraph by default.")
                else:
                    await stream((noted if read else "") + f"You picked **{answer}**. Here it is:\n\n" + (
                        "| A | B |\n|---|---|\n| 1 | 2 |\n" if "table" in answer.lower() else
                        "- one\n- two\n- three\n" if "list" in answer.lower() else "A short paragraph."))
            elif scenario == "secret":
                await self.run_secret(s, ev, stream)
            elif scenario == "slow":
                await stream(SLOW_TEXT, delay=0.35, size=14)
            elif scenario == "lines":
                # One value per line with single newlines (markdown soft breaks), like the live test's
                # 'numbers 1 to 40, one per line' reply.
                await stream("Here are the squares:\n" + "\n".join(f"{n} {n * n}" for n in range(1, 11))
                             + "\nDone.")
            elif scenario == "story":
                # A plain-text reply has no tool batch, so a steer is never read mid-reply; it is settled
                # when the turn ends (settle_turn_end below), like every other scenario's leftover steer.
                short = has_word(text, "short") or has_word(text, "race")
                await stream(STORY_PARAGRAPH if short else STORY_TEXT, delay=0.3, size=14)
            elif scenario == "error":
                await stream("Starting the answer, then the provider fails…", delay=0.05)
                state["status"], state["error"] = "error", "Mock provider error: upstream returned 529 (overloaded)"
                ev("error", {"message": state["error"], "code": "provider_error"})
            if s.redirect is not None:
                redirect = s.redirect
                s.redirect = None
                ev("status.update", {"kind": "steer", "text": "Redirected"})
                await stream(f"\n\n---\n\n**Redirected.** New direction: “{redirect}”. Answering that instead.")
            await self.settle_turn_end(s, ev, turn_id, entry, state, window, stream)
        except (asyncio.CancelledError, TurnStopped):
            state["status"] = "interrupted"
            # agent/interrupt_control.py _settle_turn_end_steer: the user's own Stop drops every steer
            # the turn has not read yet. Not requeued, not handed back; no event and no row.
            if s.steers:
                self.log.write("STEER", "dropped by Stop", session=s.stored_id, count=len(s.steers))
            s.steers.clear()
        except Exception as exc:  # mock bug: surface like a failed turn
            state["status"], state["error"] = "error", f"mock turn crashed: {exc}"
            self.log.write("ERROR", state["error"], session=s.stored_id)
        finally:
            if self.post_settle_window > 0 and state["status"] == "complete":
                s.turn_phase = "post_settle"
                self.log.write("TURN", "post-settle window open", session=s.stored_id, seconds=self.post_settle_window)
                await asyncio.sleep(self.post_settle_window)  # real seconds (not scaled by --speed)
                if s.steers:
                    s.carried_steers.extend(s.steers)
                    s.steers.clear()
                    self.log.write("STEER", "buffered after the turn-end settle: carried to the next turn",
                                   session=s.stored_id, count=len(s.carried_steers))
            s.turn_phase = "idle"
            await self.finish_turn(s, aid, gen, turn_id, entry, state)

    async def settle_turn_end(self, s: Session, ev, turn_id: str, entry: dict, state: dict, window: float,
                              stream) -> None:
        """The end of a turn on the session-authority path of Hermes 1.0.7, for every scenario.

        * Finalizer (agent/turn_finalizer.py:671-688 -> interrupt_control.py:380-394): with a user
          Stop already published, unread steers are dropped (case d1: the turn still settles
          completed); otherwise they become the leftover ``pending_steer``.
        * gateway/run_turn.py:1460 ``_merge_leftover_steer`` -> ``_run_agent_queued_followup``
          (1550-1682): turn 1's reply is delivered and its streamed segment sealed
          (``message.interim {text:"", already_streamed:true}``), the leftover is stored as a PLAIN user
          row (no display_kind, no display_metadata) and ``_run_agent`` runs again in the SAME
          admission and generation (no message.start, no new admission). Repeats for steers sent
          during the follow-up. One message.complete is sent for the chain (by finish_turn).
        * Scripted "steer-receipt": the leftover is handed back on the admission's receipt
          (gateway/run_busy.py:216-287 ``result.pending_steer``) instead of running."""
        while True:
            s.turn_phase = "finalizing"
            if window > 0 and not s.finish_now:
                self.log.write("TURN", "finalizer window open", session=s.stored_id, seconds=window)
                await asyncio.sleep(window)  # real seconds (not scaled by --speed)
            if state["status"] != "complete":
                s.steers.clear()  # a failed turn: not modelled in detail; the steer is dropped
                return
            if s.stop_requested:
                if s.steers:
                    self.log.write("STEER", "dropped (Stop before the turn-end settle)", session=s.stored_id)
                s.steers.clear()
                return
            if not s.steers:
                return
            leftover = "\n".join(s.steers)
            s.steers.clear()
            if "steer-receipt" in entry["text"].lower():
                state["handed_back"] = leftover if not state["handed_back"] else state["handed_back"] + "\n" + leftover
                self.log.write("STEER", "handed back on the receipt", session=s.stored_id)
                return
            if state["followups"] >= MAX_FOLLOWUP_ROUNDS:
                # gateway/run_turn.py:1568-1575 _requeue_at_depth_cap -> run_busy.py:134-146: the leftover
                # goes back to the head of the FIFO as a stand-alone carry-over event, a later turn of
                # its own (plain user row, no submission id). It is not dropped.
                self.admission_seq += 1
                carry_aid = "adm_" + hexid(6)
                carry = {"input_id": "in_" + hexid(4), "text": leftover, "conn": None, "submission_id": None,
                         "carry_over": True}
                carry["receipt"] = self.receipt(s, carry_aid, "queued")
                s.admissions[carry_aid] = carry["receipt"]
                s.queue.insert(0, carry)
                self.log.write("STEER", "requeued as a carry-over turn (follow-up cap reached)", session=s.stored_id)
                return
            state["followups"] += 1
            # a) turn 1's reply is stored (finish_turn stores only the follow-up's reply)
            s.add_message("assistant", state["answer"], reasoning=state["reasoning"] or None, finish_reason="stop")
            # b) seal the streamed segment (gateway/run_turn_runner.py:434-445)
            if state["streamed"]:
                ev("message.interim", {"text": "", "already_streamed": True, "turn_id": turn_id,
                                       "segment": state["segment"]})
                state["segment"] += 1
                state["offset"] = 0
            # c) the follow-up's user row: the raw steer text, joined with "\n"
            row = s.add_message("user", leftover)
            state["turn_row"] = row["row_id"]
            state["answer"], state["reasoning"], state["streamed"] = "", "", False
            self.log.write("STEER", "running as a follow-up in the same admission", session=s.stored_id,
                           round=state["followups"])
            # d) the follow-up starts (adopt_agent keeps a Stop already delivered for this generation)
            s.turn_phase = "followup_start"
            if s.stop_after_settle:
                s.stop_after_settle = False
                raise TurnStopped()
            if window > 0 and not s.finish_now:
                await asyncio.sleep(window)
            s.turn_phase = "streaming"
            shown = leftover.replace("\n", " ")
            shown = shown if len(shown) <= 60 else shown[:57] + "…"
            # Streamed at a model-like pace (about 3 s at --speed 1), so a client can be watched mid-follow-up.
            await stream(f"About your follow-up (“{shown}”): this is the mock's answer to it, written as a "
                         "separate reply after the first one.", delay=0.2, size=12)

    async def run_tool(self, s: Session, ev, name: str, args: dict, result: str, progress_steps: int = 2) -> str | None:
        """Run a scripted tool. Returns the steer text read at this tool boundary, if any."""
        tool_id = "call_" + hexid(4)
        ev("tool.generating", {"name": name})
        await self.sleep(0.1)
        preview = json.dumps(args)[:80]
        ev("tool.start", {"tool_id": tool_id, "name": name, "args": args, "preview": preview,
                          "context": args.get("command") or args.get("query")})
        started = time.monotonic()
        for i in range(progress_steps):
            await self.sleep(0.25)
            ev("tool.progress", {"tool_id": tool_id, "name": name, "progress": i + 1, "total": progress_steps,
                                 "percent": int((i + 1) * 100 / progress_steps), "message": f"step {i + 1}/{progress_steps}"})
        await self.sleep(0.15)
        ev("tool.complete", {"tool_id": tool_id, "name": name, "args": args,
                             "duration_s": round(time.monotonic() - started, 3), "result_text": result,
                             "summary": result[:60]})
        s.add_message("assistant", "", tool_calls=[{"id": tool_id, "type": "function",
                                                    "function": {"name": name, "arguments": json.dumps(args)}}],
                      finish_reason="tool_calls")
        s.add_message("tool", result, name=name, tool_call_id=tool_id, context=preview, args=args)
        return self.read_steer_at_tool_boundary(s)

    def read_steer_at_tool_boundary(self, s: Session) -> str | None:
        """agent/agent_runtime_helpers.py:3113-3151 apply_pending_steer_to_tool_results: after a tool
        batch every buffered steer is drained (joined with "\\n") into ONE standalone user row right
        after the tool result, stored inside the out-of-band marker with display_kind "steer"
        (agent/prompt_builder.py:580-593). No event and no delta; the model continues the same turn."""
        if not s.steers or s.stop_requested:
            return None
        joined = "\n".join(s.steers)
        s.steers.clear()
        s.add_message("user", STEER_MARKER_OPEN + "\n" + joined + "\n" + STEER_MARKER_CLOSE, display_kind="steer")
        self.log.write("STEER", "delivered to the agent after a tool batch", session=s.stored_id)
        return joined

    async def run_secret(self, s: Session, ev, stream) -> None:
        target = next((c for c in s.subscribers if c.server_requests and not c.closed), None)
        if target is None:
            await stream("The secret request failed fast: no attached window answers server requests "
                         "(send `client.capabilities {server_requests: true}` or `client.hello`).")
            return
        params = {"session_id": s.live_id, "env_var": "MOCK_SERVICE_TOKEN",
                  "prompt": "Paste a token for the mock service (it is not stored).", "metadata": {"skill": "mock"}}
        ids: list[str] = []

        def opened(rid: str) -> None:
            ids.append(rid)
            s.open_requests[rid] = {"id": rid, "method": "secret", "params": params}

        reply = None
        try:
            reply = await target.server_request("secret", params, on_id=opened)
        except (asyncio.TimeoutError, ConnectionError):
            reply = None
        finally:
            for rid in ids:
                s.open_requests.pop(rid, None)
                if reply is None:  # withdrawn: timed out, socket closed or the turn was interrupted
                    ev("request.cancel", {"id": rid, "method": "secret", "reason": "withdrawn"})
        if not reply or "error" in reply:
            await stream("No secret was provided (declined, timed out or the socket closed).")
        else:
            value = (reply.get("result") or {}).get("value") or ""
            await stream(f"Thanks — received a value of **{len(value)} characters** (not shown, not stored).")

    async def finish_turn(self, s: Session, aid: str, gen: int, turn_id: str, entry: dict, state: dict) -> None:
        for pid, fut in list(s.prompt_waiters.items()):
            if not fut.done():
                fut.cancel()
        s.prompts.clear()
        out_tokens = max(1, len(state["answer"]) // 4)
        in_tokens = 3200 + sum(len(m.get("text") or "") for m in s.messages) // 4
        s.usage["input"] += in_tokens
        s.usage["output"] += out_tokens
        s.usage["reasoning"] += max(0, len(state["reasoning"]) // 4)
        s.usage["calls"] += 1
        if state["status"] == "interrupted":
            # agent/turn_api_call.py: a stopped partial reply is stored with finish_reason="interrupted"
            # and display_metadata {"interrupted": true}; its reasoning is NOT stored. With no partial
            # text after a tool row (agent/message_sanitization.py) the closing row is the hidden
            # placeholder; with no partial text and no tool row nothing is appended.
            if state["answer"].strip():
                s.add_message("assistant", state["answer"].strip(), finish_reason="interrupted",
                              display_metadata={"interrupted": True})
            elif s.messages and s.messages[-1]["role"] == "tool":
                s.add_message("assistant", "", display_kind="hidden", api_content=INTERRUPTED_PLACEHOLDER,
                              finish_reason="interrupted", display_metadata={"interrupted": True})
        elif state["answer"] or state["status"] != "complete":
            s.add_message("assistant", state["answer"], reasoning=state["reasoning"] or None,
                          finish_reason="stop" if state["status"] == "complete" else None)
        # gateway/session_settlement_recovery.py:55-75,119-121: ONE message.complete per admission. Its
        # text is the chain's LAST turn's reply (a follow-up's, after a leftover steer), and
        # persisted_turn describes that last turn (agent/persisted_turn_receipt.py:46-50).
        complete = {"text": state["answer"], "content": state["answer"], "usage": self.usage_block(s),
                    "status": state["status"], "admission_id": aid,
                    "outcome": {"complete": "completed", "interrupted": "cancelled", "error": "failed"}[state["status"]],
                    "reasoning": state["reasoning"] or None}
        start = state.get("turn_row")
        if start is not None:
            rows = [m for m in s.messages if m["row_id"] >= start]
            users = [m["row_id"] for m in rows if m["role"] == "user"]
            final = next((m["row_id"] for m in reversed(rows) if m["role"] == "assistant"
                          and m.get("display_kind") != "hidden" and (m.get("text") or "").strip()), None)
            complete["persisted_turn"] = {
                "row_ids": [m["row_id"] for m in rows], "complete": state["status"] == "complete",
                "user_row_id": users[0] if users else None, "user_row_ids": users,
                "final_assistant_row_id": final, "submission_id": entry.get("submission_id")}
        result = {"final_response": state["answer"], "usage": self.usage_block(s)}
        if state.get("handed_back"):
            result["pending_steer"] = state["handed_back"]
        s.admission_results[aid] = result
        if state["status"] == "interrupted":
            complete["partial"] = True
        if state["status"] == "error":
            complete.update({"error": state["error"], "recoverable": True, "partial": True,
                             "failure_reason": "provider_error"})
        self.publish(s, "session.usage", {"usage": self.usage_block(s), "model": s.model, "provider": s.provider},
                     admission_id=aid, generation=gen)
        self.publish(s, "message.complete", complete, admission_id=aid, generation=gen)
        outcome = {"complete": "completed", "interrupted": "interrupted", "error": "failed"}[state["status"]]
        s.admissions[aid] = dict(s.admissions[aid], status="terminal", outcome=outcome)
        s.running = False
        s.current_admission = None
        s.turn_task = None
        s.last_active = now()
        if not s.title and state["status"] != "error":
            s.title = make_title(entry["text"])
            self.publish(s, "session.title", {"session_id": s.stored_id, "title": s.title})
        self.sessions_changed(s.profile, s)
        self.log.write("TURN", "finished", session=s.stored_id, generation=gen, status=state["status"])
        self.maybe_start_next(s)

    async def refuse_cron_turn(self, s: Session, aid: str, gen: int, entry: dict) -> None:
        """A prompt typed into a routine's run session (HA/gateway/session_cron.py 331-345): the admission settles
        failed, its message.complete carries the text and ``error_surface`` {layer: gateway, code:
        cron_session_read_only, retryable: false} (``completion_payload``, HA/gateway/session_settlement_recovery.py
        68-87); nothing is stored and the chat keeps its revision and activity time."""
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.sleep(0.05)
        text = CRON_SESSION_READ_ONLY_TEXT
        surface = dict(CRON_SESSION_READ_ONLY_SURFACE)
        s.admission_results[aid] = {"final_response": "", "messages": [], "failed": True, "completed": False,
                                    "error": text, "error_surface": surface}
        self.publish(s, "message.complete", {"text": text, "content": text, "admission_id": aid, "outcome": "failed",
                                             "status": "error", "error_surface": surface},
                     admission_id=aid, generation=gen)
        s.admissions[aid] = dict(s.admissions[aid], status="terminal", outcome="failed")
        s.running = False
        s.current_admission = None
        s.turn_task = None
        self.log.write("TURN", "refused: cron_session_read_only", session=s.stored_id, generation=gen)
        self.maybe_start_next(s)

    def maybe_start_next(self, s: Session) -> None:
        if s.running or s.queue_held or not s.queue:
            return
        nxt = s.queue.pop(0)
        self.start_turn(s, nxt["receipt"]["admission_id"], nxt)
        self.publish(s, "session.info", {"pending": self.pending_rows(s), "running": True})


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Process setup
# ─────────────────────────────────────────────────────────────────────────────────────────────

def inside_project(path: Path) -> bool:
    try:
        path.resolve().relative_to(PROJECT_ROOT.resolve())
        return True
    except ValueError:
        return False


def read_active_profile(home: Path) -> str:
    """The sticky profile (``<home>/active_profile``, what ``hermes profile use`` writes), or ""."""
    try:
        return (home / "active_profile").read_text().strip()
    except OSError:
        return ""


def prepare_home(home: Path, active_profile: str | None = None) -> None:
    for d in (home, home / "profiles", home / "profiles" / "bumble", home / "memories",
              home / "profiles" / "bumble" / "memories"):
        d.mkdir(parents=True, exist_ok=True)
        os.chmod(d, 0o700)
    for base, text in ((home, "Prefers concise answers. Lives in Lisbon (mock).\n"),
                       (home / "profiles" / "bumble", "Household helper notes (mock).\n")):
        mem = base / "memories" / "MEMORY.md"
        if not mem.exists():
            mem.write_text(text)
        soul = base / "SOUL.md"
        if not soul.exists():
            soul.write_text("You are a helpful assistant running on the Capiz mock gateway.\n")
    # The sticky active profile Capiz reads to pick its profile (GatewayService.discover).
    # Written as "bumble" when missing (a new home), so the app runs on a sibling of the host
    # (default) as on an install with more than one agent; --active-profile NAME overwrites it and
    # --active-profile none removes it.
    active = home / "active_profile"
    if active_profile is None:
        if not active.exists():
            active.write_text("bumble\n")
    elif active_profile in ("", "none"):
        with contextlib.suppress(FileNotFoundError):
            active.unlink()
    else:
        active.write_text(active_profile + "\n")
    marker = home / "MOCK_HERMES_HOME.txt"
    if not marker.exists():
        marker.write_text("This folder is a fake HERMES_HOME created by tools/mock-gateway/mock_gateway.py.\n"
                          "It contains no secrets. Safe to delete while the mock is stopped.\n")


def socket_alive(path: Path) -> bool:
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(0.5)
    try:
        s.connect(str(path))
        return True
    except OSError:
        return False
    finally:
        s.close()


async def serve(args: argparse.Namespace) -> int:
    log = MockLog(args.log, echo=not args.quiet)
    home: Path = args.home
    prepare_home(home, args.active_profile)
    sock_path = home / "gateway.sock"
    if len(str(sock_path).encode()) > SUN_PATH_MAX:
        print(f"error: control socket path is too long for AF_UNIX: {sock_path}", file=sys.stderr)
        return 2
    if sock_path.exists() or sock_path.is_symlink():
        if socket_alive(sock_path):
            print(f"error: another gateway already answers on {sock_path}", file=sys.stderr)
            return 3
        if not stat.S_ISSOCK(sock_path.lstat().st_mode):
            print(f"error: {sock_path} exists and is not a socket", file=sys.stderr)
            return 3
        sock_path.unlink()
    gw = MockGateway(args, log)
    await gw.start_http(args.port)
    old_umask = os.umask(0o177)
    try:
        gw.control_server = await asyncio.start_unix_server(gw.handle_control, path=str(sock_path))
    finally:
        os.umask(old_umask)
    os.chmod(sock_path, 0o600)
    gw.write_gateway_state()
    pid_file = home.parent / (home.name + ".pid")
    pid_file.write_text(str(os.getpid()))
    log.write("START", "mock gateway up", api_origin=gw.api_origin, home=str(home), pid=os.getpid(),
              instance=gw.instance_id)
    print(f"MOCK_API_ORIGIN={gw.api_origin}", flush=True)
    print(f"MOCK_HERMES_HOME={home}", flush=True)
    print(f"MOCK_CONTROL_SOCKET={sock_path}", flush=True)
    print(f"MOCK_PID={os.getpid()}", flush=True)

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        with contextlib.suppress(NotImplementedError):
            loop.add_signal_handler(sig, gw.stop_event.set)
    try:
        await gw.stop_event.wait()
    finally:
        log.write("STOP", "shutting down")
        with contextlib.suppress(Exception):
            await gw.s2.shutdown()               # Stage 2: plugin sockets, timers and jobs
        for conn in list(gw.connections):
            await conn.close(1001, "gateway shutting down")
        for p in gw.profiles.values():
            for s in p.sessions.values():
                if s.turn_task:
                    s.turn_task.cancel()
        await asyncio.sleep(0.2)
        for conn in list(gw.connections):
            conn.abort()
        gw.control_server.close()
        await gw.stop_http()
        with contextlib.suppress(FileNotFoundError):
            sock_path.unlink()
        with contextlib.suppress(FileNotFoundError):
            pid_file.unlink()
        with contextlib.suppress(Exception):
            data = json.loads((home / "gateway_state.json").read_text())
            data.update({"gateway_state": "stopped", "updated_at": now()})
            (home / "gateway_state.json").write_text(json.dumps(data, indent=2))
        log.write("STOP", "bye")
        log.close()
    return 0


def admin_call(home: Path, action: str) -> int:
    sock_path = home / "gateway.sock"
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(5)
    try:
        s.connect(str(sock_path))
        s.sendall(json.dumps({"protocol": 1, "id": 1, "verb": "mock-admin", "params": {"action": action}}).encode() + b"\n")
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
    except OSError as exc:
        print(f"error: cannot reach the mock at {sock_path}: {exc}", file=sys.stderr)
        return 1
    finally:
        s.close()
    print(buf.decode().strip())
    reply = json.loads(buf or b"{}")
    return 0 if reply.get("ok") else 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Mock Hermes 1.0.7 gateway for offline Capiz tests.")
    ap.add_argument("--home", type=Path, default=None,
                    help="fake HERMES_HOME (must be inside the project; default data/mock/home)")
    ap.add_argument("--port", type=int, default=0, help="listener port (0 = ephemeral, like Hermes)")
    ap.add_argument("--log", type=Path, default=None, help="request log file (inside the project; default data/mock/mock.log)")
    ap.add_argument("--tag", metavar="LABEL", default=None,
                    help="a builder's own layout: --home data/mock/s2/LABEL/home --log data/mock/s2/LABEL/mock.log "
                         "(unless given; env HERMES_MOCK_TAG_ROOT=data/mock/s3 replaces data/mock/s2); LABEL is ≤ 20 "
                         "characters of a-z 0-9 - _")
    ap.add_argument("--stage2", metavar="all|none|a,b", default=os.environ.get("HERMES_MOCK_STAGE2", "all"),
                    help="Stage 2 modules to load from stage2/ (default all, env HERMES_MOCK_STAGE2); 'all' skips "
                         "names starting with _ or test_, an explicit list such as _template loads exactly those")
    ap.add_argument("--stage2-path", metavar="DIR", default=os.environ.get("HERMES_MOCK_STAGE2_PATH") or None,
                    help="an extra folder (inside the project) searched for Stage 2 modules after stage2/")
    ap.add_argument("--speed", type=float, default=1.0, help="delay multiplier for scripted streams (0.2 = 5x faster)")
    ap.add_argument("--ws-reject", choices=("close", "http"), default="close",
                    help="how refused /api/ws upgrades are answered: accept+close <code> (default) or HTTP 403 "
                         "like the real uvicorn server")
    ap.add_argument("--strict-ids", action="store_true",
                    help="run-control verbs (prompt.submit, interrupt, steer, approvals) refuse the stored id")
    ap.add_argument("--lenient", action="store_true",
                    help="accept older execution generations; implies --lenient-profiles")
    ap.add_argument("--lenient-profiles", action="store_true",
                    help="old forgiving profile routing: find a sibling profile's session without params.profile "
                         "and strip params.profile on every verb (the real gateway does neither)")
    ap.add_argument("--active-profile", metavar="NAME", default=None,
                    help="write NAME to <home>/active_profile (default: write 'bumble' only when the file is "
                         "missing; 'none' removes it)")
    ap.add_argument("--quiet", action="store_true", help="do not echo log lines to stdout")
    ap.add_argument("--admin", metavar="ACTION",
                    help="send a mock-admin action to a running mock: drain | ready | restart | kick | "
                         "expire-tickets | stats | 'stop-race finish|followup|late|off' | 'finalize-window <s>' | "
                         "Stage 2 verbs ('fail rest GET /api/x 500', 'jobs list', '<group> <verb> …'; README)")
    args = ap.parse_args(argv)
    args.lenient_profiles = args.lenient_profiles or args.lenient
    if args.active_profile not in (None, "", "none") and args.active_profile not in ("default", "bumble"):
        print("error: --active-profile must be default, bumble or none", file=sys.stderr)
        return 2
    if args.tag is not None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,19}", args.tag):
            print("error: --tag must be 1-20 characters of a-z 0-9 - _ (starting with a letter or digit)",
                  file=sys.stderr)
            return 2
        if TAG_ROOT_ERROR:
            print(f"error: {TAG_ROOT_ERROR}", file=sys.stderr)
            return 2
        args.home = args.home or TAG_ROOT / args.tag / "home"
        args.log = args.log or TAG_ROOT / args.tag / "mock.log"
    args.home = (args.home or DEFAULT_HOME).expanduser()
    if not args.home.is_absolute():
        args.home = (Path.cwd() / args.home)
    args.log = (args.log or DEFAULT_LOG).expanduser()
    if not args.log.is_absolute():
        args.log = (Path.cwd() / args.log)
    checks = [("--home", args.home), ("--log", args.log)]
    if args.stage2_path:
        args.stage2_path = Path(args.stage2_path).expanduser()
        if not args.stage2_path.is_absolute():
            args.stage2_path = Path.cwd() / args.stage2_path
        checks.append(("--stage2-path", args.stage2_path))
    for label, path in checks:
        if not inside_project(path):
            print(f"error: {label} must be inside {PROJECT_ROOT} (got {path})", file=sys.stderr)
            return 2
    if args.admin:
        return admin_call(args.home, args.admin)
    try:
        return asyncio.run(serve(args))
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
