"""Toolsets, terminal backend and Computer Use for the Stage 2 Tools page (group ``tools``, unit M-tools).

Shapes follow analysis/stage2/skills-tools.md §4, §5 and §7, checked against the Hermes 1.0.7 source (``HA/`` =
``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only). Toolset KEYS
are Hermes' own (the page keys its hidden names and groups on them); every label, description, provider, model,
key name and URL is invented for the mock (URLs live under ``.invalid``; nothing is ever fetched).

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home)
  GET  /api/tools/toolsets?profile=                 JSON array of {name, label, description, platform, platform_label,
                                                    enabled, available, configured, tools} (HA/hermes_cli/web_routers/
                                                    tools.py:237-284): 22 built-in rows (CONFIGURABLE_TOOLSETS minus
                                                    context_engine/discord/discord_admin, HA/tools/toolsets.py:699-737),
                                                    then the profile's plugin toolsets; labels lose their leading emoji
                                                    (HA/hermes_cli/tools_config.py:70-79); ``stt`` is config-only
                                                    (``stt.enabled``, tools []); ``available`` == ``enabled``
  PUT  /api/tools/toolsets/{name}  {enabled, profile?}   {ok, name, platform, enabled, post_setup_started}
                                                    (tools.py:287-349): 409 managed config, then 400 "Unknown toolset: x";
                                                    install-on-enable spawns the action ``tools-post-setup`` for the first
                                                    visible provider whose post-setup is not installed (tools.py:322-345)
  GET  /api/tools/toolsets/{name}/config            provider matrix (tools.py:352-460): {name, has_category, providers,
                                                    active_provider[, stt_auto_provider][, selection_keys][, web: active_
                                                    search_backend, active_extract_backend, search_via_nous,
                                                    extract_via_nous]}; rows {name, badge, tag, env_vars[{key, prompt,
                                                    url, default, is_set}], post_setup, requires_nous_auth,
                                                    managed_nous_feature, is_active, status[, alt_env_vars][, auth_detail]
                                                    [, web_backend, capabilities][, tts_provider|stt_provider]};
                                                    status ready|needs_keys|needs_auth|needs_setup
                                                    (HA/hermes_cli/tools_config_providers.py:178-228)
  GET  /api/tools/toolsets/{name}/models?provider=  image_gen / video_gen catalogs (tools.py:463-507); anything else, or no
                                                    resolvable row/plugin: {name, has_models:false, models:[], current:null,
                                                    default:null}
  PUT  /api/tools/toolsets/{name}/model  {model, provider?}      {ok, name, model, plugin} (tools.py:510-540)
  PUT  /api/tools/toolsets/{name}/provider  {provider, capability?}  {ok, name, provider, written{dotted: value|null}
                                                    [, capability][, needs_nous_auth, feature]} (tools.py:543-641)
  PUT  /api/tools/toolsets/{name}/env  {env:{KEY: value}}   {ok, name, saved, skipped, is_set{KEY: bool}}
                                                    (tools.py:644-687): declared keys only (400), blank = leave unchanged,
                                                    every locked key refuses (409) before any write; values stored masked
  POST /api/tools/toolsets/{name}/post-setup  {key}  {ok, pid, name:"tools-post-setup", key} (tools.py:690-711;
                                                    keys: HA/hermes_cli/tools_config_post_setup.py:303-313)
  GET  /api/tools/terminal/backends                 {active, backends[{name, label, description, active, status, detail}]}
                                                    (tools.py:714-738, probes 60-158; rows web_server_profiles.py:281-308)
  PUT  /api/tools/terminal/backend  {backend}       {ok, backend} (tools.py:741-763): 409 managed, 400 unknown
  GET  /api/tools/computer-use/status               {platform, platform_supported, installed, version, ready, can_grant,
                                                    checks, source, error, accessibility, screen_recording,
                                                    screen_recording_capturable} in that order (tools.py:766-772,
                                                    HA/tools/computer_use/permissions.py:88-119)
  POST /api/tools/computer-use/permissions/grant    {ok, pid, name:"computer-use-grant"} (tools.py:775-785); 400 off macOS
  Actions ``tools-post-setup`` and ``computer-use-grant`` are polled through the core's GET /api/actions/{name}/status.
  The ``-p`` rule (HA/hermes_cli/web_server_profiles.py:368-380): a spawned child gets ``-p <profile>`` only when the
  query or body names one; otherwise it acts on the LAUNCH profile (``default``), logged as a NOTE (this matters for
  the profile-scoped sign-in post-setups below).
RPC (Capiz never uses these for the page; they exist so a test can prove it)
  tools.list      legacy  "| session_id"   {toolsets:[{name, description, tool_count, enabled, tools}]}: every toolset
                                           incl. unlisted ones and platform bundles, sorted, for the LAUNCH profile
                                           only (an authority session id is not in the legacy table)
                                           (HA/tui_gateway/methods_tools.py:221-248, 274); ``profile`` → 4000
  toolsets.list   legacy  "| session_id"   the same rows without ``tools`` (methods_tools.py:275); ``profile`` → 4000
  tools.show      authority                {sections:[{name, tools:[{name, description}]}], total} for a session the
                                           routed profile holds (HA/gateway/session_ancillary.py:66-107): no or blank
                                           session_id / an extra key → 4001 invalid_params, unknown session → 4001
                                           not_found
  tools.configure legacy  "action names | profile session_id"   reproduces the 1.0.7 bug (methods_tools.py:1295-1341):
                                           with session_id → 4001 "session not found" (no data); without it the write
                                           lands on the LAUNCH profile whatever ``profile`` says (logged as WARN);
                                           4017 unknown action, 4018 names required; {changed, enabled_toolsets, info,
                                           missing_servers, reset, unknown}
Events
  none: Hermes has no watcher event for toolsets, terminal backend or Computer Use (skills-tools §1.4); pages refetch
  after their own writes. The test checks that no global event follows a write.
Exports (``ctx.call("tools.<name>", profile)``; profile = a name or a Profile)
  enabled_toolsets(profile)   sorted names of the enabled rows (for agents / profiles.describe counts)
  describe_toolsets(profile)  {"toolsets": [{name, label, description, tool_count, enabled}], "pinned": bool} as
                              ``_describe_toolsets`` builds it (HA/tui_gateway/methods_profiles.py:470-489: raw labels,
                              default-off toolsets left out unless enabled)
  set_enabled_toolsets(profile, names | None)   profiles.configure ``enabled_toolsets``: names pin
                              ``platform_toolsets.cli`` to exactly those (replace); None or [] clears the pin and the
                              platform default applies again → {ok, enabled_toolsets, pinned}
Admin (``mock-admin "tools <verb> …"``)
  computer-use unsupported|missing|needs-grant|ready|error   the machine's Computer Use state (shared by profiles)
  post-setup fail|spawn-fail|slow|ok [line=…]   the next ``tools-post-setup`` exits 1 / fails to spawn (POST → 500,
                                    install-on-enable → post_setup_started null) / runs ~4x longer / back to normal
  backend <id> unavailable|needs_setup|ready|auto [detail=…]   force a terminal backend probe result (auto = real probe)
  managed-config on|off             a package-managed install: config writes 409 (whitespace-collapsed message), env
                                    writes 409 (message keeps its newline), as _common.py:110-134 / config.py:385-390
  nous signed-out|not-entitled|entitled [feature=a,b] [profile=]   the agent's Nous Portal state for managed rows
  key-lock <KEY> on|off [profile=]  an administrator-pinned .env key (409 on save)
  installed <post_setup_key> on|off mark a post-setup install present or missing (machine-wide)
  grant deny|ok                     the next Computer Use grant ends exit 1 (not granted) / normally
  vision on|off [profile=]          whether an auxiliary vision model is configured (vision ``configured``)
  many <n> [profile=]               n more plugin toolsets (scroll / search / performance checks)
  exports [profile=]                the two exports' answers (for tests)
Fixtures
  default ("power user", 28 rows): 22 built-in + plugins moa and yuanbao (both hidden by Desktop's client rules),
  spotify (default-off), homeassistant, a2a, garden_sensors; kanban switched on, browser off (enabling it starts the
  Chromium post-setup), computer_use on, web/tts/image_gen keys set, a Nous login entitled to tts and stt only (web
  managed row → needs_auth with auth_detail not_entitled). bumble (25 rows): plugins moa, homeassistant (no keys →
  not configured), messaging; code_execution, delegation and computer_use off, stt switched off, no keys, no Nous
  login (managed rows → signed_out), SSH configured (ready), an administrator-locked PIXELFORGE_API_KEY, no vision
  model. Machine-wide: Computer Use installed but not granted, no Docker CLI, a plugin terminal backend ``labvm``
  that is unavailable (default only). Empty mode: a fresh install (built-ins with Hermes' defaults, no plugin
  toolsets, no keys, no login, terminal local); the machine-wide state stays.
"""
from __future__ import annotations

from _api import Call, Ctx, Registry, Req

GROUP = "tools"

PLATFORM, PLATFORM_LABEL = "cli", "🖥️  CLI"         # HA/hermes_cli/platforms.py:15 (label emoji stripped for GUIs)
CONFIG_ONLY = frozenset({"stt"})                     # HA/hermes_cli/tools_config.py:81-83
# HA/tools/toolsets.py:731 (off for new installs) and 737 (never offered as a toggle).
DEFAULT_OFF = frozenset({"spotify", "discord", "discord_admin", "video", "video_gen", "x_search", "a2a", "kanban"})
UNLISTED = frozenset({"context_engine", "discord", "discord_admin"})
MANAGED_SYSTEM = "Homebrew"                          # get_managed_system() for the managed-config scenario
CU_STATES = ("unsupported", "missing", "needs-grant", "ready", "error")

# ── invented fixtures ─────────────────────────────────────────────────────────────────────────
# Built-in toolsets: the 25 keys of CONFIGURABLE_TOOLSETS (HA/tools/toolsets.py:699-725) in that order, with
# invented labels and descriptions (the emoji prefix models gui_toolset_label) and plausible tool names.
BUILTIN = [
    ("web", "🔍 Web search & reading", "web_search, web_extract", ["web_extract", "web_search"]),
    ("browser", "🌐 Browser control", "open pages, click, type, scroll",
     ["browser_back", "browser_click", "browser_navigate", "browser_scroll", "browser_snapshot", "browser_type"]),
    ("terminal", "💻 Terminal & processes", "terminal, process", ["process", "terminal"]),
    ("file", "📁 Files", "read, write, patch, search", ["patch", "read_file", "search_files", "write_file"]),
    ("code_execution", "⚡ Code runner", "execute_code", ["execute_code"]),
    ("vision", "👁️  Image understanding", "vision_analyze", ["vision_analyze"]),
    ("video", "🎬 Video understanding", "video_analyze (needs a model that reads video)", ["video_analyze"]),
    ("image_gen", "🎨 Image making", "image_generate", ["image_generate"]),
    ("video_gen", "🎬 Video making", "video_generate (text, image or reference)", ["video_generate"]),
    ("x_search", "🐦 X search", "x_search (needs an X sign-in or key)", ["x_search"]),
    ("tts", "🔊 Read aloud", "text_to_speech", ["text_to_speech"]),
    ("stt", "🎙️ Voice transcription", "voice messages and voice mode", []),
    ("skills", "📚 Skills", "list, view, manage", ["skill_manage", "skill_view", "skills_list"]),
    ("todo", "📋 Task lists", "todo", ["todo"]),
    ("kanban", "📌 Kanban", "task board tools for this platform (opt-in)", ["kanban_create", "kanban_list", "kanban_update"]),
    ("memory", "💾 Memory", "remember things between chats", ["memory"]),
    ("context_engine", "🧩 Context engine", "tools from the active context engine", ["context_lookup"]),
    ("session_search", "🔎 Chat search", "search past chats", ["session_search"]),
    ("connections", "🔌 Connections", "connected app tools and sign-ins", ["connection_call", "connection_list"]),
    ("clarify", "❓ Clarifying questions", "clarify", ["clarify"]),
    ("delegation", "👥 Delegation", "delegate_task", ["delegate_task"]),
    ("cronjob", "⏰ Scheduled jobs", "create, list, pause and run jobs", ["cronjob"]),
    ("discord", "💬 Discord (read and take part)", "fetch messages, search members", ["discord_fetch", "discord_search"]),
    ("discord_admin", "🛡️  Discord server admin", "channels, roles, pins", ["discord_admin"]),
    ("computer_use", "🖱️  Computer use", "control apps on this computer", ["computer_use"]),
]
# Plugin toolsets (labels carry the plugin prefix 🔌, stripped for GUIs).
PLUGINS = {
    "moa": ("🔌 Model panel", "ask several models and merge the answers", ["moa_ask"]),
    "yuanbao": ("🔌 Yuanbao bridge", "send and read messages through the bridge", ["yuanbao_send"]),
    "spotify": ("🔌 Music control", "play, pause and queue songs", ["music_play", "music_queue"]),
    "homeassistant": ("🔌 Smart home", "lights, sensors and scenes", ["home_call", "home_state"]),
    "a2a": ("🔌 Agent to agent", "talk to other agents", ["a2a_send"]),
    "messaging": ("🔌 Messaging", "send a message to a chat app", ["send_message"]),
    "garden_sensors": ("🔌 Garden sensors", "soil moisture and the rain gauge", ["garden_read"]),
}
# Simple env requirements of toolsets without a provider category (TOOLSET_ENV_REQUIREMENTS, tools_config.py:511).
ENV_REQUIREMENTS = {"homeassistant": ["HOME_HUB_URL", "HOME_HUB_TOKEN"], "garden_sensors": ["GARDEN_HUB_TOKEN"]}

NOUS = {"requires_nous_auth": True}


def _key(key, prompt, url=None, default=None):
    return {"key": key, "prompt": prompt, "url": url, "default": default}


def _prov(name, badge="", tag="", env=(), writes=None, **extra):
    row = {"name": name, "badge": badge, "tag": tag, "env_vars": list(env), "post_setup": None,
           "requires_nous_auth": False, "managed_nous_feature": None, "writes": dict(writes or {})}
    row.update(extra)
    return row


# Provider categories (the shape of TOOL_CATEGORIES, HA/hermes_cli/tools_config.py:167-300). ``writes`` is what a
# pick stores (dotted keys; None removes); a row is active when the config holds all of its writes.
CATEGORIES = {
    "web": [
        _prov("Nous subscription (managed)", "subscription", "Managed search and page reading on your Nous plan",
              writes={"web.backend": "nous"}, web_backend="lantern", managed_nous_feature="web", **NOUS),
        _prov("Lantern Search", "paid", "Fast search with full-page reading",
              [_key("LANTERN_API_KEY", "Lantern API key", "https://lantern.invalid/account/keys")],
              writes={"web.backend": "lantern"}, web_backend="lantern"),
        _prov("PageHarbor", "free tier", "Reads pages; no search",
              [_key("PAGEHARBOR_API_KEY", "PageHarbor API key", "https://pageharbor.invalid/keys")],
              writes={"web.backend": "pageharbor"}, web_backend="pageharbor", web_caps=["extract"]),
        _prov("Quiet search", "free · no key", "Basic search with no account",
              writes={"web.backend": "quietsearch"}, web_backend="quietsearch", web_caps=["search"],
              post_setup="quietsearch"),
        _prov("Self-hosted reader", "free · self-hosted", "Run your own reader service",
              [_key("READER_BASE_URL", "Your reader's address (for example http://localhost:3002)")],
              writes={"web.backend": "selfreader"}, web_backend="selfreader"),
    ],
    "browser": [
        _prov("Local Chromium", "★ recommended · free", "Runs a local Chromium (about 150 MB, downloaded once)",
              writes={"browser.provider": "local", "browser.engine": "auto"}, post_setup="chromium"),
        _prov("Light engine", "local · fast", "A small headless engine for simple pages",
              writes={"browser.provider": "local", "browser.engine": "light"}, post_setup="light_engine"),
        _prov("Nous subscription (managed)", "subscription", "Cloud browsers on your Nous plan",
              writes={"browser.provider": "nous", "browser.engine": None}, managed_nous_feature="browser",
              post_setup="cloud_harness", **NOUS),
        _prov("Cloudtab", "paid", "Hosted browsers with your own key",
              [_key("CLOUDTAB_API_KEY", "Cloudtab API key", "https://cloudtab.invalid/settings/api")],
              writes={"browser.provider": "cloudtab", "browser.engine": None}),
    ],
    "image_gen": [
        _prov("Nous subscription (managed)", "subscription", "Image models on your Nous plan",
              writes={"image_gen.provider": "nous"}, managed_nous_feature="image_gen", imagegen_backend="nous", **NOUS),
        _prov("Pixel Forge", "paid", "Detailed images and photos",
              [_key("PIXELFORGE_API_KEY", "Pixel Forge API key", "https://pixelforge.invalid/dashboard/keys")],
              writes={"image_gen.provider": "pixelforge"}, image_gen_plugin_name="pixelforge"),
        _prov("Sketchbook", "local · free", "Line drawings and watercolours on this Mac",
              writes={"image_gen.provider": "sketchbook"}, image_gen_plugin_name="sketchbook"),
    ],
    "video_gen": [
        _prov("Nous subscription (managed)", "subscription", "Video models on your Nous plan",
              writes={"video_gen.provider": "nous"}, managed_nous_feature="video_gen",
              video_gen_plugin_name="nous-video", **NOUS),
        _prov("Clipworks", "paid", "Short clips from text or a picture",
              [_key("CLIPWORKS_API_KEY", "Clipworks API key", "https://clipworks.invalid/keys")],
              writes={"video_gen.provider": "clipworks"}, video_gen_plugin_name="clipworks"),
    ],
    "x_search": [
        _prov("X sign-in", "", "Signs in with your X account, or uses X_SEARCH_API_KEY",
              writes={"x_search.provider": "x-oauth"}, post_setup="x_signin",
              alt_env_vars=[_key("X_SEARCH_API_KEY", "X search API key", "https://x-search.invalid/keys")]),
        _prov("X search key", "paid", "Uses an API key only",
              [_key("X_SEARCH_API_KEY", "X search API key", "https://x-search.invalid/keys")],
              writes={"x_search.provider": "x-key"}),
    ],
    "tts": [
        _prov("Breeze voices", "★ recommended · free", "Good voices with no key",
              writes={"tts.provider": "breeze"}, tts_provider="breeze"),
        _prov("Nous subscription (managed)", "subscription", "Natural voices on your Nous plan",
              writes={"tts.provider": "nous"}, tts_provider="nous", managed_nous_feature="tts", **NOUS),
        _prov("Capiz voices", "paid", "The most natural voices",
              [_key("STUDIOVOICE_API_KEY", "Capiz voices API key", "https://studiovoice.invalid/keys")],
              writes={"tts.provider": "studiovoice"}, tts_provider="studiovoice"),
        _prov("Spark voices", "", "Signs in with your Spark account, or uses SPARK_API_KEY",
              writes={"tts.provider": "spark"}, tts_provider="spark", post_setup="spark_signin",
              alt_env_vars=[_key("SPARK_API_KEY", "Spark API key", "https://spark.invalid/keys")]),
        _prov("Local voice", "local · free", "On-device voices (20 to 90 MB each)",
              writes={"tts.provider": "localvoice"}, tts_provider="localvoice", post_setup="local_voice"),
    ],
    "stt": [
        _prov("On-device transcription", "★ recommended · free", "Runs on this Mac; no key",
              writes={"stt.provider": "local"}, stt_provider="local", post_setup="local_whisper"),
        _prov("Nous subscription (managed)", "subscription", "Transcription on your Nous plan",
              writes={"stt.provider": "nous"}, stt_provider="nous", managed_nous_feature="stt", **NOUS),
        _prov("Swift transcribe", "paid", "Fast cloud transcription",
              [_key("SWIFTSCRIBE_API_KEY", "Swift transcribe API key", "https://swiftscribe.invalid/keys")],
              writes={"stt.provider": "swiftscribe"}, stt_provider="swiftscribe"),
        _prov("Spark transcribe", "", "Signs in with your Spark account, or uses SPARK_API_KEY",
              writes={"stt.provider": "spark"}, stt_provider="spark", post_setup="spark_signin",
              alt_env_vars=[_key("SPARK_API_KEY", "Spark API key", "https://spark.invalid/keys")]),
    ],
    "computer_use": [
        _prov("Helper app on this Mac", "★ recommended", "Background desktop control through cua-driver",
              writes={"computer_use.backend": "cua"}, post_setup="cua_driver"),
    ],
}
# Credential-bootstrap post-setups (no install; ready from the agent's sign-ins: tools_config_post_setup.py:263-268).
AUTH_POST_SETUP = frozenset({"x_signin", "spark_signin"})
POST_SETUP_LABELS = {"quietsearch": "Quiet search", "chromium": "Local Chromium", "light_engine": "the light engine",
                     "cloud_harness": "the cloud browser helper", "cua_driver": "the Computer Use helper",
                     "local_voice": "Local voice", "local_whisper": "on-device transcription",
                     "x_signin": "X sign-in", "spark_signin": "Spark sign-in"}
# Model catalogs (tools.py:160-190): plugin → (catalog, default).
CATALOGS = {
    "nous": ({"nous-quick": {"display": "Quick", "speed": "~3 s", "strengths": "Drafts, icons", "price": "included"},
              "nous-studio": {"display": "Capiz", "speed": "~9 s", "strengths": "Detail, text in images",
                              "price": "included"},
              "nous-poster": {"display": "Poster", "speed": "~12 s", "strengths": "Big layouts", "price": "included"}},
             "nous-quick"),
    "pixelforge": ({"pf-quick-1": {"display": "Forge Quick", "speed": "~2 s", "strengths": "Drafts and icons",
                                   "price": "$0.01/image"},
                    "pf-detail-2": {"display": "Forge Detail", "speed": "~8 s", "strengths": "Fine detail",
                                    "price": "$0.04/image"},
                    "pf-photo-3": {"display": "Forge Photo", "speed": "~10 s", "strengths": "Photographic scenes",
                                   "price": "$0.06/image"}}, "pf-quick-1"),
    "sketchbook": ({"sketch-lines": {"display": "Line drawing", "speed": "~20 s", "strengths": "Diagrams, sketches",
                                     "price": "free"},
                    "sketch-watercolor": {"display": "Watercolour", "speed": "~35 s", "strengths": "Soft scenes",
                                          "price": "free"}}, "sketch-lines"),
    "nous-video": ({"nv-short": {"display": "Short clip", "speed": "~40 s", "strengths": "5 s loops",
                                 "price": "included"},
                    "nv-scene": {"display": "Scene", "speed": "~2 min", "strengths": "Camera moves",
                                 "price": "included"}}, "nv-short"),
    "clipworks": ({"cw-motion-1": {"display": "Motion", "speed": "~1 min", "strengths": "Animate a picture",
                                   "price": "$0.30/clip"},
                   "cw-cinema-2": {"display": "Cinema", "speed": "~3 min", "strengths": "Longer shots",
                                   "price": "$0.90/clip"}}, "cw-motion-1"),
}
MODEL_SECTIONS = {"image_gen": "image_gen", "video_gen": "video_gen"}   # tools.py:163

# Terminal backends: the five built-in names (HA/hermes_cli/web_server_profiles.py:281-288) with invented copy, plus
# one plugin backend in default.
TERMINAL_ROWS = [("local", "Local", "Runs commands on this Mac itself, with no sandbox."),
                 ("docker", "Docker / Podman", "Runs commands in a container with a workspace that persists."),
                 ("modal", "Modal", "Runs commands in a cloud sandbox."),
                 ("daytona", "Daytona", "Runs commands in a hosted dev sandbox."),
                 ("ssh", "SSH", "Runs commands on another machine over SSH.")]
PLUGIN_TERMINAL = {"labvm": ("Lab VM (plugin)", "Runs commands in a VM on the lab server.")}

# Seeds: enabled toolsets (platform_toolsets.cli), config keys, env keys set, Nous state.
SEEDS = {
    "default": {
        "plugins": ["moa", "yuanbao", "spotify", "homeassistant", "a2a", "garden_sensors"],
        "off": {"browser", "video", "video_gen", "x_search", "spotify", "a2a"},
        "config": {"web.backend": "lantern", "tts.provider": "studiovoice", "image_gen.provider": "pixelforge",
                   "image_gen.model": "pf-detail-2", "browser.provider": "local", "browser.engine": "light",
                   "computer_use.backend": "cua", "terminal.backend": "local", "stt.enabled": True},
        "env": {"LANTERN_API_KEY": 32, "STUDIOVOICE_API_KEY": 40, "PIXELFORGE_API_KEY": 36, "HOME_HUB_URL": 26,
                "HOME_HUB_TOKEN": 48, "GARDEN_HUB_TOKEN": 24},
        "locked": set(), "nous": {"logged_in": True, "entitled": {"tts", "stt"}}, "signins": set(),
        "vision": True, "terminal_plugins": ["labvm"], "pinned": True,
    },
    "bumble": {
        "plugins": ["moa", "homeassistant", "messaging"],
        "off": {"code_execution", "delegation", "computer_use", "moa", "video", "video_gen", "x_search", "kanban"},
        "config": {"tts.provider": "localvoice", "stt.provider": "swiftscribe", "computer_use.backend": "cua",
                   "terminal.backend": "local", "terminal.ssh_host": "homelab.invalid", "terminal.ssh_user": "hermes",
                   "stt.enabled": False},
        "env": {}, "locked": {"PIXELFORGE_API_KEY"}, "nous": {"logged_in": False, "entitled": set()},
        "signins": set(), "vision": False, "terminal_plugins": [], "pinned": False,
    },
}


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """Machine-wide state: installs (binaries and packages are shared by every profile), Computer Use, Docker."""
    return {"cu": "needs-grant", "installed": {"quietsearch", "light_engine", "cloud_harness", "local_voice",
                                               "local_whisper"},
            "backend_override": {}, "managed": False, "post_setup_next": None, "post_setup_line": None,
            "grant_next": None}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per agent: plugin toolsets, enabled set, config (flat dotted keys), masked env, Nous state."""
    base = None if empty else SEEDS.get(profile.name)
    if base is None:   # empty mode or a profile created later: a fresh install with Hermes' defaults
        base = {"plugins": [], "off": set(), "config": {"terminal.backend": "local"}, "env": {}, "locked": set(),
                "nous": {"logged_in": False, "entitled": set()}, "signins": set(), "vision": False,
                "terminal_plugins": [], "pinned": False}
    keys = [k for k, *_ in BUILTIN] + list(base["plugins"])
    enabled = {k for k in keys if k not in DEFAULT_OFF and k not in CONFIG_ONLY and k not in base["off"]}
    if profile.name == "default" and not empty:
        enabled.add("kanban")                       # the power user switched the opt-in board tools on
    return {"plugins": list(base["plugins"]), "extra": [], "enabled": enabled, "pinned": bool(base["pinned"]),
            "config": dict(base["config"]),
            "env": {k: ctx.mask("x" * n) for k, n in base["env"].items()},
            "locked": set(base["locked"]),
            "nous": {"logged_in": base["nous"]["logged_in"], "entitled": set(base["nous"]["entitled"])},
            "signins": set(base["signins"]), "vision": bool(base["vision"]),
            "terminal_plugins": list(base["terminal_plugins"])}


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(profile)


def _gui_label(label: str) -> str:
    """gui_toolset_label (HA/hermes_cli/tools_config.py:70-79): drop a leading non-alphanumeric token."""
    text = (label or "").strip()
    parts = text.split(None, 1)
    if len(parts) == 2 and not any(ch.isascii() and ch.isalnum() for ch in parts[0]):
        return parts[1].strip()
    return text


def _plugin_entries(st: dict) -> list:
    rows = [(k, *PLUGINS[k]) for k in st["plugins"] if k in PLUGINS]
    return rows + [tuple(r) for r in st["extra"]]


def _listed(st: dict) -> list:
    """``_get_effective_configurable_toolsets``: built-ins minus UNLISTED, then plugin toolsets."""
    return [r for r in BUILTIN if r[0] not in UNLISTED] + _plugin_entries(st)


def _all_toolsets(st: dict) -> list:
    """Every registered toolset (``get_all_toolsets``), unlisted ones and platform bundles included."""
    rows = list(BUILTIN) + _plugin_entries(st)
    every_tool = sorted({t for _, _, _, tools in BUILTIN for t in tools})
    rows += [("hermes-cli", "CLI bundle", "every tool the CLI offers", every_tool),
             ("hermes-telegram", "Telegram bundle", "the tools Telegram chats get",
              ["clarify", "memory", "send_message", "session_search", "web_extract", "web_search"])]
    return rows


def _known(st: dict, name: str) -> bool:
    return any(r[0] == name for r in _listed(st))


def _env_set(ctx: Ctx, prof, key: str) -> bool:
    """A key counts as set when this module stored it or M-market's PUT /api/env did (key names only)."""
    if key in _st(ctx, prof)["env"]:
        return True
    return key in (ctx.call_optional("market.env_keys", prof, default=[]) or [])


def _cfg(st: dict, key: str, default=None):
    return st["config"].get(key, default)


def _enabled(st: dict, name: str) -> bool:
    if name in CONFIG_ONLY:          # stt: its own section's ``enabled`` flag (tools.py:265-271)
        value = st["config"].get(f"{name}.enabled", True)
        return value is True or str(value).lower() in ("1", "true", "yes", "on")
    return name in st["enabled"]


def _installed(ctx: Ctx, key: str) -> bool:
    g = _g(ctx)
    if key == "cua_driver":
        return g["cu"] in ("needs-grant", "ready", "error")
    return key in g["installed"]


def _entitled(st: dict, feature) -> bool:
    nous = st["nous"]
    return bool(nous["logged_in"] and (feature is None or feature in nous["entitled"]))


def _is_active(st: dict, prov: dict) -> bool:
    writes = prov.get("writes") or {}
    return bool(writes) and all(st["config"].get(k) == v for k, v in writes.items())


def _status(ctx: Ctx, prof, prov: dict, is_active: bool) -> str:
    """provider_readiness_status (HA/hermes_cli/tools_config_providers.py:178-228), simplified."""
    st = _st(ctx, prof)
    if prov["env_vars"]:
        return "ready" if all(_env_set(ctx, prof, e["key"]) for e in prov["env_vars"]) else "needs_keys"
    feature = prov.get("managed_nous_feature")
    if prov.get("requires_nous_auth") or feature:
        if not _entitled(st, feature):
            return "needs_auth"
    ps = prov.get("post_setup")
    if ps:
        if ps in AUTH_POST_SETUP:
            return "ready" if ps in st["signins"] else "needs_auth"
        return "ready" if _installed(ctx, ps) else "needs_setup"
    return "ready"


def _configured(ctx: Ctx, prof, name: str) -> bool:
    """_toolset_has_keys (HA/hermes_cli/tools_config.py:474-511), simplified."""
    st = _st(ctx, prof)
    if name == "vision":
        return st["vision"]
    if name in ("web", "image_gen", "video_gen", "tts", "stt", "browser") and _entitled(st, name):
        return True
    cat = CATEGORIES.get(name)
    if cat:
        for prov in cat:
            if prov["env_vars"]:
                if all(_env_set(ctx, prof, e["key"]) for e in prov["env_vars"]):
                    return True
            elif prov.get("requires_nous_auth") or prov.get("managed_nous_feature") \
                    or prov.get("post_setup") in AUTH_POST_SETUP:
                if _status(ctx, prof, prov, False) == "ready":
                    return True
            else:
                return True
        return False
    return all(_env_set(ctx, prof, k) for k in ENV_REQUIREMENTS.get(name, []))


def _rows(ctx: Ctx, prof) -> list:
    st = _st(ctx, prof)
    out = []
    for name, label, desc, tools in _listed(st):
        on = _enabled(st, name)
        out.append({"name": name, "label": _gui_label(label), "description": desc, "platform": PLATFORM,
                    "platform_label": _gui_label(PLATFORM_LABEL), "enabled": on, "available": on,
                    "configured": _configured(ctx, prof, name), "tools": sorted(set(tools))})
    return out


def _require_known(st: dict, name: str):
    """_require_known_toolset (tools.py:211-217): 400 for keys outside the profile's configurable set."""
    if not _known(st, name):
        raise _HTTP(400, f"Unknown toolset: {name}")


class _HTTP(Exception):
    def __init__(self, status: int, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _managed_409(ctx: Ctx, action: str):
    """config_write_allowed_or_409 (HA/hermes_cli/web_routers/_common.py:110-121): whitespace collapsed."""
    if _g(ctx)["managed"]:
        raise _HTTP(409, " ".join(_managed_message(action).split()))


def _managed_message(action: str) -> str:
    return (f"Cannot {action}: this Hermes installation is managed by {MANAGED_SYSTEM}.\n"   # config.py:385-390
            "Use your package manager to upgrade or reinstall Hermes.")


def _env_refusal(ctx: Ctx, st: dict, key: str):
    """env_write_refusal (HA/hermes_cli/config.py:2330-2340), used raw (newline kept) by env_write_allowed_or_409."""
    if _g(ctx)["managed"]:
        return _managed_message(f"set {key}")
    if key in st["locked"]:
        return f"Cannot set {key}: it is managed by your administrator (the managed scope) and cannot be changed."
    return None


def _body_str(ctx: Ctx, body: dict, field: str, *, required: bool = True):
    value = body.get(field)
    if value is None:
        if required:
            raise ctx.http_422(("body", field), "Field required", type="missing")
        return None
    if not isinstance(value, str):
        raise ctx.http_422(("body", field), "Input should be a valid string", type="string_type")
    return value


def _body_bool(ctx: Ctx, body: dict, field: str) -> bool:
    """Pydantic v2 lax bool parsing."""
    if field not in body or body[field] is None:
        raise ctx.http_422(("body", field), "Field required", type="missing")
    value = body[field]
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str) and value.strip().lower() in ("1", "true", "on", "yes", "t", "y", "0", "false", "off",
                                                            "no", "f", "n"):
        return value.strip().lower() in ("1", "true", "on", "yes", "t", "y")
    raise ctx.http_422(("body", field), "Input should be a valid boolean, unable to interpret input",
                       type="bool_parsing")


def _body(ctx: Ctx, req: Req) -> dict:
    body = req.require_json(dict)
    _body_str(ctx, body, "profile", required=False)
    return body


def _child_profile(ctx: Ctx, req: Req):
    """Which home a spawned ``hermes`` child acts on: ``-p <name>`` when the query or body names one, else no
    ``-p`` → the launch profile (HA/hermes_cli/web_server_profiles.py:368-380)."""
    body = req.json() if req.body else None
    named = (body.get("profile") if isinstance(body, dict) else None) or req.query("profile")
    if isinstance(named, str) and named.strip() and named.strip().lower() != "current":
        return req.profile, True
    if req.profile.name != ctx.host.name:
        ctx.log("NOTE", "spawned child has no -p: it acts on the launch profile, not the ticket's",
                ticket_profile=req.profile.name, launch=ctx.host.name)
    return ctx.host, False


# ── long work: post-setup and the Computer Use grant ──────────────────────────────────────────

def _valid_post_setup_keys() -> set:
    return {p["post_setup"] for cat in CATEGORIES.values() for p in cat if p.get("post_setup")}


def _spawn_post_setup(ctx: Ctx, child, key: str, *, from_toggle: bool):
    """``hermes [-p X] tools post-setup <key>`` as the action ``tools-post-setup``. Returns the spawn answer, or
    raises _HTTP(500) on a spawn failure (spawn_profile_action, _common.py:162-169)."""
    g = _g(ctx)
    plan, g["post_setup_next"] = g["post_setup_next"], None
    line, g["post_setup_line"] = g["post_setup_line"], None
    if plan == "spawn-fail":
        ctx.log("NOTE", "tools-post-setup spawn failed (scenario)", key=key, toggle=from_toggle)
        raise _HTTP(500, "Failed to run post-setup: [Errno 2] No such file or directory: 'hermes'")
    label = POST_SETUP_LABELS.get(key, key)
    if key in AUTH_POST_SETUP:
        lines = [f"Opening {label}…", "Waiting for you to finish signing in in the browser", "Signed in."]
    else:
        lines = [f"Setting up {label} ({key})…", "Checking what is already installed", f"Downloading {key} (1 of 3)",
                 f"Downloading {key} (2 of 3)", f"Downloading {key} (3 of 3)", "Installing", f"Done: {key} is ready."]
    exit_code = 0
    if plan == "fail":
        lines = lines[:4] + [line or f"error: the download of {key} failed (mock scenario: tools post-setup fail)"]
        exit_code = 1
    done = {"applied": False}

    def on_change(job):
        if job.running or done["applied"]:
            return
        done["applied"] = True
        if job.exit_code != 0:
            return
        if key in AUTH_POST_SETUP:
            _st(ctx, child)["signins"].add(key)
        elif key == "cua_driver":
            if g["cu"] == "missing":
                g["cu"] = "needs-grant"
        else:
            g["installed"].add(key)

    step = 0.6 * (4 if plan == "slow" else 1)
    return ctx.actions.spawn("tools-post-setup", child, lines, exit_code=exit_code, step_s=step, on_change=on_change)


def _cu_status(ctx: Ctx) -> dict:
    """computer_use_status (HA/tools/computer_use/permissions.py:88-119); key order is the payload contract."""
    state = _g(ctx)["cu"]
    plat = "freebsd14" if state == "unsupported" else "darwin"
    out = {"platform": plat, "platform_supported": state != "unsupported", "installed": False, "version": None,
           "ready": None, "can_grant": plat == "darwin", "checks": [], "source": None, "error": None,
           "accessibility": None, "screen_recording": None, "screen_recording_capturable": None}
    if state in ("unsupported", "missing"):
        return out
    granted = state == "ready"
    out.update(installed=True, version="cua-driver 0.21.0 (mock)")
    out["checks"] = [
        {"label": "Helper binary", "status": "ok", "message": "Found the helper in the tools folder"},
        {"label": "Accessibility", "status": "ok" if granted else "fail",
         "message": "Allowed" if granted else "Not allowed yet for the helper app"},
        {"label": "Screen Recording", "status": "ok" if granted else "fail",
         "message": "Allowed" if granted else "Not allowed yet for the helper app"},
    ]
    if state == "error":
        out["error"] = "cua-driver permissions status timed out"
        return out
    out.update(accessibility=granted, screen_recording=granted, screen_recording_capturable=granted,
               source={"via": "daemon"}, ready=granted)
    return out


# ── terminal backends ─────────────────────────────────────────────────────────────────────────

def _terminal_rows(st: dict) -> list:
    rows = [dict(zip(("name", "label", "description"), r)) for r in TERMINAL_ROWS]
    for name in st["terminal_plugins"]:
        label, desc = PLUGIN_TERMINAL[name]
        rows.append({"name": name, "label": label, "description": desc})
    return rows


def _probe(ctx: Ctx, prof, name: str) -> tuple:
    """_probe_terminal_backend (tools.py:60-158); never raises."""
    forced = _g(ctx)["backend_override"].get(name)
    if forced is not None:
        return tuple(forced)
    st = _st(ctx, prof)
    if name == "local":
        return ("ready", "")
    if name == "docker":       # no Docker/Podman CLI on this machine (tools.py:81-85)
        return ("needs_setup", "Docker CLI not found — install Docker Desktop, docker-ce, or Podman.")
    if name == "ssh":
        host, user = _cfg(st, "terminal.ssh_host"), _cfg(st, "terminal.ssh_user")
        missing = [k for k, v in (("terminal.ssh_host", host), ("terminal.ssh_user", user)) if not v]
        if missing:
            return ("needs_setup", f"Set {' and '.join(missing)} in config.yaml (or the matching TERMINAL_SSH_* "
                                   "env vars).")
        return ("ready", f"{user}@{host}")
    if name == "modal":
        if _env_set(ctx, prof, "MODAL_TOKEN_ID") and _env_set(ctx, prof, "MODAL_TOKEN_SECRET"):
            return ("ready", "")
        return ("needs_setup", "Modal credentials not found — set MODAL_TOKEN_ID and MODAL_TOKEN_SECRET (or run "
                               "`modal setup`).")
    if name == "daytona":
        return ("ready", "") if _env_set(ctx, prof, "DAYTONA_API_KEY") else (
            "needs_setup", "Set DAYTONA_API_KEY to use the Daytona backend.")
    if name in PLUGIN_TERMINAL:
        return ("unavailable", "Probe failed: the lab server did not answer")
    return ("unavailable", f"Unknown backend: {name}")


# ── /config, /models helpers ──────────────────────────────────────────────────────────────────

def _env_rows(ctx: Ctx, prof, entries) -> list:
    return [{"key": e["key"], "prompt": e.get("prompt", e["key"]), "url": e.get("url"), "default": e.get("default"),
             "is_set": _env_set(ctx, prof, e["key"])} for e in entries]


def _web_caps(prov: dict) -> list:
    return list(prov.get("web_caps") or ["search", "extract"])


def _web_active(ctx: Ctx, prof, capability: str) -> tuple:
    """The backend a web_search / web_extract call would hit now, and whether it rides the Nous gateway."""
    st = _st(ctx, prof)
    value = _cfg(st, f"web.{capability}_backend") or _cfg(st, "web.backend")
    cat = CATEGORIES["web"]
    if value == "nous":
        managed = next(p for p in cat if p.get("managed_nous_feature"))
        return managed["web_backend"], True
    if value:
        return value, False
    for prov in cat:            # auto-detect: the first ready, self-paid row that can do it
        if not prov.get("managed_nous_feature") and capability in _web_caps(prov) \
                and _status(ctx, prof, prov, False) == "ready":
            return prov["web_backend"], False
    return None, False


def _config_payload(ctx: Ctx, prof, name: str) -> dict:
    st = _st(ctx, prof)
    cat = CATEGORIES.get(name)
    providers, active = [], None
    for prov in cat or []:
        is_active = _is_active(st, prov)
        if is_active and active is None:
            active = prov["name"]
        status = _status(ctx, prof, prov, is_active)
        row = {"name": prov["name"], "badge": prov.get("badge", ""), "tag": prov.get("tag", ""),
               "env_vars": _env_rows(ctx, prof, prov["env_vars"]), "post_setup": prov.get("post_setup"),
               "requires_nous_auth": bool(prov.get("requires_nous_auth")),
               "managed_nous_feature": prov.get("managed_nous_feature"), "is_active": is_active, "status": status}
        if prov.get("alt_env_vars"):
            row["alt_env_vars"] = _env_rows(ctx, prof, prov["alt_env_vars"])
        if row["managed_nous_feature"] and status == "needs_auth":
            row["auth_detail"] = "not_entitled" if st["nous"]["logged_in"] else "signed_out"
        if name == "web" and prov.get("web_backend"):
            row["web_backend"] = prov["web_backend"]
            row["capabilities"] = _web_caps(prov)
        marker = {"tts": "tts_provider", "stt": "stt_provider"}.get(name)
        if marker and prov.get(marker):
            row[marker] = prov[marker]
        providers.append(row)
    payload = {"name": name, "has_category": cat is not None, "providers": providers, "active_provider": active}
    if name == "stt":
        configured = _cfg(st, "stt.provider")
        payload["stt_auto_provider"] = configured or ("local" if _installed(ctx, "local_whisper") else "swiftscribe")
    if cat is not None:
        payload["selection_keys"] = sorted({k for p in cat for k in (p.get("writes") or {})})
    if name == "web":
        search, search_nous = _web_active(ctx, prof, "search")
        extract, extract_nous = _web_active(ctx, prof, "extract")
        payload.update(active_search_backend=search, active_extract_backend=extract, search_via_nous=search_nous,
                       extract_via_nous=extract_nous)
    return payload


def _model_plugin(name: str, prov: dict):
    """_resolve_toolset_model_plugin (tools.py:166-176)."""
    if name == "image_gen":
        return prov.get("image_gen_plugin_name") or prov.get("imagegen_backend")
    if name == "video_gen":
        return prov.get("video_gen_plugin_name")
    return None


def _find_row(st: dict, name: str, provider):
    """_find_toolset_provider_row (tools.py:200-208): by name, or the active row when omitted."""
    cat = CATEGORIES.get(name) or []
    if provider:
        return next((p for p in cat if p["name"] == provider), None)
    return next((p for p in cat if _is_active(st, p)), None)


def _no_models(name: str) -> dict:
    return {"name": name, "has_models": False, "models": [], "current": None, "default": None}


def _apply_writes(st: dict, writes: dict) -> dict:
    """Write a pick; returns config_changes (HA/hermes_cli/tools_config_providers.py:855-868)."""
    before = dict(st["config"])
    for key, value in writes.items():
        if value is None:
            st["config"].pop(key, None)
        else:
            st["config"][key] = value
    after = st["config"]
    return {k: after.get(k) for k in sorted(before.keys() | after.keys()) if before.get(k) != after.get(k)}


# ── exports, admin ────────────────────────────────────────────────────────────────────────────

def enabled_toolsets(ctx: Ctx, profile) -> list:
    """Export ``tools.enabled_toolsets``: names of the enabled rows."""
    prof = ctx.profile(profile)
    return sorted(r["name"] for r in _rows(ctx, prof) if r["enabled"]) if prof is not None else []


def set_enabled_toolsets(ctx: Ctx, profile, names=None) -> dict:
    """Export ``tools.set_enabled_toolsets``: ``_save_toolset_pin`` (HA/tui_gateway/methods_profiles.py:613-623 →
    ``_save_platform_tools``, HA/hermes_cli/tools_config.py:389-406): a non-empty selection pins the cli toolsets to
    exactly it; an empty one drops the pin so the platform default (every listed toolset not off by default)
    applies again. Config-only toolsets (stt) keep their own switch."""
    prof = ctx.profile(profile)
    st = _st(ctx, prof)
    wanted = {str(n).strip() for n in (names or ()) if str(n).strip()}
    if wanted:
        st["enabled"], st["pinned"] = wanted - CONFIG_ONLY, True
    else:
        st["enabled"] = {r[0] for r in _listed(st) if r[0] not in DEFAULT_OFF and r[0] not in CONFIG_ONLY}
        st["pinned"] = False
    ctx.log("NOTE", "toolset pin replaced" if wanted else "toolset pin cleared", profile=prof.name,
            count=len(st["enabled"]))
    return {"ok": True, "enabled_toolsets": sorted(st["enabled"]), "pinned": st["pinned"]}


def describe_toolsets(ctx: Ctx, profile) -> dict:
    """Export ``tools.describe_toolsets``: ``_describe_toolsets`` (HA/tui_gateway/methods_profiles.py:470-489)."""
    prof = ctx.profile(profile)
    if prof is None:
        return {"toolsets": [], "pinned": False}
    st = _st(ctx, prof)
    out = []
    for name, label, desc, tools in _listed(st):
        on = name in st["enabled"]
        if name in DEFAULT_OFF and not on:
            continue
        out.append({"name": name, "label": label, "description": desc or "", "tool_count": len(set(tools)),
                    "enabled": on})
    return {"toolsets": out, "pinned": st["pinned"]}


def _profiles_arg(ctx: Ctx, kw: dict) -> list:
    name = kw.get("profile")
    if name in (None, "", "all"):
        return [p for _, p in sorted(ctx.profiles().items())] if name == "all" else [ctx.host]
    prof = ctx.profile(name)
    if prof is None:
        raise ValueError(f"unknown profile {name!r}")
    return [prof]


ADMIN_USAGE = ("tools computer-use unsupported|missing|needs-grant|ready|error | post-setup fail|spawn-fail|slow|ok "
               "[line=] | backend <id> unavailable|needs_setup|ready|auto [detail=] | managed-config on|off | "
               "nous signed-out|not-entitled|entitled [feature=a,b] [profile=] | key-lock <KEY> on|off [profile=] | "
               "installed <key> on|off | grant deny|ok | vision on|off [profile=] | many <n> [profile=] | "
               "exports [profile=]")


def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = _g(ctx)
    verb = args[0] if args else ""
    if verb == "computer-use" and len(args) == 2 and args[1] in CU_STATES:
        g["cu"] = args[1]
        return {"computer_use": g["cu"]}
    if verb == "post-setup" and len(args) == 2 and args[1] in ("fail", "spawn-fail", "slow", "ok"):
        g["post_setup_next"] = None if args[1] == "ok" else args[1]
        g["post_setup_line"] = kw.get("line") if args[1] == "fail" else None
        return {"post_setup_next": g["post_setup_next"]}
    if verb == "backend" and len(args) == 3 and args[2] in ("unavailable", "needs_setup", "ready", "auto"):
        if args[2] == "auto":
            g["backend_override"].pop(args[1], None)
        else:
            default_detail = {"unavailable": f"{args[1]} probe failed: the mock was told so",
                              "needs_setup": f"{args[1]} needs setup (mock scenario)", "ready": ""}[args[2]]
            g["backend_override"][args[1]] = (args[2], kw.get("detail", default_detail))
        return {"backend_override": {k: list(v) for k, v in g["backend_override"].items()}}
    if verb == "managed-config" and len(args) == 2 and args[1] in ("on", "off"):
        g["managed"] = args[1] == "on"
        return {"managed": g["managed"]}
    if verb == "nous" and len(args) == 2 and args[1] in ("signed-out", "not-entitled", "entitled"):
        out = {}
        for prof in _profiles_arg(ctx, kw):
            nous = _st(ctx, prof)["nous"]
            nous["logged_in"] = args[1] != "signed-out"
            if args[1] == "entitled":
                nous["entitled"] = set((kw.get("feature") or "web,browser,image_gen,video_gen,tts,stt").split(","))
            elif args[1] == "not-entitled":
                nous["entitled"] = set()
            out[prof.name] = {"logged_in": nous["logged_in"], "entitled": sorted(nous["entitled"])}
        return {"nous": out}
    if verb == "key-lock" and len(args) == 3 and args[2] in ("on", "off"):
        out = {}
        for prof in _profiles_arg(ctx, kw):
            locked = _st(ctx, prof)["locked"]
            (locked.add if args[2] == "on" else locked.discard)(args[1])
            out[prof.name] = sorted(locked)
        return {"locked": out}
    if verb == "installed" and len(args) == 3 and args[2] in ("on", "off"):
        if args[1] not in _valid_post_setup_keys() or args[1] in AUTH_POST_SETUP:
            raise ValueError(f"not an install post-setup key: {args[1]!r}")
        if args[1] == "cua_driver":
            g["cu"] = "needs-grant" if args[2] == "on" else "missing"
        else:
            (g["installed"].add if args[2] == "on" else g["installed"].discard)(args[1])
        return {"installed": sorted(k for k in _valid_post_setup_keys() - AUTH_POST_SETUP if _installed(ctx, k))}
    if verb == "grant" and len(args) == 2 and args[1] in ("deny", "ok"):
        g["grant_next"] = "deny" if args[1] == "deny" else None
        return {"grant_next": g["grant_next"]}
    if verb == "vision" and len(args) == 2 and args[1] in ("on", "off"):
        out = {}
        for prof in _profiles_arg(ctx, kw):
            _st(ctx, prof)["vision"] = args[1] == "on"
            out[prof.name] = args[1] == "on"
        return {"vision": out}
    if verb == "many" and len(args) == 2:
        n = max(0, min(3000, int(args[1])))
        out = {}
        for prof in _profiles_arg(ctx, kw):
            st = _st(ctx, prof)
            start = len(st["extra"])
            for i in range(start, start + n):
                key = f"extra_tools_{i:04d}"
                st["extra"].append((key, f"🔌 Extra tools {i + 1}", "a generated plugin toolset for scroll checks",
                                    [f"{key}_run"]))
                if i % 3:
                    st["enabled"].add(key)
            out[prof.name] = len(_listed(st))
        return {"rows": out}
    if verb == "exports" and len(args) == 1:
        prof = _profiles_arg(ctx, kw)[0]
        return {"profile": prof.name, "enabled_toolsets": enabled_toolsets(ctx, prof),
                "describe_toolsets": describe_toolsets(ctx, prof)}
    raise ValueError(ADMIN_USAGE)


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def _guard(ctx: Ctx, fn):
    try:
        return fn()
    except _HTTP as exc:
        raise ctx.http_error(exc.status, exc.detail) from None


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("enabled_toolsets", enabled_toolsets)
    reg.export("describe_toolsets", describe_toolsets)
    reg.export("set_enabled_toolsets", set_enabled_toolsets)

    @reg.rest("GET", "/api/tools/toolsets")
    def get_toolsets(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:237-284 (rows: tools_config.py:92-108; platform 85-89)."""
        return _rows(ctx, req.profile)

    @reg.rest("PUT", "/api/tools/toolsets/{name}")
    def toggle_toolset(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:287-349: config_write_allowed_or_409, then _require_known_toolset,
        then ``_save_platform_tools`` (``stt`` writes ``stt.enabled``); install-on-enable (322-345) spawns
        ``tools-post-setup`` for the first visible provider whose post-setup is not installed; a spawn failure
        never fails the toggle."""
        body = _body(ctx, req)
        enabled = _body_bool(ctx, body, "enabled")
        name = req.params["name"]
        prof = req.profile
        st = _st(ctx, prof)

        def run():
            _managed_409(ctx, f"save toolset {name}")
            _require_known(st, name)
            if name in CONFIG_ONLY:
                st["config"][f"{name}.enabled"] = enabled
            else:
                (st["enabled"].add if enabled else st["enabled"].discard)(name)
                st["pinned"] = True
            started = None
            if enabled and name not in CONFIG_ONLY and name in CATEGORIES:
                pending = next((p["post_setup"] for p in CATEGORIES[name] if p.get("post_setup")
                                and p["post_setup"] not in AUTH_POST_SETUP and not _installed(ctx, p["post_setup"])),
                               None)
                if pending:
                    child, _ = _child_profile(ctx, req)
                    try:
                        _spawn_post_setup(ctx, child, pending, from_toggle=True)
                        started = pending
                    except _HTTP:
                        ctx.log("NOTE", "install-on-enable post-setup spawn failed", toolset=name)
            ctx.log("NOTE", "toolset switched", toolset=name, enabled=enabled, profile=prof.name,
                    post_setup=started)
            return {"ok": True, "name": name, "platform": PLATFORM, "enabled": enabled, "post_setup_started": started}
        return _guard(ctx, run)

    @reg.rest("GET", "/api/tools/toolsets/{name}/config")
    def toolset_config(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:352-460 (status: tools_config_providers.py:178-228; selection keys
        871-880). Real Hermes asks the Nous portal fresh here when a login exists (outbound); the mock never does."""
        name = req.params["name"]

        def run():
            _require_known(_st(ctx, req.profile), name)
            return _config_payload(ctx, req.profile, name)
        return _guard(ctx, run)

    @reg.rest("GET", "/api/tools/toolsets/{name}/models")
    def toolset_models(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:463-507: only image_gen / video_gen have catalogs; ``provider``
        names a row (default: the active one); ``current`` only for the active row, falling back to the default
        when the stored model is not in the catalog."""
        name = req.params["name"]
        section = MODEL_SECTIONS.get(name)
        if section is None:
            return _no_models(name)
        st = _st(ctx, req.profile)
        row = _find_row(st, name, req.query("provider"))
        plugin = _model_plugin(name, row) if row else None
        if not plugin or plugin not in CATALOGS:
            return _no_models(name)
        catalog, default_model = CATALOGS[plugin]
        current = None
        if _is_active(st, row):
            raw = _cfg(st, f"{section}.model")
            current = raw.strip() if isinstance(raw, str) and raw.strip() else None
            if current not in catalog:
                current = default_model if default_model in catalog else None
        models = [{"id": mid, "display": meta.get("display", mid), "speed": meta.get("speed", ""),
                   "strengths": meta.get("strengths", ""), "price": meta.get("price", "")}
                  for mid, meta in catalog.items()]
        return {"name": name, "has_models": bool(models), "provider": row["name"], "plugin": plugin, "models": models,
                "current": current, "default": default_model}

    @reg.rest("PUT", "/api/tools/toolsets/{name}/model")
    def toolset_model(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:510-540: 400 no catalog / model required, 409 managed, 400 no
        model-capable backend / unknown model; writes ``<section>.model``."""
        body = _body(ctx, req)
        model = _body_str(ctx, body, "model")
        provider = _body_str(ctx, body, "provider", required=False)
        name = req.params["name"]
        st = _st(ctx, req.profile)

        def run():
            section = MODEL_SECTIONS.get(name)
            if section is None:
                raise _HTTP(400, f"Toolset has no model catalog: {name}")
            model_id = (model or "").strip()
            if not model_id:
                raise _HTTP(400, "model is required")
            _managed_409(ctx, f"save the {name} model selection")
            row = _find_row(st, name, provider)
            plugin = _model_plugin(name, row) if row else None
            if not plugin:
                raise _HTTP(400, f"No model-capable backend is active for {name}")
            catalog, _default = CATALOGS.get(plugin, ({}, None))
            if model_id not in catalog:
                raise _HTTP(400, f"Unknown model {model_id!r} for backend {plugin!r}")
            st["config"][f"{section}.model"] = model_id
            return {"ok": True, "name": name, "model": model_id, "plugin": plugin}
        return _guard(ctx, run)

    @reg.rest("PUT", "/api/tools/toolsets/{name}/provider")
    def toolset_provider(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:543-641: capability checks first (web only; search|extract), then
        409 managed, 400 unknown toolset; per-capability picks write ``web.<capability>_backend`` (``nous`` for the
        managed row), otherwise apply_provider_selection (tools_config_providers.py:819-835: KeyError text as
        detail); ``written`` = config_changes; managed rows without entitlement add needs_nous_auth + feature."""
        body = _body(ctx, req)
        provider = _body_str(ctx, body, "provider")
        capability = _body_str(ctx, body, "capability", required=False)
        name = req.params["name"]
        prof = req.profile
        st = _st(ctx, prof)

        def run():
            if capability is not None:
                if name != "web":
                    raise _HTTP(400, "capability selection is only supported for the web toolset")
                if capability not in ("search", "extract"):
                    raise _HTTP(400, f"Unknown capability: {capability!r} (expected 'search' or 'extract')")
            _managed_409(ctx, f"save the {name} provider selection")
            _require_known(st, name)
            cat = CATEGORIES.get(name)
            row = next((p for p in cat or [] if p["name"] == provider), None)
            if capability is not None:
                if row is None:
                    raise _HTTP(400, f"Unknown provider {provider!r} for toolset {name!r}")
                backend = row.get("web_backend")
                if not backend:
                    raise _HTTP(400, f"Provider {provider!r} has no web backend key")
                if capability not in _web_caps(row):
                    raise _HTTP(400, f"{provider} does not support {capability}")
                pin = "nous" if row.get("managed_nous_feature") else backend
                written = _apply_writes(st, {f"web.{capability}_backend": pin})
            else:
                if cat is None:   # str(KeyError(...)).strip('"') keeps repr's single quotes here
                    raise _HTTP(400, repr(f"Toolset has no configurable category: {name}").strip('"'))
                if row is None:
                    raise _HTTP(400, repr(f"Unknown provider {provider!r} for toolset {name!r}").strip('"'))
                written = _apply_writes(st, row.get("writes") or {})
            response = {"ok": True, "name": name, "provider": provider, "written": written}
            if capability is not None:
                response["capability"] = capability
            feature = row.get("managed_nous_feature")
            if feature and not _entitled(st, feature):
                response["needs_nous_auth"] = True
                response["feature"] = feature
            ctx.log("NOTE", "toolset provider picked", toolset=name, provider=provider, capability=capability,
                    profile=prof.name)
            return response
        return _guard(ctx, run)

    @reg.rest("PUT", "/api/tools/toolsets/{name}/env")
    def toolset_env(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:644-687: keys must be declared by the category's providers
        (``env_vars`` only, not ``alt_env_vars``); blank values are skipped; every locked key refuses (409,
        env_write_allowed_or_409, _common.py:124-134) before any write. Values are stored masked and logged as a
        length."""
        body = _body(ctx, req)
        env = body.get("env")
        if env is None:
            raise ctx.http_422(("body", "env"), "Field required", type="missing")
        if not isinstance(env, dict):
            raise ctx.http_422(("body", "env"), "Input should be a valid dictionary", type="dict_type")
        for key, value in env.items():
            if not isinstance(value, str):
                raise ctx.http_422(("body", "env", key), "Input should be a valid string", type="string_type")
        name = req.params["name"]
        prof = req.profile
        st = _st(ctx, prof)

        def run():
            _require_known(st, name)
            allowed = {e["key"] for p in CATEGORIES.get(name) or [] for e in p["env_vars"]}
            unknown = [k for k in env if k not in allowed]
            if unknown:
                raise _HTTP(400, f"Unknown env var(s) for toolset {name}: {', '.join(sorted(unknown))}")
            submitted = {k: v.strip() for k, v in env.items() if v and v.strip()}
            for key in submitted:
                refusal = _env_refusal(ctx, st, key)
                if refusal:
                    raise _HTTP(409, refusal)
            for key, value in submitted.items():
                if "\n" in value or "\r" in value or "\x00" in value:
                    raise _HTTP(400, f"Refusing to write {key}: the value contains a line break or NUL byte.")
            saved, skipped = [], []
            for key in env:
                if key in submitted:
                    st["env"][key] = ctx.mask(submitted[key])
                    ctx.log("NOTE", "toolset env key saved", toolset=name, key=key, length=len(submitted[key]),
                            profile=prof.name)
                    saved.append(key)
                else:
                    skipped.append(key)
            return {"ok": True, "name": name, "saved": saved, "skipped": skipped,
                    "is_set": {k: _env_set(ctx, prof, k) for k in sorted(allowed)}}
        return _guard(ctx, run)

    @reg.rest("POST", "/api/tools/toolsets/{name}/post-setup")
    def toolset_post_setup(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:690-711: _require_known_toolset, then the key must be one any visible
        provider declares (valid_post_setup_keys, tools_config_post_setup.py:303-313); spawns
        ``hermes [-p X] tools post-setup <key>`` as ``tools-post-setup`` (500 on a spawn failure)."""
        body = _body(ctx, req)
        key = _body_str(ctx, body, "key")
        name = req.params["name"]

        def run():
            _require_known(_st(ctx, req.profile), name)
            if key not in _valid_post_setup_keys():
                raise _HTTP(400, f"Unknown post-setup key: {key}")
            child, _ = _child_profile(ctx, req)
            result = _spawn_post_setup(ctx, child, key, from_toggle=False)
            result["key"] = key
            return result
        return _guard(ctx, run)

    @reg.rest("GET", "/api/tools/terminal/backends")
    def terminal_backends(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:714-738 (probes 60-158): a probe failure is a status, never an error;
        an unknown configured backend reads as ``local``."""
        prof = req.profile
        st = _st(ctx, prof)
        rows = _terminal_rows(st)
        active = str(_cfg(st, "terminal.backend") or "local").strip().lower()
        if active not in {r["name"] for r in rows}:
            active = "local"
        backends = []
        for row in rows:
            status, detail = _probe(ctx, prof, row["name"])
            backends.append({"name": row["name"], "label": row["label"], "description": row["description"],
                             "active": row["name"] == active, "status": status, "detail": detail})
        return {"active": active, "backends": backends}

    @reg.rest("PUT", "/api/tools/terminal/backend")
    def terminal_backend(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:741-763: 409 managed, then 400 for a name outside the rows (plugin
        backends are per profile); a backend that needs setup is allowed."""
        body = _body(ctx, req)
        raw = _body_str(ctx, body, "backend")
        backend = (raw or "").strip().lower()
        prof = req.profile
        st = _st(ctx, prof)

        def run():
            _managed_409(ctx, f"save the terminal backend {backend}")
            valid = {r["name"] for r in _terminal_rows(st)}
            if backend not in valid:
                raise _HTTP(400, f"Unknown terminal backend: {raw!r}. Use one of: {', '.join(sorted(valid))}")
            st["config"]["terminal.backend"] = backend
            ctx.log("NOTE", "terminal backend picked", backend=backend, profile=prof.name)
            return {"ok": True, "backend": backend}
        return _guard(ctx, run)

    @reg.rest("GET", "/api/tools/computer-use/status")
    def computer_use_status(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:766-772 → HA/tools/computer_use/permissions.py:88-119 (real Hermes
        runs the cua-driver binary three times here; the mock answers from its scenario state)."""
        return _cu_status(ctx)

    @reg.rest("POST", "/api/tools/computer-use/permissions/grant")
    def computer_use_grant(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/tools.py:775-785: 400 off macOS, else spawns ``hermes [-p X] computer-use
        permissions grant`` as ``computer-use-grant`` (permissions.py:121-140: exit 2 without the binary). A
        finished grant flips the status to ready."""
        g = _g(ctx)
        if g["cu"] == "unsupported":
            raise ctx.http_error(400, "Computer Use permission grants are a macOS concept.")
        child, _ = _child_profile(ctx, req)
        plan, g["grant_next"] = g["grant_next"], None
        if g["cu"] == "missing":
            lines, code = ["The Computer Use helper is not installed. Turn on Computer use to install it."], 2
        elif plan == "deny":
            lines, code = ["Asking macOS for Accessibility and Screen Recording for the helper app…",
                           "Approve the request in System Settings, then come back here.",
                           "Permissions were not granted."], 1
        else:
            lines, code = ["Asking macOS for Accessibility and Screen Recording for the helper app…",
                           "Approve the request in System Settings, then come back here.",
                           "Permissions granted."], 0
        done = {"applied": False}

        def on_change(job):
            if job.running or done["applied"]:
                return
            done["applied"] = True
            if job.exit_code == 0 and g["cu"] in ("needs-grant", "error", "ready"):
                g["cu"] = "ready"
        return ctx.actions.spawn("computer-use-grant", child, lines, exit_code=code, step_s=0.5, on_change=on_change)

    # ── RPC ───────────────────────────────────────────────────────────────────────────────────
    def _rpc_rows(ctx: Ctx, with_tools: bool) -> list:
        """_toolset_rows (HA/tui_gateway/methods_tools.py:234-248) for the launch profile."""
        st = _st(ctx, ctx.host)
        enabled = set(st["enabled"])
        items = []
        for name, _label, desc, tools in sorted(_all_toolsets(st), key=lambda r: r[0]):
            row = {"name": name, "description": desc, "tool_count": len(set(tools)),
                   "enabled": name in enabled if enabled else True}
            if with_tools:
                row["tools"] = sorted(set(tools))
            items.append(row)
        return items

    @reg.rpc("tools.list")
    def tools_list(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:274 (contract tools_mcp_plugins.py:44: no ``profile`` → 4000). An
        authority session id is not in the legacy table, so the launch profile's view always answers."""
        return {"toolsets": _rpc_rows(ctx, True)}

    @reg.rpc("toolsets.list")
    def toolsets_list(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:275 (contract tools_mcp_plugins.py:47)."""
        return {"toolsets": _rpc_rows(ctx, False)}

    @reg.rpc("tools.show")
    def tools_show(ctx: Ctx, call: Call):
        """HA/gateway/session_ancillary.py:66-107 (authority; contract tools_mcp_plugins.py:66)."""
        sid = call.params.get("session_id")
        if set(call.params) - {"session_id", "profile"} or not isinstance(sid, str) or not sid:
            raise ctx.refusal("invalid_params")
        if call.session(required=False) is None:
            raise ctx.refusal("not_found")
        st = _st(ctx, call.profile)
        sections = []
        total = 0
        for name, _label, _desc, tools in sorted(_listed(st), key=lambda r: r[0]):
            if not _enabled(st, name) or name in CONFIG_ONLY or not tools:
                continue
            rows = [{"name": t, "description": f"{t.replace('_', ' ').capitalize()}."} for t in sorted(set(tools))]
            total += len(rows)
            sections.append({"name": name, "tools": rows})
        return {"sections": sections, "total": total}

    @reg.rpc("tools.configure")
    def tools_configure(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:1295-1341 on Capiz's host-scoped socket: a session_id is looked up in
        the legacy table, which never holds authority sessions → 4001 "session not found"
        (HA/tui_gateway/session_registry.py:331-347); without one, ``_bind_build_profile_scopes(None)`` re-binds the
        LAUNCH home (model_switch.py:60-97), so the write lands on ``default`` whatever ``profile`` says."""
        if call.params.get("session_id"):
            raise ctx.rpc_error(4001, "session not found")
        action = str(call.params.get("action", "") or "").strip().lower()
        targets = [str(n).strip() for n in (call.params.get("names") or []) if str(n).strip()]
        if action not in ("disable", "enable"):
            raise ctx.rpc_error(4017, f"unknown tools action: {action}")
        if not targets:
            raise ctx.rpc_error(4018, "names required")
        launch = ctx.host
        st = _st(ctx, launch)
        valid = {r[0] for r in _listed(st)}
        mcp_targets = [n for n in targets if ":" in n]
        unknown = [n for n in targets if ":" not in n and n not in valid]
        for n in targets:
            if ":" not in n and n in valid:
                (st["enabled"].add if action == "enable" else st["enabled"].discard)(n)
        if any(":" not in n and n in valid for n in targets):
            st["pinned"] = True
        try:   # M-mcp's export when that module is loaded; MCP tool filters themselves are not edited here
            servers = ctx.call_optional("mcp.servers", launch, default=[]) or []
        except Exception as exc:   # another module's bug must not break this verb
            ctx.log("NOTE", "mcp.servers export failed", error=type(exc).__name__)
            servers = []
        known_servers = {s.get("name") for s in servers if isinstance(s, dict)} if isinstance(servers, list) else set()
        missing = sorted({n.split(":", 1)[0] for n in mcp_targets} - known_servers)
        if call.profile.name != launch.name:
            ctx.log("WARN", "tools.configure wrote the LAUNCH profile, not the one named (1.0.7 behaviour)",
                    named=call.profile.name, written=launch.name)
        changed = [n for n in targets if n not in unknown and (":" not in n or n.split(":", 1)[0] not in missing)]
        return {"changed": changed, "enabled_toolsets": sorted(st["enabled"]), "info": None,
                "missing_servers": missing, "reset": False, "unknown": unknown}
