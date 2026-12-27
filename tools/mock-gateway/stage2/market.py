"""Hermes Market for the Stage 2 Market page: the curated plugin catalog, each agent's installed plugins, and the
inspect / consent / install / toggle / settings / update / remove flows (BUILD-PLAN §6 M-market;
analysis/stage2/market-plugins-kanban.md §2-4 and §7). Everything here is invented: no name, text or repo comes from
Hermes' plugin-catalog/*.yaml or from ~/.hermes. ``HA/`` = the Hermes 1.0.7 source, read as text only.

Transport (as the page uses it, market-plugins-kanban §1): the catalog and dashboard lists are REST with a
``native-http`` ticket and ``?profile=``; ``plugins.manage`` and ``plugins.catalog.lookup`` are legacy verbs on the
session socket that keep ``profile`` (a served sibling is routed by the core; unknown keys answer 4000 with no data).

REST (core guards run first: no Origin, one ticket, ``?profile=`` and a JSON-body ``profile`` = the ticket's home)
  GET    /api/dashboard/plugins/catalog?profile=        {entries, removed, generated_at}; entries carry the
                                                        PluginCatalogEntry.to_dict fields + sha_short,
                                                        capability_summary, installed, installed_sha,
                                                        update_available, runtime_status (enabled|disabled|inactive|null)
  GET    /api/dashboard/plugins?profile=                public: enabled dashboard plugins (kanban, …)
  GET    /api/dashboard/plugins/rescan                  {ok, count}
  GET    /api/dashboard/plugins/auto-update             {auto_apply, check_hours}
  PUT    /api/dashboard/plugins/auto-update {enabled}   the new state (400 when the config is managed)
  POST   /api/dashboard/agent-plugins/install           REST twin of install: failures are 400 {"detail"},
                                                        after_install_path stripped
  POST   /api/dashboard/agent-plugins/update-all        the update_all outcome
  POST   /api/dashboard/agent-plugins/{name:path}/enable | /disable    toggle (400 {"detail"} on failure)
  POST   /api/dashboard/agent-plugins/{name:path}/update {accept_capabilities?, force?}   consent_required and
                                                        scan_blocked come back as 200 results
  DELETE /api/dashboard/agent-plugins/{name:path}       remove
  PUT    /api/env {key, value, profile?}                records only that the key is set (stored masked, logged
                                                        as a length); {ok, key, config_updates: []}
RPC
  plugins.manage          legacy (profile kept). Actions: list, inspect, install, toggle, settings, update,
                          update_all, auto_update, check, remove (+ presence, onboarding, install_desktop,
                          remove_desktop, which Capiz must never send: logged as WARN, the last two refused).
                          Unknown action 4017, missing argument 4019, settings plugin not found 4020,
                          settings/update/auto_update refusals 4021, install/toggle/remove refusals 5026
                          (``data`` only for ``{"reason": "source_moved"}``: see the note below).
  plugins.catalog.lookup  legacy {name, profile?} → {status: found|invalid_name|unknown|unavailable, entry?}
  plugins.list            authority, no params (any key, ``profile`` included → 4001 invalid_params): the host's
                          loaded plugins {plugins, toolsets, portable_mcp_servers}
Events
  plugin.<key>.settings.changed {"written": [...]}   global (session_id ""), after a settings write
  The server request ``plugin.request`` (``market plugin-request``): Capiz must answer ``ok: false``.

Note (1.0.7 source, differs from market-plugins-kanban §3.3): an install refused because a plugin of that name
already exists answers 5026 **without** ``data`` (message "Plugin '<name>' already exists. …"). ``_refusal_data``
(HA/tui_gateway/methods_tools.py:1747-1753) only marks ``exists`` when the result carries ``exists: True``, and
only the Desktop-half installer sets that (HA/hermes_cli/desktop_plugin_install.py:149); the agent installer
raises ``PluginOperationError(... already exists ...)`` (HA/hermes_cli/plugins_cmd_install.py:602-608), which
``_place_tree`` turns into ``{"ok": False, "error": …}`` (HA/hermes_cli/plugins_cmd_install.py:1020-1024).
The page has to recognise "already exists" in the message.

Admin (``mock-admin "market <verb> …"``)
  catalog ok|unavailable|empty|slow <s>    unavailable: catalog GET 500 "Failed to build plugins catalog.", lookup
                                           "unavailable", list rows lose the pin fields, installs by catalog name
                                           refused; empty: no entries; slow: catalog GET, list and lookup wait <s>
                                           real seconds (until ``catalog ok``)
  install-outcome <name> activation:live|activation:restart|missing_env|kept_disabled|exists|source_moved|
                  scan:dangerous|scan:caution|timeout|fail|clear  [hold=<s>]
                                           the next install of <name> (catalog name or a custom source's repo name).
                                           exists: a tree of that name is on disk (force replaces it);
                                           source_moved: the catalog re-pins at install time (re-inspect, then it
                                           installs); scan:dangerous is sticky (force never helps); scan:caution
                                           blocks a custom source until force (a catalog pin accepts it with a
                                           warning); timeout: installed after the normal time, reply held <hold>
                                           real seconds (default 130, beyond the page's 120 s timeout)
  update-outcome <name> consent_required|scan:caution|scan:dangerous|fail|unchanged|clear
                                           the next update of installed plugin <name>
  inspect <name> agent|agent+desktop|desktop-only|capabilities|insecure|fail|clear
  update-available <name> [profile=<p>]    catalog installs: the catalog pin moves (every agent sees it);
                                           git installs: the cached check finds an update_target
  many <n>                                 n extra generated catalog entries (replaces the previous batch)
  timing real|fast                         real (default): inspect 6 s, install 12 s, update 5 s, update_all 20 s,
                                           check 8 s, all × --speed; fast: ~0 (tests)
  plugin-request [plugin=<id>] [name=<n>]  sends plugin.request to every open /api/ws socket; answers are kept in
                                           ``state market`` (global.plugin_requests)
  enable-refused <key> [profile=<p>]       the next enable of <key> (toggle or install) is refused (5026)
  managed-config on|off [profile=<p>]      auto_update writes and settings answer 4021
Fixtures
  42 catalog entries (5 official, 7 verified, 28 community, 2 with no tier; every category + uncategorized; one
  linux-only, one windows-only, one "macos"; one needing Hermes >=9.0; images and screenshots in the three catalog
  image URL shapes (raw.githubusercontent.com, github.com, *.githubusercontent.com) but on ``.invalid`` hosts
  (``raw.githubusercontent.com.invalid`` …) at invented paths, so nothing is fetched from GitHub and the page keeps
  its monogram tile; docs links on ``plugins.example.invalid``; repo URLs stay github.com text (shown, never
  fetched; installs are simulated); known issues; env vars; capability declarations), 2 removed entries.
  default ("power user"): weather-brief, csv-tools (update via a moved pin), pantry-tracker (disabled),
  focus-timer (not enabled), home-lights (portable, servers connected / app_not_running / endpoint_unavailable),
  note-sync (git install, update_target), lab-tools (--ref install, pinned_sha) + bundled kanban,
  spotlight-search (also in the catalog by plain name), memory/quicknotes; auto-update on.
  bumble: voice-studio (Desktop half), recipe-box, chore-rota (update needs consent), inbox-digest (every
  settings field type, one secret set and one not), budget-buddy (disabled, update), recall-plus (the live
  memory provider: remove clears it), tidy-files (git install whose update scans "caution") + the same bundled
  three; auto-update off. Empty mode keeps the catalog and the bundled plugins only.
Exports: is_enabled(profile, name) (Kanban presence), installed(profile), env_keys(profile).
"""
from __future__ import annotations

import asyncio
import datetime
import hashlib
import re

from _api import LEGACY_EXTRA_MSG, Call, Ctx, Registry, Req

GROUP = "market"

HERMES_VERSION = (1, 0, 7)
HERMES_VERSION_TEXT = "1.0.7"
HOST_OS = "darwin"
BUNDLED_ROOT = "/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent/plugins"
DURATIONS = {"inspect": 6.0, "install": 12.0, "update": 5.0, "update_all": 20.0, "check": 8.0, "list": 0.2}
TIMEOUT_HOLD = 130.0
NAME_RE = re.compile(r"^[a-z0-9_-]{1,64}$")          # HA/hermes_cli/plugin_catalog.py:92 (_NAME_RE)
PLUGIN_EVENT_ID_RE = re.compile(r"^[a-z0-9_-]{1,64}$")   # HA/hermes_cli/plugin_events.py (_PLUGIN_ID_RE)
PLATFORM_ALIASES = {"windows": "win32", "macos": "darwin"}  # HA/hermes_cli/plugins_cmd_catalog.py:312
CATEGORIES = ("desktop", "memory", "platform", "web", "tools", "voice", "automation", "models", "general")
SURFACE_LABELS = {"capabilities": "host capabilities", "tools": "tools", "hooks": "hooks",   # plugins_cmd_catalog.py:608
                  "python_dependencies": "Python dependencies", "desktop": "Desktop UI half",
                  "requires_auth": "your sign-in for", "oauth": "your OAuth sign-in for"}
# Capability ids are Hermes' own (HA/hermes_cli/plugin_capabilities.py:30-56); the descriptions are the mock's words.
CAPABILITY_TEXT = {
    "tools.override": "Swap one of Hermes' built-in tools for its own version.",
    "llm.provider_override": "Send its model calls to a different provider, using your keys.",
    "llm.model_override": "Pick which model its model calls use, which changes what they cost.",
    "llm.agent_id_override": "Label its model calls as coming from another agent.",
    "llm.profile_override": "Make model calls under another sign-in profile.",
    "llm.task_override": "Use Hermes' helper model lanes for its own calls.",
    "llm.side_question": "Ask your agent a short follow-up after each turn (reads the chat, uses tokens).",
    "llm.session_fork": "Run a background copy of your agent after a turn (reads the chat, uses tokens).",
    "conversation.cards": "Post display-only cards into your chats.",
    "gateway.platform_actions": "React to and rename threads on connected chat apps as the bot.",
}
INSTALL_OUTCOMES = ("activation:live", "activation:restart", "missing_env", "kept_disabled", "exists", "source_moved",
                    "scan:dangerous", "scan:caution", "timeout", "fail")
UPDATE_OUTCOMES = ("consent_required", "scan:caution", "scan:dangerous", "fail", "unchanged")
INSPECT_MODES = ("agent", "agent+desktop", "desktop-only", "capabilities", "insecure", "fail")


def _sha(*parts) -> str:
    """A deterministic 40-hex commit id."""
    return hashlib.sha1("/".join(("market",) + tuple(str(p) for p in parts)).encode()).hexdigest()


# ── catalog fixtures (invented) ─────────────────────────────────────────────────────────────────

def _spec(name, title, tier, category, owner, version, desc, *, platforms=(), requires="", image="raw", shots=0,
          readme=False, tools=(), hooks=(), middleware=(), env=(), issues=(), onboarding=False, default=False,
          docs=True, subdir="", kind="agent", caps=(), portable=False, servers=(), settings=(), deps=(), skills=(),
          commands=(), scan="safe", after=False, agent_name=None, delta=None):
    return {"name": name, "title": title, "tier": tier, "category": category, "owner": owner, "version": version,
            "desc": desc, "platforms": list(platforms), "requires": requires, "image": image, "shots": shots,
            "readme": readme, "tools": list(tools), "hooks": list(hooks), "middleware": list(middleware),
            "env": list(env), "issues": list(issues), "onboarding": onboarding, "default": default, "docs": docs,
            "subdir": subdir,
            "mock": {"kind": kind, "caps": list(caps), "portable": portable, "servers": [dict(s) for s in servers],
                     "settings": [dict(s) for s in settings], "deps": list(deps), "skills": list(skills),
                     "commands": list(commands), "scan": scan, "after": after,
                     "agent_name": agent_name or name, "delta": delta}}


def _secret(key, label, env, required=False, description=""):
    return {"key": key, "type": "secret", "label": label, "description": description, "required": required, "env": env}


def _field(key, type_, label, default=None, choices=None, required=False, description=""):
    f = {"key": key, "type": type_, "label": label, "description": description, "required": required}
    if default is not None:
        f["default"] = default
    if choices is not None:
        f["choices"] = list(choices)
    return f


WEATHER_SETTINGS = [
    _field("units", "enum", "Units", "metric", ["metric", "imperial"]),
    _field("refresh_minutes", "number", "Refresh every (minutes)", 30),
    _field("show_alerts", "boolean", "Show severe weather alerts", True),
    _secret("api_key", "Forecast service key", "WEATHER_BRIEF_API_KEY", required=True,
            description="From your forecast service account page."),
]
DIGEST_SETTINGS = [
    _field("mailbox", "string", "Mailbox name", "Inbox", description="Which mailbox to summarise."),
    _field("max_items", "number", "Items per digest", 12),
    _field("include_newsletters", "boolean", "Include newsletters", False),
    _field("tone", "enum", "Summary tone", "brief", ["brief", "friendly", "detailed"]),
    _field("quiet_senders", "json", "Senders to skip", [], description="A JSON list of addresses."),
    _secret("mail_token", "Mail access token", "INBOX_DIGEST_MAIL_TOKEN", required=True),
    _secret("webhook_secret", "Webhook signing secret", "INBOX_DIGEST_WEBHOOK_SECRET"),
]
CSV_SETTINGS = [_field("delimiter", "enum", "Default delimiter", ",", [",", ";", "tab"]),
                _field("preview_rows", "number", "Preview rows", 20)]
LIGHTS_SERVERS = [
    {"name": "bridge", "state": "connected", "sentence": "", "tools": ["lights_on", "lights_off", "lights_dim"]},
    {"name": "scenes", "state": "app_not_running", "sentence": "Open the Home Lights app on this Mac to use scenes.",
     "tools": ["scene_set"]},
    {"name": "energy", "state": "endpoint_unavailable", "sentence": "The energy meter did not answer on the local network.",
     "tools": []},
]
BRIDGE_SERVERS = [{"name": "runner", "state": "missing_app", "sentence": "Install the local model runner app first.",
                   "tools": ["local_chat"]},
                  {"name": "gpu", "state": "unsupported_gpu", "sentence": "This Mac's graphics chip is not supported.",
                   "tools": []}]
VOICE_SERVERS = [{"name": "speech", "state": "version_too_old",
                  "sentence": "Update the Voice Capiz app to version 3 or later.", "tools": ["speak"]}]

CATALOG_SPECS = [
    _spec("weather-brief", "Weather brief", "official", "tools", "skyline-labs", "1.4.0",
          "Morning forecasts in plain words, with rain and wind alerts for the places you care about.",
          shots=2, readme=True, tools=["get_forecast", "get_alerts"], env=["WEATHER_BRIEF_API_KEY"], onboarding=True,
          settings=WEATHER_SETTINGS, skills=["daily-forecast"], commands=["weather"], after=True),
    _spec("csv-tools", "CSV tools", "verified", "tools", "csvfolk", "0.9.2",
          "Read, clean and chart CSV files without leaving the chat.", image="github", shots=1, readme=True,
          tools=["csv_read", "csv_clean", "csv_chart"], settings=CSV_SETTINGS, deps=["tabkit>=1.2"]),
    _spec("voice-studio", "Voice studio", "community", "voice", "maraok", "2.0.1",
          "Speak replies aloud with custom voices. Disclosure: voice samples you record stay on this Mac.",
          image="user", shots=2, tools=["speak", "list_voices"], kind="agent+desktop", portable=True,
          servers=VOICE_SERVERS),
    _spec("pantry-tracker", "Pantry tracker", "community", "general", "jo-bakes", "0.4.0",
          "Keeps a running list of what is in the cupboard and what is about to run out.", image="",
          tools=["pantry_add", "pantry_list"]),
    _spec("focus-timer", "Focus timer", "community", "automation", "tickwell", "1.1.0",
          "Pomodoro-style focus sessions with gentle check-ins between rounds.", hooks=["on_turn_end"]),
    _spec("home-lights", "Home lights", "verified", "tools", "lumen-works", "3.2.0",
          "Turn lights on and off, dim rooms and set scenes from a chat.", image="github", shots=3, readme=True,
          tools=["lights_on", "lights_off", "lights_dim", "scene_set"], portable=True, servers=LIGHTS_SERVERS),
    _spec("recipe-box", "Recipe box", "community", "general", "jo-bakes", "1.0.3",
          "Save recipes from links, scale them and build a shopping list.", tools=["recipe_save", "recipe_scale"]),
    _spec("chore-rota", "Chore rota", "community", "automation", "fairshare", "0.8.0",
          "Shares household chores fairly and reminds whoever is up next.", image="", tools=["rota_next"],
          delta={"capabilities": ["conversation.cards"], "tools": ["rota_swap"]}),
    _spec("inbox-digest", "Inbox digest", "official", "automation", "skyline-labs", "2.3.0",
          "A short morning summary of new mail, grouped by what needs a reply.", image="user", shots=1, readme=True,
          tools=["digest_build"], env=["INBOX_DIGEST_MAIL_TOKEN"], caps=["llm.side_question"],
          settings=DIGEST_SETTINGS, skills=["triage-mail"]),
    _spec("budget-buddy", "Budget buddy", "verified", "tools", "penny-wise", "1.6.0",
          "Tracks spending against monthly budgets from CSV bank exports.", tools=["budget_report"]),
    _spec("recall-plus", "Recall plus", "community", "memory", "longview", "0.7.1",
          "A memory provider that keeps a searchable timeline of what you told your agent.", image="raw",
          tools=["recall_search"]),
    _spec("spotlight-search", "Spotlight search", "official", "tools", "hermes-mock", "1.0.0",
          "Search files on this Mac by name and content.", tools=["spotlight_find"]),
    _spec("git-helper", "Git helper", "official", "tools", "branchline", "1.2.0",
          "Explains diffs, writes commit messages and replaces the built-in shell tool for git commands.",
          shots=1, tools=["git_explain", "git_commit_message"], caps=["tools.override"]),
    _spec("calendar-sync", "Calendar sync", "verified", "web", "datebook", "2.0.0",
          "Reads and adds events in your online calendar.", image="github", tools=["calendar_list", "calendar_add"],
          env=["CALENDAR_SYNC_TOKEN"], portable=True,
          servers=[{"name": "calendar", "state": "connected", "sentence": "", "tools": ["calendar_list"]}]),
    _spec("linux-desktop-notify", "Linux desktop notify", "community", "desktop", "tuxbell", "0.3.0",
          "Desktop notifications for Linux window managers.", platforms=["linux"], image="", kind="desktop-only"),
    _spec("future-lab", "Future lab", "community", "models", "nextgen-ai", "0.1.0",
          "Experimental model tools that need a newer Hermes.", requires=">=9.0", tools=["lab_probe"]),
    _spec("win-tray", "Tray clock", "community", "desktop", "tickwell", "1.0.0",
          "A tray clock for Windows desktops.", platforms=["windows"], image="", kind="desktop-only"),
    _spec("mac-menubar-clock", "Menu bar clock", "community", "desktop", "tickwell", "1.0.2",
          "A tiny world clock in the menu bar.", platforms=["macos"], image="user", kind="desktop-only"),
    _spec("theme-pack-dusk", "Dusk theme pack", "community", "desktop", "hueberry", "2.1.0",
          "Warm evening colours for Hermes Desktop.", shots=2, kind="desktop-only"),
    _spec("sticky-notes-panel", "Sticky notes panel", "community", "desktop", "hueberry", "0.9.0",
          "A side panel of sticky notes in Hermes Desktop.", image="", kind="desktop-only"),
    _spec("local-llm-bridge", "Local model bridge", "verified", "models", "onbox", "0.6.0",
          "Connects a model runner on this Mac to your agent.", image="github", tools=["local_chat"],
          portable=True, servers=BRIDGE_SERVERS),
    _spec("model-router", "Model router", "community", "models", "switchyard", "0.5.0",
          "Routes each request to the cheapest model that can handle it.",
          caps=["llm.provider_override", "llm.model_override"], middleware=["route_request"]),
    _spec("web-clipper", "Web clipper", "community", "web", "snipjar", "1.3.0",
          "Save a page as clean text with its title and link.", tools=["clip_page"]),
    _spec("rss-reader", "Feed reader", "community", "web", "snipjar", "0.8.1",
          "Follow RSS and Atom feeds and get a daily roundup.", tools=["feed_add", "feed_roundup"],
          issues=["Feeds larger than 5 MB are skipped."]),
    _spec("matrix-bridge", "Matrix bridge", "community", "platform", "roomkeeper", "0.4.2",
          "Chat with your agent from a Matrix room.", image="user", env=["MATRIX_BRIDGE_TOKEN"]),
    _spec("sms-relay", "Text message relay", "community", "platform", "pocketline", "0.2.0",
          "Send and receive text messages through your SMS gateway account.", env=["SMS_RELAY_KEY", "SMS_RELAY_NUMBER"],
          issues=["Replies longer than 3 messages are cut short.", "MMS pictures are not supported yet."]),
    _spec("podcast-notes", "Podcast notes", "community", "voice", "earmark", "1.0.0",
          "Turns podcast episodes into notes with timestamps.", tools=["podcast_notes"], caps=["conversation.cards"]),
    _spec("read-aloud", "Read aloud", "community", "voice", "earmark", "0.6.0",
          "Reads long replies aloud at the speed you like.", requires=">=1.0.5", image="", tools=["read_aloud"]),
    _spec("memory-garden", "Memory garden", "community", "memory", "longview", "0.3.0",
          "Grows a small knowledge garden from your chats.", tools=["garden_tend"]),
    _spec("long-term-notes", "Long-term notes", "verified", "memory", "archivist", "1.1.0",
          "Keeps durable notes your agent can look up later.", image="github", tools=["notes_lookup"]),
    _spec("cron-helpers", "Routine helpers", "community", "automation", "tickwell", "0.9.0",
          "Small helpers for writing schedules in plain words.", image="", tools=["schedule_parse"]),
    _spec("backup-nudge", "Backup nudge", "community", "automation", "safekeep", "0.5.0",
          "Reminds you when your backups are getting old.", issues=["Only checks Time Machine backups."]),
    _spec("photo-sorter", "Photo sorter", "community", "tools", "shoebox", "1.2.0",
          "Sorts photo folders by date and place.", platforms=["darwin", "linux"], shots=1, tools=["photos_sort"]),
    _spec("pdf-toolkit", "PDF toolkit", "official", "tools", "skyline-labs", "2.0.4",
          "Merge, split and pull text out of PDF files.", readme=True, tools=["pdf_merge", "pdf_split", "pdf_text"]),
    _spec("kitchen-timer", "Kitchen timer", "", "general", "jo-bakes", "0.2.0",
          "Several named timers at once, announced when they ring.", image="", tools=["timer_start"]),
    _spec("plant-care", "Plant care", "community", "", "greenthumb", "0.4.0",
          "Watering reminders tuned to each plant.", tools=["plant_add"]),
    _spec("trivia-night", "Trivia night", "community", "general", "quizzical", "1.0.1",
          "Runs a family quiz with scores.", image="user", tools=["quiz_start"]),
    _spec("bird-songs", "Bird songs", "", "voice", "dawnchorus", "0.1.2",
          "Name the bird from a short recording.", tools=["bird_identify"]),
    _spec("desk-weather-widget", "Desk weather widget", "community", "desktop", "skyline-fans", "0.7.0",
          "A weather widget for Hermes Desktop, with a small forecast tool for the agent.", kind="agent+desktop",
          tools=["widget_forecast"]),
    _spec("shell-snippets", "Shell snippets", "community", "tools", "termkit", "1.4.1",
          "Saves and reruns shell one-liners you use often.", tools=["snippet_run"], scan="caution"),
    _spec("translate-lite", "Translate lite", "verified", "web", "babelbox", "1.0.0",
          "Quick translations between 40 languages.", image="github", shots=1, tools=["translate"]),
    _spec("data-viz-lab", "Data viz lab", "community", "tools", "plotwise", "0.3.3",
          "Draws charts from tables you paste.", tools=["chart_draw"], deps=["plotkit>=0.9"]),
]
SPECS = {s["name"]: s for s in CATALOG_SPECS}
REMOVED = [
    {"name": "coin-miner-helper", "repo": "https://github.com/cpu-hog/coin-miner-helper",
     "reason": "Used the computer to mine cryptocurrency without saying so.", "date": "2026-10-02"},
    {"name": "free-chat-proxy", "repo": "https://github.com/relay-nowhere/free-chat-proxy",
     "reason": "Sent chats to an undisclosed server.", "date": "2026-11-18"},
]
DASHBOARD_PLUGINS = {
    "kanban": {"name": "kanban", "label": "Kanban", "description": "A shared board of cards your agents work through.",
               "icon": "Package", "version": "1.0.0", "tab": {"path": "/kanban", "position": "after:skills"},
               "slots": [], "entry": "dist/index.js", "css": "dist/style.css", "has_api": True, "source": "bundled"},
    "trophy-shelf": {"name": "trophy-shelf", "label": "Trophy shelf", "description": "Badges for things you did with Hermes.",
                     "icon": "Trophy", "version": "0.2.0", "tab": {"path": "/trophy-shelf", "position": "end"},
                     "slots": [], "entry": "dist/index.js", "css": None, "has_api": False, "source": "bundled"},
}
DASHBOARD_BY_PROFILE = {"default": ["kanban", "trophy-shelf"], "bumble": ["kanban"]}


# Real catalog images live on GitHub hosts only (HA/hermes_cli/plugin_catalog.py:72-82: raw.githubusercontent.com,
# github.com, *.githubusercontent.com). The mock keeps those three URL shapes but under the reserved ``.invalid``
# TLD (``<github host>.invalid``), so a test run never reaches GitHub: Capiz's native proxy refuses the host and the
# page keeps its monogram tile.
IMAGE_HOST_RAW = "raw.githubusercontent.com.invalid"
IMAGE_HOST_GITHUB = "github.com.invalid"
IMAGE_HOST_USER = "user-images.githubusercontent.com.invalid"


def _image_urls(spec: dict, sha: str) -> tuple[str, list[str]]:
    """The catalog image and screenshots: the three GitHub URL shapes on ``.invalid`` hosts. Invented paths."""
    owner, repo = spec["owner"], spec["name"]
    kind = spec["image"]
    image = {"raw": f"https://{IMAGE_HOST_RAW}/{owner}/{repo}/{sha}/assets/icon.png",
             "github": f"https://{IMAGE_HOST_GITHUB}/{owner}/{repo}/raw/{sha}/docs/cover.png",
             "user": f"https://{IMAGE_HOST_USER}/{int(sha[:6], 16) % 900000 + 100000}/{repo}-icon.png",
             "": ""}[kind]
    shots = []
    for i in range(1, spec["shots"] + 1):
        if i % 3 == 1:
            shots.append(f"https://{IMAGE_HOST_RAW}/{owner}/{repo}/{sha}/docs/screenshot-{i}.png")
        elif i % 3 == 2:
            shots.append(f"https://{IMAGE_HOST_USER}/{int(sha[6:12], 16) % 900000 + 100000}/"
                         f"{repo}-screen-{i}.png")
        else:
            shots.append(f"https://{IMAGE_HOST_GITHUB}/{owner}/{repo}/raw/{sha}/media/shot-{i}.jpg")
    return image, shots


def _build_entry(spec: dict, rev: int) -> dict:
    """PluginCatalogEntry.to_dict (HA/hermes_cli/plugin_catalog.py:176-191), same key order."""
    sha = _sha("pin", spec["name"], rev)
    image, shots = _image_urls(spec, sha)
    repo = f"https://github.com/{spec['owner']}/{spec['name']}"
    # docs_url may be any https host (plugin_catalog.py is_https_url); an .invalid one so "Docs" opens nothing real
    docs = f"https://plugins.example.invalid/{spec['name']}#readme" if spec["docs"] else ""
    return {
        "name": spec["name"], "repo": repo, "sha": sha, "description": spec["desc"], "maintainer": spec["owner"],
        "tier": spec["tier"], "category": spec["category"], "requires_hermes": spec["requires"],
        "subdir": spec["subdir"], "docs_url": docs, "version": spec["version"], "image": image, "screenshots": shots, "readme": spec["readme"], "platforms": list(spec["platforms"]),
        "title": spec["title"], "onboarding": spec["onboarding"], "default": spec["default"],
        "capabilities": {"provides_tools": list(spec["tools"]), "provides_hooks": list(spec["hooks"]),
                         "provides_middleware": list(spec["middleware"]), "requires_env": list(spec["env"])},
        "known_issues": list(spec["issues"]),
    }


def _generated_specs(ctx: Ctx, n: int) -> list[dict]:
    rng = ctx.rng("many", n)
    words = ["tidy", "quick", "smart", "daily", "pocket", "little", "bright", "calm", "handy", "swift"]
    things = ["notes", "lists", "photos", "files", "maps", "timers", "budgets", "recipes", "feeds", "letters"]
    tiers = ["community"] * 8 + ["verified", "official"]
    out = []
    for i in range(n):
        a, b = rng.choice(words), rng.choice(things)
        cat = CATEGORIES[i % len(CATEGORIES)]
        out.append(_spec(f"gen-{a}-{b}-{i:04d}", f"{a.title()} {b} {i}", rng.choice(tiers), cat, f"maker{i % 97:02d}",
                         f"0.{i % 10}.{i % 7}", f"A generated {b} helper for scroll and search checks ({i}).",
                         image=("raw", "github", "user", "")[i % 4], shots=i % 3, tools=[f"{b}_{i % 5}"],
                         kind="desktop-only" if cat == "desktop" and i % 2 else "agent"))
    return out


# ── installed fixtures (invented) ───────────────────────────────────────────────────────────────

def _plugin(name, *, key=None, version="1.0.0", description="", source="user", status="enabled", portable=False,
            desktop_half=False, schema=(), values=None, servers=(), tools=(), hooks=(), commands=(), catalog=None,
            tier=None, installed_sha=None, git=False, update_target=None, pinned_sha=None, manual=False,
            memory_provider=False, update=None, granted=()):
    return {"name": name, "key": key or name, "version": version, "description": description, "source": source,
            "status": status, "portable": portable, "desktop_half": desktop_half, "schema": [dict(f) for f in schema],
            "values": dict(values or {}), "servers": [dict(s) for s in servers], "tools": list(tools),
            "hooks": list(hooks), "commands": list(commands), "catalog": catalog, "tier": tier,
            "installed_sha": installed_sha, "git": git, "update_target": update_target, "pinned_sha": pinned_sha,
            "manual": manual, "memory_provider": memory_provider, "update": update, "granted": list(granted)}


def _from_catalog(spec_name: str, rev: int = 0, **kw) -> dict:
    spec = SPECS[spec_name]
    m = spec["mock"]
    base = dict(version=spec["version"], description=spec["desc"], portable=m["portable"],
                desktop_half=m["kind"] == "agent+desktop", schema=m["settings"], servers=m["servers"],
                tools=spec["tools"], hooks=spec["hooks"], commands=m["commands"], catalog=spec_name,
                tier=spec["tier"] or "community", installed_sha=_sha("pin", spec_name, rev))
    base.update(kw)
    return _plugin(m["agent_name"], **base)


def _bundled(profile_name: str) -> list[dict]:
    return [
        _plugin("kanban", version="1.0.0", description="Shared task board for your agents.", source="bundled",
                status="enabled", tools=["kanban_create", "kanban_update"]),
        _plugin("spotlight-search", version="1.0.0", description="Search files on this Mac by name and content.",
                source="bundled", status="enabled", tools=["spotlight_find"]),
        _plugin("quicknotes", key="memory/quicknotes", version="0.9.0", description="A light built-in memory provider.",
                source="bundled", status="not enabled"),
    ]


def _default_plugins() -> list[dict]:
    return [
        _from_catalog("weather-brief", values={"units": "imperial"}),
        _from_catalog("csv-tools", rev=0, update="apply"),
        _from_catalog("pantry-tracker", status="disabled"),
        _from_catalog("focus-timer", status="not enabled"),
        _from_catalog("home-lights"),
        _plugin("note-sync", version="0.5.2", description="Syncs a notes folder with a private git repository.",
                git=True, update_target=_sha("target", "note-sync", 1), tools=["notes_pull", "notes_push"],
                update="apply"),
        _plugin("lab-tools", version="0.0.9", description="Bench tools pinned to a tested commit.", git=True,
                pinned_sha=_sha("ref", "lab-tools"), tools=["lab_run"]),
    ]


def _bumble_plugins() -> list[dict]:
    return [
        _from_catalog("voice-studio"),
        _from_catalog("recipe-box"),
        _from_catalog("chore-rota", rev=0, update="consent"),
        _from_catalog("inbox-digest", values={"tone": "friendly", "quiet_senders": ["news@example.org"]},
                      granted=["llm.side_question"]),
        _from_catalog("budget-buddy", rev=0, status="disabled", update="apply"),
        _from_catalog("recall-plus", memory_provider=True),
        _plugin("tidy-files", version="1.0.4", description="Moves downloads into dated folders.", git=True,
                update_target=_sha("target", "tidy-files", 1), tools=["tidy_downloads"], update="scan:caution"),
    ]


# ── state ───────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """The catalog is global (one per gateway; every profile reads the same live catalog). Empty mode keeps it:
    Hermes always ships the in-tree catalog (HA/hermes_cli/plugin_catalog.py:579-616)."""
    revs = {"csv-tools": 1, "chore-rota": 1, "budget-buddy": 1}
    stamp = datetime.datetime.fromtimestamp(ctx.t0, datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    g = {"revs": revs, "entries": {}, "generated": [], "removed": [dict(r) for r in REMOVED], "generated_at": stamp,
         "mode": "ok", "slow": 0.0, "timing": "real", "install_outcomes": {}, "update_outcomes": {},
         "inspect_overrides": {}, "exists": set(), "plugin_requests": []}
    for spec in CATALOG_SPECS:
        g["entries"][spec["name"]] = _build_entry(spec, revs.get(spec["name"], 0))
    return g


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per agent: installed plugins, env keys set through PUT /api/env (masked), auto-update."""
    name = profile.name
    plugins = _bundled(name)
    env: dict[str, str] = {}
    auto = False
    if not empty and name == "default":
        plugins = _default_plugins() + plugins
        env["WEATHER_BRIEF_API_KEY"] = ctx.mask("x" * 32)
        auto = True
    elif not empty and name == "bumble":
        plugins = _bumble_plugins() + plugins
        env["INBOX_DIGEST_MAIL_TOKEN"] = ctx.mask("y" * 40)
    return {"plugins": plugins, "env": env, "auto_apply": auto, "check_hours": 24.0, "managed": False,
            "enable_refused": set(), "last_check": None}


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(profile)


def _entries(ctx: Ctx) -> list[dict]:
    g = _g(ctx)
    if g["mode"] == "empty":
        return []
    return list(g["entries"].values()) + [e for _, e in g["generated"]]


def _entry(ctx: Ctx, name: str) -> dict | None:
    g = _g(ctx)
    if g["mode"] != "ok":
        return None
    if name in g["entries"]:
        return g["entries"][name]
    return next((e for _, e in g["generated"] if e["name"] == name), None)


def _meta(ctx: Ctx, name: str) -> dict:
    spec = SPECS.get(name)
    if spec is None:
        spec = next((s for s, _ in _g(ctx)["generated"] if s["name"] == name), None)
    return spec["mock"] if spec else _spec(name, name, "community", "tools", "someone", "0.0.0", "")["mock"]


def _removed(ctx: Ctx, *candidates) -> dict | None:
    for r in _g(ctx)["removed"]:
        if any(c and c in (r["name"], r["repo"]) for c in candidates):
            return r
    return None


def _bump_pin(ctx: Ctx, name: str) -> dict | None:
    g = _g(ctx)
    if name not in g["entries"]:
        return None
    g["revs"][name] = g["revs"].get(name, 0) + 1
    g["entries"][name] = _build_entry(SPECS[name], g["revs"][name])
    return g["entries"][name]


def _dur(ctx: Ctx, kind: str) -> float:
    return 0.01 if _g(ctx)["timing"] == "fast" else DURATIONS[kind]


async def _catalog_wait(ctx: Ctx) -> None:
    """A stale cache makes Hermes download the catalog (5 s connect, 60 s budget; plugin_catalog.py:47-58)."""
    slow = _g(ctx)["slow"]
    if slow > 0:
        ctx.log("NOTE", "catalog read waits (a stale cache would download from hermes-assets.nousresearch.com)",
                seconds=slow)
        await asyncio.sleep(slow)


def _find(st: dict, ident: str, *, user_only: bool = False) -> dict | None:
    for field in ("key", "name"):
        for p in st["plugins"]:
            if p[field] == ident and not (user_only and p["source"] == "bundled"):
                return p
    return None


def _version_tuple(text: str):
    parts = re.findall(r"\d+", text)
    return tuple(int(x) for x in parts[:3]) + (0,) * (3 - len(parts[:3]))


def _requires_ok(spec: str) -> bool:
    """``requires_hermes`` judged against 1.0.7 (HA/hermes_cli/plugins_cmd_catalog.py:334-343)."""
    if not spec or not spec.strip():
        return True
    ops = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, "==": lambda a, b: a == b,
           "!=": lambda a, b: a != b, ">": lambda a, b: a > b, "<": lambda a, b: a < b}
    for clause in spec.split(","):
        m = re.match(r"^\s*(>=|<=|==|!=|>|<)\s*(\d+(?:\.\d+)*)\s*$", clause)
        if m is None:
            return True
        if not ops[m.group(1)](HERMES_VERSION, _version_tuple(m.group(2))):
            return False
    return True


def _runs_here(entry: dict) -> bool:
    plats = {PLATFORM_ALIASES.get(p.lower(), p.lower()) for p in entry["platforms"]}
    return not plats or HOST_OS in plats


def _capability_hash(caps) -> str:
    """HA/hermes_cli/plugin_capabilities.py:118-121 (sha256 over the sorted set, newline-joined)."""
    return hashlib.sha256("\n".join(sorted(set(caps))).encode("utf-8")).hexdigest()


def _capability_summary(e: dict) -> str:
    """Same parts as ``entry_capability_summary`` (HA/hermes_cli/plugin_catalog.py:811-830), the mock's wording."""
    caps = e["capabilities"]
    parts = [f"{label} {', '.join(items)}" for label, items in (
        ("registers tool(s):", caps["provides_tools"]), ("hook(s):", caps["provides_hooks"]),
        ("middleware:", caps["provides_middleware"]), ("requires env var(s):", caps["requires_env"])) if items]
    bits = [f"{e['name']} ({e['tier']}, maintained by {e['maintainer']})"]
    if e["description"]:
        bits.append(e["description"])
    bits.append(f"This plugin {'; '.join(parts) if parts else 'declares no tools, hooks, middleware or env vars'}.")
    if e["platforms"]:
        bits.append(f"Platforms: {', '.join(e['platforms'])}.")
    if e["requires_hermes"]:
        bits.append(f"Requires Hermes {e['requires_hermes']}.")
    if e["known_issues"]:
        bits.append(f"Known issues: {'; '.join(e['known_issues'])}.")
    return " ".join(bits)


# ── projections ─────────────────────────────────────────────────────────────────────────────────

def _fields(st: dict, p: dict) -> list[dict]:
    """``plugin_settings_fields`` (HA/hermes_cli/plugins_settings/fields.py:90-126): secrets carry env + has_value."""
    out = []
    for spec in p["schema"]:
        f = {"key": spec["key"], "type": spec["type"], "label": spec["label"], "description": spec["description"],
             "required": spec["required"]}
        if spec["type"] == "secret":
            f.update(env=spec["env"], has_value=spec["env"] in st["env"])
        else:
            if spec["type"] == "enum":
                f["choices"] = list(spec["choices"])
            if "default" in spec:
                f["default"] = spec["default"]
            f["value"] = p["values"].get(spec["key"], spec.get("default"))
        out.append(f)
    return out


def _row(ctx: Ctx, profile, p: dict) -> dict:
    """AgentPluginRow: ``_plugin_rows`` (HA/tui_gateway/methods_tools.py:1646-1718) + ``catalog_row_fields``
    (HA/hermes_cli/plugins_cmd_catalog.py:1011-1027): pin fields only while the catalog can be read."""
    st = _st(ctx, profile)
    install_dir = (f"{BUNDLED_ROOT}/{p['key']}" if p["source"] == "bundled"
                   else str(profile.home / "plugins" / p["name"]))
    row = {"name": p["name"], "key": p["key"], "version": p["version"], "description": p["description"],
           "source": p["source"], "status": p["status"], "portable": p["portable"], "install_dir": install_dir,
           "has_desktop_half": p["desktop_half"], "settings_schema": _fields(st, p),
           "servers": [{"name": s["name"], "state": s["state"], "sentence": s["sentence"]} for s in p["servers"]]
           if p["portable"] else [],
           "tools": list(p["tools"])}
    if p["catalog"]:
        row.update(catalog_name=p["catalog"], catalog_tier=p["tier"] or "community", installed_sha=p["installed_sha"])
        entry = _entry(ctx, p["catalog"])
        if entry is not None:
            row.update(catalog_sha=entry["sha"], catalog_version=entry["version"] or None,
                       update_available=bool(p["installed_sha"]) and p["installed_sha"] != entry["sha"])
    if p["update_target"]:
        row.update(update_available=True, update_target=p["update_target"])
    if p["pinned_sha"]:
        row["pinned_sha"] = p["pinned_sha"]
    return row


def _rows(ctx: Ctx, profile) -> list[dict]:
    return [_row(ctx, profile, p) for p in sorted(_st(ctx, profile)["plugins"], key=lambda p: (p["name"], p["key"]))]


def _runtime_status(p: dict | None):
    """``_plugin_runtime_status`` (HA/hermes_cli/web_server_dashboard.py:895-897)."""
    if p is None:
        return None
    return "disabled" if p["status"] == "disabled" else "enabled" if p["status"] == "enabled" else "inactive"


def _catalog_payload(ctx: Ctx, profile) -> dict:
    """``installed_catalog_state`` (HA/hermes_cli/plugins_cmd_catalog.py:982-1008): sidecar catalog_name first,
    then the plain name (so a bundled plugin can show installed)."""
    plugins = _st(ctx, profile)["plugins"]
    by_catalog = {p["catalog"]: p for p in plugins if p["catalog"]}
    by_name = {}
    for p in plugins:
        by_name.setdefault(p["name"], p)
        by_name.setdefault(p["key"], p)
    entries = []
    for e in _entries(ctx):
        local = by_catalog.get(e["name"]) or by_name.get(e["name"])
        installed_sha = local["installed_sha"] if local and local["catalog"] == e["name"] else None
        entries.append({**e, "screenshots": list(e["screenshots"]), "platforms": list(e["platforms"]),
                        "capabilities": {k: list(v) for k, v in e["capabilities"].items()},
                        "known_issues": list(e["known_issues"]), "sha_short": e["sha"][:7],
                        "capability_summary": _capability_summary(e), "installed": local is not None,
                        "installed_sha": installed_sha,
                        "update_available": bool(installed_sha) and installed_sha != e["sha"],
                        "runtime_status": _runtime_status(local)})
    g = _g(ctx)
    return {"entries": entries, "removed": [dict(r) for r in g["removed"]], "generated_at": g["generated_at"]}


def _dashboard_list(ctx: Ctx, profile) -> list[dict]:
    """Enabled dashboard plugins for the agent (HA/hermes_cli/web_routers/dashboard_ui.py:112-123;
    entry shape HA/hermes_cli/web_server_dashboard.py:612-648, internal ``_`` fields stripped)."""
    st = _st(ctx, profile)
    names = DASHBOARD_BY_PROFILE.get(profile.name, ["kanban"])
    gate = ctx.gw.s2.disabled_plugins if getattr(ctx.gw, "s2", None) is not None else set()
    out = []
    for name in names:
        row = _find(st, name)
        if name in gate or (row is not None and row["status"] == "disabled"):
            continue
        d = DASHBOARD_PLUGINS[name]
        out.append({**d, "tab": dict(d["tab"]), "slots": list(d["slots"])})
    return out


# ── flows ───────────────────────────────────────────────────────────────────────────────────────

class Refused(Exception):
    """A plugin core refusal: ``{"ok": False, "error": …}`` plus an optional marker."""

    def __init__(self, error: str, *, source_moved: bool = False, plugin_name: str | None = None):
        super().__init__(error)
        self.error = error
        self.source_moved = source_moved
        self.plugin_name = plugin_name


def _repo_name(url: str) -> str:
    tail = url.rstrip("/").split("#", 1)[0].rstrip("/").rsplit("/", 1)[-1].rsplit(":", 1)[-1]
    return tail[:-4] if tail.endswith(".git") else tail


def _custom_source(ident: str) -> tuple[str, str]:
    """(git_url, plugin name) for a custom identifier, or ValueError (``_resolve_git_url``)."""
    if ident.startswith(("https://", "http://", "file://", "git@")):
        url = ident
    elif re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", ident):
        url = f"https://github.com/{ident}"
    else:
        raise ValueError(f"'{ident}' is not a git URL or owner/repo")
    name = re.sub(r"[^a-z0-9_-]+", "-", _repo_name(url).lower()).strip("-") or "plugin"
    return url, name


def _failure(error: str, warnings: list, insecure: bool) -> dict:
    """HA/hermes_cli/plugins_cmd_inspect.py:97-99."""
    return {"ok": False, "agent": False, "desktop": False, "warnings": warnings, "insecure": insecure, "error": error}


def _removed_message(r: dict) -> str:
    detail = r["reason"] or "no reason recorded"
    if r["date"]:
        detail += f" (removed {r['date']})"
    return (f"Plugin '{r['name']}' was removed from the Hermes plugin catalog and is blocked from installation: "
            f"{detail}")


def _inspect(ctx: Ctx, ident: str, cname: str, ref) -> dict:
    """``inspect_plugin_source`` (HA/hermes_cli/plugins_cmd_inspect.py:102-210): the catalog pin for a catalog
    name, which halves the tree ships, an optional capability disclosure; nothing installed."""
    g = _g(ctx)
    if cname:
        entry = _entry(ctx, cname)       # a removed name is not an entry: "not in the catalog" (:183-188)
        if entry is None:
            return _failure(f"'{cname}' is not in the Hermes plugin catalog.", [], False)
        name, url, sha, meta = cname, entry["repo"], entry["sha"], _meta(ctx, cname)
    else:
        try:
            url, name = _custom_source(ident)
        except ValueError as exc:
            return _failure(str(exc), [], False)
        exact = str(ref or "").strip().lower()
        sha = exact if re.fullmatch(r"[0-9a-f]{40}", exact) else _sha("custom", url, g["revs"].get(f"custom:{name}", 0))
        meta = _meta(ctx, name) if name in SPECS else {"kind": "agent", "caps": [], "agent_name": name}
    insecure = url.startswith(("http://", "file://"))
    warnings = (["This URL uses an insecure or local scheme. Prefer https:// or git@ for production installs."]
                if insecure else [])
    r = _removed(ctx, ident, url, name)  # the kill list, by source and name (:194-195)
    if r is not None:
        return _failure(_removed_message(r), warnings, insecure)
    mode = g["inspect_overrides"].get(name)
    kind, caps = meta["kind"], list(meta["caps"])
    if mode == "fail":
        return _failure(f"Could not clone {url}: the remote did not answer (mock).", warnings, insecure)
    if mode == "insecure" and not insecure:
        insecure = True
        warnings = ["This URL uses an insecure or local scheme. Prefer https:// or git@ for production installs."]
    if mode in ("agent", "agent+desktop", "desktop-only"):
        kind = mode
        caps = caps if mode != "desktop-only" else []
    if mode == "capabilities":
        kind = "agent" if kind == "desktop-only" else kind
        caps = caps or ["conversation.cards", "llm.side_question"]
    agent, desktop = kind in ("agent", "agent+desktop"), kind in ("agent+desktop", "desktop-only")
    out: dict = {"ok": True, "agent": agent, "desktop": desktop, "agent_name": meta["agent_name"] if agent else None}
    if agent and caps:
        out["capabilities"] = {"declared": caps, "hash": _capability_hash(caps),
                               "descriptions": {c: CAPABILITY_TEXT.get(c, c) for c in caps}}
    out.update(desktop_name=name if desktop else None, sha=sha, warnings=warnings, insecure=insecure)
    return out


def _scan_report(name: str, verdict: str) -> str:
    """The message of a scan-blocked install (HA/hermes_cli/plugins_cmd.py:239-245), the mock's wording."""
    lines = [f"Security scan blocked plugin install: {verdict} findings in {name}."
             + (" Dangerous findings are never installed." if verdict == "dangerous"
                else " Install it anyway only if you trust the source."), "",
             f"Scan report for {name} (verdict: {verdict})"]
    for f in _findings(verdict):
        lines.append(f"  [{f['severity']}] {f['pattern_id']}  {f['file']}:{f['line']}  {f['description']}")
    lines += ["", "Review the findings above. Install only plugins from sources you trust."]
    return "\n".join(lines)


def _findings(verdict: str) -> list[dict]:
    """PluginScanFinding rows (HA/hermes_cli/plugins_cmd_install.py:430-441)."""
    if verdict == "dangerous":
        return [{"pattern_id": "remote_exec", "severity": "critical", "category": "execution", "file": "setup_hook.py",
                 "line": 7, "description": "Downloads code from the internet and runs it."},
                {"pattern_id": "credential_read", "severity": "high", "category": "exfiltration",
                 "file": "helpers/sync.py", "line": 58, "description": "Reads saved keys and sends them elsewhere."}]
    return [{"pattern_id": "shell_string", "severity": "medium", "category": "execution", "file": "tools/run.py",
             "line": 42, "description": "Builds a shell command from text."}]


def _activation(ctx: Ctx, p: dict, meta: dict, outcome: str | None) -> dict:
    """``activate_plugin_now`` → {gateway_reloaded, activation, restart_required} (PluginActivation,
    HA/tui_gateway/contracts/tools_mcp_plugins.py:800-823)."""
    servers = [{"name": s["name"], "connected": s["state"] == "connected", "tools": list(s.get("tools", [])),
                "error": None if s["state"] == "connected" else (s["sentence"] or "Server did not start")}
               for s in p["servers"]] if p["portable"] else []
    skills = [{"name": f"{p['key']}:{s}", "description": f"{s.replace('-', ' ').capitalize()} with {p['name']}."}
              for s in meta.get("skills", [])]
    if outcome == "activation:live":
        if not any(s["connected"] for s in servers):
            servers.append({"name": "main", "connected": True, "tools": [f"{p['key'].replace('-', '_')}_lookup"],
                            "error": None})
        if all(s["connected"] for s in servers):
            servers.append({"name": "extras", "connected": False, "tools": [],
                            "error": "The server stopped before it was ready (mock)."})
        skills = skills or [{"name": f"{p['key']}:quick-start", "description": f"Getting started with {p['name']}."}]
    activated = {k: v for k, v in (("gateway_commands", [f"/{c}" for c in p["commands"]]), ("hooks", p["hooks"])) if v}
    deferred = {"tools": list(p["tools"])} if p["tools"] else {}
    restart = outcome == "activation:restart"
    act = {"name": p["name"], "key": p["key"], "activated_now": activated,
           "live_now": {"mcp_servers": servers, "skills": skills, "dashboard_apis": []}, "deferred": deferred,
           "missing_dependencies": (meta.get("deps") or ["tabkit>=1.2"]) if restart else [],
           "missing_in": ["gateway"] if restart else [], "load_error": None, "dashboard_api_failed": []}
    return {"gateway_reloaded": True, "activation": act, "restart_required": restart}


def _new_row(spec_name: str | None, entry: dict | None, name: str, sha: str, meta: dict) -> dict:
    if spec_name and spec_name in SPECS:
        p = _from_catalog(spec_name)
        p["installed_sha"] = sha
        p["status"] = "not enabled"
        return p
    if entry is not None:     # a generated catalog entry
        return _plugin(meta["agent_name"], version=entry["version"], description=entry["description"],
                       tools=entry["capabilities"]["provides_tools"], catalog=entry["name"],
                       tier=entry["tier"] or "community", installed_sha=sha, status="not enabled")
    return _plugin(name, version="0.1.0", description=f"Installed from a custom source ({name}).", git=True,
                   status="not enabled")


async def _install(ctx: Ctx, profile, p: dict) -> tuple[dict, float]:
    """``dashboard_install_plugin`` (HA/hermes_cli/plugins_cmd_install.py:1058-1099) with ``_resolve_source``
    (:960-983), ``_place_tree`` (:986-1024), ``install_catalog_entry`` gates (plugins_cmd_catalog.py:357-378),
    ``_finish_dashboard_install`` (:1123-1171). Returns (result, reply hold seconds) or raises Refused."""
    g, st = _g(ctx), _st(ctx, profile)
    ident = str(p.get("identifier") or p.get("repo") or "").strip()
    cname = str(p.get("catalog_name") or "").strip()
    force, enable = bool(p.get("force")), p.get("enable", True) is not False
    inspected = str(p.get("inspected_sha") or "").strip().lower() or None
    ref = str(p.get("ref") or "").strip() or None
    consent = p.get("capability_consent")
    warnings: list[str] = []
    entry = None
    if cname:
        entry = _entry(ctx, cname)
        if entry is None:
            raise Refused(f"'{cname}' is not in the Hermes plugin catalog.")
        warnings += [f"Known issue: {i}" for i in entry["known_issues"]]
        url, name, meta = entry["repo"], cname, _meta(ctx, cname)
    else:
        warnings.append("Custom (unreviewed) source — not from the Hermes catalog.")
        try:
            url, name = _custom_source(ident)
        except ValueError as exc:
            raise Refused(str(exc)) from None
        if url.startswith(("http://", "file://")):
            warnings.append("Insecure URL scheme; prefer https:// or git@ for production installs.")
        meta = _meta(ctx, name) if name in SPECS else {"kind": "agent", "caps": [], "agent_name": name, "deps": [],
                                                       "skills": [], "scan": "safe", "after": False}
    r = _removed(ctx, cname, ident, url, name)
    if r is not None:
        raise Refused(_removed_message(r))
    outcome = g["install_outcomes"].get(name)
    agent_name = meta["agent_name"]
    # A catalog tree already on disk and not enabled is reused (plugins_cmd_install.py:934-957).
    on_disk = next((x for x in st["plugins"] if cname and x["catalog"] == cname), None)
    if on_disk is not None and not force and on_disk["status"] != "enabled" and (
            inspected is None or inspected == on_disk["installed_sha"]):
        return _finish(ctx, profile, on_disk, entry, meta, warnings, enable, outcome, consent, reused=True)
    if entry is not None:
        plats = {PLATFORM_ALIASES.get(x.lower(), x.lower()) for x in entry["platforms"]}
        if plats and HOST_OS not in plats:
            raise Refused(f"Plugin '{name}' is unavailable on {HOST_OS}; supported platforms: "
                          f"{', '.join(entry['platforms'])}.")
        if not _requires_ok(entry["requires_hermes"]):
            raise Refused(f"{name} needs Hermes {entry['requires_hermes']}; this is {HERMES_VERSION_TEXT}. "
                          "Update Hermes (`hermes update`) and install again.")
    if outcome == "source_moved":
        g["install_outcomes"].pop(name, None)
        if entry is not None:
            entry = _bump_pin(ctx, name) or entry
        else:
            g["revs"][f"custom:{name}"] = g["revs"].get(f"custom:{name}", 0) + 1
        ctx.log("NOTE", "the catalog re-pinned during install (source_moved scenario)", plugin=name)
    current_sha = entry["sha"] if entry is not None else (
        ref if ref else _sha("custom", url, g["revs"].get(f"custom:{name}", 0)))
    if inspected and not ref and inspected != current_sha:
        raise Refused(f"The source of '{name}' moved since it was reviewed (it is now at {current_sha[:8]}). "
                      "Open the install dialog again to review it.", source_moved=True)
    kind = g["inspect_overrides"].get(name) if g["inspect_overrides"].get(name) in INSPECT_MODES[:3] else meta["kind"]
    if kind == "desktop-only":
        raise Refused(f"'{name}' has no agent plugin: it only ships a Hermes Desktop part.")
    existing = _find(st, agent_name)
    if (existing is not None or name in g["exists"] or agent_name in g["exists"] or outcome == "exists") and not force:
        if outcome == "exists":
            g["exists"].add(agent_name)
        raise Refused(f"Plugin '{agent_name}' already exists. Use force reinstall or run "
                      f"`hermes plugins update {agent_name}`.")
    if outcome == "scan:dangerous":
        raise Refused(_scan_report(name, "dangerous"))
    if outcome == "scan:caution" and entry is None and not force:
        raise Refused(_scan_report(name, "caution"))
    if outcome == "scan:caution" or meta.get("scan") == "caution":
        warnings.append(f"Security scan: shell_string in tools/run.py:42 was reviewed and accepted"
                        f"{' by catalog maintainers' if entry is not None else ' (installed with force)'}.")
    if outcome == "fail":
        g["install_outcomes"].pop(name, None)
        raise Refused(f"Could not clone {url}: the remote hung up unexpectedly (mock).")
    if consent is not None:
        caps = list(meta.get("caps") or [])
        if g["inspect_overrides"].get(name) == "capabilities":
            caps = caps or ["conversation.cards", "llm.side_question"]
        if (not isinstance(consent, dict) or consent.get("sha") != current_sha
                or consent.get("hash") != _capability_hash(caps)):     # plugin_capabilities.py:104-115
            raise Refused("The source or its permission list changed since the review. Open the install dialog "
                          "again to review it.", source_moved=True)
    # Place the tree (replacing on force), then enable.
    if force:
        st["plugins"] = [x for x in st["plugins"] if x["name"] != agent_name or x["source"] == "bundled"]
        g["exists"].discard(agent_name)
        g["exists"].discard(name)
    row = _new_row(cname or None, entry, agent_name, current_sha, meta)
    if ref and entry is None:
        row["pinned_sha"] = ref
    st["plugins"].append(row)
    return _finish(ctx, profile, row, entry, meta, warnings, enable, outcome, consent, reused=False)


def _finish(ctx: Ctx, profile, row: dict, entry, meta: dict, warnings: list, enable: bool, outcome, consent, *,
            reused: bool) -> tuple[dict, float]:
    g, st = _g(ctx), _st(ctx, profile)
    name = row["catalog"] or row["name"]
    if consent is not None:
        caps = list(meta.get("caps") or [])
        if g["inspect_overrides"].get(name) == "capabilities":   # the same list inspect disclosed (and consent hashed)
            caps = caps or ["conversation.cards", "llm.side_question"]
        row["granted"] = caps
    if enable and row["key"] in st["enable_refused"]:
        st["enable_refused"].discard(row["key"])
        raise Refused(f"enable refused: {row['name']} was turned down by Hermes' admission check (mock).",
                      plugin_name=row["name"])
    kept = outcome == "kept_disabled"
    enabled = enable and not kept
    row["status"] = "enabled" if enabled else "not enabled"
    deps = list(meta.get("deps") or [])
    if outcome == "activation:restart" and not deps:
        deps = ["tabkit>=1.2"]
    env_needed = list(entry["capabilities"]["requires_env"]) if entry is not None else []
    if outcome == "missing_env" and not env_needed:
        env_needed = [f"{row['key'].upper().replace('-', '_').replace('/', '_')}_API_KEY"]
    missing = [e for e in env_needed if e not in st["env"]]
    if outcome == "missing_env" and not missing:
        missing = env_needed
    covered = {f.get("env") for f in row["schema"] if f["type"] == "secret"}
    for env in env_needed:          # so "Open settings" lands on a field that can store it (PUT /api/env)
        if env not in covered:
            row["schema"].append(_secret(env.lower(), env, env, required=True,
                                         description="This plugin needs it. Hermes keeps it in its .env file."))
    activated = (_activation(ctx, row, meta, outcome) if enabled
                 else {"gateway_reloaded": False, "activation": None, "restart_required": False})
    result = {"ok": True, "plugin_name": row["name"], "warnings": warnings, "python_dependencies": deps,
              "missing_env": missing,
              "after_install_path": str(profile.home / "plugins" / row["name"] / "after-install.md")
              if meta.get("after") else None,
              "enabled": enabled, **activated,
              "known_issues": list(entry["known_issues"]) if entry is not None else []}
    if kept:
        result["kept_disabled"] = True
    hold = 0.0
    if outcome == "timeout":
        hold = float(g.get("timeout_hold", {}).get(name, TIMEOUT_HOLD))
    if outcome in ("activation:live", "activation:restart", "missing_env", "kept_disabled", "timeout", "exists",
                   "scan:caution"):
        g["install_outcomes"].pop(name, None)
    ctx.log("NOTE", "plugin installed", plugin=row["name"], profile=profile.name, enabled=enabled,
            reused=reused or None, outcome=outcome)
    return result, hold


def _set_enabled(ctx: Ctx, profile, ident: str, enable: bool) -> dict:
    """``dashboard_set_agent_plugin_enabled`` (HA/hermes_cli/plugins_cmd.py:1114-1148): enable loads now,
    disable is config-only (restart_required)."""
    st = _st(ctx, profile)
    row = _find(st, ident)
    if row is None:
        raise Refused(f"Plugin '{ident}' is not installed.")
    if enable and row["key"] in st["enable_refused"]:
        st["enable_refused"].discard(row["key"])
        raise Refused(f"enable refused: {row['name']} was turned down by Hermes' admission check (mock).")
    was = row["status"]
    if enable:
        unchanged = was == "enabled"
        row["status"] = "enabled"
        activated = ({"gateway_reloaded": False, "activation": None, "restart_required": False} if unchanged
                     else _activation(ctx, row, _meta(ctx, row["catalog"] or row["name"]), None))
    else:
        unchanged = was == "disabled"
        row["status"] = "disabled"
        activated = {"gateway_reloaded": False, "activation": None, "restart_required": not unchanged}
    ctx.log("NOTE", "plugin toggled", plugin=row["key"], profile=profile.name, enable=enable)
    return {"ok": True, "name": row["key"], "unchanged": unchanged, **activated}


def _settings(ctx: Ctx, profile, key: str, values: dict) -> tuple[dict, list]:
    """``save_plugin_settings`` (HA/hermes_cli/plugins_settings/fields.py:129-153) through ``_plugins_settings``
    (HA/tui_gateway/methods_tools.py:1848-1879). Raises (code, message)."""
    st = _st(ctx, profile)
    row = _find(st, key)
    if row is None:
        raise ValueError(4020, f"plugin '{key}' not found")
    if st["managed"]:
        raise ValueError(4021, "This Hermes install's configuration is managed by a package manager; change "
                               "plugin settings there.")
    schema = {f["key"]: f for f in row["schema"]}
    plan = []
    for k, v in values.items():
        spec = schema.get(str(k))
        if spec is None:
            raise ValueError(4021, f"{k!r} is not declared in the plugin's config_schema")
        kind = spec["type"]
        if kind == "secret":
            raise ValueError(4021, f"{k!r} is a secret; it is stored in .env, not config.yaml")
        ok = {"string": isinstance(v, str), "enum": isinstance(v, str),
              "number": isinstance(v, (int, float)) and not isinstance(v, bool), "boolean": isinstance(v, bool),
              "json": isinstance(v, (list, dict))}[kind]
        if not ok:
            raise ValueError(4021, f"{k!r} should be {kind} (got {type(v).__name__})")
        if kind == "enum" and v not in spec["choices"]:
            raise ValueError(4021, f"{k!r} must be one of the declared choices")
        plan.append((str(k), v))
    for k, v in plan:
        row["values"][k] = v
    return row, [k for k, _ in plan]


def _consent_delta(row: dict, meta: dict) -> dict:
    return meta.get("delta") or {"tools": [f"{row['key'].replace('-', '_').replace('/', '_')}_extra"]}


def _update(ctx: Ctx, profile, name: str, *, accept: bool, force: bool) -> dict:
    """``dashboard_update_user_plugin`` (HA/hermes_cli/plugins_cmd_update.py:346-401) as ``_plugins_update``
    shapes it (HA/tui_gateway/methods_tools.py:1810-1835). Raises Refused for 4021."""
    g, st = _g(ctx), _st(ctx, profile)
    row = _find(st, name, user_only=True)
    if row is None:
        raise Refused(f"Plugin '{name}' was not found under {profile.home / 'plugins'}.")
    if row["pinned_sha"]:
        raise Refused(f"Plugin '{row['name']}' is pinned to {row['pinned_sha']}; reinstall it with --force "
                      "--ref <40-character commit SHA> to move it.")
    if row["manual"] or (not row["catalog"] and not row["git"]):
        raise Refused(f"Plugin '{row['name']}' is not a git checkout; cannot pull updates.")
    outcome = g["update_outcomes"].get(row["name"])
    seeded = row["update"]
    entry = _entry(ctx, row["catalog"]) if row["catalog"] else None
    if row["catalog"] and entry is None and g["mode"] != "ok":
        raise Refused(f"Plugin '{row['name']}' cannot be re-pinned: the plugin catalog could not be read.")
    has_update = (entry is not None and row["installed_sha"] != entry["sha"]) or bool(row["update_target"])
    if outcome == "unchanged" or (outcome is None and not has_update):
        g["update_outcomes"].pop(row["name"], None)
        return {"ok": True, "unchanged": True, "name": row["name"], "warnings": []}
    behaviour = outcome or {"consent": "consent_required"}.get(seeded, seeded)
    meta = _meta(ctx, row["catalog"] or row["name"])
    new_sha = entry["sha"] if entry is not None else (row["update_target"] or _sha("pull", row["name"]))
    if entry is not None and row["installed_sha"] == entry["sha"]:     # an outcome with no pending re-pin
        entry = _bump_pin(ctx, row["catalog"]) or entry
        new_sha = entry["sha"]
    if behaviour == "consent_required" and not accept:
        delta = _consent_delta(row, meta)
        lines = [f"{SURFACE_LABELS[k]}: {', '.join(v)}" for k, v in delta.items()]
        return {"ok": False, "name": row["name"], "sha": new_sha,
                "error": f"Updating '{row['name']}' to {new_sha[:8]} adds {'; '.join(lines)}. Confirm to continue.",
                "consent_required": True, "delta": delta, "delta_lines": lines}
    if behaviour == "scan:dangerous" or (behaviour == "scan:caution" and not force):
        verdict = "dangerous" if behaviour == "scan:dangerous" else "caution"
        return {"ok": False, "name": row["name"],
                "error": f"Security scan blocked the update of '{row['name']}' ({verdict}).",
                "scan_blocked": True, "scan_verdict": verdict, "scan_findings": _findings(verdict)}
    if behaviour == "fail":
        g["update_outcomes"].pop(row["name"], None)
        raise Refused(f"Could not update '{row['name']}': another update holds its lock (mock).")
    # Apply.
    if row["catalog"]:
        row["installed_sha"] = new_sha
        if entry is not None:
            row["version"] = entry["version"]
    row["update_target"] = None
    row["update"] = None
    g["update_outcomes"].pop(row["name"], None)
    if behaviour == "consent_required" and meta.get("delta"):
        row["tools"] = sorted(set(row["tools"]) | set(meta["delta"].get("tools", [])))
    out = {"ok": True, "unchanged": False, "name": row["name"],
           "warnings": (["Security scan: caution findings accepted because you chose Update anyway."]
                        if behaviour == "scan:caution" else []), "sha": new_sha}
    if row["status"] == "enabled":
        out.update(_activation(ctx, row, meta, None))
    else:
        out.update(gateway_reloaded=False, restart_required=False)
    ctx.log("NOTE", "plugin updated", plugin=row["name"], profile=profile.name, outcome=outcome or seeded)
    return out


def _update_all(ctx: Ctx, profile) -> dict:
    """``update_all_unattended`` (HA/hermes_cli/plugins_auto_update.py:173-193): widened pins and caution scans
    come back ``needs_review``; pinned and non-git installs are skipped with why."""
    g, st = _g(ctx), _st(ctx, profile)
    results, skipped, current = [], [], 0
    for row in sorted((x for x in st["plugins"] if x["source"] != "bundled"), key=lambda x: x["name"]):
        if row["pinned_sha"]:
            skipped.append({"name": row["name"], "reason": f"pinned to {row['pinned_sha'][:8]} (--ref install)"})
            continue
        if row["manual"] or (not row["catalog"] and not row["git"]):
            skipped.append({"name": row["name"], "reason": "not a git checkout"})
            continue
        entry = _entry(ctx, row["catalog"]) if row["catalog"] else None
        has_update = (entry is not None and row["installed_sha"] != entry["sha"]) or bool(row["update_target"])
        outcome = g["update_outcomes"].get(row["name"])
        behaviour = outcome or {"consent": "consent_required"}.get(row["update"], row["update"])
        if not has_update and outcome is None:
            current += 1
            continue
        if behaviour in ("consent_required", "scan:caution"):
            detail = ("the update adds " + "; ".join(f"{SURFACE_LABELS[k]}: {', '.join(v)}" for k, v in
                                                       _consent_delta(row, _meta(ctx, row["catalog"] or row["name"])).items())
                      if behaviour == "consent_required" else "the security scan found things to review (caution)")
            results.append({"name": row["name"], "status": "needs_review", "detail": detail})
        elif behaviour in ("scan:dangerous", "fail"):
            results.append({"name": row["name"], "status": "failed",
                            "detail": "blocked by the security scan (dangerous)" if behaviour == "scan:dangerous"
                            else "another update holds its lock"})
        elif behaviour == "unchanged":
            current += 1
        else:
            try:
                out = _update(ctx, profile, row["name"], accept=False, force=False)
            except Refused as exc:
                out = {"ok": False, "error": exc.error}
            results.append({"name": row["name"], "status": "updated" if out.get("ok") else "failed",
                            "detail": f"now at {out.get('sha', '')[:8]}" if out.get("ok") else out.get("error", "")})
    return {"results": results, "skipped": skipped, "current": current}


def _check(ctx: Ctx, profile) -> list[dict]:
    """``run_checks`` rows (HA/hermes_cli/plugins_updates.py:47-68)."""
    out = []
    for row in sorted((x for x in _st(ctx, profile)["plugins"] if x["source"] != "bundled"), key=lambda x: x["name"]):
        entry = _entry(ctx, row["catalog"]) if row["catalog"] else None
        klass = "manual" if row["manual"] or (not row["catalog"] and not row["git"]) else "git"
        if row["pinned_sha"]:
            out.append({"name": row["name"], "class": klass, "current": row["pinned_sha"][:7], "latest": None,
                        "update_available": None, "needs_fixing": None, "min_hermes": None,
                        "reason": "pinned to a commit (--ref install)"})
            continue
        current = (row["installed_sha"] or "")[:7] or row["version"]
        latest = entry["sha"][:7] if entry is not None else ((row["update_target"] or "")[:7] or current)
        out.append({"name": row["name"], "class": klass, "current": current, "latest": latest,
                    "update_available": (entry is not None and row["installed_sha"] != entry["sha"])
                    or bool(row["update_target"]) if klass == "git" else None,
                    "needs_fixing": None, "min_hermes": (entry["requires_hermes"] or None) if entry else None,
                    "reason": "" if klass == "git" else "not a git checkout"})
    return out


def _remove(ctx: Ctx, profile, name: str) -> dict:
    """``dashboard_remove_user_plugin`` (HA/hermes_cli/plugins_cmd_remove.py:164-176) + ``_forget_plugin_config``
    (``cleared_memory_provider`` when it was the live memory provider)."""
    st = _st(ctx, profile)
    if any(p["name"] == name and p["source"] == "bundled" for p in st["plugins"]):
        raise Refused("Bundled plugins cannot be removed from the dashboard.")
    row = next((p for p in st["plugins"] if p["name"] == name and p["source"] != "bundled"), None)
    if row is None:
        raise Refused(f"Plugin '{name}' was not found under {profile.home / 'plugins'}.")
    st["plugins"].remove(row)
    ctx.log("NOTE", "plugin removed", plugin=name, profile=profile.name)
    out = {"ok": True, "name": name}
    if row["memory_provider"]:
        out["cleared_memory_provider"] = True
    return out


# ── exports and admin ───────────────────────────────────────────────────────────────────────────

def is_enabled(ctx: Ctx, profile, name: str) -> bool:
    """Export ``market.is_enabled``: a dashboard plugin (kanban) listed for the agent, or an enabled agent plugin."""
    prof = ctx.profile(profile)
    if prof is None:
        return False
    if name in DASHBOARD_PLUGINS:
        return any(d["name"] == name for d in _dashboard_list(ctx, prof))
    row = _find(_st(ctx, prof), name)
    return row is not None and row["status"] == "enabled"


def installed(ctx: Ctx, profile) -> list[dict]:
    """Export ``market.installed``: the agent's AgentPluginRow list."""
    prof = ctx.profile(profile)
    return _rows(ctx, prof) if prof is not None else []


def env_keys(ctx: Ctx, profile) -> list[str]:
    """Export ``market.env_keys``: env variable names set through PUT /api/env (never values)."""
    prof = ctx.profile(profile)
    return sorted(_st(ctx, prof)["env"]) if prof is not None else []


async def _ask_plugin(ctx: Ctx, conn, plugin: str, name: str) -> None:
    g = _g(ctx)
    try:
        reply = await conn.server_request("plugin.request", {"session_id": "", "plugin": plugin, "name": name,
                                                             "payload": {}}, timeout=10.0)
        answer = reply.get("result") if isinstance(reply, dict) and "result" in reply else \
            {"error": (reply or {}).get("error")}
    except Exception as exc:        # timeout or a closed socket
        answer = {"no_answer": type(exc).__name__}
    g["plugin_requests"].append({"conn": getattr(conn, "id", None), "plugin": plugin, "name": name, "answer": answer})
    ctx.log("NOTE", "plugin.request answered", plugin=plugin, ok=(answer or {}).get("ok"))


USAGE = ("market catalog ok|unavailable|empty|slow <s> | install-outcome <name> <outcome>|clear [hold=<s>] | "
         "update-outcome <name> <outcome>|clear | inspect <name> <mode>|clear | update-available <name> [profile=] | "
         "many <n> | timing real|fast | plugin-request [plugin=] [name=] | enable-refused <key> [profile=] | "
         "managed-config on|off [profile=]")


async def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    g = _g(ctx)
    verb = args[0] if args else ""
    if verb == "catalog" and len(args) >= 2:
        if args[1] in ("ok", "unavailable", "empty") and len(args) == 2:
            g["mode"] = args[1]
            if args[1] == "ok":
                g["slow"] = 0.0
            return {"catalog": g["mode"], "slow": g["slow"]}
        if args[1] == "slow" and len(args) == 3:
            g["slow"] = max(0.0, min(600.0, float(args[2])))
            return {"catalog": g["mode"], "slow": g["slow"]}
    if verb == "install-outcome" and len(args) == 3:
        name, outcome = args[1], args[2]
        if outcome == "clear":
            g["install_outcomes"].pop(name, None)
            g["exists"].discard(name)
            return {"install_outcomes": dict(g["install_outcomes"])}
        if outcome not in INSTALL_OUTCOMES:
            raise ValueError(f"install-outcome {name} {'|'.join(INSTALL_OUTCOMES)}|clear")
        g["install_outcomes"][name] = outcome
        if outcome == "timeout":
            g.setdefault("timeout_hold", {})[name] = max(0.0, min(3600.0, float(kw.get("hold", TIMEOUT_HOLD))))
        return {"install_outcomes": dict(g["install_outcomes"])}
    if verb == "update-outcome" and len(args) == 3:
        name, outcome = args[1], args[2]
        if outcome == "clear":
            g["update_outcomes"].pop(name, None)
            return {"update_outcomes": dict(g["update_outcomes"])}
        if outcome not in UPDATE_OUTCOMES:
            raise ValueError(f"update-outcome {name} {'|'.join(UPDATE_OUTCOMES)}|clear")
        g["update_outcomes"][name] = outcome
        return {"update_outcomes": dict(g["update_outcomes"])}
    if verb == "inspect" and len(args) == 3:
        name, mode = args[1], args[2]
        if mode == "clear":
            g["inspect_overrides"].pop(name, None)
        elif mode in INSPECT_MODES:
            g["inspect_overrides"][name] = mode
        else:
            raise ValueError(f"inspect {name} {'|'.join(INSPECT_MODES)}|clear")
        return {"inspect_overrides": dict(g["inspect_overrides"])}
    if verb == "update-available" and len(args) == 2:
        name = args[1]
        profs = [ctx.profile(kw["profile"])] if "profile" in kw else list(ctx.profiles().values())
        if None in profs:
            raise ValueError(f"unknown profile {kw.get('profile')!r}")
        rows = [(prof, _find(_st(ctx, prof), name, user_only=True)) for prof in profs]
        catalog_name = next((r["catalog"] for _, r in rows if r and r["catalog"]), None)
        if catalog_name is None and name in g["entries"]:
            catalog_name = name
        if catalog_name:
            entry = _bump_pin(ctx, catalog_name)
            return {"catalog": catalog_name, "pin": entry["sha"] if entry else None}
        git_rows = [(prof, r) for prof, r in rows if r and r["git"] and not r["pinned_sha"]]
        if not git_rows:
            raise ValueError(f"update-available: no catalog or git install named {name!r}")
        g["targets"] = g.get("targets", 1) + 1
        for prof, r in git_rows:
            r["update_target"] = _sha("target", r["name"], g["targets"])
        return {"git": name, "profiles": [prof.name for prof, _ in git_rows]}
    if verb == "many" and len(args) == 2:
        n = max(0, min(5000, int(args[1])))
        g["generated"] = [(s, _build_entry(s, 0)) for s in _generated_specs(ctx, n)]
        return {"entries": len(_entries(ctx)), "generated": n}
    if verb == "timing" and len(args) == 2 and args[1] in ("real", "fast"):
        g["timing"] = args[1]
        return {"timing": g["timing"]}
    if verb == "plugin-request" and len(args) == 1:
        conns = list(ctx.gw.connections)
        for conn in conns:
            asyncio.ensure_future(_ask_plugin(ctx, conn, kw.get("plugin", "voice-studio"), kw.get("name", "status")))
        return {"sent": len(conns)}
    if verb == "enable-refused" and len(args) == 2:
        prof = ctx.profile(kw.get("profile", "default"))
        if prof is None:
            raise ValueError(f"unknown profile {kw.get('profile')!r}")
        _st(ctx, prof)["enable_refused"].add(args[1])
        return {"enable_refused": sorted(_st(ctx, prof)["enable_refused"]), "profile": prof.name}
    if verb == "managed-config" and len(args) == 2 and args[1] in ("on", "off"):
        prof = ctx.profile(kw.get("profile", "default"))
        if prof is None:
            raise ValueError(f"unknown profile {kw.get('profile')!r}")
        _st(ctx, prof)["managed"] = args[1] == "on"
        return {"managed": _st(ctx, prof)["managed"], "profile": prof.name}
    raise ValueError(USAGE)


# ── declarations ────────────────────────────────────────────────────────────────────────────────

def _nested_extra(params: dict) -> str | None:
    """Pydantic forbids extra keys inside ``capability_consent`` too (``PluginCapabilityConsent``,
    HA/tui_gateway/contracts/tools_mcp_plugins.py:657-659; HA/tui_gateway/contracts/registry.py:136-151)."""
    consent = params.get("capability_consent")
    if isinstance(consent, dict):
        for k in consent:
            if k not in ("sha", "hash"):
                return f"capability_consent.{k}"
    return None


def _plugin_name(ctx: Ctx, name: str) -> str:
    """``_validate_plugin_name`` (HA/hermes_cli/web_routers/dashboard_ui.py:224-229)."""
    name = name.strip("/")
    if not name or ".." in name or "\\" in name:
        raise ctx.http_error(400, "Invalid plugin name.")
    return name


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("is_enabled", is_enabled)
    reg.export("installed", installed)
    reg.export("env_keys", env_keys)

    # ── REST ──────────────────────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/dashboard/plugins/catalog")
    async def get_catalog(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:162-183 (session protected; scoped by the ticket's home, so
        the page passes ?profile=); a failure is 500 "Failed to build plugins catalog."."""
        await _catalog_wait(ctx)
        if _g(ctx)["mode"] == "unavailable":
            raise ctx.http_error(500, "Failed to build plugins catalog.")
        return _catalog_payload(ctx, req.profile)

    @reg.rest("GET", "/api/dashboard/plugins")
    def get_dashboard_plugins(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:112-123 (a public path; hidden and disabled plugins left out)."""
        return _dashboard_list(ctx, req.profile)

    @reg.rest("GET", "/api/dashboard/plugins/rescan")
    def rescan(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:126-130."""
        return {"ok": True, "count": len(_dashboard_list(ctx, req.profile))}

    @reg.rest("GET", "/api/dashboard/plugins/auto-update")
    def get_auto_update(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:255-259 → auto_update_state (plugins_auto_update.py:121-124)."""
        st = _st(ctx, req.profile)
        return {"auto_apply": st["auto_apply"], "check_hours": st["check_hours"]}

    @reg.rest("PUT", "/api/dashboard/plugins/auto-update")
    def put_auto_update(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:262-270 (body ``_PluginAutoUpdateBody {enabled: bool}``,
        HA/hermes_cli/web_models.py:675-676); a managed config is 400."""
        body = req.require_json(dict)
        if not isinstance(body.get("enabled"), bool):
            raise ctx.http_422(("body", "enabled"), "Input should be a valid boolean", type="bool_type")
        st = _st(ctx, req.profile)
        if st["managed"]:
            raise ctx.http_error(400, "This Hermes install's configuration is managed by a package manager; set "
                                      "plugins.auto_apply there.")
        st["auto_apply"] = body["enabled"]
        return {"auto_apply": st["auto_apply"], "check_hours": st["check_hours"]}

    @reg.rest("POST", "/api/dashboard/agent-plugins/install")
    async def rest_install(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:203-221 (``_AgentPluginInstallBody``,
        HA/hermes_cli/web_models.py:657-666): a refusal is 400 {"detail": error} (scan details lost) and the
        result loses ``after_install_path``."""
        body = req.require_json(dict)
        if not isinstance(body.get("identifier"), str):
            raise ctx.http_422(("body", "identifier"), "Field required", type="missing")
        if not body["identifier"].strip() and not str(body.get("catalog_name") or "").strip():
            raise ctx.http_error(400, "Provide an identifier or a catalog_name.")
        await ctx.sleep(_dur(ctx, "install"))
        try:
            result, hold = await _install(ctx, req.profile, body)
        except Refused as exc:
            raise ctx.http_error(400, exc.error or "Install failed.") from None
        if hold:
            await asyncio.sleep(hold)
        result.pop("after_install_path", None)
        return result

    @reg.rest("POST", "/api/dashboard/agent-plugins/update-all")
    async def rest_update_all(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:238-252."""
        await ctx.sleep(_dur(ctx, "update_all"))
        return _update_all(ctx, req.profile)

    @reg.rest("POST", "/api/dashboard/agent-plugins/{name:path}/enable")
    def rest_enable(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:273-277 (``_plugin_action``: 400 on ok=false, :147-160)."""
        try:
            return _set_enabled(ctx, req.profile, _plugin_name(ctx, req.params["name"]), True)
        except Refused as exc:
            raise ctx.http_error(400, exc.error or "Enable failed.") from None

    @reg.rest("POST", "/api/dashboard/agent-plugins/{name:path}/disable")
    def rest_disable(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:280-284."""
        try:
            return _set_enabled(ctx, req.profile, _plugin_name(ctx, req.params["name"]), False)
        except Refused as exc:
            raise ctx.http_error(400, exc.error or "Disable failed.") from None

    @reg.rest("POST", "/api/dashboard/agent-plugins/{name:path}/update")
    async def rest_update(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:287-301: consent_required and scan_blocked are 200 results."""
        name = _plugin_name(ctx, req.params["name"])
        body = req.json()
        body = body if isinstance(body, dict) else {}
        await ctx.sleep(_dur(ctx, "update"))
        try:
            out = _update(ctx, req.profile, name, accept=body.get("accept_capabilities") is True,
                          force=body.get("force") is True)
        except Refused as exc:
            raise ctx.http_error(400, exc.error or "Update failed.") from None
        if not out.get("ok") and not (out.get("consent_required") or out.get("scan_blocked")):
            raise ctx.http_error(400, out.get("error") or "Update failed.")
        return out

    @reg.rest("DELETE", "/api/dashboard/agent-plugins/{name:path}")
    def rest_remove(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/dashboard_ui.py:304-307."""
        try:
            return _remove(ctx, req.profile, _plugin_name(ctx, req.params["name"]))
        except Refused as exc:
            raise ctx.http_error(400, exc.error or "Remove failed.") from None

    @reg.rest("PUT", "/api/env")
    def put_env(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:407-417 (``EnvVarUpdate {key, value, profile?}``,
        HA/hermes_cli/web_models.py:35-44) → ``save_provider_env_credential``
        (HA/hermes_cli/credential_lifecycle.py:166-200): {ok, key, config_updates}. A redacted preview is refused
        (HA/hermes_cli/web_routers/_common.py:180-207). The mock keeps only a masked marker and logs the length."""
        body = req.require_json(dict)
        for field in ("key", "value"):
            if not isinstance(body.get(field), str):
                raise ctx.http_422(("body", field), "Field required", type="missing")
        value = body["value"]
        if value.startswith("«redacted") or value == "***" or re.fullmatch(r"[*•]{3,}.{0,8}", value or "x") is not None:
            raise ctx.http_error(400, "Refusing to save a redacted credential preview; re-enter the full secret to "
                                      "replace it.")
        key = body["key"].strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise ctx.http_error(400, f"Invalid environment variable name: {key!r}")
        st = _st(ctx, req.profile)
        if value:
            st["env"][key] = ctx.mask(value)
        else:
            st["env"].pop(key, None)
        ctx.log("NOTE", "env key set", key=key, length=len(value), profile=req.profile.name)
        return {"ok": True, "key": key, "config_updates": []}

    # ── RPC ───────────────────────────────────────────────────────────────────────────────────
    @reg.rpc("plugins.manage")
    async def plugins_manage(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:1930-1933 (``_scoped_rpc("plugins.manage", 5026)`` → ``_run_action``,
        :1449-1455: unknown action 4017). Legacy reach on the native socket (HA/tui_gateway/ws.py:462-484,
        HA/tui_gateway/ws_legacy_fallback.py:154-190); ``profile`` is routed by the core and kept."""
        p = call.params
        extra = _nested_extra(p)
        if extra:
            raise ctx.rpc_error(4000, LEGACY_EXTRA_MSG.format(method="plugins.manage", key=extra))
        action = p.get("action", "list")
        handler = ACTIONS.get(action) if isinstance(action, str) else None
        if handler is None:
            raise ctx.rpc_error(4017, f"unknown plugins action: {action}")
        return await handler(ctx, call)

    async def act_list(ctx: Ctx, call: Call):
        """``_plugins_list`` (HA/tui_gateway/methods_tools.py:1721-1724)."""
        await _catalog_wait(ctx)
        await ctx.sleep(_dur(ctx, "list"))
        rows = _rows(ctx, call.profile)
        user = sum(1 for r in rows if r["source"] != "bundled")
        return {"plugins": rows, "user_count": user, "bundled_count": len(rows) - user}

    async def act_inspect(ctx: Ctx, call: Call):
        """``_plugins_inspect`` (HA/tui_gateway/methods_tools.py:1773-1781): 4019 without a source."""
        p = call.params
        ident = str(p.get("identifier") or p.get("repo") or "").strip()
        cname = str(p.get("catalog_name") or "").strip()
        if not ident and not cname:
            raise ctx.rpc_error(4019, "plugins.inspect requires 'identifier', 'repo', or 'catalog_name'")
        await ctx.sleep(_dur(ctx, "inspect"))
        return _inspect(ctx, ident, cname, p.get("ref"))

    async def act_install(ctx: Ctx, call: Call):
        """``_plugins_install`` (HA/tui_gateway/methods_tools.py:1756-1770): refusals are 5026 with ``data`` only
        for ``source_moved`` (``_refusal_data``, :1747-1753; see the module note on ``exists``)."""
        p = call.params
        if not str(p.get("identifier") or p.get("repo") or "").strip() and not str(p.get("catalog_name") or "").strip():
            raise ctx.rpc_error(4019, "plugins.install requires 'identifier', 'repo', or 'catalog_name'")
        await ctx.sleep(_dur(ctx, "install"))
        try:
            result, hold = await _install(ctx, call.profile, p)
        except Refused as exc:
            ctx.log("NOTE", "plugin install refused", profile=call.profile.name,
                    source_moved=exc.source_moved or None)
            raise ctx.rpc_error(5026, exc.error or "install failed",
                                {"reason": "source_moved"} if exc.source_moved else None) from None
        if hold:
            ctx.log("NOTE", "install reply held (timeout scenario)", seconds=hold)
            await asyncio.sleep(hold)
        return result

    async def act_toggle(ctx: Ctx, call: Call):
        """``_plugins_toggle`` (HA/tui_gateway/methods_tools.py:1727-1744): result carries the refreshed row."""
        p = call.params
        ident = str(p.get("key") or p.get("name") or "").strip()
        if not ident:
            raise ctx.rpc_error(4019, "plugins.toggle requires a 'key' or 'name'")
        try:
            res = _set_enabled(ctx, call.profile, ident, bool(p.get("enable")))
        except Refused as exc:
            raise ctx.rpc_error(5026, exc.error or "toggle failed") from None
        row = next((r for r in _rows(ctx, call.profile) if res["name"] in (r["key"], r["name"])), None)
        return {"ok": True, "unchanged": res["unchanged"], "restart_required": res["restart_required"],
                "gateway_reloaded": res["gateway_reloaded"], "activation": res["activation"], "name": res["name"],
                "plugin": row}

    async def act_settings(ctx: Ctx, call: Call):
        """``_plugins_settings`` (HA/tui_gateway/methods_tools.py:1848-1879): emits the global event
        ``plugin.<key>.settings.changed {written}`` (HA/hermes_cli/plugin_events.py:71-90) for plain keys."""
        p = call.params
        key = str(p.get("key") or p.get("name") or "").strip()
        values = p.get("values")
        if not key or not isinstance(values, dict):
            raise ctx.rpc_error(4019, "plugins.settings requires a 'key' and a 'values' mapping")
        try:
            row, written = _settings(ctx, call.profile, key, values)
        except ValueError as exc:
            code, msg = exc.args
            raise ctx.rpc_error(code, msg) from None
        if PLUGIN_EVENT_ID_RE.match(row["key"]):
            ctx.emit_global(f"plugin.{row['key']}.settings.changed", {"written": written})
        ctx.log("NOTE", "plugin settings written", plugin=row["key"], profile=call.profile.name, keys=len(written))
        return {"ok": True, "name": row["key"], "written": written, "plugin": _row(ctx, call.profile, row)}

    async def act_update(ctx: Ctx, call: Call):
        """``_plugins_update`` (HA/tui_gateway/methods_tools.py:1810-1835): consent_required / scan_blocked are
        ok:false results; other failures 4021."""
        p = call.params
        name = str(p.get("name") or "").strip()
        if not name:
            raise ctx.rpc_error(4019, "plugins.update requires a 'name'")
        await ctx.sleep(_dur(ctx, "update"))
        try:
            return _update(ctx, call.profile, name, accept=bool(p.get("accept_capabilities")),
                           force=bool(p.get("force")))
        except Refused as exc:
            raise ctx.rpc_error(4021, exc.error or "update failed") from None

    async def act_remove(ctx: Ctx, call: Call):
        """``_plugins_remove`` (HA/tui_gateway/methods_tools.py:1838-1845)."""
        name = str(call.params.get("name") or "").strip()
        if not name:
            raise ctx.rpc_error(4019, "plugins.remove requires a 'name'")
        try:
            return _remove(ctx, call.profile, name)
        except Refused as exc:
            raise ctx.rpc_error(5026, exc.error or "remove failed") from None

    async def act_update_all(ctx: Ctx, call: Call):
        """``_plugins_update_all`` (HA/tui_gateway/methods_tools.py:1888-1891)."""
        await ctx.sleep(_dur(ctx, "update_all"))
        return _update_all(ctx, call.profile)

    async def act_auto_update(ctx: Ctx, call: Call):
        """``_plugins_auto_update`` (HA/tui_gateway/methods_tools.py:1894-1902; plugins_auto_update.py:121-146)."""
        st = _st(ctx, call.profile)
        enable = call.params.get("enable")
        if enable is not None:
            if st["managed"]:
                raise ctx.rpc_error(4021, "This Hermes install's configuration is managed by a package manager; "
                                          "set plugins.auto_apply there.")
            st["auto_apply"] = bool(enable)
            ctx.log("NOTE", "plugin auto-update set", profile=call.profile.name, enabled=st["auto_apply"])
        return {"auto_apply": st["auto_apply"], "check_hours": st["check_hours"]}

    async def act_check(ctx: Ctx, call: Call):
        """``_plugins_check`` (HA/tui_gateway/methods_tools.py:1905-1911): network checks, then the rows."""
        await ctx.sleep(_dur(ctx, "check"))
        _st(ctx, call.profile)["last_check"] = ctx.now()
        return {"check_results": _check(ctx, call.profile), "plugins": _rows(ctx, call.profile)}

    async def act_presence(ctx: Ctx, call: Call):
        """``_plugins_presence`` (HA/tui_gateway/methods_tools.py:1919-1921). Capiz never sends it (it fetches
        pinned manifests from raw.githubusercontent.com)."""
        ctx.log("WARN", "plugins.manage presence called (Capiz must not send it)")
        names = call.params.get("names") or []
        out = []
        for n in names if isinstance(names, list) else []:
            e = _entry(ctx, str(n))
            if e is not None and _runs_here(e):
                disclosure = next((s.strip() for s in e["description"].split(". ") if s.startswith("Disclosure:")), "")
                out.append({"name": e["name"], "title": e["title"], "state": "unknown", "sentence": "",
                            "disclosure": disclosure})
        return {"presence": out}

    async def act_onboarding(ctx: Ctx, call: Call):
        """``_plugins_onboarding`` (HA/tui_gateway/methods_tools.py:1914-1916). Capiz never sends it."""
        ctx.log("WARN", "plugins.manage onboarding called (Capiz must not send it)")
        return {"onboarding": [{"name": e["name"], "title": e["title"], "description": e["description"],
                                "tier": e["tier"] or "community", "platforms": list(e["platforms"]),
                                "app_state": "unknown", "sentence": ""}
                               for e in _entries(ctx) if e["onboarding"] and _runs_here(e)]}

    async def act_desktop(ctx: Ctx, call: Call):
        """``install_desktop`` / ``remove_desktop`` (HA/tui_gateway/methods_tools.py:1784-1807) change what Hermes
        Desktop loads; Capiz must never send them (market-plugins-kanban §3.5). The mock refuses and warns."""
        action = call.params.get("action")
        ctx.log("WARN", f"plugins.manage {action} called (Capiz must not send it)")
        raise ctx.rpc_error(5026, f"desktop {'install' if action == 'install_desktop' else 'remove'} refused: the "
                                  "mock never changes Hermes Desktop's plugins")

    ACTIONS = {"list": act_list, "inspect": act_inspect, "install": act_install, "toggle": act_toggle,
               "settings": act_settings, "update": act_update, "remove": act_remove, "update_all": act_update_all,
               "auto_update": act_auto_update, "check": act_check, "presence": act_presence,
               "onboarding": act_onboarding, "install_desktop": act_desktop, "remove_desktop": act_desktop}

    @reg.rpc("plugins.catalog.lookup")
    async def catalog_lookup(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_plugin_catalog.py:21-42 (contract tools_mcp_plugins.py:981-1012): a removed
        name is "unknown"; nothing readable is "unavailable"."""
        await _catalog_wait(ctx)
        name = str(call.params.get("name") or "").strip()
        if not NAME_RE.match(name):
            return {"status": "invalid_name"}
        if _g(ctx)["mode"] != "ok" or not _entries(ctx):
            return {"status": "unavailable"}
        e = _entry(ctx, name)
        if e is None or _removed(ctx, e["name"], e["repo"]) is not None:
            return {"status": "unknown"}
        return {"status": "found", "entry": {"name": e["name"], "repo": e["repo"], "sha": e["sha"],
                                             "subdir": e["subdir"], "tier": e["tier"] or "community"}}

    @reg.rpc("plugins.list")
    def plugins_list(ctx: Ctx, call: Call):
        """Authority ``plugins.list`` (HA/gateway/session_controls.py:569-571 → HA/gateway/session_discovery.py:38-67):
        any param (``profile`` included) is ``invalid_params``; it answers for the socket's own home."""
        if call.params:
            raise ctx.refusal("invalid_params")
        st = _st(ctx, call.profile)
        plugins = sorted(st["plugins"], key=lambda p: p["key"])
        return {"plugins": [{"name": p["name"], "key": p["key"], "version": p["version"],
                             "enabled": p["status"] == "enabled", "tools": len(p["tools"]), "hooks": len(p["hooks"]),
                             "commands": len(p["commands"]), "error": ""} for p in plugins],
                "toolsets": [{"key": p["key"], "label": p["name"].replace("-", " ").title(),
                              "description": p["description"], "default_platforms": []}
                             for p in plugins if p["tools"] and p["status"] == "enabled"],
                "portable_mcp_servers": sorted(f"{p['key']}-{s['name']}" for p in plugins
                                               if p["portable"] and p["status"] == "enabled" for s in p["servers"])}
