"""Memory (built-in notes, memory providers, curator, the config memory section) for the Stage 2 Memory page
(group ``memory``, unit M-memory).

Shapes follow analysis/stage2/memory-graph-inbox-library.md §2 and §5, checked against the Hermes 1.0.7 source
(``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only;
every handler docstring cites the file:line it imitates). Every fixture is invented. The memory text never
leaves this module except through the exports below (the Memory graph module serves it on
``/api/learning/graph`` and ``/api/learning/node``) and the provider secrets are stored as ``ctx.mask(...)``.

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home)
  GET    /api/memory?profile=                      {active, providers: [ProviderRow], builtin_files: {memory, user}}
                                                   (byte sizes, 0 when the file is missing); takes over the core route
  PUT    /api/memory/provider {provider}           {ok, active}; ""/default/builtin/built-in/none = built-in only;
                                                   400 "Unknown memory provider 'x'." / "… is not ready (needs
                                                   config). Configure it in the dashboard first."; 409 managed
  POST   /api/memory/reset {target}                {ok, deleted: [file names that existed]}; target all|memory|user;
                                                   400 bad target; 400 "… requires an explicit profile …" when
                                                   ?profile= is missing (destructive route, multiplex host); 500 on
                                                   ``memory reset fail``. Unlinks the files: the entries are gone
  GET    /api/memory/providers/{name}/config?surface=declared   {name, label, docs_url, fields: [Field]} (secrets
                                                   value "" + is_set); undeclared → fields []; bad name → 404
  GET    /api/memory/providers/{name}/config       (legacy, no surface) {name, label, fields, setup}
  PUT    /api/memory/providers/{name}/config?surface=declared {values}   {ok}; merges, blank secret = keep, blank
                                                   text = default, ACTIVATES the provider; 400 bad select/number/json,
                                                   404 undeclared, 409 managed
  PUT    /api/memory/providers/{name}/config {values}   (legacy) {ok, active}; 400 not ready, 404 not installed
  POST   /api/memory/providers/{name}/setup {values?}   synchronous (6 s × speed; ``memory setup slow`` 30 s)
                                                   {ok, provider, results: [{kind, name, status, command, returncode,
                                                   stdout, stderr}], status: ProviderRow|null}; 404 unknown, 409 managed
  GET    /api/memory/providers/{name}/oauth/status  {state: idle|pending|connected|error, connected, auth, detail?};
                                                   404 "<name> does not support OAuth connect" (hindsight)
  POST   /api/memory/providers/{name}/oauth/start   {ok, state: "pending"} (only ``oauthdemo`` supports OAuth)
  GET    /api/curator?profile=                     {enabled, paused, interval_hours, last_run_at, min_idle_hours,
                                                   stale_after_days, archive_after_days} (from the config's curator
                                                   section and the profile's curator state)
  PUT    /api/curator/paused {paused}              {ok, paused}; 422 bad body
  POST   /api/curator/run                          {ok, pid, name: "curator-run"} (spawned action; poll the core's
                                                   GET /api/actions/curator-run/status: lines grow for ~7 s × speed,
                                                   then exit 0 and last_run_at moves); 400 without ?profile=;
                                                   exit 1 when the curator is disabled or ``memory curator-run fail``
  GET    /api/config?profile=&include_defaults=    the merged config (``_*`` keys stripped, ``model`` flattened to a
                                                   string + ``model_context_length``). Secret-bearing like the real
                                                   one: the fixture holds one fake inline credential per profile
                                                   ("mock-…-redacted"). Never logged.
  PUT    /api/config {config, profile?, unset?}    {ok}; deep merge over the saved values; ``unset`` only entries of
                                                   personalities / agent.personalities (else 422); 409 managed
  Registered here (wave 2) because the Memory page needs the limits, layer switches and curator settings before
  M-agents exists; M-agents must not register GET/PUT /api/config again (the loader refuses a second
  registration). It hooks in through the optional exports ``agents.config_view(profile, doc) -> doc`` (called
  on every GET) and ``agents.config_saved(profile, doc)`` (called after every PUT), and can read/write the
  document through ``memory.config`` / ``memory.config_merge`` below.
RPC
  none (the memory pages use REST only; there is no memory RPC in 1.0.7, so coverage point 7 does not apply)
Events
  none: 1.0.7 has no event for the memories folder, the curator or provider settings (change_watcher.py:919-943)
Exports (``ctx.call("memory.<name>", profile, …)``; profile = a name or a Profile)
  cards(profile)                    the learning graph's ``memory[]`` cards: {source, timestamp, title, body,
                                    fingerprint}, MEMORY.md first (HA/agent/learning_graph.py:162-185)
  nodes(profile)                    the graph's memory nodes {id: "memory:<source>:<index>:<fingerprint>", label,
                                    kind: "memory", memorySource, timestamp, category: "memory", useCount: 0,
                                    state: "active", createdBy: "memory", pinned: false}
  chunks(profile) / entries(profile)   both files as the memory tool reads them: {"memory"|"user": {entries:
                                    [str], exists, mtime, file, limit, bytes}} (the reader M-memgraph uses)
  set_entries(profile, target, entries)   whole-file rewrite, target memory|user; {ok, entries} (the writer
                                    M-memgraph uses after its own resolve and budget check)
  rows(profile)                     one dict per entry: {id, source, file, target, index, local_index, text, title,
                                    body, fingerprint, timestamp}
  detail(profile, node_id)          {ok, kind: "memory", id, label, content} | {ok: false, message}   (node GET)
  edit_chunk(profile, node_id, content)   {ok, message: "updated memory in MEMORY.md"} | {ok: false, message}
                                    (empty body, stale id, "Replacement would put memory at 2,345/2,200 chars.
                                    Shorten the new content."); alias ``set_content``                 (node PUT)
  delete_chunk(profile, node_id)    {ok, message: "deleted memory from USER.md"} | {ok: false, message}; alias
                                    ``delete``                                                         (node DELETE)
  add_entry(profile, target, text)  append an entry as the agent's memory tool would (no budget check); target
                                    memory|user (or the graph's profile); returns the new chunk
  limits(profile) / usage(profile)  {memory: 2200, user: 1375} / {memory|user: {chars, limit, entries, bytes,
                                    exists}}
  config(profile) / config_raw(profile) / config_merge(profile, partial, unset=None)   the config document
Admin (``mock-admin "memory <verb> …"``; ``profile=`` defaults to bumble unless noted)
  provider-state ready|needs_config|unavailable|missing [profile=] [provider=]
                                    make that provider (default: the active one, else hindsight) the active one in
                                    that state: ready = installed + configured; needs_config = configured false;
                                    unavailable = dependencies missing (``setup`` fixes it); missing = configured in
                                    config.yaml but not installed
  curator running|paused|idle|disabled [profile=]   running = a curator-run that stays running (the last step is
                                    held) until ``curator idle``; paused/idle set the pause flag; disabled sets
                                    ``curator.enabled: false`` (a run then exits 1)
  curator-run fail|ok               the next curator run exits 1 with an error line (ok clears it)
  reset fail|ok                     the next reset that has a file to delete answers 500
  setup ok|fail|slow                how provider setup ends from now on (fail: a failed result row with stderr and
                                    ok:false; slow: 30 s × speed)
  provider-oauth <provider> auto|manual|approve|deny [profile=]   auto (default): a started flow connects on the
                                    second status poll; manual: it stays pending (the client's timeout path) until
                                    approve (connected, the provider becomes configured) or deny (error + detail)
  managed on|off                    config writes answer 409 with the managed-install message
  add <memory|user> [profile=] {"text": …}       the agent saved a memory (no budget check)
  rewrite <memory|user> <index> [profile=] {"text": …}   the agent rewrote an entry (old graph ids go stale)
  long-entry [profile=default] [target=memory]   adds a 1,300-character entry (graph body capped at 1,200, so the
                                    page's usage maths falls back to bytes)
  many <n> [profile=]               n more short entries over both files; limits raised so they still fit
  limits <memory_chars> <user_chars> [profile=]  writes memory.memory_char_limit / user_char_limit
  chunks|rows|usage [profile=] · detail <id> [profile=] · edit <id> [profile=] {"content": …} ·
  delete <id> [profile=]            run the exports (for tests and manual checks)
Fixtures
  bumble: MEMORY.md 8 entries (2,159 / 2,200 chars, 98%: any edit that lengthens an entry by > 41 chars is
  refused), USER.md 10 entries (1,357 / 1,375, 99%); a "# " heading entry, a two-line entry with an 80+ char first
  line (title cut with "…"), non-ASCII text (bytes > chars). Providers: hindsight active and ready (embedded mode,
  API key saved, undeclared llm_* keys kept in its config file), oauthdemo installed but inactive (needs config
  until OAuth connects or a key is saved). Curator: every 72 h (config override), last run ~55 h ago, 6 runs.
  default: MEMORY.md one entry (51 bytes), no USER.md, no providers (active ""), curator never run.
  Config: one fake inline credential per profile; bumble has two personalities (for ``unset``).
  Empty mode / profiles created later: no memory files, no providers, curator never run, config = defaults + model.
"""
from __future__ import annotations

import copy
import datetime
import hashlib
import re

from _api import Ctx, Registry, Req

GROUP = "memory"

ENTRY_DELIMITER = "\n§\n"                       # HA/tools/memory_tool_store.py:25
FILES = {"memory": "MEMORY.md", "user": "USER.md"}            # HA/hermes_cli/web_routers/ops.py:517
GRAPH_SOURCE = {"memory": "memory", "user": "profile"}        # HA/agent/learning_mutations.py:19-20
TARGET_OF_SOURCE = {"memory": "memory", "profile": "user"}
CORE_PROVIDER_NAMES = frozenset({"", "default", "builtin", "built-in", "none"})   # HA/agent/memory_provider.py:37-42
PROVIDER_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")           # memory_providers.py:46
TRUTHY = frozenset({"1", "true", "yes", "on"})                                # HA/utils/env.py:8
UNSETTABLE_CONFIG_BLOCKS = (("personalities",), ("agent", "personalities"))   # HA/hermes_cli/web_models.py:14
MANAGED_BY = "Homebrew"
STALE = "memory node id is stale — refresh the graph"                         # learning_mutations.py:59-75

# HA/hermes_cli/config_defaults.py:1254-1268 (memory) and 1440-1465 (curator); a trimmed, invented rest.
MEMORY_DEFAULTS = {"memory_enabled": True, "user_profile_enabled": True, "prefetch_spill_enabled": False,
                   "write_approval": False, "memory_char_limit": 2200, "user_char_limit": 1375,
                   "nudge_interval": 10, "provider": ""}
CURATOR_DEFAULTS = {"enabled": True, "interval_hours": 168, "min_idle_hours": 2, "stale_after_days": 14,
                    "archive_after_days": 30, "consolidate": False, "prune_builtins": False, "archive_ttl_days": 0,
                    "backup": {"enabled": True, "keep": 2}}
CONFIG_DEFAULTS = {
    "model": "", "agent": {"max_turns": 90, "reasoning_effort": "medium", "personalities": {}},
    "personalities": {}, "display": {"language": "", "show_reasoning": True, "streaming": True},
    "approvals": {"mode": "manual", "timeout": 60}, "terminal": {"backend": "local", "cwd": ""},
    "compression": {"enabled": True, "threshold": 0.5},
    "delegation": {"backend": "default", "model": "", "provider": "", "base_url": "", "api_key": ""},
    "memory": MEMORY_DEFAULTS, "curator": CURATOR_DEFAULTS, "timezone": "", "_config_version": 59,
}

# ── invented fixtures ─────────────────────────────────────────────────────────────────────────
BUMBLE_MEMORY = [
    "# Household routines\nBins go out on Tuesday evening: the grey bin every week, the green garden bin on even "
    "weeks and the blue recycling box on odd weeks. Collection moved to Wednesday mornings this spring, so the "
    "reminder now goes out at 19:00 on Tuesday. If a bank holiday falls in the week, check the council calendar first.",
    "Groceries come from the corner shop's Friday delivery slot. Keep the standing list short (milk, bread, eggs, "
    "fruit, oat drink) and ask before adding anything that costs more than £20. Substitutions are fine for fruit but "
    "never for the oat drink brand. Deliveries arrive between 08:00 and 10:00.",
    "Residents' association notes are filed under Documents/Association/<year>/<month>. Use the meeting-notes skill "
    "for the minutes, keep action items as a checklist at the end, and send the summary to the secretary only after "
    "the user has read it. Meetings are on the first Monday of the month.",
    "Boiler service is due every October. The engineer prefers a phone call to email and needs two working days' "
    "notice; the reminder should go out on 1 October with the engineer's number in it. Last service was in "
    "mid-October and the pressure was topped up then.",
    "When planning trips for the family, always check the school term dates and the dog sitter's availability before "
    "suggesting any dates\nThe sitter is the neighbour two doors down and is booked a week ahead. Long drives need a "
    "stop every two hours; ferries are preferred to flights for short hops.",
    "Thermostat schedule: 19 °C from 06:30 to 08:30 and from 17:00 to 22:00 on weekdays, 20 °C all day at weekends. "
    "Never set it above 21 °C without asking, and drop it to 15 °C when the house is empty for more than a day.",
    "Garden journal: log what was sown and harvested each week in the garden-journal skill. Tomatoes and runner beans "
    "did well last summer, courgettes did not (powdery mildew). Seed potatoes go in at the start of April; the water "
    "butt needs a clean every autumn.",
    "Reminders work best the evening before, not on the day itself, with one task per reminder and a short reason. "
    "Weekly digests go out on Sunday at 18:00 and should stay under ten lines, newest items first.",
]
BUMBLE_USER = [
    "Name: Sam. Prefers to be called by first name, and likes a friendly but brief tone rather than formal greetings "
    "or long sign-offs.",
    "Lives with partner Alex, two children (Mia, 9, and Leo, 6) and a spaniel called Biscuit who needs a walk at 07:00 "
    "and again at 17:30.",
    "Works from home Monday to Wednesday as a structural engineer; in the office on Thursday and Friday, usually home "
    "by 18:30 on those days.",
    "Vegetarian household. Leo is allergic to peanuts, so recipes, snacks and takeaway ideas must always avoid them, "
    "including peanut oil.",
    "Likes short answers with a bulleted summary at the end, written in British spelling and without exclamation marks "
    "or emoji in replies.",
    "Time zone Europe/London; uses 24-hour times and day-month dates. Weekends start on Saturday morning, not on "
    "Friday evening after work.",
    "Cycles at weekends; the usual route is about 40 km along the canal towpath, so a weather and wind check on "
    "Saturday at 08:00 helps.",
    "Learning Italian: enjoys a word of the day with one example sentence (e.g. «andiamo», let's go) and its gender "
    "where it has one.",
    "Does not want marketing emails summarised or forwarded, ever; newsletters from the school and the allotment "
    "society are always wanted.",
    "Birthday is in late May; no fuss, but a reminder to book a table at the Greek place two weeks ahead is welcome, "
    "for four people at 19:30.",
]
DEFAULT_MEMORY = ["Prefers metric units and short, plain-text replies."]
ADD_TEXT = {"memory": "Noted during a chat: the recycling centre opens at 09:00 on Sundays and closes at 16:00.",
            "user": "Prefers paper receipts to be scanned and filed by month."}
LONG_SENTENCES = (
    "The allotment plot is number 14, at the far end by the water trough.",
    "Rent is paid each January and the society meets in the hut on the second Saturday.",
    "Tools live in the green box; the padlock code is kept with the user, not in memory.",
    "Crop rotation runs in four beds: legumes, brassicas, roots, then potatoes and squash.",
    "Netting goes over the brassicas from May to stop the pigeons and the cabbage whites.",
    "Compost is turned every three weeks and the left bay is the one ready to use.",
)


def _field(key, label, kind="text", *, default="", description="", placeholder="", options=(), env_key=None,
           env_fallbacks=(), inline=False, group="", info=""):
    """A declared provider field (HA/plugins/memory/config_schema.py:43-75)."""
    return {"key": key, "label": label, "kind": kind, "default": default, "description": description,
            "placeholder": placeholder, "options": [{"value": v, "label": lab, "description": d} for v, lab, d in options],
            "env_key": env_key, "env_fallbacks": tuple(env_fallbacks), "inline": inline, "group": group, "info": info}


# Invented provider manifests and declared panels. Field keys follow the research doc's shape notes (§2.6); labels
# and descriptions are this mock's own words. No URL points at a real host.
PROVIDERS = {
    "hindsight": {
        "label": "Hindsight", "docs_url": "https://hindsight.docs.invalid/hermes",
        "description": "Long-term memory that recalls earlier chats, from a Hindsight server or an engine started "
                       "inside Hermes.",
        "pip": ["hindsight-client>=0.4", "hindsight-embed>=0.4"], "external": [], "required_env": [],
        "oauth": False, "configured_by": None,
        "fields": [
            _field("mode", "Mode", "select", default="cloud", inline=True, group="Connection",
                   description="Where memories are kept.",
                   options=(("cloud", "Cloud", "A hosted Hindsight account."),
                            ("local_external", "Local server", "A Hindsight server you run yourself."),
                            ("local_embedded", "Embedded", "An engine Hermes starts during chats."))),
            _field("api_key", "API key", "secret", env_key="HINDSIGHT_API_KEY", inline=True, group="Connection",
                   description="Needed for the cloud mode."),
            _field("api_url", "Server address", default="https://api.hindsight.invalid", group="Connection",
                   env_fallbacks=("HINDSIGHT_API_URL",), description="Only for a server you run yourself."),
            _field("bank_id", "Memory bank", default="hermes", inline=True, group="Banks",
                   description="The bank this agent writes to.",
                   info="Agents that share a bank also share what they remember."),
            _field("mirror_to_own_bank", "Also keep a private copy", "bool", default="false", group="Banks"),
            _field("additional_banks", "Extra banks to write", group="Banks", placeholder="family, work"),
            _field("recall_additional_banks", "Extra banks to recall from", group="Banks", placeholder="family"),
            _field("trusted_project_dirs", "Trusted project folders", group="Projects",
                   placeholder="~/Projects/garden, ~/Projects/house"),
            _field("recall_budget", "Recall budget", "select", default="mid", inline=True, group="Recall",
                   options=(("low", "Low", "Fewer, faster recalls."), ("mid", "Medium", "The default."),
                            ("high", "High", "More context per turn."))),
        ],
    },
    "oauthdemo": {
        "label": "OAuth demo", "docs_url": "https://oauthdemo.docs.invalid/",
        "description": "Mock-only memory provider that signs in with OAuth (for testing the connect flow).",
        "pip": ["oauthdemo-sdk>=1.2"], "required_env": ["OAUTHDEMO_API_KEY"], "oauth": True,
        "external": [{"name": "demo-sync", "install": "brew install demo-sync", "check": "demo-sync --version"}],
        "configured_by": "OAUTHDEMO_API_KEY",
        "fields": [
            _field("workspace", "Workspace", inline=True, group="Account", placeholder="home"),
            _field("api_key", "API key", "secret", env_key="OAUTHDEMO_API_KEY", group="Account",
                   description="Instead of signing in."),
            _field("sync_minutes", "Sync every (minutes)", "number", default="15", group="Sync"),
            _field("tags", "Tags (JSON)", "json", group="Sync", placeholder='["home"]'),
        ],
    },
}
LEGACY_KIND = {"text": "text", "secret": "secret", "select": "select", "bool": "boolean", "number": "number",
               "json": "text"}


# ── small helpers ─────────────────────────────────────────────────────────────────────────────

def _prof(ctx: Ctx, profile):
    prof = ctx.profile(profile)
    if prof is None:
        raise LookupError(f"unknown profile {profile!r}")
    return prof


def _iso(ts: float) -> str:
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat()


def _fingerprint(entry: str) -> str:
    """HA/agent/learning_graph.py:143-154: sha256 of the stripped entry text, first 12 hex."""
    return hashlib.sha256(entry.strip().encode("utf-8")).hexdigest()[:12]


def _parse_entries(raw: str) -> list[str]:
    """HA/tools/memory_tool_store.py:704-706: stripped, non-empty entries split on the full delimiter."""
    return [e for e in (x.strip() for x in raw.split(ENTRY_DELIMITER)) if e]


def _deep_merge(base, over):
    if not isinstance(base, dict) or not isinstance(over, dict):
        return copy.deepcopy(over)
    out = copy.deepcopy(base)
    for k, v in over.items():
        out[k] = _deep_merge(out[k], v) if isinstance(out.get(k), dict) and isinstance(v, dict) else copy.deepcopy(v)
    return out


def _normalize_provider(name) -> str:
    """HA/hermes_cli/web_server_memory.py:18-21."""
    value = str(name or "").strip()
    return "" if value.lower() in CORE_PROVIDER_NAMES else value


def _managed_message(action: str) -> str:
    """HA/hermes_cli/config.py:385-390, whitespace-joined as config_write_allowed_or_409 does (_common.py:110-121)."""
    return (f"Cannot {action}: this Hermes installation is managed by {MANAGED_BY}. "
            "Use your package manager to upgrade or reinstall Hermes.")


def _require_unmanaged(ctx: Ctx, action: str) -> None:
    if ctx.global_state()["managed"]:
        raise ctx.http_error(409, _managed_message(action))


def _explicit_profile(ctx: Ctx, req: Req, route: str) -> None:
    """HA/hermes_cli/web_routers/_common.py:65-89 (destructive_profile): the mock always serves default and
    bumble (multiplex), so an omitted ``?profile=`` is refused."""
    if not (req.query("profile") or "").strip():
        raise ctx.http_error(400, f"{route} requires an explicit profile: this backend serves several profiles, "
                                  "so an unnamed target would act on the wrong profile's data.")


def _body_field(ctx: Ctx, body: dict, key: str, type_, type_name: str, *, required=True, default=None):
    if key not in body:
        if required:
            raise ctx.http_422(("body", key), "Field required", type="missing")
        return default
    value = body[key]
    if type_ is bool:
        if isinstance(value, bool):
            return value
        if isinstance(value, int) and value in (0, 1):
            return bool(value)
        if isinstance(value, str) and value.strip().lower() in TRUTHY | {"0", "false", "no", "off", "f", "n", "t", "y"}:
            return value.strip().lower() in TRUTHY | {"t", "y"}
        raise ctx.http_422(("body", key), "Input should be a valid boolean", type="bool_type")
    if not isinstance(value, type_) or (type_ is int and isinstance(value, bool)):
        raise ctx.http_422(("body", key), f"Input should be a valid {type_name}", type=f"{type_name}_type")
    return value


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    return {"curator_run_fail": False, "reset_fail": False, "setup_mode": "ok", "managed": False, "oauth_mode": {}}


def _file(entries, mtime):
    return {"exists": entries is not None, "entries": list(entries or []), "mtime": mtime}


def _install(**values) -> dict:
    return {"deps": True, "importable": True, "force_needs_config": False, "oauth_connected": False,
            "values": dict(values)}


def seed(ctx: Ctx, profile, *, empty: bool):
    """Per-profile state. Times are relative to ctx.t0; bumble and default differ in every part."""
    t0 = ctx.t0
    config = {"_config_version": 59, "model": {"default": profile.model, "provider": profile.provider}}
    state = {
        "files": {"memory": _file(None, None), "user": _file(None, None)},
        "config": config, "providers": {}, "env": {}, "oauth": {},
        "curator": {"last_run_at": None, "last_run_duration_seconds": None, "last_run_summary": None,
                    "paused": False, "run_count": 0},
    }
    if empty:
        return state
    if profile.name == "default":
        state["files"]["memory"] = _file(DEFAULT_MEMORY, t0 - 9 * 86400)
        config["display"] = {"language": "en"}
        config["delegation"] = {"provider": "custom", "base_url": "http://delegate.invalid/v1",
                                "api_key": "mock-delegation-key-redacted"}
    elif profile.name == "bumble":
        state["files"]["memory"] = _file(BUMBLE_MEMORY, t0 - 3 * 3600)
        state["files"]["user"] = _file(BUMBLE_USER, t0 - 26 * 3600)
        config["memory"] = {"provider": "hindsight", "nudge_interval": 0}
        config["curator"] = {"interval_hours": 72}
        config["personalities"] = {"concise": "Answer in two or three sentences, then a short list.",
                                   "chef": "Talk like a patient cook explaining each step."}
        config["auxiliary"] = {"vision": {"provider": "custom", "api_key": "mock-vision-key-redacted"}}
        state["providers"] = {
            # Undeclared llm_* keys live in the same flat file; the declared panel must neither show nor drop them.
            "hindsight": _install(mode="local_embedded", llm_provider="openai-compatible", llm_model="mock-small-1",
                                  llm_base_url="http://model-server.invalid/v1", llm_api_key=ctx.mask("0" * 28)),
            "oauthdemo": _install(),
        }
        state["env"] = {"HINDSIGHT_API_KEY": ctx.mask("0" * 36)}
        state["curator"] = {"last_run_at": _iso(t0 - 55 * 3600), "last_run_duration_seconds": 3.42,
                            "last_run_summary": "auto: 1 marked stale", "paused": False, "run_count": 6}
    return state


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(_prof(ctx, profile))


# ── config document ───────────────────────────────────────────────────────────────────────────

def _merged_config(st: dict) -> dict:
    return _deep_merge(CONFIG_DEFAULTS, st["config"])


def _normalize_for_web(config: dict) -> dict:
    """HA/hermes_cli/web_server_config.py:520-532 + config_env.py:93-94: ``model`` dict → string plus
    ``model_context_length``; ``_*`` keys stripped."""
    out = dict(config)
    model = out.get("model")
    if isinstance(model, dict):
        ctx_len = model.get("context_length", 0)
        out["model"] = model.get("default", model.get("name", ""))
        out["model_context_length"] = ctx_len if isinstance(ctx_len, int) else 0
    else:
        out["model_context_length"] = 0
    return {k: v for k, v in out.items() if not str(k).startswith("_")}


def _mem_cfg(st: dict) -> dict:
    mem = _merged_config(st).get("memory")
    return mem if isinstance(mem, dict) else dict(MEMORY_DEFAULTS)


def _limit(st: dict, target: str) -> int:
    """HA/tools/memory_tool.py:56 (int of the config value, default 2200 / 1375)."""
    key, default = ("user_char_limit", 1375) if target == "user" else ("memory_char_limit", 2200)
    try:
        return int(_mem_cfg(st).get(key, default))
    except (TypeError, ValueError):
        return default


def _active(st: dict) -> str:
    return _normalize_provider(_mem_cfg(st).get("provider"))


def _set_raw(st: dict, path: tuple, value) -> None:
    node = st["config"]
    for key in path[:-1]:
        if not isinstance(node.get(key), dict):
            node[key] = {}
        node = node[key]
    node[path[-1]] = value


def _without_paths(config: dict, paths: list) -> dict:
    """HA/hermes_cli/web_routers/config_env.py (_without_paths): drop each entry before the merge."""
    result = copy.deepcopy(config)
    for path in paths:
        node = result
        for key in path[:-1]:
            child = node.get(key)
            if not isinstance(child, dict):
                break
            node = child
        else:
            for raw in [raw for raw in node if str(raw) == path[-1]]:
                del node[raw]
    return result


def _denormalize(st: dict, incoming: dict) -> dict:
    """HA/hermes_cli/web_server_config.py:1011-1040 (simplified): a string ``model`` goes back into the saved
    model dict; ``model_context_length`` becomes ``model.context_length`` (0 removes the override)."""
    cfg = dict(incoming)
    cfg.pop("_model_meta", None)
    ctx_sent = "model_context_length" in cfg
    ctx_len = cfg.pop("model_context_length", 0)
    try:
        ctx_len = int(ctx_len)
    except (TypeError, ValueError):
        ctx_len = 0
    model = cfg.get("model")
    if (isinstance(model, str) and model) or ctx_sent:
        saved = st["config"].get("model")
        saved = dict(saved) if isinstance(saved, dict) else {}
        if isinstance(model, str) and model:
            saved["default"] = model
        if ctx_sent:
            if ctx_len > 0:
                saved["context_length"] = ctx_len
            else:
                saved.pop("context_length", None)
        cfg["model"] = saved
    return cfg


def export_config(ctx: Ctx, profile) -> dict:
    """The document GET /api/config answers (defaults merged, normalized), before ``agents.config_view``."""
    return _normalize_for_web(_merged_config(_st(ctx, profile)))


def export_config_raw(ctx: Ctx, profile) -> dict:
    return copy.deepcopy(_st(ctx, profile)["config"])


def export_config_merge(ctx: Ctx, profile, partial: dict, unset=None) -> dict:
    """Deep-merge *partial* (web form) into the saved values like PUT /api/config, without the managed check."""
    st = _st(ctx, profile)
    st["config"] = _deep_merge(_without_paths(st["config"], list(unset or [])), _denormalize(st, partial or {}))
    return export_config(ctx, profile)


# ── memory files and the graph's view of them ─────────────────────────────────────────────────

def _bytes(f: dict) -> int:
    return len(ENTRY_DELIMITER.join(f["entries"]).encode("utf-8")) if f["exists"] else 0


def _cards(st: dict) -> list[dict]:
    """HA/agent/learning_graph.py:162-185 (_memory_cards): every entry is one card, MEMORY.md first; a missing
    file is skipped; the title strips leading '#'/' ' and is cut at 80 chars + '…'; the body at 1200 chars."""
    cards = []
    for target in ("memory", "user"):
        f = st["files"][target]
        if not f["exists"]:
            continue
        file_ts = int(f["mtime"])
        for idx, chunk in enumerate(f["entries"]):
            first = chunk.splitlines()[0].strip().lstrip("# ").strip()
            cards.append({"source": GRAPH_SOURCE[target], "timestamp": file_ts + idx,
                          "title": (first[:80] + "…") if len(first) > 80 else first, "body": chunk[:1200],
                          "fingerprint": _fingerprint(chunk)})
    return cards


def _node_id(card: dict, index: int) -> str:
    """HA/agent/learning_graph.py:157-159."""
    return f"memory:{card['source']}:{index}:{card['fingerprint']}"


def _parse_id(node_id) -> tuple[str, int, str]:
    """HA/agent/learning_mutations.py:26-37."""
    parts = str(node_id).split(":")
    try:
        if len(parts) not in (3, 4) or parts[0] != "memory" or parts[1] not in TARGET_OF_SOURCE:
            raise ValueError
        return parts[1], int(parts[2]), parts[3] if len(parts) == 4 else ""
    except ValueError as exc:
        raise ValueError(f"bad memory node id: {node_id!r}") from exc


def _locate(st: dict, node_id) -> tuple[str, list[str], int]:
    """HA/agent/learning_mutations.py:52-82: a fingerprinted id resolves by the entry's text, a legacy id by
    position (a profile card's local index is its global index minus the MEMORY.md card count)."""
    source, gidx, fingerprint = _parse_id(node_id)
    target = TARGET_OF_SOURCE[source]
    f = st["files"][target]
    if not f["exists"]:
        raise ValueError(f"{FILES[target]} not found")
    chunks = f["entries"]
    if fingerprint:
        local = next((i for i, chunk in enumerate(chunks) if _fingerprint(chunk) == fingerprint), None)
        if local is None:
            raise ValueError(STALE)
        return target, chunks, local
    cards = _cards(st)
    if not 0 <= gidx < len(cards):
        raise IndexError(f"memory index {gidx} out of range")
    if cards[gidx]["source"] != source:
        raise ValueError(STALE)
    local = gidx if source == "memory" else gidx - sum(1 for c in cards if c["source"] == "memory")
    if not 0 <= local < len(chunks):
        raise ValueError(STALE)
    return target, chunks, local


def _write_entries(ctx: Ctx, st: dict, target: str, entries: list[str]) -> None:
    """HA/tools/memory_tool_store.py:715-720: the file is the entries joined by the delimiter (re-parsed, so a
    replacement that contains the delimiter becomes two entries, as on disk)."""
    f = st["files"][target]
    f["entries"] = _parse_entries(ENTRY_DELIMITER.join(entries))
    f["exists"] = True
    f["mtime"] = ctx.now()


def _mutate(ctx: Ctx, st: dict, node_id, replacement: str | None) -> dict:
    """HA/agent/learning_mutations.py:85-119 (_mutate_memory) with the store's dedupe (memory_tool_store.py:375):
    the cap applies to a replace only, never to a removal."""
    source, _, _ = _parse_id(node_id)
    target = TARGET_OF_SOURCE[source]
    name = FILES[target]
    message = f"deleted memory from {name}" if replacement is None else f"updated memory in {name}"
    _, chunks, local = _locate(st, node_id)
    text = chunks[local].strip()
    entries = list(dict.fromkeys(st["files"][target]["entries"]))
    if text not in entries:
        return {"ok": False, "message": STALE}
    idx = entries.index(text)
    new = entries[:idx] + ([] if replacement is None else [replacement]) + entries[idx + 1:]
    limit = _limit(st, target)
    if replacement is not None and (total := len(ENTRY_DELIMITER.join(new))) > limit:
        return {"ok": False,
                "message": f"Replacement would put memory at {total:,}/{limit:,} chars. Shorten the new content."}
    _write_entries(ctx, st, target, new)
    ctx.log("NOTE", "entry " + ("deleted" if replacement is None else "replaced"), file=name,
            entries=len(st["files"][target]["entries"]))
    return {"ok": True, "message": message}


def _dispatch(fn, *args) -> dict:
    """HA/agent/learning_mutations.py:130-134: id and range errors become ``{ok: false, message}``."""
    try:
        return fn(*args)
    except (ValueError, IndexError) as exc:
        return {"ok": False, "message": str(exc)}


def export_cards(ctx: Ctx, profile) -> list[dict]:
    return _cards(_st(ctx, profile))


def export_nodes(ctx: Ctx, profile) -> list[dict]:
    """The memory half of build_learning_graph's nodes (HA/agent/learning_graph.py:239-246)."""
    return [{"id": _node_id(card, i), "label": card["title"], "kind": "memory", "memorySource": card["source"],
             "timestamp": card["timestamp"], "category": "memory", "useCount": 0, "state": "active",
             "createdBy": "memory", "pinned": False} for i, card in enumerate(_cards(_st(ctx, profile)))]


def export_rows(ctx: Ctx, profile) -> list[dict]:
    """One dict per entry in card order, with the graph id: {id, source, file, target, index, local_index, text,
    title, body, fingerprint, timestamp}."""
    st = _st(ctx, profile)
    out, counts = [], {"memory": 0, "user": 0}
    for i, card in enumerate(_cards(st)):
        target = TARGET_OF_SOURCE[card["source"]]
        local = counts[target]
        counts[target] += 1
        text = st["files"][target]["entries"][local]
        out.append({"id": _node_id(card, i), "source": card["source"], "file": FILES[target], "target": target,
                    "index": i, "local_index": local, "text": text, "title": card["title"], "body": card["body"],
                    "fingerprint": card["fingerprint"], "timestamp": card["timestamp"]})
    return out


def export_chunks(ctx: Ctx, profile) -> dict:
    """Both files as the memory tool reads them: {"memory"|"user": {entries: [str], exists, mtime, file, limit,
    bytes}} (a missing file has exists false and no entries). This is the reader M-memgraph uses."""
    st = _st(ctx, profile)
    return {target: {"entries": list(f["entries"]), "exists": f["exists"],
                     "mtime": int(f["mtime"]) if f["exists"] and f["mtime"] is not None else None,
                     "file": FILES[target], "limit": _limit(st, target), "bytes": _bytes(f)}
            for target, f in st["files"].items()}


def export_set_entries(ctx: Ctx, profile, target: str, entries) -> dict:
    """Whole-file rewrite (HA/tools/memory_tool_store.py:715-720), the writer M-memgraph uses after its own
    resolve / budget check (learning_mutations.py:85-119). ``target`` memory|user (or the graph's profile)."""
    st = _st(ctx, profile)
    target = _target(target)
    if not isinstance(entries, (list, tuple)) or not all(isinstance(e, str) for e in entries):
        return {"ok": False, "message": f"{FILES[target]} write failed"}
    _write_entries(ctx, st, target, list(entries))
    ctx.log("NOTE", "file rewritten", file=FILES[target], entries=len(st["files"][target]["entries"]))
    return {"ok": True, "entries": len(st["files"][target]["entries"])}


def export_detail(ctx: Ctx, profile, node_id) -> dict:
    """HA/agent/learning_mutations.py:145-148 (_memory_detail)."""
    st = _st(ctx, profile)

    def run():
        _, chunks, local = _locate(st, node_id)
        body = chunks[local].strip()
        return {"ok": True, "kind": "memory", "id": node_id, "label": body.splitlines()[0][:80], "content": body}
    return _dispatch(run)


def export_edit_chunk(ctx: Ctx, profile, node_id, content) -> dict:
    """HA/agent/learning_mutations.py:199-207 (_edit_memory): id errors win over the empty-body message."""
    st = _st(ctx, profile)

    def run():
        _parse_id(node_id)
        body = content.strip() if isinstance(content, str) else ""
        if not body:
            return {"ok": False, "message": "empty memory — use delete to remove it"}
        return _mutate(ctx, st, node_id, body)
    return _dispatch(run)


def export_delete_chunk(ctx: Ctx, profile, node_id) -> dict:
    """HA/agent/learning_mutations.py:180-181 (_delete_memory): removed for good (no archive)."""
    st = _st(ctx, profile)
    return _dispatch(lambda: _mutate(ctx, st, node_id, None))


def _target(value: str) -> str:
    target = TARGET_OF_SOURCE.get(value, value)
    if target not in FILES:
        raise ValueError(f"target must be memory or user, not {value!r}")
    return target


def export_add_entry(ctx: Ctx, profile, target: str, text: str) -> dict:
    """The agent's memory tool appending an entry (HA/tools/memory_tool_store.py add); no budget check here."""
    st = _st(ctx, profile)
    target = _target(target)
    body = (text or "").strip()
    if not body:
        raise ValueError("empty memory")
    _write_entries(ctx, st, target, list(st["files"][target]["entries"]) + [body])
    fp = _fingerprint(body)
    return next((c for c in export_rows(ctx, profile) if c["target"] == target and c["fingerprint"] == fp), {})


def export_limits(ctx: Ctx, profile) -> dict:
    st = _st(ctx, profile)
    return {"memory": _limit(st, "memory"), "user": _limit(st, "user")}


def export_usage(ctx: Ctx, profile) -> dict:
    st = _st(ctx, profile)
    out = {}
    for target, f in st["files"].items():
        out[target] = {"chars": len(ENTRY_DELIMITER.join(f["entries"])), "limit": _limit(st, target),
                       "entries": len(f["entries"]), "bytes": _bytes(f), "exists": f["exists"]}
    return out


# ── providers ─────────────────────────────────────────────────────────────────────────────────

def _setup_info(name: str, inst: dict | None) -> dict:
    """HA/hermes_cli/web_server_memory.py:51-90. A provider that is not found has no readable declaration, so it
    gets the invalid-declaration shape (75-82)."""
    d = PROVIDERS.get(name)
    if inst is None or d is None:
        return {"pip_dependencies": [], "python_dependencies_declared": True, "external_dependencies": [],
                "required_env": [], "dependencies_installed": False}
    return {"pip_dependencies": list(d["pip"]), "python_dependencies_declared": bool(d["pip"]),
            "external_dependencies": [dict(x) for x in d["external"]], "required_env": list(d["required_env"]),
            "dependencies_installed": bool(inst["deps"])}


def _configured(st: dict, name: str, inst: dict) -> bool:
    if inst.get("force_needs_config"):
        return False
    key = PROVIDERS[name]["configured_by"]
    return True if key is None else bool(inst.get("oauth_connected") or st["env"].get(key))


def _provider_rows(st: dict) -> list[dict]:
    """HA/hermes_cli/web_server_memory.py:321-377: discovered providers sorted by name; a configured provider
    that is not installed is listed as missing."""
    installed = {n: i for n, i in st["providers"].items() if n in PROVIDERS}
    active = _active(st)
    rows = []
    for name in sorted(set(installed) | ({active} if active else set())):
        inst = installed.get(name)
        if inst is None:
            rows.append({"name": name, "description": "Configured provider was not found.", "available": False,
                         "configured": False, "status": "missing", "setup": _setup_info(name, None)})
            continue
        setup = _setup_info(name, inst)
        available = bool(inst["importable"] and inst["deps"])
        configured = _configured(st, name, inst)
        if not setup["dependencies_installed"]:
            status = "unavailable"
        elif not configured or (not available and PROVIDERS[name]["fields"]):
            status = "needs_config"
        else:
            status = "ready" if available else "unavailable"
        rows.append({"name": name, "description": PROVIDERS[name]["description"], "available": available,
                     "configured": configured, "status": status, "setup": setup})
    return rows


def _row(st: dict, name: str) -> dict | None:
    return next((r for r in _provider_rows(st) if r["name"] == name), None)


def _require_ready(ctx: Ctx, st: dict, name: str) -> None:
    """HA/hermes_cli/web_server_memory.py:380-393."""
    if not name:
        return
    row = _row(st, name)
    if row is None:
        raise ctx.http_error(400, f"Unknown memory provider '{name}'.")
    if row["status"] != "ready":
        raise ctx.http_error(400, f"Memory provider '{name}' is not ready ({row['status'].replace('_', ' ')}). "
                                  "Configure it in the dashboard first.")


def _valid_name(ctx: Ctx, name: str) -> None:
    """memory_providers.py:49-51, 503-511."""
    if not PROVIDER_NAME_RE.fullmatch(name or ""):
        raise ctx.http_error(404, f"Unknown memory provider: {name}")


def _declared(st: dict, name: str) -> dict | None:
    """The provider's declared panel, if it is installed in this profile (get_provider_config_schema finds the
    plugin's config_schema.py by its directory; HA/plugins/memory/config_schema.py:93-104)."""
    return PROVIDERS.get(name) if name in st["providers"] else None


def _serialize(field: dict, value) -> str:
    """memory_providers.py:211-221."""
    if value is None:
        return field["default"]
    if field["kind"] == "bool":
        return "true" if (value.strip().lower() in TRUTHY if isinstance(value, str) else bool(value)) else "false"
    if field["kind"] == "json" and isinstance(value, (dict, list)):
        import json
        return json.dumps(value)
    return str(value)


def _declared_payload(st: dict, name: str) -> dict:
    """memory_providers.py:249-284 (flat_json storage): secrets value "" + is_set (env or stored); other fields
    their stored value or default, is_set = bool(value)."""
    d = PROVIDERS[name]
    data = st["providers"][name]["values"]
    fields = []
    for f in d["fields"]:
        entry = {k: f[k] for k in ("key", "label", "kind", "description", "info", "placeholder", "inline", "group")}
        entry["options"] = [dict(o) for o in f["options"]]
        if f["kind"] == "secret":
            entry["value"] = ""
            entry["is_set"] = bool(st["env"].get(f["env_key"]) or any(st["env"].get(k) for k in f["env_fallbacks"])
                                   or data.get(f["key"]))
            fields.append(entry)
            continue
        native = data.get(f["key"])
        if native is None:
            native = next((st["env"][k] for k in f["env_fallbacks"] if st["env"].get(k)), None)
        value = _serialize(f, native)
        if f["kind"] == "select" and value not in {o["value"] for o in f["options"]}:
            value = f["default"]
        entry["value"] = value
        entry["is_set"] = bool(value)
        fields.append(entry)
    return {"name": name, "label": d["label"], "docs_url": d["docs_url"], "fields": fields}


_UNSET = object()


def _coerce(field: dict, raw: str):
    """memory_providers.py:75-107 (_coerce_field_value): ValueError → 400 with its text."""
    import json
    value = (raw or "").strip()
    kind = field["kind"]
    if kind == "select":
        value = value or field["default"]
        if value not in {o["value"] for o in field["options"]}:
            raise ValueError(f"Invalid value for '{field['key']}'")
        return value
    if kind == "bool":
        return value.lower() in TRUTHY
    if not value:
        return _UNSET
    if kind == "number":
        try:
            number = float(value)
        except ValueError as exc:
            raise ValueError(f"Invalid number for '{field['key']}'") from exc
        return int(number) if number.is_integer() else number
    if kind == "json":
        try:
            parsed = json.loads(value)
        except (ValueError, TypeError) as exc:
            raise ValueError(f"Invalid JSON for '{field['key']}'") from exc
        if isinstance(parsed, (dict, list)):
            return parsed
        raise ValueError(f"'{field['key']}' must be a JSON object or array")
    return value


def _stringify(value) -> str:
    """memory_providers.py:287-295."""
    import json
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (dict, list)):
        return json.dumps(value)
    return str(value)


def _write_values(ctx: Ctx, st: dict, prof, name: str, values: dict) -> list[str]:
    """memory_providers.py:185-197 (_write_provider_flat) in the real order: non-blank secrets go to the env store
    first (masked here, length logged), then every submitted non-secret field is coerced (a bad value refuses
    the rest with 400, after the secret was saved, as in 1.0.7) and merged into the flat file; keys that are
    not in the panel are kept. Returns the changed keys (for the log)."""
    d = PROVIDERS[name]
    changed = []
    for f in d["fields"]:
        submitted = (values.get(f["key"]) or "").strip() if f["kind"] == "secret" else ""
        if submitted and f["env_key"]:
            st["env"][f["env_key"]] = ctx.mask(submitted)
            ctx.log("NOTE", "provider secret saved", provider=name, key=f["env_key"], length=len(submitted))
            changed.append(f["key"])
    natives = {f["key"]: _coerce(f, values[f["key"]]) for f in d["fields"]
               if f["kind"] != "secret" and f["key"] in values}
    data = st["providers"][name]["values"]
    for key, native in natives.items():
        if native is _UNSET:
            data.pop(key, None)
        else:
            data[key] = native
        changed.append(key)
    return changed


def _activate(st: dict, name: str) -> None:
    """memory_providers.py:315-322: saving a declared panel makes that provider active."""
    if _active(st) != name:
        _set_raw(st, ("memory", "provider"), name)


def _legacy_payload(st: dict, name: str) -> dict:
    """memory_providers.py:409-423 (legacy provider.config_schema() surface; not used by Desktop or Capiz)."""
    declared = _declared_payload(st, name)
    fields = []
    for f, d in zip(declared["fields"], PROVIDERS[name]["fields"]):
        fields.append({"key": f["key"], "label": f["label"], "kind": LEGACY_KIND[d["kind"]],
                       "description": f["description"], "placeholder": f["placeholder"], "required": False,
                       "value": f["value"], "is_set": f["is_set"], "options": f["options"], "url": "",
                       "when": None, "minimum": None, "maximum": None, "step": None})
    return {"name": name, "label": name.replace("_", " ").replace("-", " ").title(), "fields": fields,
            "setup": _setup_info(name, st["providers"][name])}


def _setup_results(name: str, inst: dict, mode: str) -> list[dict]:
    """memory_providers.py:325-406: one ``pip`` row (``hermes pm install``), then check → install → check per
    external dependency; ``no_declared_steps`` when there is nothing to do. Output is invented."""
    def row(kind, dep, status, command="", rc=None, out="", err=""):
        return {"kind": kind, "name": dep, "status": status, "command": command, "returncode": rc,
                "stdout": out, "stderr": err}
    d = PROVIDERS[name]
    results = []
    if d["pip"]:
        if mode == "fail" and not d["external"]:
            results.append(row("pip", name, "failed", "hermes pm install",
                               err=f"Could not prepare {d['pip'][-1]}: the package index did not answer (mock)."))
        else:
            results.append(row("pip", name, "installed", "hermes pm install"))
    for dep in d["external"]:
        if inst["deps"]:
            results.append(row("external_check", dep["name"], "already_installed", dep["check"], 0,
                               f"{dep['name']} 2.4.1"))
            continue
        results.append(row("external_check", dep["name"], "missing", dep["check"], 127,
                           err=f"/bin/bash: {dep['name']}: command not found"))
        if mode == "fail":
            results.append(row("external_install", dep["name"], "failed", dep["install"], 1,
                               err=f"Error: {dep['name']} is not available for this Mac (mock)."))
            continue
        results.append(row("external_install", dep["name"], "installed", dep["install"], 0,
                           f"==> Installing {dep['name']} (mock)\n==> Done"))
        results.append(row("external_check", dep["name"], "verified", dep["check"], 0, f"{dep['name']} 2.4.1"))
    return results or [row("setup", name, "no_declared_steps")]


def _oauth_flow(st: dict, name: str) -> dict:
    return st["oauth"].setdefault(name, {"state": "idle", "polls": 0, "detail": None})


def _oauth_view(st: dict, name: str, flow: dict) -> dict:
    """Desktop reads {state, connected, auth: "apikey"|"oauth", detail?} (memory-graph-inbox-library §2.2 M-R3;
    HA/hermes_cli/memory_oauth.py:65-75 returns the flow module's get_flow_status(); no 1.0.7 provider ships one,
    so the success shape is invented from the Desktop reader)."""
    key = PROVIDERS[name]["configured_by"]
    apikey = bool(key and st["env"].get(key))
    out = {"state": flow["state"], "connected": flow["state"] == "connected" or apikey,
           "auth": "oauth" if flow["state"] == "connected" else ("apikey" if apikey else None)}
    if flow["state"] == "error" and flow.get("detail"):
        out["detail"] = flow["detail"]
    return out


def _oauth_settle(st: dict, name: str, flow: dict, outcome: str) -> None:
    inst = st["providers"].get(name)
    if outcome == "connected":
        flow.update(state="connected", detail=None)
        if inst is not None:
            inst["oauth_connected"] = True
    else:
        flow.update(state="error", detail="Sign-in was declined in the browser.")
        if inst is not None:
            inst["oauth_connected"] = False


def _oauth_provider(ctx: Ctx, st: dict, name: str) -> None:
    """HA/hermes_cli/memory_oauth.py:13-23: a name that is not an identifier, or a provider without an
    ``oauth_flow`` module (not installed in this profile, or hindsight), is 404."""
    if not name.isidentifier():
        raise ctx.http_error(404, f"unknown memory provider {name!r}")
    if name not in st["providers"] or not PROVIDERS.get(name, {}).get("oauth"):
        raise ctx.http_error(404, f"{name} does not support OAuth connect")


# ── curator ───────────────────────────────────────────────────────────────────────────────────

def _bounded(cfg: dict, key: str, default: int) -> int:
    """HA/agent/curator.py:117-140 (_bounded_count): < 1 or junk falls back to the default."""
    try:
        value = int(cfg.get(key, default))
    except (TypeError, ValueError):
        return default
    return default if value < 1 else value


def _curator_cfg(st: dict) -> dict:
    cur = _merged_config(st).get("curator")
    return cur if isinstance(cur, dict) else dict(CURATOR_DEFAULTS)


def _curator_status(st: dict) -> dict:
    """HA/hermes_cli/web_routers/status.py:897-914 (+ HA/agent/curator.py:42-153)."""
    cfg = _curator_cfg(st)
    try:
        idle = float(cfg.get("min_idle_hours", 2))
    except (TypeError, ValueError):
        idle = 2.0
    return {"enabled": bool(cfg.get("enabled", True)), "paused": bool(st["curator"]["paused"]),
            "interval_hours": _bounded(cfg, "interval_hours", 168), "last_run_at": st["curator"]["last_run_at"],
            "min_idle_hours": idle, "stale_after_days": _bounded(cfg, "stale_after_days", 14),
            "archive_after_days": _bounded(cfg, "archive_after_days", 30)}


def _agent_skill_count(ctx: Ctx, prof) -> int:
    rows = ctx.call_optional("skills.list", prof, default=None)
    if isinstance(rows, list):
        return sum(1 for r in rows if isinstance(r, dict) and r.get("created_by") in ("agent", "learn"))
    return 3 if prof.name == "bumble" else 1


def _spawn_curator(ctx: Ctx, prof) -> dict:
    """The child ``hermes -p <profile> curator run`` (HA/hermes_cli/curator.py:148-188 output, paraphrased where
    the summary comes from the review); a successful run bumps last_run_at / run_count
    (HA/agent/curator.py:969-975)."""
    st = ctx.state(prof)
    g = ctx.global_state()
    cfg = _curator_cfg(st)
    n = _agent_skill_count(ctx, prof)
    if not cfg.get("enabled", True):
        lines, exit_code = ["curator: disabled via config; enable with `curator.enabled: true`"], 1
    else:
        lines = ["curator: running review pass..."]
        if not cfg.get("consolidate", False):
            lines.append("curator: consolidation is off — running prune-only (deterministic stale/archive). Pass "
                         "--consolidate or set `curator.consolidate: true` to enable the LLM merge pass.")
        lines += ["curator: reading skill usage records",
                  f"curator: {n} agent-made skill(s) checked (stale after {_bounded(cfg, 'stale_after_days', 14)} "
                  f"days, archive after {_bounded(cfg, 'archive_after_days', 30)} days)"]
        if g["curator_run_fail"]:
            g["curator_run_fail"] = False
            lines.append("error: curator review failed: could not update skills/.usage.json (mock failure)")
            exit_code = 1
        else:
            lines += ["curator: auto: no changes", f"auto: checked={n} stale=0 archived=0 reactivated=0"]
            exit_code = 0
    started = ctx.now()
    done = {"applied": False}

    def on_change(job):
        if job.running or done["applied"]:
            return
        done["applied"] = True
        if job.state == "done" and job.exit_code == 0:
            cur = ctx.state(prof)["curator"]
            cur.update(last_run_at=_iso(ctx.now()), run_count=int(cur.get("run_count") or 0) + 1,
                       last_run_summary="auto: no changes",
                       last_run_duration_seconds=round(ctx.now() - started, 2))

    return ctx.actions.spawn("curator-run", prof, lines, exit_code=exit_code, step_s=1.2, on_change=on_change)


# ── admin ─────────────────────────────────────────────────────────────────────────────────────

ADMIN_USAGE = ("memory provider-state ready|needs_config|unavailable|missing [profile=] [provider=] | "
               "curator running|paused|idle|disabled [profile=] | curator-run fail|ok | reset fail|ok | "
               "setup ok|fail|slow | provider-oauth <provider> auto|manual|approve|deny [profile=] | managed on|off | "
               "add <memory|user> [profile=] {text} | rewrite <memory|user> <index> [profile=] {text} | "
               "long-entry [profile=] [target=] | many <n> [profile=] | limits <memory> <user> [profile=] | "
               "chunks|rows|usage|detail|edit|delete …")


def _admin_profile(ctx: Ctx, kw: dict, default: str = "bumble"):
    prof = ctx.profile(kw.get("profile", default))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    return prof


def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    g = ctx.global_state()
    verb, rest = (args[0], args[1:]) if args else ("", [])
    text = (kw.get("json") or {}).get("text") if isinstance(kw.get("json"), dict) else None

    if verb == "provider-state" and len(rest) == 1 and rest[0] in ("ready", "needs_config", "unavailable", "missing"):
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        name = kw.get("provider") or _active(st) or "hindsight"
        if name not in PROVIDERS:
            raise ValueError(f"unknown mock provider {name!r} (hindsight, oauthdemo)")
        state = rest[0]
        if state == "missing":
            st["providers"].pop(name, None)
        else:
            inst = st["providers"].setdefault(name, _install(mode="cloud") if name == "hindsight" else _install())
            inst.update(deps=state != "unavailable", importable=state != "unavailable",
                        force_needs_config=state == "needs_config")
            if state == "ready" and PROVIDERS[name]["configured_by"] and not _configured(st, name, inst):
                inst["oauth_connected"] = True
        _set_raw(st, ("memory", "provider"), name)
        return {"profile": prof.name, "active": name, "status": (_row(st, name) or {}).get("status")}

    if verb == "curator" and len(rest) == 1 and rest[0] in ("running", "paused", "idle", "disabled"):
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        mode = rest[0]
        if mode == "disabled":
            _set_raw(st, ("curator", "enabled"), False)
            return {"profile": prof.name, "curator": _curator_status(st)}
        _set_raw(st, ("curator", "enabled"), True)
        st["curator"]["paused"] = mode == "paused"
        out = {"profile": prof.name}
        if mode == "running":
            ctx.jobs.held.add("curator-run")      # same as the generic ``jobs hold curator-run``
            job = ctx.jobs.latest("curator-run")
            if job is None or not job.running:
                out["spawned"] = _spawn_curator(ctx, prof)
            out["running"] = True
        elif mode == "idle":
            ctx.jobs.held.discard("curator-run")   # a held run finishes now
        out["curator"] = _curator_status(st)
        return out

    if verb == "curator-run" and rest in (["fail"], ["ok"]):
        g["curator_run_fail"] = rest[0] == "fail"
        return {"curator_run_fail": g["curator_run_fail"]}
    if verb == "reset" and rest in (["fail"], ["ok"]):
        g["reset_fail"] = rest[0] == "fail"
        return {"reset_fail": g["reset_fail"]}
    if verb == "setup" and len(rest) == 1 and rest[0] in ("ok", "fail", "slow"):
        g["setup_mode"] = rest[0]
        return {"setup_mode": g["setup_mode"]}
    if verb == "managed" and rest in (["on"], ["off"]):
        g["managed"] = rest[0] == "on"
        return {"managed": g["managed"]}

    if verb == "provider-oauth" and len(rest) == 2 and rest[1] in ("auto", "manual", "approve", "deny"):
        name, action = rest
        if not PROVIDERS.get(name, {}).get("oauth"):
            raise ValueError(f"{name} does not support OAuth connect (only oauthdemo does)")
        if action in ("auto", "manual"):
            g["oauth_mode"][name] = action
            return {"provider": name, "mode": action}
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        flow = _oauth_flow(st, name)
        if flow["state"] != "pending":
            raise ValueError(f"no pending OAuth flow for {name} in {prof.name} (state {flow['state']})")
        _oauth_settle(st, name, flow, "connected" if action == "approve" else "error")
        return {"provider": name, "profile": prof.name, "status": _oauth_view(st, name, flow)}

    if verb == "add" and len(rest) == 1:
        prof = _admin_profile(ctx, kw)
        target = _target(rest[0])
        return {"added": export_add_entry(ctx, prof, target, text or ADD_TEXT[target])}
    if verb == "rewrite" and len(rest) == 2:
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        target = _target(rest[0])
        entries = list(st["files"][target]["entries"])
        idx = int(rest[1])
        if not 0 <= idx < len(entries):
            raise ValueError(f"{FILES[target]} has {len(entries)} entries")
        entries[idx] = (text or entries[idx] + " (checked)").strip()
        _write_entries(ctx, st, target, entries)
        chunk = next((c for c in export_rows(ctx, prof) if c["target"] == target and c["local_index"] == idx), {})
        return {"rewritten": chunk.get("id")}
    if verb == "long-entry" and not rest:
        prof = _admin_profile(ctx, kw, "default")
        target = _target(kw.get("target", "memory"))
        body, i = "Allotment notes:", 0
        while len(body) < 1300:
            body += " " + LONG_SENTENCES[i % len(LONG_SENTENCES)]
            i += 1
        return {"added": export_add_entry(ctx, prof, target, body[:1300].rstrip())}
    if verb == "many" and len(rest) == 1:
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        n = max(0, min(500, int(rest[0])))
        rng = ctx.rng(prof.name, "many")
        things = ["the bike lights", "the library books", "the car tax", "the dentist", "the window cleaner",
                  "the school trip form", "the smoke alarms", "the spare keys", "the boiler pressure", "the plants"]
        for i in range(n):
            target = "memory" if i % 2 == 0 else "user"
            st["files"][target]["entries"].append(f"Note {i + 1}: remember {rng.choice(things)} ({i % 7 + 1} days).")
            st["files"][target]["exists"] = True
            st["files"][target]["mtime"] = ctx.now()
        for target, key in (("memory", "memory_char_limit"), ("user", "user_char_limit")):
            chars = len(ENTRY_DELIMITER.join(st["files"][target]["entries"]))
            if chars > _limit(st, target):
                _set_raw(st, ("memory", key), chars + 200)
        return {"profile": prof.name, "cards": len(_cards(st)), "limits": export_limits(ctx, prof)}
    if verb == "limits" and len(rest) == 2:
        prof = _admin_profile(ctx, kw)
        st = ctx.state(prof)
        _set_raw(st, ("memory", "memory_char_limit"), int(rest[0]))
        _set_raw(st, ("memory", "user_char_limit"), int(rest[1]))
        return {"profile": prof.name, "limits": export_limits(ctx, prof)}

    if verb == "chunks" and not rest:
        return {"chunks": export_chunks(ctx, _admin_profile(ctx, kw))}
    if verb == "rows" and not rest:
        return {"rows": export_rows(ctx, _admin_profile(ctx, kw))}
    if verb == "usage" and not rest:
        return {"usage": export_usage(ctx, _admin_profile(ctx, kw)), "limits": export_limits(ctx, _admin_profile(ctx, kw))}
    if verb == "detail" and len(rest) == 1:
        return export_detail(ctx, _admin_profile(ctx, kw), rest[0])
    if verb == "edit" and len(rest) == 1:
        content = (kw.get("json") or {}).get("content") if isinstance(kw.get("json"), dict) else None
        return export_edit_chunk(ctx, _admin_profile(ctx, kw), rest[0], content if content is not None else "")
    if verb == "delete" and len(rest) == 1:
        return export_delete_chunk(ctx, _admin_profile(ctx, kw), rest[0])
    raise ValueError(ADMIN_USAGE)


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed)
    reg.admin(admin)
    for name, fn in (("cards", export_cards), ("nodes", export_nodes), ("chunks", export_chunks),
                     ("entries", export_chunks), ("rows", export_rows), ("set_entries", export_set_entries),
                     ("detail", export_detail), ("edit_chunk", export_edit_chunk), ("set_content", export_edit_chunk),
                     ("delete_chunk", export_delete_chunk), ("delete", export_delete_chunk),
                     ("add_entry", export_add_entry), ("limits", export_limits), ("usage", export_usage),
                     ("config", export_config), ("config_raw", export_config_raw),
                     ("config_merge", export_config_merge)):
        reg.export(name, fn)

    @reg.rest("GET", "/api/memory", override=True)
    def get_memory(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py:520-533: active provider (core names normalize to ""), discovered
        providers (web_server_memory.py:335-377) and the two files' sizes in bytes (0 when missing)."""
        st = ctx.state(req.profile)
        return {"active": _active(st), "providers": _provider_rows(st),
                "builtin_files": {"memory": _bytes(st["files"]["memory"]), "user": _bytes(st["files"]["user"])}}

    @reg.rest("PUT", "/api/memory/provider")
    def put_provider(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py:536-555 (body MemoryProviderSelect, web_models.py:486-487): 409 managed,
        then the readiness check (web_server_memory.py:380-393), then memory.provider in config.yaml."""
        body = req.require_json(dict)
        provider = _normalize_provider(_body_field(ctx, body, "provider", str, "string"))
        st = ctx.state(req.profile)
        _require_unmanaged(ctx, f"save memory provider {provider}")
        _require_ready(ctx, st, provider)
        _set_raw(st, ("memory", "provider"), provider)
        ctx.log("NOTE", "provider set", profile=req.profile.name, provider=provider or "built-in")
        return {"ok": True, "active": provider}

    @reg.rest("POST", "/api/memory/reset")
    def reset(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py:558-578 (body MemoryReset, web_models.py:489-490): 400 bad target,
        400 without an explicit profile (_common.py:65-89), unlink each targeted file that exists (no backup)."""
        body = req.require_json(dict)
        target = _body_field(ctx, body, "target", str, "string", required=False, default="all")
        target = (target or "all").strip().lower()
        if target not in ("all", "memory", "user"):
            raise ctx.http_error(400, "target must be all, memory, or user")
        _explicit_profile(ctx, req, "POST /api/memory/reset")
        st = ctx.state(req.profile)
        g = ctx.global_state()
        deleted = []
        for key in ("memory", "user"):
            f = st["files"][key]
            if target in ("all", key) and f["exists"]:
                if g["reset_fail"]:
                    g["reset_fail"] = False
                    raise ctx.http_error(500, f"Could not delete {FILES[key]}: [Errno 13] Permission denied")
                st["files"][key] = _file(None, None)
                deleted.append(FILES[key])
        ctx.log("NOTE", "reset", profile=req.profile.name, target=target, deleted=len(deleted))
        return {"ok": True, "deleted": deleted}

    @reg.rest("GET", "/api/memory/providers/{name}/config")
    def get_provider_config(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/memory_providers.py:514-532: ``surface=declared`` → the declared panel
        (249-284) or ``{name, label: name, docs_url: "", fields: []}``; legacy → 409-423 or the not-found shape."""
        name = req.params["name"]
        _valid_name(ctx, name)
        st = ctx.state(req.profile)
        if req.query("surface") == "declared":
            if _declared(st, name) is None:
                return {"name": name, "label": name, "docs_url": "", "fields": []}
            return _declared_payload(st, name)
        if _declared(st, name) is None:
            return {"name": name, "label": name, "fields": [], "setup": _setup_info(name, None)}
        return _legacy_payload(st, name)

    @reg.rest("PUT", "/api/memory/providers/{name}/config")
    def put_provider_config(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/memory_providers.py:560-589 (body MemoryProviderConfigUpdate, web_models.py:53-54):
        409 managed; declared → write (309-322) and activate, ``{ok}``; legacy → write, readiness check,
        activate, ``{ok, active}``; ValueError → 400 with its text."""
        body = req.require_json(dict)          # FastAPI validates the body before the handler runs
        values = _body_field(ctx, body, "values", dict, "dictionary", required=False, default={}) or {}
        name = req.params["name"]
        _valid_name(ctx, name)
        st = ctx.state(req.profile)
        _require_unmanaged(ctx, f"save memory provider {name} configuration")
        if _declared(st, name) is None:
            raise ctx.http_error(404, f"Unknown memory provider: {name}")
        try:
            changed = _write_values(ctx, st, req.profile, name, {k: _stringify(v) for k, v in values.items()})
        except ValueError as exc:
            raise ctx.http_error(400, str(exc))
        ctx.log("NOTE", "provider config saved", provider=name, keys=",".join(sorted(changed)) or "-")
        if req.query("surface") == "declared":
            _activate(st, name)
            return {"ok": True}
        _require_ready(ctx, st, name)
        _activate(st, name)
        return {"ok": True, "active": name}

    @reg.rest("POST", "/api/memory/providers/{name}/setup")
    async def setup(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/memory_providers.py:535-557 + 342-406 (body MemoryProviderSetupRequest,
        web_models.py:56-57): synchronous; 409 managed when ``values`` are sent; 404 for a provider that is not
        installed; returns ``{ok, provider, results, status}`` with the row after setup."""
        body = req.require_json(dict)          # FastAPI validates the body before the handler runs
        values = _body_field(ctx, body, "values", dict, "dictionary", required=False, default={}) or {}
        name = req.params["name"]
        _valid_name(ctx, name)
        prof = req.profile
        st = ctx.state(prof)
        g = ctx.global_state()
        if values:
            _require_unmanaged(ctx, f"save memory provider {name} configuration")
        if _declared(st, name) is None:
            raise ctx.http_error(404, f"Unknown memory provider: {name}")
        inst = st["providers"][name]
        if values and inst["importable"] and inst["deps"]:
            try:
                _write_values(ctx, st, prof, name, {k: _stringify(v) for k, v in values.items()})
            except ValueError as exc:
                raise ctx.http_error(400, str(exc))
        mode = g["setup_mode"]
        ctx.log("NOTE", "provider setup started", provider=name, mode=mode)
        await ctx.sleep({"ok": 6.0, "fail": 4.0, "slow": 30.0}[mode])
        inst = ctx.state(prof)["providers"].get(name)
        if inst is None:     # reset or uninstalled while it ran
            return {"ok": False, "provider": name, "results": [], "status": None}
        results = _setup_results(name, inst, mode)
        ok = all(r["status"] != "failed" for r in results)
        if ok:
            inst.update(deps=True, importable=True)
        return {"ok": ok, "provider": name, "results": results, "status": _row(ctx.state(prof), name)}

    @reg.rest("GET", "/api/memory/providers/{name}/oauth/status")
    def oauth_status(ctx: Ctx, req: Req):
        """HA/hermes_cli/memory_oauth.py:65-75: idle | pending | connected | error (auto mode connects on the
        second poll after a start; manual waits for the admin verb)."""
        name = req.params["name"]
        st = ctx.state(req.profile)
        _oauth_provider(ctx, st, name)
        flow = _oauth_flow(st, name)
        if flow["state"] == "pending":
            flow["polls"] += 1
            if ctx.global_state()["oauth_mode"].get(name, "auto") == "auto" and flow["polls"] >= 2:
                _oauth_settle(st, name, flow, "connected")
        return _oauth_view(st, name, flow)

    @reg.rest("POST", "/api/memory/providers/{name}/oauth/start")
    def oauth_start(ctx: Ctx, req: Req):
        """HA/hermes_cli/memory_oauth.py:51-62: starts the flow and returns at once (the real gateway opens the
        system browser itself; the mock opens nothing). Body is provider-defined; Desktop ignores it."""
        name = req.params["name"]
        st = ctx.state(req.profile)
        _oauth_provider(ctx, st, name)
        flow = _oauth_flow(st, name)
        flow.update(state="pending", polls=0, detail=None)
        ctx.log("NOTE", "provider oauth started", provider=name, profile=req.profile.name)
        return {"ok": True, "state": "pending"}

    @reg.rest("GET", "/api/curator")
    def curator_status(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py:897-914."""
        return _curator_status(ctx.state(req.profile))

    @reg.rest("PUT", "/api/curator/paused")
    def curator_paused(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py:917-922 (body CuratorPause, web_models.py:264-265;
        HA/agent/curator.py:78-79 writes skills/.curator_state)."""
        paused = _body_field(ctx, req.require_json(dict), "paused", bool, "boolean")
        ctx.state(req.profile)["curator"]["paused"] = paused
        return {"ok": True, "paused": paused}

    @reg.rest("POST", "/api/curator/run")
    def curator_run(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py:925-942: ``destructive_profile`` first (400 without ?profile=),
        then the spawned ``curator-run`` action ({ok, pid, name})."""
        _explicit_profile(ctx, req, "POST /api/curator/run")
        return _spawn_curator(ctx, req.profile)

    @reg.rest("GET", "/api/config")
    def get_config(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:83-94: merged with defaults unless include_defaults=false,
        normalized for the web, ``_*`` keys stripped. Never logged (secret-bearing)."""
        st = ctx.state(req.profile)
        include = req.query_bool("include_defaults", True)
        doc = _normalize_for_web(_merged_config(st) if include else copy.deepcopy(st["config"]))
        view = ctx.call_optional("agents.config_view", req.profile, doc, default=None)
        return view if isinstance(view, dict) else doc

    @reg.rest("PUT", "/api/config")
    def put_config(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/config_env.py:192-233 (body ConfigUpdate, web_models.py:17-33): ``unset`` may
        name only an entry of personalities / agent.personalities (422 otherwise), 409 managed, then the
        incoming config is deep-merged over the saved values (removals first)."""
        body = req.require_json(dict)
        cfg = _body_field(ctx, body, "config", dict, "dictionary")
        unset = _body_field(ctx, body, "unset", list, "list", required=False, default=[]) or []
        for path in unset:
            if not isinstance(path, list) or not all(isinstance(p, str) for p in path):
                raise ctx.http_422(("body", "unset"), "Input should be a valid list", type="list_type")
            if not path or tuple(path[:-1]) not in UNSETTABLE_CONFIG_BLOCKS or not path[-1].strip():
                raise ctx.http_422(("body", "unset"), f"Value error, cannot unset {'.'.join(path) or '(empty path)'}: "
                                   "only an entry of " + ", ".join(".".join(b) for b in UNSETTABLE_CONFIG_BLOCKS))
        _require_unmanaged(ctx, "save configuration")
        st = ctx.state(req.profile)
        st["config"] = _deep_merge(_without_paths(st["config"], unset), _denormalize(st, cfg))
        ctx.log("NOTE", "config saved", profile=req.profile.name, sections=",".join(sorted(map(str, cfg))) or "-",
                unset=len(unset))
        ctx.call_optional("agents.config_saved", req.profile, _normalize_for_web(_merged_config(st)))
        return {"ok": True}
