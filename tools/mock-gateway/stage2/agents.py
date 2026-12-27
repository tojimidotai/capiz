"""Agents (Hermes profiles) for the Stage 2 Agents page (group ``agents``, unit M-agents): the roster, the
per-agent editor (SOUL, description, model, avatar, ui_meta), create / rename / delete / export, and the agent
settings reads (config schema, defaults and issues, auxiliary models, Mixture-of-Agents, the model picker).

Shapes follow analysis/stage2/routines-agents.md §1, §3, §4 and §6, checked against the Hermes 1.0.7 source
(``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only;
every handler docstring cites the file:line it imitates). Every fixture is invented. Profile folders are made,
moved and removed only through the core runtime-profile helpers (``ctx.add_profile`` / ``rename_profile`` /
``remove_profile``, all under the mock home); everything else lives in memory and resets per launch.

The core guards run first on every REST call (no Origin, one ticket, every ``?profile=`` / body ``profile`` = the
ticket's home). For ``/api/profiles/{name}/…`` the core also proves that the path name is the ticket's home
(HA/hermes_cli/dashboard_auth/native_http.py:88-111: the K7 rule, so a default ticket on
``/api/profiles/bumble/soul`` is a 403), ``POST /api/profiles`` needs a ``native-profile-create`` ticket, ``PATCH`` /
``DELETE /api/profiles/{name}`` a ``native-profile-registry`` ticket for that name (never for the launch home's
DELETE), and ``POST /api/profiles/active`` / ``/import`` are refused for native tickets (403).

Routes
  GET    /api/profiles                     {profiles: [Row], unfinished_deletes: [{name, path, message}]}; takes over
                                           the core route. Row = name, path, is_default, model, provider, has_env,
                                           skill_count (lazy: 0 on the first read after a create, real after),
                                           gateway_running (false while a new profile is still starting),
                                           description, description_auto, display_name, bot_title, ui_meta,
                                           distribution_name/version/source, has_alias. Order: default, then names.
  POST   /api/profiles  (profile-create)   ProfileCreate body → {ok, name, path, model_set, model_error, mcp_written,
                                           skills_disabled, hub_installs: [{identifier, pid}], soul_set, warnings};
                                           400 refusals (bad / reserved name, exists, missing clone source)
  PATCH  /api/profiles/{name} (registry)   {new_name} → {ok, name, path}; default → {ok, name: "default",
                                           display_name, path} (presentation only); 400 bad / existing name, 422
  DELETE /api/profiles/{name} (registry)   {ok, path} | {ok, path, identity_settled: false, settlement_pending: true,
                                           retry_command}; 500 with ``agents delete fail``
  GET    /api/profiles/{name}/soul         {content, exists}
  PUT    /api/profiles/{name}/soul         {content} → {ok: true}; 409 once per ``agents soul-conflict`` (mock-only)
  PUT    /api/profiles/{name}/description  {description} → {ok, description, description_auto: false}
  PUT    /api/profiles/{name}/model        {provider, model} → {ok, provider, model}; 400 blank / unknown provider
  POST   /api/profiles/{name}/describe-auto {overwrite?} → {ok, reason, description, description_auto}
  POST   /api/profiles/{name}/export       {extra_files?, output?} → {ok, archive:
                                           "<home>/profile-exports/<n>-<stamp>.tar.gz"}
                                           (path only: the mock writes no archive)
  POST   /api/profiles/{name}/export/download  application/gzip ``<n>.tar.gz`` (built in memory: profile.yaml,
                                           SOUL.md and a scrubbed config.yaml), Content-Disposition attachment
  GET    /api/profiles/{name}/desktop-overlay  {exists: false, desktop: null}
  GET    /api/profiles/{name}/setup-command    {command: "hermes setup" | "<name> setup"}
  POST   /api/profiles/{name}/open-terminal    {ok, command} (mock: logged, nothing is opened)
  GET    /api/config/schema?profile=       {fields: {dotted.key: {type, description, category, options?}},
                                           category_order}; memory.provider options per profile; public path
  GET    /api/config/defaults              the defaults document (public path)
  GET    /api/config/issues?profile=       {issues: [{severity, message, hint}]}; 503 with ``agents issues unavailable``
  GET    /api/model/auxiliary?profile=     {tasks: [11 built-in slots, then plugin rows], main: {provider, model}}
  GET    /api/model/moa?profile=           the normalized MoA config (defaults when the config has no ``moa``)
  GET    /api/model/options?profile=       the model.options payload below (takes over the core route; bool query
                                           flags, 422 on a bad value)
  Not here: GET/PUT /api/config (owned by memory.py, which calls the hooks below) and PUT /api/env (market.py).
RPC (all on Capiz's host-scoped socket; ``profile`` routes to a served sibling first, as the gateway does)
  profiles.list      canonical  {include_sessions?: bool, profile?} → {profiles, bot_mode_protocol: true, install_id};
                                the routed profile's row first with full fields, then every other profile as a
                                metadata-only row (model "", provider "", skill_count 0) carrying the session fields
                                (last_session / worker_session / canonical_session); include_sessions must be a real
                                boolean (4001 invalid_params). Takes over the core verb.
  profiles.describe  legacy     {name, profile?} → {name, description, soul, model: {provider, default}, skills,
                                toolsets, toolsets_pinned, mcp_servers}; 4064 unknown name. Takes over the core verb.
                                Mock leniency kept for the core selftest (selftest.py:1676): a missing ``name`` means
                                the routed profile (1.0.7 answers 4063 "name required").
  profiles.configure legacy     {name, ui_meta?, ui_meta_expected_revisions?, soul?, description?, model?, provider?,
                                confirm_expensive_model?, disabled_skills?, enabled_toolsets?, enabled_mcp_servers?}
                                → {ok, applied: {…per section…}, confirm_required?, confirm_message?}; 4063 / 4064;
                                5064 with ``agents configure-ignored on``
  profiles.create    legacy     {name, description?, clone_from?, clone_all?, no_skills?, no_alias?, soul?, model?,
                                provider?, mirror_credentials?, share_auth?, report?, …} → {ok, name, path,
                                soul_written, model_set, mirrored, warnings, receipt?}; 4061 name required, 4062
                                refusals (data {type, message_parts}), 5062 partial failure
  profiles.get_asset legacy     {name, asset?} → {found: false} | {found, mime, size, data: "data:…;base64,…"}
  profiles.set_asset legacy     {name, asset?, data | clear} → {ok, asset, size[, removed]}; 4063, 4066 unknown asset,
                                4067 data required, 4068 bad base64, 4069 > 2 MB, 4070 not PNG/JPEG/WebP
  model.options      authority  {profile?, session_id?, explicit_only?, include_unconfigured?, refresh?,
                                picker_usage?} → {model, provider, providers: [row]} per profile (default and bumble
                                have different catalogs); non-bool flags or extra keys → 4001 invalid_params.
                                Takes over the core verb (and its REST twin GET /api/model/options).
Events
  none of its own: 1.0.7 has no ``profiles.changed`` (HA/tui_gateway/contracts/events.py). Create, rename and delete
  go through the core helpers, which broadcast ``sessions.changed`` (and rewrite identify.served_profiles).
Exports (``ctx.call("agents.<name>", profile, …)``; profile = a name or a Profile)
  config_view(profile, doc) -> doc   memory.py calls it on every GET /api/config: overlays this agent's model
  config_saved(profile, doc)         memory.py calls it after every PUT /api/config: picks up a changed ``model``
  meta(profile)                      {name, display_name, description, model, provider, has_avatar, bot_title}
  model_of(profile)                  {model, provider}
  projection_sync(room_id, pending)  (rooms' ``sync-pending``) drop the room from every hermes-bots-groups projection
                                     and refuse projection writes (``applied.ui_meta: false``, as an over-64 KB
                                     ui_meta) while pending
Uses (all optional; each falls back to a small local fixture when that module is not loaded)
  skills.list (describe skills, skill_count), tools.describe_toolsets, mcp.servers (config-defined servers),
  memory.config_raw / memory.config_merge (auxiliary, moa and model live in the config document memory.py owns).
Admin (``mock-admin "agents <verb> …"``; ``profile=`` defaults to bumble unless noted)
  create-conflict [times=1]          the next create(s) (RPC 4062 FileExistsError / REST 400) say the name already
                                     exists, as if another client made it first; nothing is created
  create slow [seconds=6]|warnings|fail|normal   creates from now on: take that long (× --speed) before the profile
                                     exists / carry two warnings (default plugins timed out, a login not carried
                                     over) / end 5062 after the profile was made (RPC; REST 500) / back to normal
  delete fail|settlement-pending|normal          the next DELETE answers 500 and keeps the profile / removes it but
                                     reports ``settlement_pending`` / back to normal
  confirm-model <model> [message=…] | confirm-model clear   that model needs ``confirm_expensive_model`` in
                                     profiles.configure (``claude-opus-4-1`` is guarded from the start)
  soul-conflict [profile=] [mode=both|edit]      someone else rewrote SOUL.md (the text changes); with ``both``
                                     (default) the next PUT …/soul also answers 409 once (mock-only: 1.0.7 writes
                                     last-writer-wins, so a page can only notice by re-reading before it saves)
  unfinished-delete <name> | unfinished-delete clear   an ``unfinished_deletes`` notice in GET /api/profiles
  describe-auto fail|ok              describe-auto ends ok:false "LLM error: TimeoutError" / succeeds
  issues <n>|unavailable|ok [profile=]   n invented config issues / /api/config/issues answers 503 / back
  configure-ignored on|off           profiles.configure answers 5064 (a managed backend ignores user config)
  moa configured|clear [profile=]    write / remove a two-preset ``moa`` section (through memory.config_merge)
  aux-pin <slot> <provider> <model> [base_url=] [profile=] | aux-pin <slot> clear [profile=]
  lazy-count [profile=]              the next GET /api/profiles shows skill_count 0 for that agent
  avatar on|off [profile=]           a generated PNG avatar / none
  bot-chat [profile=] | worker [profile=]   add a "Bot Chat" chat / a kanban worker chat (roster session fields)
  many <n> | many clear              n extra agents ``helper-01…`` (roster scroll) / remove them again
  team | team clear                  (Stage 3, M1) the team fixture: five agents (default retitled "Hermes", bumble
                                     with its PNG, desk names only, juniper a legacy classic shape, atlas a pet),
                                     direct chats for bumble / juniper / atlas, two rooms hosted by default
                                     ("Launch room" room-launch, "Weekend trip" room-trip; ``rooms.seed_team`` when
                                     rooms is loaded) and their v3 projection in default's
                                     ``ui_meta['hermes-bots-groups']`` / undo all of it
  conflict <name> <key> [title=]     another app saved ``ui_meta[key]`` on that agent: its revision goes up by one
                                     (``title=`` also changes the hermes-bots title), so the next write naming the old
                                     revision answers ``applied.ui_meta_conflicts`` (e.g. ``agents conflict juniper
                                     hermes-studio``)
  state                              this module's view of every agent (for tests)
  Generic verbs apply too: ``profile serve-delay <s>`` (the next created agent is served late: tickets refused and
  RPC naming it 4001 runtime_draining until then), ``fail rest|rpc``, ``delay``, ``empty agents on|off``.
Fixtures
  default: "Desk" bot title, an everyday description, a SOUL.md about code / notes / trips, no avatar (found:false),
  ui_meta hermes-bots revision 3, one config issue (a misspelt time zone), one plugin auxiliary task
  (garden-sensors' "sensor_summary", inheriting compression), the core's three-provider model catalog.
  bumble: display name "Bumble", a household description, its own SOUL.md, a 32×32 PNG avatar, ui_meta with two keys,
  an alias wrapper, no config issues, a catalog with a home-lab custom endpoint. Neither has a moa section.
  Empty mode (a fresh install): no profile.yaml (no description, display name or ui_meta), no avatars, a
  plain default SOUL.md, no issues, no plugin auxiliary tasks. Agents created later start like that too, plus
  whatever the create request carried.
"""
from __future__ import annotations

import asyncio
import base64
import copy
import gzip
import hashlib
import io
import ipaddress
import json
import re
import struct
import tarfile
import time
import zlib
from urllib.parse import urlparse

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "agents"

# ── constants from the 1.0.7 sources ──────────────────────────────────────────────────────────
PROFILE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}\Z")          # HA/hermes_constants.py:470
RESERVED_NAMES = frozenset({"hermes", "default", "test", "tmp", "root", "sudo"})   # HA/hermes_cli/profiles.py:281
NAME_RULE = ("Use lowercase letters, numbers, '-' or '_', starting with a letter or number, "
             "up to 64 characters")                                 # HA/hermes_cli/profiles.py:350-353
INTERNAL_SOURCES = ("kanban", "tool", "oneshot")                     # HA/persistence/conversation/sessions.py:132
AUX_SLOTS = ("vision", "compression", "approval", "mcp", "title_generation", "review", "voice_chat",
             "triage_specifier", "kanban_decomposer", "profile_describer", "curator")  # web_server_config.py:542-545
ASSET_EXTS = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}  # HA/tui_gateway/methods_profiles.py:17
ASSET_MAGIC = {"png": [(0, 8, b"\x89PNG\r\n\x1a\n")], "jpg": [(0, 3, b"\xff\xd8\xff")],
               "webp": [(0, 4, b"RIFF"), (8, 12, b"WEBP")]}         # HA/tui_gateway/methods_profiles.py:19-20
ASSET_MAX = 2_000_000                                                # HA/tui_gateway/methods_profiles.py:436-437
UI_META_MAX = 65536                                                  # HA/tui_gateway/methods_profiles.py:503-504
ERROR_DATA_TEXT, ERROR_DATA_ITEMS = 200, 16                          # HA/hermes_cli/gateway_client.py:96
CATEGORY_ORDER = ["general", "agent", "terminal", "display", "delegation", "memory", "compression", "security",
                  "browser", "voice", "tts", "stt", "logging", "discord", "auxiliary"]  # config_env.py:56-60
CATEGORY_MERGE = {"privacy": "security", "context": "agent", "skills": "agent", "cron": "agent",
                  "approvals": "security", "human_delay": "display", "dashboard": "display",
                  "code_execution": "agent", "session": "general", "auth": "security"}  # web_server_config.py:272-302
MOA_FLAT_KEYS = ("reference_models", "aggregator", "reference_temperature", "aggregator_temperature",
                 "reference_timeout", "degraded_reference_policy", "fanout", "enabled")  # moa_config.py:226-229
MOA_DEFAULT_PRESET = "default"                                       # HA/hermes_cli/moa_config.py:20
# Invented stand-ins for HA/hermes_cli/moa_config.py:22-27 (the mock keeps to its own model catalog).
MOA_DEFAULT_REFERENCES = [{"provider": "openrouter", "model": "openai/gpt-5"},
                          {"provider": "openrouter", "model": "google/gemini-2.5-pro"}]
MOA_DEFAULT_AGGREGATOR = {"provider": "anthropic", "model": "claude-opus-4-1"}

# The defaults document. It mirrors the trimmed subset memory.py merges into GET /api/config (memory.py
# CONFIG_DEFAULTS, MEMORY_DEFAULTS, CURATOR_DEFAULTS) so /api/config/defaults and /schema agree with that view;
# copied, not imported (modules reach each other only through exports).
CONFIG_DEFAULTS = {
    "model": "", "timezone": "",
    "agent": {"max_turns": 90, "reasoning_effort": "medium", "personalities": {}},
    "personalities": {},
    "display": {"language": "", "show_reasoning": True, "streaming": True},
    "approvals": {"mode": "manual", "timeout": 60},
    "terminal": {"backend": "local", "cwd": ""},
    "compression": {"enabled": True, "threshold": 0.5},
    "delegation": {"backend": "default", "model": "", "provider": "", "base_url": "", "api_key": ""},
    "memory": {"memory_enabled": True, "user_profile_enabled": True, "prefetch_spill_enabled": False,
               "write_approval": False, "memory_char_limit": 2200, "user_char_limit": 1375, "nudge_interval": 10,
               "provider": ""},
    "curator": {"enabled": True, "interval_hours": 168, "min_idle_hours": 2, "stale_after_days": 14,
                "archive_after_days": 30, "consolidate": False, "prune_builtins": False, "archive_ttl_days": 0,
                "backup": {"enabled": True, "keep": 2}},
    "logging": {"level": "INFO"},
    "_config_version": 59,
}


def _select(description: str, *options: str, **extra) -> dict:
    """HA/hermes_cli/web_server_config.py:68-69."""
    return {"type": "select", "description": description, "options": list(options), **extra}


# HA/hermes_cli/web_server_config.py:73-230 (the overrides this subset needs; descriptions are the mock's own).
SCHEMA_OVERRIDES = {
    "timezone": _select("IANA time zone. Blank uses the system time zone.", "", "UTC", "Europe/London",
                        "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Asia/Tokyo",
                        searchable=True, clearable=True),
    "model": {"type": "string", "description": "Default model", "category": "general"},
    "model_context_length": {"type": "number", "description": "Context window override (0 = detect from the model)",
                             "category": "general"},
    "terminal.backend": _select("Where terminal commands run", "local", "docker", "ssh", "modal", "daytona",
                                "vercel_sandbox"),
    "approvals.mode": _select("How dangerous commands are approved", "manual", "smart", "off"),
    "logging.level": _select("Log level for agent.log", "DEBUG", "INFO", "WARNING", "ERROR"),
    "memory.provider": _select("Memory provider plugin", ""),
}
# Discovered memory providers per agent (directory scan in 1.0.7, web_server_config.py:39-56); invented, matching
# the providers memory.py seeds (bumble: hindsight + oauthdemo; default: none).
MEMORY_PROVIDERS = {"bumble": ["hindsight", "oauthdemo"]}

# ── invented fixtures ─────────────────────────────────────────────────────────────────────────
FRESH_SOUL = "You are a helpful, careful assistant. Keep answers clear and ask when something is unclear.\n"
DEFAULT_SOUL = (
    "# Desk\n\n"
    "You help with everyday work on this Mac: code questions, short notes, trip plans and quick lookups.\n\n"
    "- Answer briefly first, then offer more detail.\n"
    "- Ask before running anything that changes files.\n"
    "- Prefer plain words to jargon.\n")
BUMBLE_SOUL = (
    "# Bumble\n\n"
    "You look after the household: the bin rota, the weekly shop, the boiler and the family calendar.\n\n"
    "- Keep replies short and friendly, and end with a one-line summary.\n"
    "- Ask before spending money or messaging anyone outside the family.\n"
    "- Use 24-hour times and day-month dates.\n")

# Per-agent model catalogs for model.options (row shape as the core mock's model_options, mg:1962-1975).
CATALOGS = {
    "default": [
        {"slug": "anthropic", "name": "Anthropic",
         "models": ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
         "authenticated": True, "source": "built-in", "auth_type": "api_key",
         "featured_models": ["claude-sonnet-4-5", "claude-opus-4-1"]},
        {"slug": "openrouter", "name": "OpenRouter",
         "models": ["openai/gpt-5", "google/gemini-2.5-pro", "meta-llama/llama-4-maverick"],
         "authenticated": True, "source": "built-in", "auth_type": "api_key"},
        {"slug": "local", "name": "Local (Ollama)", "models": [], "authenticated": False, "source": "built-in",
         "warning": "Not configured in the mock"},
    ],
    "bumble": [
        {"slug": "anthropic", "name": "Anthropic", "models": ["claude-haiku-4-5", "claude-sonnet-4-5"],
         "authenticated": True, "source": "built-in", "auth_type": "api_key", "featured_models": ["claude-haiku-4-5"]},
        {"slug": "home-lab", "name": "Home lab", "models": ["wren-35b", "qwen-small-2"], "authenticated": True,
         "source": "user-config", "auth_type": "none", "is_user_defined": True,
         "base_url": "http://homelab.invalid:8080/v1"},
    ],
}
UNCONFIGURED_ROWS = [{"slug": "openai", "name": "OpenAI", "models": [], "authenticated": False, "source": "built-in",
                      "warning": "Add an API key to use this provider"}]
GUARDED_MESSAGE = ("{model} costs much more per message than your current model. Use it for this agent anyway?")

# Fallback lists, used only when the owning module (skills / tools / mcp) is not loaded.
FALLBACK_SKILLS = {
    "default": [("meeting-notes", True), ("code-review", True), ("trip-planner", True), ("csv-tools", True),
                ("daily-digest", True), ("git-helper", True), ("recipe-box", False), ("weather-brief", True)],
    "bumble": [("bin-day", True), ("grocery-list", True), ("garden-journal", True), ("boiler-check", True),
               ("family-calendar", True), ("budget-tracker", False)],
    "_bundled": [("meeting-notes", True), ("csv-tools", True), ("weather-brief", True)],
}
FALLBACK_TOOLSETS = {
    "default": ([("web", "Web search", "Search and read web pages", 3, True),
                 ("terminal", "Terminal", "Run shell commands", 2, True),
                 ("file", "Files", "Read and write files", 4, True),
                 ("memory", "Memory", "Save and recall notes", 2, True),
                 ("browser", "Browser", "Drive a headless browser", 6, False),
                 ("code_execution", "Code", "Run short Python snippets", 1, True)], False),
    "bumble": ([("web", "Web search", "Search and read web pages", 3, True),
                ("file", "Files", "Read and write files", 4, True),
                ("memory", "Memory", "Save and recall notes", 2, True),
                ("homeassistant", "Home Assistant", "Lights, plugs and the thermostat", 5, True),
                ("terminal", "Terminal", "Run shell commands", 2, False)], True),
}
FALLBACK_MCP = {"default": [("notes-server", True, "stdio")],
                "bumble": [("calendar-bridge", True, "http"), ("smart-plugs", False, "stdio")]}
PLUGIN_AUX = {"default": [{"key": "sensor_summary", "display_name": "Sensor summaries", "plugin": "garden-sensors",
                           "description": "Writes the daily garden sensor digest", "inherit_from": "compression"}]}
ISSUE_POOL = [
    ("warning", "timezone 'America/Nwe_York' is not a known IANA time zone; the system time zone is used instead",
     "Pick a zone from the list, for example America/New_York."),
    ("error", "custom_providers entry 'lab-box' has no base_url and is ignored",
     "Add base_url to that entry or remove it."),
    ("warning", "delegation.provider is 'custom' but delegation.base_url is empty",
     "Set delegation.base_url, or set delegation.provider back to auto."),
    ("warning", "agent.max_turns is 0, so every chat stops after its first step",
     "Use a value of 1 or more (the default is 90)."),
]
MOA_FIXTURE = {
    "default_preset": "everyday", "active_preset": "",
    "presets": {
        "everyday": {"reference_models": [{"provider": "anthropic", "model": "claude-haiku-4-5"},
                                          {"provider": "openrouter", "model": "google/gemini-2.5-pro"}],
                     "aggregator": {"provider": "anthropic", "model": "claude-sonnet-4-5"}},
        "deep-review": {"reference_models": [{"provider": "openrouter", "model": "openai/gpt-5"},
                                             {"provider": "anthropic", "model": "claude-opus-4-1", "enabled": False}],
                        "aggregator": {"provider": "anthropic", "model": "claude-opus-4-1"},
                        "fanout": "per_iteration", "reference_temperature": 0.4},
    },
}


# ── small helpers ─────────────────────────────────────────────────────────────────────────────

def _png(w: int, h: int, rgb: tuple) -> bytes:
    """A tiny deterministic RGB PNG (the bumble avatar)."""
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def _prof(ctx: Ctx, profile):
    prof = ctx.profile(profile)
    if prof is None:
        raise LookupError(f"unknown profile {profile!r}")
    return prof


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(_prof(ctx, profile))


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _admin_profile(ctx: Ctx, kw: dict, default: str = "bumble"):
    name = kw.get("profile", default)
    prof = ctx.profile(name)
    if prof is None:
        raise ValueError(f"unknown profile {name!r}")
    return prof


def _normalize_name(name) -> str:
    """HA/hermes_cli/profiles.py:372-397: strip, ``default`` case-insensitively, otherwise lower case."""
    stripped = str(name or "").strip()
    return "default" if stripped.casefold() == "default" else stripped.lower()


def _suggest(name: str) -> str:
    """HA/hermes_cli/profiles.py:356-359."""
    candidate = re.sub(r"[^a-z0-9_-]+", "-", name.strip().lower()).strip("-_")[:64]
    return candidate if PROFILE_ID_RE.match(candidate) else "my-work"


def _validate_name(name: str) -> None:
    """HA/hermes_cli/profiles.py:400-418 (+ the error text of :362-367)."""
    if name == "default":
        return
    if not PROFILE_ID_RE.match(name):
        sug = _suggest(name)
        raise ValueError(f"{name!r} is not a valid profile name. {NAME_RULE} (for example: {sug}). "
                         f"Then run `hermes profile create {sug}`.")
    if name in RESERVED_NAMES:
        raise ValueError(f"Profile name {name!r} is reserved — it collides with either the Hermes installation "
                         "itself or a common system binary.  Pick a different name.")


def _canon_valid(name) -> str:
    """HA/hermes_cli/profiles.py:427-431."""
    canon = _normalize_name(name)
    _validate_name(canon)
    return canon


def _exists_error(canon: str) -> FileExistsError:
    """HA/hermes_cli/profiles.py:344-347."""
    return FileExistsError(f"A profile named '{canon}' already exists. Switch to it with `hermes profile use {canon}`, "
                           "see all profiles with `hermes profile list`, or choose a different name.")


def _refusal_data(exc: BaseException) -> tuple[str, dict]:
    """HA/hermes_cli/profile_provision.py:194-208: the whole text plus {type, message_parts} (200-char parts)."""
    text = str(exc)
    kind = next((k for k in (FileExistsError, FileNotFoundError, ValueError) if isinstance(exc, k)), None)
    kept = ERROR_DATA_TEXT * ERROR_DATA_ITEMS
    shown = text if len(text) <= kept else text[:kept - 15] + " … [truncated]"
    parts = [shown[i:i + ERROR_DATA_TEXT] for i in range(0, len(shown), ERROR_DATA_TEXT)]
    return text, {"type": kind.__name__ if kind else type(exc).__name__, "message_parts": parts}


def _truthy(value, default=False) -> bool:
    """``is_truthy_value`` (lax, as the legacy handlers read their flags)."""
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return str(value).strip().lower() in ("1", "true", "yes", "on", "y", "t")


def _body_bool(ctx: Ctx, body: dict, key: str, default: bool) -> bool:
    """A pydantic ``bool`` field in lax mode (422 ``bool_type`` otherwise)."""
    if key not in body:
        return default
    value = body[key]
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str) and value.strip().lower() in ("0", "1", "true", "false", "yes", "no", "on", "off",
                                                            "t", "f", "y", "n"):
        return value.strip().lower() in ("1", "true", "yes", "on", "t", "y")
    raise ctx.http_422(("body", key), "Input should be a valid boolean", type="bool_type")


def _body_str(ctx: Ctx, body: dict, key: str, *, required: bool, default=None):
    if key not in body or body[key] is None:
        if required and key not in body:
            raise ctx.http_422(("body", key), "Field required", type="missing")
        if required:
            raise ctx.http_422(("body", key), "Input should be a valid string", type="string_type")
        return default
    if not isinstance(body[key], str):
        raise ctx.http_422(("body", key), "Input should be a valid string", type="string_type")
    return body[key]


def _body_list(ctx: Ctx, body: dict, key: str) -> list:
    value = body.get(key, [])
    if value is None:
        value = []
    if not isinstance(value, list):
        raise ctx.http_422(("body", key), "Input should be a valid list", type="list_type")
    return value


def _is_local(base_url: str, provider: str) -> bool:
    """HA/agent/process_transport.py:15-20 (``is_local_endpoint``: loopback, private or ``.local`` hosts)."""
    if not base_url:
        return False
    host = (urlparse(base_url).hostname or "").lower()
    if host in ("localhost",) or host.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private


def _bot_title(ui_meta: dict) -> str:
    """HA/hermes_cli/profiles.py:884-895: ``ui_meta['hermes-bots'].title``."""
    bots = ui_meta.get("hermes-bots") if isinstance(ui_meta, dict) else None
    return str(bots.get("title") or "").strip() if isinstance(bots, dict) else ""


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    return {
        "create_conflicts": 0, "create_mode": "normal", "create_slow_s": 6.0, "delete_mode": "normal",
        "guarded": {"claude-opus-4-1": GUARDED_MESSAGE.format(model="claude-opus-4-1")},
        "unfinished": [], "describe_fail": False, "issues_unavailable": False, "configure_ignored": False,
        "pending": {}, "many": [], "owner_wait_s": 0.0, "projection_block": False, "team": None,
    }


async def _owner_wait_then(ctx: Ctx, work):
    """HA/hermes_cli/profiles.py 2247-2253 + profiles_remove.py 11-13, 62-79: with a live multiplexer, rename and delete
    first ask it to let go of the profile and wait (up to OWNER_RELEASE_WAIT_SECONDS = 60) until nothing owns it, inside
    the request. ``agents owner-wait <s>`` models how long that tear-down takes (default 0: the agent has no chat apps
    or MCP servers to stop); the wait is not scaled by --speed, like the real one."""
    wait = float(_g(ctx).get("owner_wait_s") or 0.0)
    if wait > 0:
        await asyncio.sleep(wait)
    return await work


async def _finish_even_if_client_left(ctx: Ctx, coro):
    """HA/hermes_cli/web_routers/profiles.py 1134-1171 run the rename/delete in a thread pool: a client that gives up
    (its fetch timed out) does not stop it. Shield the work so a dropped connection cannot cancel it half way."""
    task = asyncio.ensure_future(coro)
    return await asyncio.shield(task)


def _fallback_skills(name: str, empty: bool) -> list:
    rows = FALLBACK_SKILLS["_bundled"] if empty or name not in FALLBACK_SKILLS else FALLBACK_SKILLS[name]
    return [{"name": n, "enabled": on} for n, on in rows]


def _fallback_toolsets(name: str, empty: bool):
    rows, pinned = FALLBACK_TOOLSETS["default" if empty or name not in FALLBACK_TOOLSETS else name]
    return ([{"name": n, "label": label, "description": desc, "tool_count": count, "enabled": on}
             for n, label, desc, count, on in rows], pinned and not empty)


def seed(ctx: Ctx, profile, *, empty: bool):
    """Per-agent state. ``default`` and ``bumble`` differ in every part; empty mode (and agents created later) have
    no profile.yaml, no avatar and a plain SOUL.md. A pending create request (stored by the create routes before the
    core serves the folder) is applied here."""
    name = profile.name
    pending = (_g(ctx) or {}).get("pending", {}).pop(name, None)
    toolsets, pinned = _fallback_toolsets(name, empty)
    st = {
        "display_name": "", "description": "", "description_auto": False, "ui_meta": {}, "ui_meta_revisions": {},
        "model": profile.model, "provider": profile.provider, "soul": FRESH_SOUL, "soul_exists": True,
        "avatar": None, "has_env": True, "has_alias": False, "issues": [], "skill_count_pending": False,
        "soul_conflicts": 0, "overlays": {"disabled_skills": None, "enabled_toolsets": None, "enabled_mcp": None,
                                          "mcp_copied": {}},
        "fallback": {"skills": _fallback_skills(name, empty), "toolsets": toolsets, "pinned": pinned,
                     "mcp": [] if empty else [{"name": n, "enabled": on, "transport": tr}
                                              for n, on, tr in FALLBACK_MCP.get(name, [])],
                     "config": {}},
        "plugin_aux": [] if empty else copy.deepcopy(PLUGIN_AUX.get(name, [])),
        "exports": 0,
    }
    if not empty and name == "default":
        st.update(description="Everyday helper for code, notes and trip plans",
                  ui_meta={"hermes-bots": {"title": "Desk", "color": "#4f7cff"}},
                  ui_meta_revisions={"hermes-bots": 3}, soul=DEFAULT_SOUL,
                  issues=[dict(zip(("severity", "message", "hint"), ISSUE_POOL[0]))])
    elif not empty and name == "bumble":
        st.update(display_name="Bumble", description="Household helper: bins, groceries, the boiler and the calendar",
                  ui_meta={"hermes-bots": {"title": "Bumble", "color": "#d9822b"}, "studio": {"pinned": True}},
                  ui_meta_revisions={"hermes-bots": 5, "studio": 1}, soul=BUMBLE_SOUL,
                  avatar={"ext": "png", "mime": "image/png", "blob": _png(32, 32, (217, 130, 43))}, has_alias=True)
        # memory.py's bumble config carries an auxiliary vision pin; the fallback copy keeps that shape.
        st["fallback"]["config"]["auxiliary"] = {"vision": {"provider": "custom",
                                                            "api_key": "mock-vision-key-redacted"}}
    if pending:
        _apply_pending(ctx, st, pending)
    return st


def _apply_pending(ctx: Ctx, st: dict, pending: dict) -> None:
    """What a create request writes into the new agent (HA/hermes_cli/profile_provision.py:225-310)."""
    source = ctx.profile(pending.get("clone_from")) if pending.get("clone_from") else None
    src = ctx.state(source) if source is not None else None
    if src is not None:
        st["soul"], st["soul_exists"] = src["soul"], src["soul_exists"]
        st["model"], st["provider"] = src["model"], src["provider"]
        st["fallback"] = copy.deepcopy(src["fallback"])
        st["overlays"] = copy.deepcopy(src["overlays"])
    if pending.get("description"):
        st["description"] = pending["description"]
    if pending.get("soul") is not None:
        st["soul"], st["soul_exists"] = pending["soul"], True
    if pending.get("model_set"):
        st["model"], st["provider"] = pending["model"], pending["provider"]
    elif src is None:
        if pending.get("inherit_from") is not None:
            st["model"], st["provider"] = pending["inherit_from"]
        else:
            st["model"], st["provider"] = None, None
    st["has_alias"] = bool(pending.get("alias"))
    st["has_env"] = bool(pending.get("mirror", True))
    st["skill_count_pending"] = True
    if pending.get("no_skills"):
        st["fallback"]["skills"] = []


def _session_fields(ctx: Ctx, prof) -> dict:
    """HA/gateway/session_group_controls.py:476-490 + HA/persistence/conversation/sessions.py:682-711: the newest
    human-facing chat, the newest worker (kanban / tool / oneshot) chat and the "Bot Chat" row."""
    def roster(s) -> dict:
        text = ""
        for m in reversed(s.messages):
            if m.get("role") in ("user", "assistant") and m.get("text") and m.get("display_kind") != "compaction":
                text = " ".join(str(m["text"]).split())
                break
        preview = text[:80] + "..." if len(text) > 80 else text
        return {"id": s.stored_id, "resolved_id": s.stored_id, "title": s.title or "", "root_title": s.title or "",
                "preview": preview, "started_at": s.started_at, "last_active": s.last_active,
                "message_count": s.message_count}
    visible = [s for s in prof.sessions.values() if s.persisted and not s.archived and not s.hidden
               and s.message_count >= 1]
    human = [s for s in visible if (s.source or "").strip().lower() not in INTERNAL_SOURCES]
    workers = [s for s in visible if (s.source or "").strip().lower() in INTERNAL_SOURCES]
    last = max(human, key=lambda s: s.last_active, default=None)
    worker = max(workers, key=lambda s: s.last_active, default=None)
    canon = next((s for s in visible if s.title == "Bot Chat"
                  and (s.source or "").strip().lower() not in INTERNAL_SOURCES), None)
    return {"last_session": roster(last) if last else None,
            "worker_session": {"id": worker.stored_id, "source": (worker.source or "").strip().lower(),
                               "title": worker.title or "", "last_active": worker.last_active} if worker else None,
            "canonical_session": roster(canon) if canon else None}


# ── reads through other modules (each with a local fallback) ─────────────────────────────────

def _skills(ctx: Ctx, prof) -> list:
    """Installed skills as profiles.describe lists them (HA/tui_gateway/methods_profiles.py:362-369): the
    directory name, enabled unless in ``skills.disabled``. From skills.py when loaded."""
    rows = ctx.call_optional("skills.list", prof, default=None)
    st = ctx.state(prof)
    if rows is None:
        out = [dict(r) for r in st["fallback"]["skills"]]
    else:
        out = [{"name": r.get("dir") or r.get("name"), "enabled": bool(r.get("enabled", True))} for r in rows]
    disabled = st["overlays"]["disabled_skills"]
    if disabled is not None:
        low = {d.lower() for d in disabled}
        for r in out:
            r["enabled"] = r["name"].lower() not in low
    return out


def _toolsets(ctx: Ctx, prof) -> tuple[list, bool]:
    """``_describe_toolsets`` (HA/tui_gateway/methods_profiles.py:470-489), from tools.py when loaded."""
    got = ctx.call_optional("tools.describe_toolsets", prof, default=None)
    st = ctx.state(prof)
    if isinstance(got, dict):
        rows, pinned = [dict(r) for r in got.get("toolsets", [])], bool(got.get("pinned"))
    else:
        rows, pinned = [dict(r) for r in st["fallback"]["toolsets"]], bool(st["fallback"]["pinned"])
    wanted = st["overlays"]["enabled_toolsets"]
    if wanted is not None:
        for r in rows:
            r["enabled"] = r["name"] in wanted
        pinned = True
    return rows, pinned


def _mcp(ctx: Ctx, prof, *, raw: bool = False) -> list:
    """``mcp_servers`` from the agent's config (HA/tui_gateway/methods_profiles.py:373-379): config-defined servers
    only (plugin-provided ones are not in config.yaml), transport "stdio" unless the entry has a url."""
    rows = ctx.call_optional("mcp.servers", prof, default=None)
    st = ctx.state(prof)
    if rows is None:
        out = [dict(r) for r in st["fallback"]["mcp"]]
    else:
        out = [{"name": r["name"], "enabled": bool(r.get("enabled", True)),
                "transport": "http" if r.get("url") else "stdio"}
               for r in rows if r.get("source", "config") == "config"]
    names = {r["name"] for r in out}
    for name, entry in st["overlays"]["mcp_copied"].items():
        if name not in names:
            out.append(dict(entry))
    wanted = st["overlays"]["enabled_mcp"]
    if wanted is not None:
        for r in out:
            r["enabled"] = r["name"] in wanted
    return sorted(out, key=lambda r: r["name"])


def _raw_config(ctx: Ctx, prof) -> dict:
    """The agent's saved config document: memory.py owns it (``memory.config_raw``); a local stand-in otherwise."""
    doc = ctx.call_optional("memory.config_raw", prof, default=None)
    return doc if isinstance(doc, dict) else copy.deepcopy(ctx.state(prof)["fallback"]["config"])


def _merge_config(ctx: Ctx, prof, partial: dict, unset=None) -> None:
    """Write into the config document through memory.py when it is loaded, else into the local stand-in."""
    if ctx.call_optional("memory.config_merge", prof, partial, unset, default=None) is not None:
        return
    cfg = ctx.state(prof)["fallback"]["config"]
    for path in unset or []:
        node = cfg
        for key in path[:-1]:
            node = node.get(key) if isinstance(node.get(key), dict) else {}
        node.pop(path[-1], None)

    def merge(base, over):
        for k, v in over.items():
            if isinstance(v, dict) and isinstance(base.get(k), dict):
                merge(base[k], v)
            else:
                base[k] = copy.deepcopy(v)
    merge(cfg, partial)


def _skill_count(ctx: Ctx, prof) -> int:
    return len(_skills(ctx, prof))


def _catalog(name: str) -> list:
    return CATALOGS.get(name) or CATALOGS["default"]


def _known_providers(name: str) -> set:
    return {r["slug"] for r in _catalog(name) if r["authenticated"]}


# ── rows ──────────────────────────────────────────────────────────────────────────────────────

def _ordered_profiles(ctx: Ctx) -> list:
    """default first, then the others by name (``list_profiles``, HA/hermes_cli/profiles.py:978-1016)."""
    profs = ctx.profiles()
    return [profs["default"]] + [profs[n] for n in sorted(profs) if n != "default"]


def _rest_row(ctx: Ctx, prof, *, consume_lazy: bool = True, running: bool = True) -> dict:
    """``_profile_to_dict`` (HA/hermes_cli/web_routers/profiles.py:92-110), keys in that order."""
    st = ctx.state(prof)
    count = 0 if st["skill_count_pending"] else _skill_count(ctx, prof)
    if consume_lazy:
        st["skill_count_pending"] = False
    return {"name": prof.name, "path": str(prof.home), "is_default": prof.name == "default",
            "model": st["model"], "provider": st["provider"], "has_env": st["has_env"], "skill_count": count,
            "gateway_running": running, "description": st["description"], "description_auto": st["description_auto"],
            "display_name": st["display_name"], "bot_title": _bot_title(st["ui_meta"]),
            "ui_meta": copy.deepcopy(st["ui_meta"]), "distribution_name": None, "distribution_version": None,
            "distribution_source": None, "has_alias": st["has_alias"]}


def _starting_row(ctx: Ctx, name: str, prof) -> dict:
    """A created profile the multiplexer is not serving yet: listed (its folder exists), not running."""
    pending = _g(ctx)["pending"].get(name, {})
    model, provider = (pending.get("model"), pending.get("provider")) if pending.get("model_set") else \
        (pending.get("inherit_from") or (None, None))
    return {"name": name, "path": str(prof.home), "is_default": False, "model": model, "provider": provider,
            "has_env": bool(pending.get("mirror", True)), "skill_count": 0, "gateway_running": False,
            "description": pending.get("description") or "", "description_auto": False, "display_name": "",
            "bot_title": "", "ui_meta": {}, "distribution_name": None, "distribution_version": None,
            "distribution_source": None, "has_alias": bool(pending.get("alias"))}


def _list_row(ctx: Ctx, prof, *, full: bool, include_sessions: bool, reach: bool) -> dict:
    """profiles.list rows (HA/gateway/session_group_controls.py:493-580): the routed profile full, the others
    metadata-only; ``ui_meta_revisions`` always present, ``ui_meta`` only when non-empty."""
    st = ctx.state(prof)
    if full:
        row = {"name": prof.name, "path": str(prof.home), "is_default": prof.name == "default",
               "model": st["model"], "provider": st["provider"], "description": st["description"],
               "display_name": st["display_name"], "skill_count": _skill_count(ctx, prof),
               "ui_meta_revisions": dict(st["ui_meta_revisions"])}
        if st["ui_meta"]:
            row["ui_meta"] = copy.deepcopy(st["ui_meta"])
        row["has_avatar"] = st["avatar"] is not None
        if include_sessions:
            row.update(_session_fields(ctx, prof))
        return row
    row = {"name": prof.name, "path": str(prof.home), "is_default": prof.name == "default", "model": "",
           "provider": "", "description": "", "display_name": "", "skill_count": 0,
           "has_avatar": st["avatar"] is not None, "ui_meta_revisions": {}}
    if include_sessions and reach:
        row.update(_session_fields(ctx, prof))
    row["description"] = st["description"]
    row["display_name"] = st["display_name"]
    row["ui_meta_revisions"] = dict(st["ui_meta_revisions"])
    if st["ui_meta"]:
        row["ui_meta"] = copy.deepcopy(st["ui_meta"])
    return row


def _describe(ctx: Ctx, prof) -> dict:
    """HA/tui_gateway/methods_profiles.py:350-384."""
    st = ctx.state(prof)
    toolsets, pinned = _toolsets(ctx, prof)
    return {"name": prof.name, "description": st["description"], "soul": st["soul"] if st["soul_exists"] else "",
            "model": {"provider": st["provider"] or "", "default": st["model"] or ""},
            "skills": _skills(ctx, prof), "toolsets": toolsets, "toolsets_pinned": pinned,
            "mcp_servers": _mcp(ctx, prof)}


# ── agent settings ────────────────────────────────────────────────────────────────────────────

def _infer_type(value) -> str:
    """HA/hermes_cli/web_server_config.py:304-310."""
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, list):
        return "list"
    if isinstance(value, dict):
        return "object"
    return "string"


def _schema(ctx: Ctx, prof) -> dict:
    """``_build_schema_from_config`` + ``_config_schema_with_virtual_fields`` + the per-request memory.provider
    options (HA/hermes_cli/web_server_config.py:313-345, 450-490)."""
    fields: dict = {}

    def walk(node: dict, prefix: str) -> None:
        for key, value in node.items():
            full = f"{prefix}.{key}" if prefix else key
            if full == "_config_version":
                continue
            if isinstance(value, dict):
                walk(value, full)
                continue
            entry = {"type": _infer_type(value), "description": full.replace(".", " → ").replace("_", " ").title(),
                     "category": prefix.split(".")[0] if prefix else "general"}
            entry.update(copy.deepcopy(SCHEMA_OVERRIDES.get(full, {})))
            entry["category"] = CATEGORY_MERGE.get(entry["category"], entry["category"])
            fields[full] = entry
            if full == "model":
                fields["model_context_length"] = copy.deepcopy(SCHEMA_OVERRIDES["model_context_length"])
    walk(CONFIG_DEFAULTS, "")
    options = [""] + MEMORY_PROVIDERS.get(prof.name, [])
    mem = _raw_config(ctx, prof).get("memory")
    current = str(mem.get("provider") or "").strip() if isinstance(mem, dict) else ""
    if current.lower() in ("default", "builtin", "built-in", "none"):
        current = ""
    if current and current not in options:
        options.append(current)
    fields["memory.provider"]["options"] = options
    return {"fields": fields, "category_order": list(CATEGORY_ORDER)}


def _aux(ctx: Ctx, prof) -> dict:
    """HA/hermes_cli/web_routers/models.py:257-309: the 11 built-in slots from the config's ``auxiliary`` section,
    then the plugin-registered tasks (label, hint, plugin, inherit_from, effective while inheriting)."""
    cfg = _raw_config(ctx, prof)
    aux = cfg.get("auxiliary") if isinstance(cfg.get("auxiliary"), dict) else {}

    def slot_cfg(slot: str) -> dict:
        return aux.get(slot) if isinstance(aux.get(slot), dict) else {}

    def row(slot: str) -> dict:
        c = slot_cfg(slot)
        base_url = str(c.get("base_url", "") or "")
        provider = str(c.get("provider", "auto") or "auto")
        return {"task": slot, "provider": provider, "model": str(c.get("model", "") or ""), "base_url": base_url,
                "reasoning_effort": str(c.get("reasoning_effort") or "") or None,
                "local_endpoint": _is_local(base_url, provider)}
    tasks = [row(slot) for slot in AUX_SLOTS]
    for entry in ctx.state(prof)["plugin_aux"]:
        r = row(entry["key"])
        r.update(label=entry["display_name"], hint=entry["description"], plugin=entry["plugin"],
                 inherit_from=entry.get("inherit_from") or None)
        if entry.get("inherit_from"):
            own = slot_cfg(entry["key"])
            src = own if (own.get("provider") or own.get("model")) else slot_cfg(entry["inherit_from"])
            r["effective"] = {f: str(src.get(f) or "") for f in ("provider", "model", "base_url")}
        tasks.append(r)
    st = ctx.state(prof)
    return {"tasks": tasks, "main": {"provider": str(st["provider"] or ""), "model": str(st["model"] or "")}}


def _clean_slot(item, *, include_enabled: bool = False):
    if not isinstance(item, dict):
        return None
    provider, model = str(item.get("provider") or "").strip(), str(item.get("model") or "").strip()
    if not provider or not model:
        return None
    out = {"provider": provider, "model": model}
    if item.get("reasoning_effort"):
        out["reasoning_effort"] = str(item["reasoning_effort"])
    if include_enabled:
        out["enabled"] = _truthy(item.get("enabled"), True)
    return out


def _fanout(value) -> str:
    if isinstance(value, dict):
        if str(value.get("mode") or "") == "every_n" and int(value.get("n") or 0) >= 2:
            return f"every_n:{int(value['n'])}"
        return "user_turn"
    text = str(value or "").strip().lower()
    if text == "per_iteration":
        return text
    m = re.fullmatch(r"every_n:(\d+)", text)
    return f"every_n:{m.group(1)}" if m and int(m.group(1)) >= 2 else "user_turn"


def _number(value):
    try:
        return None if value in (None, "") else float(value)
    except (TypeError, ValueError):
        return None


def _normalize_preset(raw) -> dict:
    """HA/hermes_cli/moa_config.py:211-224."""
    raw = raw if isinstance(raw, dict) else {}
    refs_in = raw.get("reference_models")
    refs_in = refs_in if isinstance(refs_in, list) else ([refs_in] if isinstance(refs_in, dict) else [])
    refs = [s for s in (_clean_slot(i, include_enabled=True) for i in refs_in) if s is not None]
    policy = str(raw.get("degraded_reference_policy") or "loud").strip().lower()
    timeout = _number(raw.get("reference_timeout"))
    return {"enabled": _truthy(raw.get("enabled"), True),
            "reference_models": refs or [{**s, "enabled": True} for s in copy.deepcopy(MOA_DEFAULT_REFERENCES)],
            "aggregator": _clean_slot(raw.get("aggregator")) or copy.deepcopy(MOA_DEFAULT_AGGREGATOR),
            "reference_temperature": _number(raw.get("reference_temperature")),
            "aggregator_temperature": _number(raw.get("aggregator_temperature")),
            "reference_timeout": timeout if timeout and timeout > 0 else None,
            "degraded_reference_policy": policy if policy in ("loud", "silent") else "loud",
            "fanout": _fanout(raw.get("fanout"))}


def _normalize_moa(raw) -> dict:
    """HA/hermes_cli/moa_config.py:269-298 (defaults when the config has no ``moa`` section)."""
    raw = raw if isinstance(raw, dict) else {}
    presets = {}
    if isinstance(raw.get("presets"), dict):
        for name, preset in raw["presets"].items():
            clean = str(name or "").strip()
            if clean:
                presets[clean] = _normalize_preset(preset)
    if not presets:
        presets[MOA_DEFAULT_PRESET] = _normalize_preset(raw)
    default_name = str(raw.get("default_preset") or "").strip()
    if default_name not in presets:
        default_name = next(iter(presets))
    active = str(raw.get("active_preset") or "").strip()
    privacy = raw.get("privacy_filter")
    privacy = "full" if privacy is True else (privacy if privacy in ("display", "full") else "")
    return {"default_preset": default_name, "active_preset": active if active in presets else "",
            "presets": presets, **{k: copy.deepcopy(presets[default_name][k]) for k in MOA_FLAT_KEYS},
            "privacy_filter": privacy}


def _model_options(ctx: Ctx, prof, *, model=None, provider=None, include_unconfigured=False) -> dict:
    """``build_model_options_payload`` (HA/hermes_cli/inventory.py:246-284), row shape as the core mock's."""
    st = ctx.state(prof)
    cur_model = model if model is not None else (st["model"] or "")
    cur_provider = provider if provider is not None else (st["provider"] or "")
    def shaped(spec: dict) -> dict:
        row = {"slug": spec["slug"], "name": spec["name"], "models": list(spec["models"]),
               "total_models": len(spec["models"]), "is_current": spec["slug"] == cur_provider,
               "authenticated": spec["authenticated"], "source": spec["source"]}
        for key in ("auth_type", "featured_models", "is_user_defined", "base_url", "warning"):
            if key in spec:
                row[key] = copy.deepcopy(spec[key])
        if spec["models"]:
            row["capabilities"] = {m: {"reasoning": True, "vision": not m.startswith(("wren", "qwen")),
                                       "fast": m.endswith("haiku-4-5")} for m in spec["models"]}
            row["unavailable_models"] = []
        return row

    rows = [shaped(spec) for spec in _catalog(prof.name)]
    # ``inject_local_runtime_row`` (HA/hermes_cli/inventory.py:1188-1262): with GGUFs staged by Local models, a
    # "Local" llamacpp row (source local-runtime, auth_type local) joins the authenticated rows; it is current when
    # the agent's provider is llamacpp (what "Use for <agent>" sets through agents.set_model).
    staged = ctx.call_optional("localmodels.staged_model_ids", default=None)
    if staged:
        rows = [r for r in rows if r["slug"] != "llamacpp"]
        rows.append({"slug": "llamacpp", "name": "Local", "models": list(staged), "total_models": len(staged),
                     "is_current": cur_provider == "llamacpp", "authenticated": True, "source": "local-runtime",
                     "auth_type": "local", "warning": None,
                     "capabilities": {m: {"reasoning": True, "vision": False, "fast": False} for m in staged},
                     "unavailable_models": []})
    if include_unconfigured:
        rows += [shaped(spec) for spec in UNCONFIGURED_ROWS]
    return {"model": cur_model, "provider": cur_provider, "providers": rows}


# ── exports (memory.py's /api/config hooks and helpers for other modules) ────────────────────

def export_config_view(ctx: Ctx, profile, doc: dict) -> dict:
    """``agents.config_view``: memory.py's GET /api/config shows this agent's model (memory.py:1415)."""
    prof = ctx.profile(profile)
    if prof is None or not isinstance(doc, dict):
        return doc
    st = ctx.state(prof)
    out = dict(doc)
    if st["model"]:
        out["model"] = st["model"]
    return out


def export_config_saved(ctx: Ctx, profile, doc: dict) -> None:
    """``agents.config_saved``: a PUT /api/config that changed the model string moves this agent's model
    (the provider stays; the web form flattens ``model`` to a string, web_server_config.py:518-530)."""
    prof = ctx.profile(profile)
    if prof is None or not isinstance(doc, dict):
        return
    model = doc.get("model")
    st = ctx.state(prof)
    if isinstance(model, str) and model.strip() and model != st["model"]:
        st["model"] = model.strip()
        ctx.log("NOTE", "model changed through PUT /api/config", profile=prof.name)


def export_meta(ctx: Ctx, profile) -> dict:
    prof = _prof(ctx, profile)
    st = ctx.state(prof)
    return {"name": prof.name, "display_name": st["display_name"], "description": st["description"],
            "model": st["model"], "provider": st["provider"], "has_avatar": st["avatar"] is not None,
            "bot_title": _bot_title(st["ui_meta"])}


def export_model_of(ctx: Ctx, profile) -> dict:
    st = _st(ctx, profile)
    return {"model": st["model"], "provider": st["provider"]}


def export_set_model(ctx: Ctx, profile, provider: str, model: str) -> dict:
    """``agents.set_model``: another module wrote this agent's default model (Local models' activate / quick
    setup writes ``model: {provider: llamacpp, default: <variant>}`` to config.yaml, HA/hermes_cli/local_runtime/
    selection paths); model.options, profiles.describe, /api/profiles and the core's /api/model/info follow."""
    prof = _prof(ctx, profile)
    provider, model = str(provider or "").strip(), str(model or "").strip()
    if not provider or not model:
        return {"ok": False, "message": "provider and model are required"}
    st = ctx.state(prof)
    st["model"], st["provider"] = model, provider
    _merge_config(ctx, prof, {"model": model})
    ctx.log("NOTE", "model set by another module", profile=prof.name, provider=provider)
    return {"ok": True, "provider": provider, "model": model}


# ── create / rename / delete ──────────────────────────────────────────────────────────────────

def _check_create(ctx: Ctx, name: str, *, clone_from, clone_all: bool, clone_config: bool, no_skills: bool,
                  clone_channels: bool, sync_imports: bool) -> str:
    """``create_profile``'s refusals (HA/hermes_cli/profiles.py:1341-1393), in its order."""
    if no_skills and (clone_from is not None or clone_config or clone_all):
        raise ValueError("--no-skills is mutually exclusive with --clone / --clone-from / --clone-all "
                         "(cloning explicitly copies skills from the source profile).")
    if sync_imports and not (clone_config or clone_all):
        raise ValueError("--sync-imports requires --clone or --clone-from (there is no import manifest to carry "
                         "over without a source profile).")
    cloning = clone_from is not None or clone_all or clone_config
    if clone_channels and not cloning:
        raise ValueError("--clone-channels only applies to a clone (--clone, --clone-from or --clone-all).")
    canon = _canon_valid(name)
    if canon == "default":
        raise ValueError("Cannot create a profile named 'default' — it is the built-in profile (~/.hermes).")
    g = _g(ctx)
    if g["create_conflicts"] > 0:
        g["create_conflicts"] -= 1
        raise _exists_error(canon)
    if ctx.profile(canon) is not None or ctx.gw.s2.is_starting(canon):
        raise _exists_error(canon)
    if cloning and clone_from is not None:
        src = _canon_valid(clone_from)
        if ctx.profile(src) is None:
            raise FileNotFoundError(f"Source profile '{src}' does not exist at {ctx.gw.home / 'profiles' / src}")
    return canon


async def _create(ctx: Ctx, launch, *, name: str, description, clone_from, clone_all: bool, no_skills: bool,
                  soul, model: str, provider: str, alias: bool, mirror: bool) -> tuple:
    """The shared create path: (path, model_set, warnings, partial_failure). Slow mode waits first (the default
    plugin "ensure" step, up to 120 s in 1.0.7: profile_provision.py:254-266); then the core makes and serves the
    folder (with a serve delay when ``profile serve-delay`` is armed)."""
    g = _g(ctx)
    mode = g["create_mode"]
    if mode == "slow":
        await ctx.sleep(g["create_slow_s"])
    if ctx.profile(name) is not None or ctx.gw.s2.is_starting(name):    # another create won the race meanwhile
        raise _exists_error(name)
    source = clone_from or ("default" if clone_all else None)
    # The pick is validated against the launch home's catalog (``model_validate_in``, profiles.py:1032-1033).
    model_set = bool(model and provider and provider in _known_providers(launch.name))
    launch_st = ctx.state(launch)
    g["pending"][name] = {"description": description, "soul": soul, "clone_from": source, "model_set": model_set,
                          "model": model or None, "provider": provider or None,
                          "inherit_from": (launch_st["model"], launch_st["provider"]) if mirror else None,
                          "alias": alias, "mirror": mirror, "no_skills": no_skills}
    prof = await ctx.add_profile(name, model=model if model_set else (launch_st["model"] or "claude-sonnet-4-5"),
                                 provider=provider if model_set else (launch_st["provider"] or "anthropic"),
                                 description=description or "", clone_from=source)
    warnings = []
    if mode == "warnings":
        warnings = ["default plugins: timed out after 120s; continuing in background",
                    "subscription logins not carried over (nous): the profile uses the default profile's login; "
                    f"run `hermes -p {name} auth add <provider>` to sign it in separately"]
    if model and provider and not model_set:
        warnings.append(f"model: provider '{provider}' is not connected for this profile")
    ctx.log("NOTE", "agent created", profile=name, slow=mode == "slow", clone=bool(source))
    return prof.home, model_set, warnings, mode == "fail"


def _rename_check(ctx: Ctx, old: str, new_name: str) -> str:
    """``rename_profile`` (HA/hermes_cli/profiles.py:2205-2226)."""
    new_canon = _canon_valid(new_name)
    if new_canon == "default":
        raise ValueError("Cannot rename to 'default' — it is reserved.")
    if ctx.profile(new_canon) is not None or ctx.gw.s2.is_starting(new_canon):
        raise _exists_error(new_canon)
    return new_canon


def _export_archive(ctx: Ctx, prof, extra_files: dict) -> bytes:
    """``export_profile`` into a gzip tarball (credentials excluded; HA/hermes_cli/profiles.py:2057-2145). Built in
    memory with fixed times so the bytes are deterministic."""
    st = ctx.state(prof)
    meta = {"description": st["description"], "description_auto": st["description_auto"],
            "display_name": st["display_name"], "ui_meta": st["ui_meta"]}
    files = {"profile.yaml": json.dumps(meta, indent=2, sort_keys=True) + "\n",
             "config.yaml": f"# exported by the Capiz mock (secrets removed)\nmodel:\n  default: "
                            f"{st['model'] or ''}\n  provider: {st['provider'] or ''}\n"}
    if st["soul_exists"]:
        files["SOUL.md"] = st["soul"]
    for fname, text in (extra_files or {}).items():
        if isinstance(fname, str) and "/" not in fname and fname not in files and isinstance(text, str):
            files[fname] = text
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tar:
            for fname in sorted(files):
                data = files[fname].encode("utf-8")
                info = tarfile.TarInfo(f"{prof.name}/{fname}")
                info.size, info.mtime, info.mode = len(data), int(ctx.t0), 0o600
                tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


# ── admin ─────────────────────────────────────────────────────────────────────────────────────

# ── the Stage 3 team fixture (``agents team``; unit M1 s3-mock) ─────────────────────────────────
PROJECTION_KEY = "hermes-bots-groups"          # the v3 room projection chat-core reads (Web/lib/bot-mode.mjs 430)
# (name, model, provider, description, ui_meta, ui_meta_revisions): desk = names only (no description, ui_meta or
# picture); juniper = a legacy classic shape (imageKind "shape" + shape + colour, as the old Edit bot sheet writes:
# Web/sidepanel.js writeBotProfileToServer); atlas = a pet (imageKind "photo" + pet slug). bumble keeps its PNG.
TEAM_AGENTS = (
    ("desk", "claude-haiku-4-5", "anthropic", "", {}, {}),
    ("juniper", "claude-sonnet-4-5", "anthropic", "Plans trips, meals and the family calendar",
     {"hermes-bots": {"title": "Juniper", "imageKind": "shape", "shape": "cloud", "color": "#2f9e6b"}},
     {"hermes-bots": 2}),
    ("atlas", "claude-sonnet-4-5", "anthropic", "Reads long documents and keeps the sources tidy",
     {"hermes-bots": {"title": "Atlas", "imageKind": "photo", "pet": "paper-fox"}}, {"hermes-bots": 4}),
)
TEAM_DEFAULT_TITLE = "Hermes"                  # default's title while the team is seeded (no clash with "desk")
# Two rooms hosted by default (rooms.seed_team) and mirrored in default's projection; projection roomId = hosted
# room_id, so a client can pair them without a stored binding.
TEAM_ROOMS = (
    {"room_id": "room-launch", "name": "Launch room", "hours_ago": 2,
     "members": [("bumble", "Bumble"), ("desk", ""), ("juniper", "Juniper"), ("atlas", "Atlas")],
     "script": [(None, "Can we pin down the launch checklist for Friday?"),
                ("bumble", "I'll book the meeting room and order lunch for six."),
                ("desk", "The release notes draft is in the shared folder; two sections still need numbers."),
                ("juniper", "Friday works. I moved the dentist appointment to Monday."),
                ("atlas", "I checked the three sources you sent; the figures match the spring report.")]},
    {"room_id": "room-trip", "name": "Weekend trip", "hours_ago": 26,
     "members": [("default", TEAM_DEFAULT_TITLE), ("juniper", "Juniper"), ("atlas", "Atlas")],
     "script": [(None, "Ideas for a quiet weekend by the coast?"),
                ("default", "Two options: the harbour town (2 h by train) or the dunes (1 h by car)."),
                ("juniper", "The harbour town has a market on Saturday morning.")]},
)
TEAM_CHATS = (   # (profile, title, source, turns, hours ago): direct chats with a last line; desk has none yet
    ("bumble", "Bot Chat", "desktop", [("user", "Morning! Anything on today?"),
                                       ("assistant", "Bins go out tonight and the plumber comes at 09:00 tomorrow.")], 3),
    ("juniper", "Bot Chat", "desktop", [("user", "Can you sketch meals for the week?"),
                                        ("assistant", "Done: five dinners, one shopping list, nothing over 30 minutes.")], 1),
    ("atlas", "Reading list", "desktop", [("user", "Summarise the two reports I sent."),
                                          ("assistant", "Both agree on the numbers; the second adds a section on costs.")], 5),
)


def _projection(now: float) -> dict:
    rooms = {}
    for spec in TEAM_ROOMS:
        at = now - 3600 * spec["hours_ago"]
        log = []
        for n, (who, text) in enumerate(spec["script"], start=1):
            log.append({"id": f"{spec['room_id']}-{n}", "from": {"kind": "user" if who is None else "member",
                                                                 "name": who or "", "source": "hosted-room"},
                        "text": text, "at": int((at + n * 60) * 1000), "thread": "main"})
        rooms[f"id:{spec['room_id']}"] = {"roomId": spec["room_id"], "name": spec["name"],
                                          "members": [{"name": m, "handle": m} for m, _ in spec["members"]],
                                          "log": log, "revision": 1}
    return {"version": 3, "updatedAt": int(now * 1000), "rooms": rooms, "deleted": {}}


def _bump(st: dict, key: str) -> None:
    st["ui_meta_revisions"][key] = st["ui_meta_revisions"].get(key, 0) + 1


async def _team_seed(ctx: Ctx) -> dict:
    """Five agents (default, bumble, desk, juniper, atlas), two rooms, three direct chats. Opt-in: the Stage 2
    fixtures stay as they were until this runs; ``agents team clear`` undoes it."""
    g = _g(ctx)
    if g["team"] is not None:
        return {"team": "already seeded", "agents": [p.name for p in _ordered_profiles(ctx)]}
    made = []
    for name, model, provider, desc, meta, revs in TEAM_AGENTS:
        if ctx.profile(name) is None and not ctx.gw.s2.is_starting(name):
            g["pending"][name] = {"description": desc or None, "soul": None, "clone_from": None, "model_set": True,
                                  "model": model, "provider": provider, "alias": False, "mirror": True,
                                  "no_skills": False}
            await ctx.add_profile(name, model=model, provider=provider, description=desc)
            made.append(name)
        prof = ctx.profile(name)
        if prof is None:                         # still being served (profile serve-delay): skip its fields
            continue
        st = ctx.state(prof)
        st["ui_meta"], st["ui_meta_revisions"] = copy.deepcopy(meta), dict(revs)
        st["skill_count_pending"] = False
    host = ctx.state(ctx.host)
    old_title = (host["ui_meta"].get("hermes-bots") or {}).get("title")
    host["ui_meta"].setdefault("hermes-bots", {})["title"] = TEAM_DEFAULT_TITLE
    _bump(host, "hermes-bots")
    bumble = ctx.profile("bumble")
    if bumble is not None and ctx.state(bumble)["avatar"] is None:
        ctx.state(bumble)["avatar"] = {"ext": "png", "mime": "image/png", "blob": _png(32, 32, (217, 130, 43))}
    chats = {}
    for name, title, source, turns, ago in TEAM_CHATS:
        prof = ctx.profile(name)
        if prof is not None:
            s = ctx.new_session(prof, title, source, turns, ago_h=ago)
            chats.setdefault(name, []).append(s.stored_id)
            ctx.sessions_changed(prof, [s.stored_id], tree_changed=True)
    seeded = ctx.call_optional("rooms.seed_team", ctx.host, [dict(r) for r in TEAM_ROOMS], default=None)
    host["ui_meta"][PROJECTION_KEY] = _projection(ctx.now())
    _bump(host, PROJECTION_KEY)
    g["team"] = {"made": made, "chats": chats, "old_title": old_title, "rooms": [r["room_id"] for r in TEAM_ROOMS]}
    ctx.log("NOTE", "team fixture seeded", agents=len(made), rooms=len(TEAM_ROOMS),
            hosted=len(seeded) if seeded is not None else 0)
    return {"created": made, "agents": [p.name for p in _ordered_profiles(ctx)], "rooms": g["team"]["rooms"],
            "hosted_rooms": seeded is not None, "projection_owner": ctx.host.name}


async def _team_clear(ctx: Ctx) -> dict:
    g = _g(ctx)
    team = g["team"]
    if team is None:
        return {"team": "not seeded"}
    removed = []
    for name in team["made"]:
        if ctx.profile(name) is not None:
            await ctx.remove_profile(name)
            removed.append(name)
    for name, ids in team["chats"].items():
        prof = ctx.profile(name)
        if prof is not None:
            for sid in ids:
                prof.sessions.pop(sid, None)
            ctx.sessions_changed(prof, deleted_ids=ids, tree_changed=True)
    host = ctx.state(ctx.host)
    bots = host["ui_meta"].setdefault("hermes-bots", {})
    if team["old_title"] is None:
        bots.pop("title", None)
        if not bots:
            host["ui_meta"].pop("hermes-bots", None)
    else:
        bots["title"] = team["old_title"]
    _bump(host, "hermes-bots")
    if host["ui_meta"].pop(PROJECTION_KEY, None) is not None:
        _bump(host, PROJECTION_KEY)
    ctx.call_optional("rooms.clear_team", ctx.host, team["rooms"], default=None)
    g["team"], g["projection_block"] = None, False
    return {"removed": removed, "agents": [p.name for p in _ordered_profiles(ctx)]}


def export_projection_sync(ctx: Ctx, room_id: str, pending: bool) -> dict:
    """For ``rooms sync-pending``: drop the room from every projection that lists it and refuse projection writes
    (``pending``), or allow them again."""
    g = _g(ctx)
    g["projection_block"] = bool(pending)
    removed = []
    if pending:
        for prof in _ordered_profiles(ctx):
            st = ctx.state(prof)
            snap = st["ui_meta"].get(PROJECTION_KEY)
            rooms = snap.get("rooms") if isinstance(snap, dict) else None
            if not isinstance(rooms, dict):
                continue
            keys = [k for k, r in rooms.items()
                    if k == f"id:{room_id}" or (isinstance(r, dict) and r.get("roomId") == room_id)]
            if keys:
                snap = copy.deepcopy(snap)
                for k in keys:
                    del snap["rooms"][k]
                st["ui_meta"][PROJECTION_KEY] = snap
                _bump(st, PROJECTION_KEY)
                removed.append(prof.name)
    return {"writes_refused": g["projection_block"], "removed_from": removed}


ADMIN_USAGE = ("agents create-conflict [times=] | create slow [seconds=]|warnings|fail|normal | "
               "delete fail|settlement-pending|normal | owner-wait <seconds> | confirm-model <model> [message=]|clear | "
               "soul-conflict [profile=] [mode=both|edit] | unfinished-delete <name>|clear | describe-auto fail|ok | "
               "issues <n>|unavailable|ok [profile=] | configure-ignored on|off | moa configured|clear [profile=] | "
               "aux-pin <slot> <provider> <model> [base_url=] [profile=] | aux-pin <slot> clear [profile=] | "
               "lazy-count [profile=] | avatar on|off [profile=] | bot-chat [profile=] | worker [profile=] | "
               "many <n>|clear | team [clear] | conflict <name> <ui_meta key> [title=] | state")


async def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = _g(ctx)
    verb, rest = (args[0] if args else ""), args[1:]
    if verb == "create-conflict" and not rest:
        g["create_conflicts"] = max(1, int(kw.get("times", 1)))
        return {"create_conflicts": g["create_conflicts"]}
    if verb == "create" and rest[:1] in (["slow"], ["warnings"], ["fail"], ["normal"]) and len(rest) <= 2:
        g["create_mode"] = rest[0]
        if rest[0] == "slow":
            g["create_slow_s"] = float(rest[1] if len(rest) == 2 else kw.get("seconds", 6))
        return {"create_mode": g["create_mode"], "slow_s": g["create_slow_s"]}
    if verb == "delete" and rest in (["fail"], ["settlement-pending"], ["normal"]):
        g["delete_mode"] = rest[0]
        return {"delete_mode": rest[0]}
    if verb == "owner-wait" and len(rest) == 1:
        g["owner_wait_s"] = max(0.0, min(120.0, float(rest[0])))
        return {"owner_wait_s": g["owner_wait_s"]}
    if verb == "confirm-model" and len(rest) == 1:
        if rest[0] == "clear":
            g["guarded"] = {}
        else:
            g["guarded"][rest[0]] = kw.get("message") or GUARDED_MESSAGE.format(model=rest[0])
        return {"guarded": sorted(g["guarded"])}
    if verb == "soul-conflict" and not rest:
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        st["soul"] = (st["soul"] if st["soul_exists"] else "").rstrip("\n") + \
            "\n\n- (Changed from the terminal: keep weekend plans in a separate list.)\n"
        st["soul_exists"] = True
        if kw.get("mode", "both") == "both":
            st["soul_conflicts"] += 1
        return {"profile": prof.name, "soul_length": len(st["soul"]), "armed_409": st["soul_conflicts"]}
    if verb == "unfinished-delete" and len(rest) == 1:
        if rest[0] == "clear":
            g["unfinished"] = []
        else:
            name = rest[0]
            g["unfinished"].append({"name": name, "path": str(ctx.gw.home / "profiles" / name),
                                    "message": f"Deleting '{name}' did not finish. Finish it with "
                                               f"`hermes profile delete {name} --yes`, or keep the folder."})
        return {"unfinished": [u["name"] for u in g["unfinished"]]}
    if verb == "describe-auto" and rest in (["fail"], ["ok"]):
        g["describe_fail"] = rest[0] == "fail"
        return {"describe_fail": g["describe_fail"]}
    if verb == "issues" and len(rest) == 1:
        if rest[0] in ("unavailable", "ok"):
            g["issues_unavailable"] = rest[0] == "unavailable"
            return {"issues_unavailable": g["issues_unavailable"]}
        prof = _admin_profile(ctx, kw)
        n = max(0, min(len(ISSUE_POOL), int(rest[0])))
        ctx.state(prof)["issues"] = [dict(zip(("severity", "message", "hint"), ISSUE_POOL[i])) for i in range(n)]
        return {"profile": prof.name, "issues": n}
    if verb == "configure-ignored" and rest in (["on"], ["off"]):
        g["configure_ignored"] = rest[0] == "on"
        return {"configure_ignored": g["configure_ignored"]}
    if verb == "moa" and rest in (["configured"], ["clear"]):
        prof = _admin_profile(ctx, kw)
        if rest[0] == "configured":
            _merge_config(ctx, prof, {"moa": copy.deepcopy(MOA_FIXTURE)})
        else:
            _merge_config(ctx, prof, {}, unset=[["moa"]])
        return {"profile": prof.name, "moa": _normalize_moa(_raw_config(ctx, prof).get("moa"))["default_preset"]}
    if verb == "aux-pin" and len(rest) in (2, 3):
        prof = _admin_profile(ctx, kw)
        slot = rest[0]
        if len(rest) == 2 and rest[1] == "clear":
            _merge_config(ctx, prof, {}, unset=[["auxiliary", slot]])
        elif len(rest) == 3:
            pin = {"provider": rest[1], "model": rest[2]}
            if kw.get("base_url"):
                pin["base_url"] = kw["base_url"]
            _merge_config(ctx, prof, {"auxiliary": {slot: pin}})
        else:
            raise ValueError(ADMIN_USAGE)
        return {"profile": prof.name, "slot": slot}
    if verb == "lazy-count" and not rest:
        prof = _admin_profile(ctx, kw)
        ctx.state(prof)["skill_count_pending"] = True
        return {"profile": prof.name}
    if verb == "avatar" and rest in (["on"], ["off"]):
        prof = _admin_profile(ctx, kw)
        ctx.state(prof)["avatar"] = ({"ext": "png", "mime": "image/png", "blob": _png(32, 32, (79, 124, 255))}
                                     if rest[0] == "on" else None)
        return {"profile": prof.name, "avatar": rest[0] == "on"}
    if verb in ("bot-chat", "worker") and not rest:
        prof = _admin_profile(ctx, kw)
        if verb == "bot-chat":
            s = ctx.new_session(prof, "Bot Chat", "desktop", [("user", "Morning! Anything on today?"),
                                                              ("assistant", "Bins go out tonight and the plumber "
                                                               "comes at 09:00 tomorrow.")], ago_h=3)
        else:
            s = ctx.new_session(prof, "Card task-0042 worker", "kanban",
                                [("user", "Work on card task-0042: tidy the shed checklist."),
                                 ("assistant", "Checklist tidied; two items need a decision.")], ago_h=0.2)
        ctx.sessions_changed(prof, [s.stored_id], tree_changed=True)
        return {"profile": prof.name, "session_id": s.stored_id}
    if verb == "many" and len(rest) == 1:
        if rest[0] == "clear":
            removed = []
            for name in list(g["many"]):
                if ctx.profile(name) is not None:
                    await ctx.remove_profile(name)
                    removed.append(name)
            g["many"] = []
            return {"removed": removed}
        n = max(0, min(40, int(rest[0])))
        made = []
        for i in range(1, n + 1):
            name = f"helper-{i:02d}"
            if ctx.profile(name) is None and not ctx.gw.s2.is_starting(name):
                g["pending"][name] = {"description": f"Practice agent number {i}", "soul": None, "clone_from": None,
                                      "model_set": False, "inherit_from": ("claude-haiku-4-5", "anthropic"),
                                      "alias": False, "mirror": True, "no_skills": False}
                await ctx.add_profile(name, model="claude-haiku-4-5", provider="anthropic",
                                      description=f"Practice agent number {i}")
                g["many"].append(name)
                made.append(name)
        return {"created": made}
    if verb == "team" and rest in ([], ["clear"]):
        return await (_team_clear(ctx) if rest else _team_seed(ctx))
    if verb == "conflict" and len(rest) == 2:
        prof = ctx.profile(rest[0])
        if prof is None:
            raise ValueError(f"unknown profile {rest[0]!r}")
        st = ctx.state(prof)
        key = rest[1]
        st["ui_meta_revisions"][key] = st["ui_meta_revisions"].get(key, 0) + 1
        if kw.get("title") is not None and key == "hermes-bots":
            st["ui_meta"].setdefault("hermes-bots", {})["title"] = kw["title"]
        ctx.log("NOTE", "ui_meta changed by another app", profile=prof.name, key=key,
                revision=st["ui_meta_revisions"][key])
        return {"profile": prof.name, "key": key, "revision": st["ui_meta_revisions"][key]}
    if verb == "state" and not rest:
        return {"agents": {p.name: {**export_meta(ctx, p), "skill_count": _skill_count(ctx, p),
                                    "issues": len(ctx.state(p)["issues"])} for p in _ordered_profiles(ctx)},
                "global": {k: v for k, v in g.items() if k not in ("pending",)}}
    raise ValueError(ADMIN_USAGE)


def _profile_removed(ctx: Ctx, profile) -> None:
    g = _g(ctx)
    if g is not None:
        g["pending"].pop(profile.name, None)
        g["many"] = [n for n in g["many"] if n != profile.name]


def _profile_renamed(ctx: Ctx, profile, old: str) -> None:
    g = _g(ctx)
    if g is not None and old in g["many"]:
        g["many"] = [profile.name if n == old else n for n in g["many"]]


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed)
    reg.admin(admin)
    reg.export("config_view", export_config_view)
    reg.export("config_saved", export_config_saved)
    reg.export("meta", export_meta)
    reg.export("model_of", export_model_of)
    reg.export("set_model", export_set_model)
    reg.export("projection_sync", export_projection_sync)
    reg.on_profile_removed(_profile_removed)
    reg.on_profile_renamed(_profile_renamed)

    # ── roster ───────────────────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/profiles", override=True)
    def list_profiles(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:981-1009 (rows :92-110, lazy skill_count via
        ``list_profiles(lazy_skill_count=True)``, HA/hermes_cli/profiles.py:859-874; ``unfinished_deletes``
        :993-1004). A profile still starting is listed with gateway_running false."""
        rows = [_rest_row(ctx, p) for p in _ordered_profiles(ctx)]
        for name, prof in sorted(ctx.gw.s2.starting.items()):
            rows.append(_starting_row(ctx, name, prof))
        return {"profiles": rows, "unfinished_deletes": [dict(u) for u in _g(ctx)["unfinished"]]}

    @reg.rest("POST", "/api/profiles")
    async def create_profile(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1012-1056 (body ProfileCreate, web_models.py:530-551; refusals →
        400 through ``_profile_errors(bad_request=CREATE_REFUSALS)``). Needs a ``native-profile-create`` ticket
        (the core checks it). REST always writes the alias wrapper (no ``no_alias``)."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name", required=True)
        clone_from = (_body_str(ctx, body, "clone_from", required=False) or "").strip() or None
        clone_all = _body_bool(ctx, body, "clone_all", False)
        if clone_from:
            clone_config = not clone_all
        elif clone_all:
            clone_from, clone_config = "default", False
        else:
            clone_from = "default" if _body_bool(ctx, body, "clone_from_default", False) else None
            clone_config = bool(clone_from)
        no_skills = _body_bool(ctx, body, "no_skills", False)
        clone_channels = _body_bool(ctx, body, "clone_channels", False)
        mirror = _body_bool(ctx, body, "mirror_credentials", True)
        _body_bool(ctx, body, "share_auth", True)
        soul = _body_str(ctx, body, "soul", required=False)
        description = _body_str(ctx, body, "description", required=False)
        model = (_body_str(ctx, body, "model", required=False) or "").strip()
        provider = (_body_str(ctx, body, "provider", required=False) or "").strip()
        hub_skills = [str(i or "").strip() for i in _body_list(ctx, body, "hub_skills")]
        mcp_servers = _body_list(ctx, body, "mcp_servers")
        keep_skills = _body_list(ctx, body, "keep_skills")
        try:
            canon = _check_create(ctx, name, clone_from=clone_from, clone_all=clone_all, clone_config=clone_config,
                                  no_skills=no_skills, clone_channels=clone_channels, sync_imports=False)
            path, model_set, warnings, failed = await _create(
                ctx, req.profile, name=canon, description=description, clone_from=clone_from, clone_all=clone_all,
                no_skills=no_skills, soul=soul, model=model, provider=provider, alias=True, mirror=mirror)
        except (ValueError, FileExistsError, FileNotFoundError) as exc:
            raise ctx.http_error(400, str(exc))
        if failed:
            raise ctx.http_error(500, "default plugins: the plugin installer stopped unexpectedly (exit 3)")
        hub = []
        for ident in (i for i in hub_skills if i):
            slug = re.sub(r"[^a-z0-9]+", "-", ident.lower()).strip("-")[:48] or "skill"
            digest = hashlib.sha1(f"{name.strip().lower()}:{ident}".encode()).hexdigest()[:8]
            action = f"skills-install-{slug}-{digest}"          # _hub_action_name, web_server_profiles.py:383-392
            spawned = ctx.actions.spawn(action, ctx.host, [f"Installing {ident} into {canon}…", "Scanning…",
                                                           f"Installed {ident}"], step_s=0.3)
            hub.append({"identifier": ident, "pid": spawned["pid"]})
        # ``name`` echoes the request (profiles.py:1053), the folder uses the canonical id.
        return {"ok": True, "name": name, "path": str(path), "model_set": model_set,
                "model_error": "" if model_set or not (model and provider) else
                f"provider '{provider}' is not connected for this profile",
                "mcp_written": len(mcp_servers), "skills_disabled": 0 if not keep_skills else
                max(0, len(_fallback_skills(canon, False)) - len(keep_skills)), "hub_installs": hub,
                "soul_set": soul is not None, "warnings": warnings}

    @reg.rest("PATCH", "/api/profiles/{name}")
    async def rename_profile(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1134-1150 + HA/hermes_cli/profiles.py:2205-2226 (registry ticket for
        {name}, checked by the core). default → a presentation-only display name."""
        body = req.require_json(dict)
        new_name = _body_str(ctx, body, "new_name", required=True)
        prof = req.path_profile
        try:
            if prof.name == "default":
                if not new_name.strip():
                    raise ValueError("Display name cannot be empty.")
                ctx.state(prof)["display_name"] = new_name.strip()
                return {"ok": True, "name": "default", "display_name": new_name.strip(), "path": str(prof.home)}
            new = _rename_check(ctx, prof.name, new_name)
            moved = await _finish_even_if_client_left(ctx, _owner_wait_then(ctx, ctx.rename_profile(prof.name, new)))
        except (ValueError, FileExistsError) as exc:
            raise ctx.http_error(400, str(exc))
        ctx.log("NOTE", "agent renamed", profile=new)
        return {"ok": True, "name": new, "path": str(moved.home)}

    @reg.rest("DELETE", "/api/profiles/{name}")
    async def delete_profile(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1153-1171 (registry ticket for {name}; the launch home is refused
        by the core guard, native_http.py:143-162)."""
        prof = req.path_profile
        g = _g(ctx)
        mode, g["delete_mode"] = g["delete_mode"], "normal"
        if mode == "fail":
            raise ctx.http_error(500, f"Could not remove {prof.home}: Resource busy (a chat is still writing to it)")
        path = str(prof.home)
        name = prof.name
        await _finish_even_if_client_left(ctx, _owner_wait_then(ctx, ctx.remove_profile(name)))
        ctx.log("NOTE", "agent deleted", profile=name)
        if mode == "settlement-pending":
            return {"ok": True, "path": path, "identity_settled": False, "settlement_pending": True,
                    "retry_command": f"hermes profile delete {name} --yes"}
        return {"ok": True, "path": path}

    # ── per-agent fields ─────────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/profiles/{name}/soul")
    def get_soul(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1174-1186."""
        st = ctx.state(req.path_profile)
        return {"content": st["soul"], "exists": True} if st["soul_exists"] else {"content": "", "exists": False}

    @reg.rest("PUT", "/api/profiles/{name}/soul")
    def put_soul(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1189-1208 (body ProfileSoulUpdate; atomic write, last writer wins).
        ``agents soul-conflict`` arms one mock-only 409. The text is never logged (length only)."""
        content = _body_str(ctx, req.require_json(dict), "content", required=True)
        prof = req.path_profile
        st = ctx.state(prof)
        if st["soul_conflicts"] > 0:
            st["soul_conflicts"] -= 1
            raise ctx.http_error(409, "SOUL.md changed on disk after you opened it. Reload it, then save again.")
        st["soul"], st["soul_exists"] = content, True
        ctx.log("NOTE", "SOUL.md saved", profile=prof.name, length=len(content))
        return {"ok": True}

    @reg.rest("PUT", "/api/profiles/{name}/description")
    def put_description(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1211-1222 (body ProfileDescriptionUpdate, default "")."""
        body = req.require_json(dict)
        text = (_body_str(ctx, body, "description", required=False, default="") or "").strip()
        st = ctx.state(req.path_profile)
        st["description"], st["description_auto"] = text, False
        return {"ok": True, "description": text, "description_auto": False}

    @reg.rest("PUT", "/api/profiles/{name}/model")
    def put_model(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1225-1238 (body ProfileModelUpdate): blank → 400; a pick the
        catalog rejects → 400 (``ModelAssignmentRejected``). No expensive-model guard on this route."""
        body = req.require_json(dict)
        provider = _body_str(ctx, body, "provider", required=True).strip()
        model = _body_str(ctx, body, "model", required=True).strip()
        prof = req.path_profile
        if not provider or not model:
            raise ctx.http_error(400, "provider and model are required")
        if provider not in _known_providers(prof.name):
            raise ctx.http_error(400, f"Provider '{provider}' is not set up for this agent. Add it first, then pick "
                                      "a model.")
        st = ctx.state(prof)
        st["model"], st["provider"] = model, provider
        _merge_config(ctx, prof, {"model": model})
        return {"ok": True, "provider": provider, "model": model}

    @reg.rest("POST", "/api/profiles/{name}/describe-auto")
    async def describe_auto(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1241-1273 + HA/hermes_cli/profile_describer.py:112-150: a failed
        generation is ``ok: false`` with a reason (never an HTTP error)."""
        body = req.json() if req.body else {}
        overwrite = _body_bool(ctx, body if isinstance(body, dict) else {}, "overwrite", False)
        prof = req.path_profile
        st = ctx.state(prof)
        if st["description"] and not st["description_auto"] and not overwrite:
            return {"ok": False, "reason": "profile already has a user-authored description (use --overwrite to "
                                           "replace)", "description": None, "description_auto": False}
        await ctx.sleep(1.0)
        if _g(ctx)["describe_fail"]:
            return {"ok": False, "reason": "LLM error: TimeoutError", "description": None, "description_auto": False}
        skills = [s["name"] for s in _skills(ctx, prof) if s["enabled"]]
        text = (f"{prof.name.capitalize()} agent with {len(skills)} skills"
                + (f", strongest at {', '.join(skills[:3])}" if skills else "") + ".")
        st["description"], st["description_auto"] = text, True
        return {"ok": True, "reason": "", "description": text, "description_auto": True}

    @reg.rest("POST", "/api/profiles/{name}/export")
    def export_profile(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1315-1330 + HA/hermes_cli/profiles.py:2029-2076 (managed
        ``<root>/profile-exports/<name>-<stamp>.tar.gz``). The mock answers the path and writes nothing."""
        body = req.json() if req.body else {}
        body = body if isinstance(body, dict) else {}
        prof = req.path_profile
        output = (body.get("output") or "").strip() if isinstance(body.get("output"), str) else ""
        st = ctx.state(prof)
        st["exports"] += 1
        stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(ctx.t0 + st["exports"]))
        return {"ok": True, "archive": output or str(ctx.gw.home / "profile-exports" / f"{prof.name}-{stamp}.tar.gz")}

    @reg.rest("POST", "/api/profiles/{name}/export/download")
    def export_download(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1333-1349 (FileResponse application/gzip, attachment
        ``<name>.tar.gz``, Cache-Control no-store, nosniff)."""
        body = req.json() if req.body else {}
        extra = body.get("extra_files") if isinstance(body, dict) and isinstance(body.get("extra_files"), dict) else {}
        prof = req.path_profile
        data = _export_archive(ctx, prof, extra)
        return Raw(200, data, "application/gzip",
                   {"Content-Disposition": f'attachment; filename="{prof.name}.tar.gz"',
                    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})

    @reg.rest("GET", "/api/profiles/{name}/desktop-overlay")
    def desktop_overlay(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1381-1396 (no desktop.json in any mock profile)."""
        req.path_profile
        return {"exists": False, "desktop": None}

    @reg.rest("GET", "/api/profiles/{name}/setup-command")
    def setup_command(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1091-1094, :113-118."""
        prof = req.path_profile
        return {"command": "hermes setup" if prof.name == "default" else f"{prof.name} setup"}

    @reg.rest("POST", "/api/profiles/{name}/open-terminal")
    def open_terminal(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:1112-1131. The mock never opens Terminal; it logs the request."""
        prof = req.path_profile
        command = "hermes setup" if prof.name == "default" else f"{prof.name} setup"
        ctx.log("NOTE", "open-terminal requested (mock: nothing opened)", profile=prof.name)
        return {"ok": True, "command": command}

    # ── agent settings reads ─────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/config/schema", public=True)
    def config_schema(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:119-129 (public path; ``?profile=`` scopes the dynamic options)."""
        return _schema(ctx, req.profile)

    @reg.rest("GET", "/api/config/defaults", public=True)
    def config_defaults(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:114-116 (``DEFAULT_CONFIG``, public path)."""
        return copy.deepcopy(CONFIG_DEFAULTS)

    @reg.rest("GET", "/api/config/issues")
    def config_issues(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:98-111 (ConfigIssue, HA/hermes_cli/config_issues.py:9-14); 503
        when the config backend is unavailable."""
        if _g(ctx)["issues_unavailable"]:
            raise ctx.http_error(503, "Config backend unavailable: the configuration service did not answer in time.")
        return {"issues": [dict(i) for i in ctx.state(req.profile)["issues"]]}

    @reg.rest("GET", "/api/model/auxiliary")
    def model_auxiliary(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/models.py:257-309."""
        return _aux(ctx, req.profile)

    @reg.rest("GET", "/api/model/options", override=True)
    def model_options_rest(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/models.py:175-205: the REST twin of ``model.options``, same payload, scoped by
        ``?profile=`` (takes over the core route so the chat's picker and the Agents page agree per agent). On the
        read-only never-list: Hermes may persist a probed custom-endpoint model list (routines-agents K10)."""
        include = req.query_bool("include_unconfigured", False)
        for flag in ("refresh", "explicit_only"):
            req.query_bool(flag, False)
        if req.query_bool("picker_usage", False):
            return {"providers": []}
        return _model_options(ctx, req.profile, include_unconfigured=bool(include))

    @reg.rest("GET", "/api/model/moa")
    def model_moa(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/models.py:311-320 → ``normalize_moa_config`` (moa_config.py:269-298)."""
        return _normalize_moa(_raw_config(ctx, req.profile).get("moa"))

    # ── RPC ──────────────────────────────────────────────────────────────────────────────────
    @reg.rpc("profiles.list", override=True)
    def profiles_list(ctx: Ctx, call: Call):
        """HA/gateway/session_group_controls.py:67-104 (dispatch: closed key set, ``profile`` routes first) and
        :493-580 (``_profiles``): the routed profile's full row, then every other profile as discovery rows; a
        host-scoped socket reaches every served sibling, so those rows carry the session fields."""
        include = call.params.get("include_sessions", True)
        if type(include) is not bool:
            raise ctx.refusal("invalid_params", fields=["include_sessions"])
        reach = bool(getattr(call.conn, "host_scope", False))
        rows = [_list_row(ctx, call.profile, full=True, include_sessions=include, reach=True)]
        rows += [_list_row(ctx, p, full=False, include_sessions=include, reach=reach)
                 for p in _ordered_profiles(ctx) if p is not call.profile]
        return {"profiles": rows, "bot_mode_protocol": True, "install_id": "mock-install"}

    @reg.rpc("profiles.describe", override=True)
    def profiles_describe(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_profiles.py:350-384 (``_resolve_profile`` :67-79: 4064 unknown name)."""
        return _describe(ctx, _resolve(ctx, call))

    def _resolve(ctx: Ctx, call: Call):
        """``_resolve_profile`` (HA/tui_gateway/methods_profiles.py:67-79)."""
        name = str(call.params.get("name") or "").strip()
        if not name:
            raise ctx.rpc_error(4063, "name required")
        prof = ctx.profile(name)
        if prof is None:
            raise ctx.rpc_error(4064, f"profile '{name}' not found")
        return prof

    @reg.rpc("profiles.configure")
    def profiles_configure(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_profiles.py:387-412 (+ _configure_ui_meta :497-548, _configure_model :584-606,
        _configure_cfg_sections :650-679). Sections are independent; ``ok`` = all(applied.values())."""
        p = call.params
        prof = _resolve(ctx, call)
        g = _g(ctx)
        if g["configure_ignored"]:
            raise ctx.rpc_error(5064, "Hermes is running with a managed configuration backend, so user config.yaml "
                                      "edits are ignored.")
        st = ctx.state(prof)
        applied: dict = {}
        if isinstance(p.get("ui_meta"), dict):
            applied["ui_meta"] = False
            incoming, expected = p["ui_meta"], p.get("ui_meta_expected_revisions")
            # ``rooms sync-pending`` (mock): a projection write is refused the way 1.0.7 refuses an over-64 KB
            # ui_meta (applied.ui_meta false, no conflicts), so the room reads "Not saved".
            blocked = bool(g.get("projection_block")) and PROJECTION_KEY in incoming
            if not blocked and len(json.dumps(incoming)) <= UI_META_MAX and \
                    (expected is None or isinstance(expected, dict)):
                revisions = st["ui_meta_revisions"]
                conflicts = {}
                for key in incoming if isinstance(expected, dict) else ():
                    wanted, actual = expected.get(key), revisions.get(key, 0)
                    if not isinstance(wanted, int) or isinstance(wanted, bool) or wanted < 0 or wanted != actual:
                        conflicts[key] = {"expected": wanted, "actual": actual}
                if conflicts:
                    applied["ui_meta_conflicts"] = conflicts
                    applied["ui_meta_revisions"] = {k: revisions.get(k, 0) for k in incoming}
                else:
                    for key, value in incoming.items():
                        if value is None:
                            st["ui_meta"].pop(key, None)
                        else:
                            st["ui_meta"][key] = copy.deepcopy(value)
                        revisions[key] = revisions.get(key, 0) + 1
                    applied["ui_meta"] = True
                    applied["ui_meta_revisions"] = {k: revisions[k] for k in incoming}
        if isinstance(p.get("soul"), str):
            st["soul"], st["soul_exists"] = p["soul"], True
            applied["soul"] = True
        if isinstance(p.get("description"), str):
            st["description"], st["description_auto"] = p["description"].strip(), False
            applied["description"] = True
        confirm = None
        model, provider = str(p.get("model") or "").strip(), str(p.get("provider") or "").strip()
        if model and provider:
            if not _truthy(p.get("confirm_expensive_model")) and model in g["guarded"]:
                confirm = g["guarded"][model]
            elif provider in _known_providers(prof.name):
                st["model"], st["provider"] = model, provider
                _merge_config(ctx, prof, {"model": model})
                applied["model"] = True
            else:
                applied["model"] = False                  # write_profile_model rejected the pick (_best_effort)
        # _configure_cfg_sections (HA/tui_gateway/methods_profiles.py:650-681): each section lands in the module
        # that owns it (skills.set_disabled, tools.set_enabled_toolsets, mcp.set_enabled); a local overlay stands
        # in only while that module is not loaded.
        if isinstance(p.get("disabled_skills"), list):
            names = sorted({str(v).strip() for v in p["disabled_skills"] if str(v).strip()})
            if ctx.call_optional("skills.set_disabled", prof, names, default=None) is None:
                st["overlays"]["disabled_skills"] = names
            applied["skills"] = True
        if isinstance(p.get("enabled_toolsets"), list):
            wanted = sorted({str(v).strip() for v in p["enabled_toolsets"] if str(v).strip()})
            if ctx.call_optional("tools.set_enabled_toolsets", prof, wanted or None, default=None) is None:
                st["overlays"]["enabled_toolsets"] = wanted or None   # an empty selection clears the pin (:614-623)
            applied["toolsets"] = True
        if isinstance(p.get("enabled_mcp_servers"), list):
            wanted = {str(v).strip() for v in p["enabled_mcp_servers"] if str(v).strip()}
            if ctx.call_optional("mcp.set_enabled", prof, sorted(wanted), default=None) is None:
                own = {r["name"] for r in _mcp(ctx, prof)}
                launch = {r["name"]: r for r in _mcp(ctx, ctx.host)} if prof is not ctx.host else {}
                for srv in sorted(wanted - own):                 # undefined servers come from the LAUNCH catalog
                    if srv in launch:
                        st["overlays"]["mcp_copied"][srv] = dict(launch[srv])
                st["overlays"]["enabled_mcp"] = sorted(wanted)
            applied["mcp_servers"] = True
        ctx.log("NOTE", "profile configured", profile=prof.name, sections=",".join(sorted(applied)) or "-",
                confirm=confirm is not None)
        out = {"ok": all(applied.values()) if applied else True, "applied": applied}
        if confirm is not None:
            out.update(confirm_required=True, confirm_message=confirm)
        return out

    @reg.rpc("profiles.create")
    async def profiles_create(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_profiles.py:296-347 + HA/hermes_cli/profile_provision.py:186-310: 4061 name
        required, 4062 refusals with ``data {type, message_parts}`` (nothing created), 5062 after a partial create.
        Runs in the routed profile's scope: the launch model is inherited from there unless ``model``+``provider``."""
        p = call.params
        name = str(p.get("name") or "").strip()
        if not name:
            msg, data = _refusal_data(ValueError("profile name cannot be empty"))
            raise ctx.rpc_error(4061, "name required", data)
        clone_from = str(p.get("clone_from") or "").strip() or None
        clone_all = _truthy(p.get("clone_all"))
        clone_config = _truthy(p.get("clone_config")) or (bool(clone_from) and not clone_all)
        soul = p.get("soul") if isinstance(p.get("soul"), str) and p.get("soul").strip() else None
        model, provider = str(p.get("model") or "").strip(), str(p.get("provider") or "").strip()
        no_skills = _truthy(p.get("no_skills"))
        try:
            canon = _check_create(ctx, name, clone_from=clone_from, clone_all=clone_all, clone_config=clone_config,
                                  no_skills=no_skills, clone_channels=_truthy(p.get("clone_channels")),
                                  sync_imports=_truthy(p.get("sync_imports")))
            path, model_set, warnings, failed = await _create(
                ctx, call.profile, name=canon, description=str(p.get("description") or "").strip() or None,
                clone_from=clone_from if clone_config or clone_all else None, clone_all=clone_all,
                no_skills=no_skills, soul=soul, model=model, provider=provider,
                alias=not _truthy(p.get("no_alias")), mirror=_truthy(p.get("mirror_credentials"), True))
        except (ValueError, FileExistsError, FileNotFoundError) as exc:
            msg, data = _refusal_data(exc)
            raise ctx.rpc_error(4062, msg, data)
        if failed:
            msg, data = _refusal_data(RuntimeError("default plugins: the plugin installer stopped unexpectedly "
                                                   "(exit 3)"))
            raise ctx.rpc_error(5062, msg, data)
        mirror = _truthy(p.get("mirror_credentials"), True)
        out = {"ok": True, "name": name, "path": str(path), "soul_written": soul is not None, "model_set": model_set,
               "mirrored": {"env": mirror, "auth": "shared", "model_inherited": mirror and not model_set,
                            "voice": False},
               "warnings": warnings}
        if _truthy(p.get("report")):
            out["receipt"] = {"path": str(path), "display_path": f"~/.hermes/profiles/{canon}",
                              "launch_label": call.profile.name, "source_label": clone_from or call.profile.name,
                              "skills_synced": None if (clone_from or no_skills)
                              else len(_fallback_skills(canon, True)),
                              "skills_opted_out": no_skills, "alias_path": None, "alias_collision": None,
                              "mirrored": dict(out["mirrored"]), "warnings": list(warnings), "cloned_plugins": [],
                              "memory_provider": None, "channels_left_behind": [], "shared_channels": [],
                              "served_now": ctx.profile(canon) is not None}
        return out

    @reg.rpc("profiles.get_asset")
    def profiles_get_asset(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_profiles.py:453-467: absent is ``found: false``, not an error."""
        asset = str(call.params.get("asset") or "avatar").strip().lower()
        prof = _resolve(ctx, call)
        av = ctx.state(prof)["avatar"]
        if asset != "avatar" or av is None:
            return {"found": False}
        blob = av["blob"]
        return {"found": True, "mime": av["mime"], "size": len(blob),
                "data": f"data:{av['mime']};base64,{base64.b64encode(blob).decode('ascii')}"}

    @reg.rpc("profiles.set_asset")
    def profiles_set_asset(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_profiles.py:415-450 (checks in that order; format sniffed, never trusted)."""
        p = call.params
        asset = str(p.get("asset") or "avatar").strip().lower()
        if not str(p.get("name") or "").strip():
            raise ctx.rpc_error(4063, "name required")
        if asset != "avatar":
            raise ctx.rpc_error(4066, f"unknown asset '{asset}' (supported: avatar)")
        prof = _resolve(ctx, call)
        st = ctx.state(prof)
        if _truthy(p.get("clear")):
            removed = 1 if st["avatar"] is not None else 0
            st["avatar"] = None
            return {"ok": True, "asset": asset, "size": 0, "removed": removed}
        data = str(p.get("data") or "")
        if not data:
            raise ctx.rpc_error(4067, "data required (data URL or base64)")
        m = re.match(r"^data:(image/(?:png|jpeg|webp));base64,(.*)$", data, re.DOTALL)
        try:
            blob = base64.b64decode(m.group(2) if m else data, validate=True)
        except Exception:
            raise ctx.rpc_error(4068, "data is not valid base64")
        if len(blob) > ASSET_MAX:
            raise ctx.rpc_error(4069, f"asset too large ({len(blob)} bytes; max 2MB)")
        ext = next((e for e, magic in ASSET_MAGIC.items() if all(blob[a:b] == mg for a, b, mg in magic)), None)
        if ext is None:
            raise ctx.rpc_error(4070, "unsupported image format (PNG/JPEG/WebP only)")
        st["avatar"] = {"ext": ext, "mime": ASSET_EXTS[ext], "blob": blob}
        ctx.log("NOTE", "avatar saved", profile=prof.name, size=len(blob))
        return {"ok": True, "asset": asset, "size": len(blob)}

    @reg.rpc("model.options", kind="authority",
             params="| profile session_id explicit_only include_unconfigured refresh picker_usage", override=True)
    def model_options(ctx: Ctx, call: Call):
        """HA/gateway/session_config.py:224-238 (+ ``_authorize`` :16-33): extra keys or non-bool flags →
        4001 invalid_params; ``session_id`` reads that chat's model; ``picker_usage`` answers the on-demand usage
        read only (HA/hermes_cli/model_picker_usage.py:153-170). Per-agent catalogs."""
        p = call.params
        flags = {"explicit_only", "include_unconfigured", "refresh", "picker_usage"}
        if set(p) - flags - {"profile", "session_id"} or any(type(p[k]) is not bool for k in flags & p.keys()):
            raise ctx.refusal("invalid_params")
        for key in ("profile", "session_id"):
            if key in p and not isinstance(p[key], str):
                raise ctx.refusal("invalid_params")
        if p.get("picker_usage") is True:
            return {"providers": []}
        model = provider = None
        if p.get("session_id"):
            s = ctx.find_session(call.profile, p["session_id"])
            if s is None:
                raise ctx.refusal("not_found")
            model, provider = s.model, s.provider
        return _model_options(ctx, call.profile, model=model, provider=provider,
                              include_unconfigured=bool(p.get("include_unconfigured")))
