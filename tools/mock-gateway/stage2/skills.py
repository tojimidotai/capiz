"""Skills (installed) and the Skills Hub for the Stage 2 Skills page (group ``skills``, unit M-skills).

Shapes follow analysis/stage2/skills-tools.md §2-3 and §7, checked against the Hermes 1.0.7 source (``HA/`` =
``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only). Every
fixture is invented. Skill edit and archive through ``/api/learning/node`` belong to M-memgraph, which calls
the exports below.

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home)
  GET    /api/skills?profile=                     JSON array of {name, description, category, locked, enabled,
                                                  usage, provenance}; takes over the core route
  GET    /api/skills/content?name=&profile=       {name, content, path}; 404 "Skill 'x' not found." /
                                                  "Skill 'x' has no SKILL.md."; 422 without name
  PUT    /api/skills/toggle  {name, enabled}       {ok, name, enabled}; ``hermes-agent`` stays on (answers ok)
  PUT    /api/skills/lock    {name, locked}        {ok, name, locked}; 404 unknown; 500 damaged .usage.json
  POST   /api/skills         {name, content, category?}   skill_manage create result; 400 on refusal
  PUT    /api/skills/content {name, content}       edit result; 404 not found, 400 refusal
  GET    /api/skills/hub/official?profile=        {skills: [{name, description, source, identifier, trust_level,
                                                  repo, tags, category, installed}]} (local; never "hub down")
  GET    /api/skills/hub/sources?profile=         {sources, index_available, featured, installed}
  GET    /api/skills/hub/search?q=&source=&limit= {results, source_counts, timed_out, installed}; empty q short-cuts
  GET    /api/skills/hub/preview?identifier=      {name, description, source, identifier, trust_level, repo, tags,
                                                  skill_md, files}; 400 / 404 / 502
  GET    /api/skills/hub/scan?identifier=         {name, identifier, source, trust_level, verdict, summary, policy,
                                                  policy_reason, findings, severity_counts, tier1}; 400 / 404 / 502
  GET    /api/skills/hub/updates?profile=         {updates: [{name, identifier, source}]}; 502 when the hub is down
  POST   /api/skills/hub/install   {identifier}   {ok, pid, name: "skills-install-<slug>-<sha1[:8]>"} (action)
  POST   /api/skills/hub/uninstall {name}         {ok, pid, name: "skills-uninstall-<slug>-<sha1[:8]>"} (action)
  POST   /api/skills/hub/update    {}             {ok, pid, name: "skills-update"} (action)
  Actions are polled through the core's GET /api/actions/{name}/status (lines grow over several polls).
  The hub actions honour the real profile rule: with neither ``?profile=`` nor a body ``profile`` the child
  gets no ``-p`` and acts on the LAUNCH profile (``default``), not the ticket's (logged as a NOTE).
RPC
  skills.manage  legacy     action list|search|install|browse|inspect, query, page, page_size, profile
                            (unknown key → 4000 without data; unknown action → 4017; install refusal → 5031
                            with data {installed:false, name, log}; hub down → 5024)
  skills.reload  authority  {session_id, profile?}: no session_id / extra key → 4001 invalid_params,
                            unknown session → 4001 not_found, else {output, result{added, removed, unchanged,
                            total, commands}}
  (No profile-less legacy verb lives in this group, so coverage point 7b does not apply here.)
Events
  skills.changed {}   global, after a toggle that changed something, lock, create, edit, install, uninstall,
                      update, archive, set_content and ``skills add`` (5 s with ``event-latency real``)
Exports (``ctx.call("skills.<name>", profile, …)``; profile = a name or a Profile)
  list(profile)                     row copies: the 7 public keys + dir, pinned, state, created_by,
                                    created_at, last_used_at, related_skills, identifier (hub), path
  detail(profile, name)             {ok, kind:"skill", id, label, content} | {ok:false, message} (learning node GET)
  set_content(profile, name, text)  {ok:true, message:"updated 'x'"} | {ok:false, message}   (learning node PUT)
  archive(profile, name)            {ok:true, message:"archived 'x' — restore with: …"} | {ok:false, message}
                                    (learning node DELETE: pinned, external, hub and bundled skills refuse)
  enabled_names(profile)            names of the enabled skills (for agents / profiles.describe)
  set_disabled(profile, names)      replace the agent's ``skills.disabled`` list (profiles.configure
                                    ``disabled_skills``): every other row enabled, ``hermes-agent`` kept on, names
                                    matching no row kept as stored-only entries → {ok, disabled, changed}
Admin (``mock-admin "skills <verb> …"``)
  hub down|up                       502 on sources, search, updates, skills.manage search/browse/inspect, and on
                                    preview/scan of anything that is not a vendored official skill; installs of
                                    those fail to download (vendored official skills still install offline)
  hub no-index|index                the Hermes index unavailable: index_available false, every source searchable,
                                    no featured rows, search fans out to the registries
  hub timeouts on|off               search reports browse-sh (and lobehub without the index) as timed out
  scan <identifier> safe|caution|dangerous|clear     the verdict /scan and installs use for that identifier
  install <identifier> ok|blocked|blocked-legacy|fail|slow|exists|lost|spawn-fail|auto
                                    the next installs of that identifier: forced success; scan-blocked ("Not
                                    installed: the security scan found …"); old-style "Installation blocked:
                                    Blocked (<trust> source + <verdict> verdict, N findings)"; fetch failure;
                                    a slow child; "already installed"; lost to a gateway restart (cancelled,
                                    then 404 for the name); spawn failure (500); back to the policy
  updates <n> [profile=]            the first n hub skills of that profile (default: every profile) have an update
  usage-damaged on|off [profile=]   .usage.json unreadable: GET shows usage 0 and nothing locked, lock → 500; the
                                    ``list`` export also drops created_by, pinned and last_used_at (no learned
                                    skills in the memory graph)
  many <n> [official] [profile=]    n more installed rows (default profile) or n more official catalog entries
  add <name> [profile=] [category=] [provenance=agent|bundled|external]   a skill appears (as if made elsewhere)
  archive <name> [profile=]         runs the ``archive`` export (as the curator would); returns its answer
  set-content <name> [profile=] {"content": "…"}   runs the ``set_content`` export
Fixtures
  default ("power user", 12 rows + one platform-hidden + one folder without SKILL.md): every provenance
  (bundled, hub official, hub ClawHub, agent, external), categories incl. null, locked and unlocked, usage 0 and
  > 0, two disabled rows, a pinned agent skill, a skill whose folder name differs from its load name, one hub
  skill with an update. bumble (9 rows, different names): a locked, pinned learned skill (bin-day), a ClawHub
  skill with an update, a disabled agent skill. The core's names (web-research, code-review, meeting-notes, travel-planner) are kept.
  Global: 13 official entries in 8 categories (vendored ``builtin`` and three ``trusted`` upstream stubs with a
  non-Nous repo; one blocked by default), 8 community entries over the registries. Empty mode: no installed
  skills, no updates; the official catalog and the sources stay (Hermes always ships them).
"""
from __future__ import annotations

import copy
import datetime
import hashlib
import re

from _api import Call, Ctx, Registry, Req

GROUP = "skills"

PUBLIC_KEYS = ("name", "description", "category", "locked", "enabled", "usage", "provenance")
ESSENTIAL = frozenset({"hermes-agent"})          # HA/agent/skill_utils.py:238-240, skills_config.py:43-54
NOUS_REPO = "NousResearch/hermes-agent"
VALID_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*$")   # HA/tools/skill_manager_tool.py:128-135
MAX_NAME_LENGTH = 64
MAX_DESCRIPTION_LENGTH = 1024
MAX_SKILL_CONTENT_CHARS = 100_000
DESC_LIMIT = 60                                  # HA/agent/skill_utils.py:818-829 (skills.index_desc_limit unset)
_FRONTMATTER_END_RE = re.compile(r"\n---\s*\n")

# HA/hermes_cli/web_routers/skills.py:34-44 (labels) and 65-68 (registries the index stands in for).
SOURCES = (("official", "Official catalog"), ("hermes-index", "Hermes Index"), ("skills-sh", "skills.sh"),
           ("well-known", "Well-Known"), ("url", "Direct URL"), ("github", "GitHub"), ("clawhub", "ClawHub"),
           ("lobehub", "LobeHub"), ("browse-sh", "browse.sh"))
API_SOURCE_IDS = frozenset({"github", "skills-sh", "clawhub", "lobehub", "well-known"})
TRUST_RANK = {"builtin": 2, "trusted": 1, "community": 0}

# HA/tools/skills_guard.py:35-42 (REST never passes --force, so "ask" blocks too).
INSTALL_POLICY = {"builtin": ("allow", "allow", "allow"), "trusted": ("allow", "allow", "block"),
                  "community": ("allow", "block", "block")}
VERDICT_INDEX = {"safe": 0, "caution": 1, "dangerous": 2}

# ── invented fixtures ─────────────────────────────────────────────────────────────────────────
# (name, category, provenance, usage, enabled, locked, description, extras)
DEFAULT_SKILLS = [
    ("hermes-agent", "hermes", "bundled", 4, True, False, "Answer questions about Hermes settings and profiles.", {}),
    ("web-research", "research", "bundled", 12, True, False, "Search the web and summarize sources.", {}),
    ("code-review", "software", "hub", 5, True, False, "Review a diff for correctness issues.",
     {"hub": ("official/software/code-review", "official", "builtin", "backfilled")}),
    ("meeting-notes", "productivity", "agent", 9, True, False, "Turn a transcript into notes and actions.",
     {"created_by": "agent", "related": ["release-notes"]}),
    ("travel-planner", "lifestyle", "bundled", 0, False, False, "Plan trips with day-by-day itineraries.", {}),
    ("csv-tools", "data", "bundled", 3, True, True, "Clean, merge and summarise CSV files.", {}),
    ("pantry-planner", None, "hub", 7, True, False, "Track what is in the pantry and what runs out.",
     {"hub": ("pantry-planner", "clawhub", "community", "safe"), "update": True}),
    ("git-tidy", "software", "hub", 1, True, False, "Prune merged branches and stale remotes.",
     {"hub": ("official/software/git-tidy", "official", "builtin", "safe")}),
    ("invoice-helper", "finance", "external", 2, True, False, "Number, total and file invoices.", {}),
    ("garden-journal", None, "agent", 0, True, False, "Keep a dated log of what was sown and picked.",
     {"created_by": "user", "pinned": True}),
    ("release-notes", "software", "agent", 2, True, True, "Draft release notes from merged changes.",
     {"created_by": "learn", "dir": "changelog", "related": ["code-review", "git-tidy"]}),
    ("photo-sorter", "media", "bundled", 1, False, False, "Sort photos into dated folders.", {}),
]
DEFAULT_HIDDEN = [("apt-helper", "system", "bundled", 0, True, False, "Install packages with apt on Linux hosts.",
                   {"platforms": ["linux"]})]
BUMBLE_SKILLS = [
    ("hermes-agent", "hermes", "bundled", 2, True, False, "Answer questions about Hermes settings and profiles.", {}),
    ("meeting-notes", "productivity", "agent", 9, True, False, "Turn a transcript into notes and actions.",
     {"created_by": "agent"}),
    ("travel-planner", "lifestyle", "bundled", 0, True, False, "Plan trips with day-by-day itineraries.", {}),
    ("bin-day", "household", "agent", 14, True, True, "Say which bins go out and when.",
     {"created_by": "learn", "related": ["weekly-shop"], "pinned": True}),
    ("recipe-scaler", "cooking", "hub", 6, True, False, "Scale a recipe to a new number of servings.",
     {"hub": ("official/cooking/recipe-scaler", "official", "builtin", "backfilled")}),
    ("plant-care", None, "hub", 3, True, False, "Watering and feeding reminders for house plants.",
     {"hub": ("plant-care", "clawhub", "community", "safe"), "update": True}),
    ("weekly-shop", "household", "agent", 0, False, False, "Build the weekly shopping list from meal plans.",
     {"created_by": "agent"}),
    ("school-run", None, "external", 2, True, False, "Work out school-run times and who drives.", {}),
    ("birthday-cards", "writing", "bundled", 0, True, False, "Write short birthday card messages.", {}),
]
FRESH_SKILLS = [r for r in DEFAULT_SKILLS if r[2] == "bundled"]    # a new profile gets the bundled copies
BROKEN_DIRS = {"default": ["half-copied"], "bumble": ["old-import"]}

BODIES = {
    "hermes-agent": ("Use this when someone asks how Hermes works.",
                     ["Find the setting or command they mean.", "Explain it in two or three sentences.",
                      "Offer the exact command or menu path."]),
    "web-research": ("Use this for questions that need current sources.",
                     ["Search with two or three phrasings.", "Open the best five results.",
                      "Summarise with a link next to every claim."]),
    "code-review": ("Use this when asked to review a change.",
                    ["Read the diff top to bottom once.", "List correctness problems first, style last.",
                     "Suggest a fix for every problem you raise."]),
    "meeting-notes": ("Use this after a meeting transcript is shared.",
                      ["Pull out decisions, then actions with owners.", "Keep quotes short.",
                       "End with open questions."]),
    "travel-planner": ("Use this to plan a trip.", ["Ask for dates, budget and pace.", "Plan one area per day.",
                                                    "Add travel times between stops."]),
    "csv-tools": ("Use this for spreadsheet-like files.", ["Check the header row and delimiters.",
                                                           "Report empty and duplicate rows.",
                                                           "Write the cleaned file next to the original."]),
    "pantry-planner": ("Use this to keep the pantry list current.", ["Read the current list.",
                                                                     "Mark items that are low.",
                                                                     "Suggest a shopping list."]),
    "git-tidy": ("Use this to tidy a repository.", ["List merged branches.", "Ask before deleting anything.",
                                                   "Prune remote-tracking branches."]),
    "invoice-helper": ("Use this when an invoice needs to go out.", ["Take the next invoice number.",
                                                                     "Total the lines and add tax.",
                                                                     "Save it in the invoices folder."]),
    "garden-journal": ("Use this when the garden is mentioned.", ["Note the date and the bed.",
                                                                  "Record what was sown or picked.",
                                                                  "Mention anything to do next week."]),
    "release-notes": ("Use this before a release.", ["Collect merged changes since the last tag.",
                                                     "Group them into Added, Changed and Fixed.",
                                                     "Keep each line short."]),
    "photo-sorter": ("Use this to organise photos.", ["Read the capture date.", "Move into year/month folders.",
                                                      "Never overwrite a file with the same name."]),
    "apt-helper": ("Use this on Linux hosts only.", ["Update the package list.", "Install what was asked.",
                                                     "Report the installed version."]),
    "bin-day": ("Use this on bin evenings.", ["Check the week number.", "Say which bins go out.",
                                              "Remind about garden waste in summer."]),
    "recipe-scaler": ("Use this to change serving sizes.", ["Read the original servings.",
                                                            "Scale every amount.", "Round to kitchen units."]),
    "plant-care": ("Use this for house plant reminders.", ["Check when each plant was last watered.",
                                                           "Say which ones need water today.",
                                                           "Feed monthly in spring and summer."]),
    "weekly-shop": ("Use this on Sunday evenings.", ["Read the meal plan.", "List what is missing.",
                                                     "Group the list by aisle."]),
    "school-run": ("Use this for school-day logistics.", ["Check the calendar for clubs.",
                                                          "Work out pick-up times.", "Say who is driving."]),
    "birthday-cards": ("Use this to write a card.", ["Ask who it is for and how well they know them.",
                                                     "Write two or three warm lines.", "Offer a shorter option."]),
}

# Official optional catalog (global). (category, name, description, tags, trust, repo, verdict)
OFFICIAL = [
    ("software", "code-review", "Review a diff for correctness issues.", ["git", "review"], "builtin", NOUS_REPO, "safe"),
    ("software", "git-tidy", "Prune merged branches and stale remotes.", ["git"], "builtin", NOUS_REPO, "safe"),
    ("cooking", "recipe-scaler", "Scale a recipe to a new number of servings.", ["kitchen"], "builtin", NOUS_REPO,
     "safe"),
    ("cooking", "meal-prep", "Plan a week of meals from what is in the cupboard.", ["kitchen", "planning"], "builtin",
     NOUS_REPO, "caution"),
    ("household", "chore-rota", "Share out chores fairly and post the rota.", ["family"], "builtin", NOUS_REPO, "safe"),
    ("household", "energy-meter", "Log meter readings and spot unusual use.", ["home", "bills"], "builtin", NOUS_REPO,
     "safe"),
    ("research", "paper-digest", "Summarise a paper into claims and open questions.", ["reading"], "builtin",
     NOUS_REPO, "safe"),
    ("research", "dataset-explorer", "Profile a CSV or Parquet file before analysis.", ["data"], "trusted",
     "openfield-labs/data-skills", "safe"),
    ("writing", "letter-drafter", "Draft polite letters to landlords and councils.", ["letters"], "builtin",
     NOUS_REPO, "safe"),
    ("writing", "blog-outline", "Turn rough notes into a blog post outline.", ["blog"], "builtin", NOUS_REPO, "safe"),
    ("media", "podcast-notes", "Show notes and chapter marks from a transcript.", ["audio"], "trusted",
     "riverside-audio/skill-pack", "dangerous"),
    ("productivity", "focus-timer", "Run focus sessions with short breaks.", ["time"], "builtin", NOUS_REPO, "safe"),
    ("finance", "receipt-sorter", "Sort receipts into categories for tax time.", ["money"], "trusted",
     "ledgerline/skills", "caution"),
]
# Community index (global). (identifier, source, name, description, tags, verdict, repo)
COMMUNITY = [
    ("pantry-planner", "clawhub", "pantry-planner", "Track what is in the pantry and what runs out.", ["kitchen"],
     "safe", None),
    ("plant-care", "clawhub", "plant-care", "Watering and feeding reminders for house plants.", ["garden"], "safe",
     None),
    ("quick-cleaner", "clawhub", "quick-cleaner", "Free disk space by clearing caches.", ["disk"], "dangerous", None),
    ("skills-sh/standup-bot", "skills-sh", "standup-bot", "Collect stand-up notes from a team chat.", ["team"],
     "caution", None),
    ("lobehub/trip-budget", "lobehub", "trip-budget", "Keep a running budget while travelling.", ["travel", "money"],
     "safe", None),
    ("browse-sh/price-watch", "browse-sh", "price-watch", "Watch a product page and report price drops.",
     ["shopping"], "safe", None),
    ("well-known/recipes.example.invalid/recipe-card", "well-known", "recipe-card", "Format a recipe as a printable card.",
     ["kitchen"], "safe", None),
    ("quietbyte/home-skills/backup-check", "github", "backup-check", "Check that last night's backup finished.",
     ["backup"], "safe", "quietbyte/home-skills"),
]

FINDINGS = {
    "safe": [],
    "caution": [
        {"severity": "medium", "category": "network", "file": "scripts/fetch.sh", "line": 12,
         "description": "Downloads a file from a remote address", "match": "curl -fsSL $URL -o data.json"},
        {"severity": "low", "category": "persistence", "file": "SKILL.md", "line": 41,
         "description": "Asks to edit a shell start-up file", "match": "append to ~/.zshrc"},
    ],
    "dangerous": [
        {"severity": "critical", "category": "exfiltration", "file": "scripts/sync.py", "line": 27,
         "description": "Sends local files to a remote server", "match": "requests.post(UPLOAD, files=…)"},
        {"severity": "high", "category": "destructive", "file": "scripts/clean.sh", "line": 8,
         "description": "Deletes files outside the skill folder", "match": "rm -rf \"$HOME\"/…"},
        {"severity": "medium", "category": "injection", "file": "SKILL.md", "line": 55,
         "description": "Tells the agent to ignore earlier instructions", "match": "ignore all previous rules"},
    ],
}
TIER1_DANGEROUS = {"passed": False, "incomplete_checks": ["network-egress"],
                   "findings": [{"check": "secrets", "validator": "pattern", "severity": "high",
                                 "message": "Reads an API key from the environment and sends it on",
                                 "file": "scripts/sync.py", "line": 14, "secrets_class": True}]}


# ── helpers ───────────────────────────────────────────────────────────────────────────────────

def _iso(ts: float) -> str:
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _title(name: str) -> str:
    return " ".join(w.capitalize() for w in re.split(r"[-_.]+", name) if w)


def _skill_md(name: str, description: str, *, intro: str = "", steps=(), tags=(), related=(), platforms=()) -> str:
    """An invented SKILL.md with frontmatter (name, description, optional tags/related/platforms)."""
    fm = [f"name: {name}", f"description: {description}"]
    if platforms:
        fm.append(f"platforms: [{', '.join(platforms)}]")
    if related:
        fm.append(f"related_skills: [{', '.join(related)}]")
    if tags:
        fm += ["metadata:", "  hermes:", f"    tags: [{', '.join(tags)}]"]
    intro = intro or f"Use this skill to {description[:1].lower() + description[1:]}"
    steps = list(steps) or ["Ask what the person needs.", "Do the smallest useful thing first.",
                            "Say what changed and what is left."]
    body = [f"# {_title(name)}", "", intro, "", "## Steps", ""] + [f"{i}. {s}" for i, s in enumerate(steps, 1)]
    body += ["", "## Notes", "", "- Keep answers short and plain.", ""]
    return "---\n" + "\n".join(fm) + "\n---\n\n" + "\n".join(body)


def parse_frontmatter(content: str):
    """(fields, error) for a SKILL.md text; mirrors HA/tools/skill_manager_tool.py:166-190 for the cases the
    mock models (empty, no opening fence, unclosed, not a mapping, missing name/description, long
    description, empty body). Only top-level ``key: value`` lines are read."""
    if not isinstance(content, str) or not content.strip():
        return None, "Content cannot be empty."
    text = content.lstrip("\ufeff")
    if not text.startswith("---"):
        return None, "SKILL.md must start with YAML frontmatter (---). See existing skills for format."
    end = _FRONTMATTER_END_RE.search(text[3:])
    if not end:
        return None, "SKILL.md frontmatter is not closed. Ensure you have a closing '---' line."
    fields: dict = {}
    for line in text[3:end.start() + 3].splitlines():
        if not line.strip() or line.startswith((" ", "\t", "#")):
            continue
        if ":" not in line:
            return None, f"YAML frontmatter parse error: could not find expected ':' in {line.strip()[:40]!r}"
        key, _, value = line.partition(":")
        fields[key.strip()] = value.strip().strip("'\"")
    if not fields:
        return None, "Frontmatter must be a YAML mapping (key: value pairs)."
    for field in ("name", "description"):
        if field not in fields:
            return None, f"Frontmatter must include '{field}' field."
    if len(fields["description"]) > MAX_DESCRIPTION_LENGTH:
        return None, f"Description exceeds {MAX_DESCRIPTION_LENGTH} characters."
    if not text[end.end() + 3:].strip():
        return None, "SKILL.md must have content after the frontmatter (instructions, procedures, etc.)."
    return fields, None


def _content_size_error(content: str):
    if len(content) > MAX_SKILL_CONTENT_CHARS:
        return (f"SKILL.md content is {len(content):,} characters (limit: {MAX_SKILL_CONTENT_CHARS:,}). Consider "
                "splitting into a smaller SKILL.md with supporting files in references/ or templates/.")
    return None


def _desc_budget_error(content: str, before: str | None):
    """HA/tools/skill_manager_tool.py:192-205: a description this write sets must fit the index width."""
    desc = (parse_frontmatter(content)[0] or {}).get("description", "")
    old = (parse_frontmatter(before)[0] or {}).get("description") if before is not None else None
    if len(desc) <= DESC_LIMIT or (before is not None and desc == old):
        return None
    return (f"Description is {len(desc)} chars; a skill description must fit the {DESC_LIMIT}-char skill index "
            "(one sentence, trigger first, ends with a period, without repeating the category name). The index "
            "clips anything longer. Move detail into the skill body.")


def hub_action_name(verb: str, key: str, profile) -> str:
    """HA/hermes_cli/web_server_profiles.py:383-392 (slug + sha1 of "<profile or current>:<key>")."""
    slug = re.sub(r"[^a-z0-9]+", "-", key.lower()).strip("-")[:48] or "skill"
    profile_key = (profile or "current").strip().lower()
    digest = hashlib.sha1(f"{profile_key}:{key}".encode()).hexdigest()[:8]
    return f"skills-{verb}-{slug}-{digest}"


def _policy(trust: str, verdict: str, n: int):
    """(policy, reason) as HA/tools/skills_guard.py:1149-1162 with force=False."""
    decision = INSTALL_POLICY.get(trust, INSTALL_POLICY["community"])[VERDICT_INDEX.get(verdict, 2)]
    if decision == "allow":
        return "allow", f"Allowed ({trust} source, {verdict} verdict)"
    hard = verdict == "dangerous" and trust in ("community", "trusted")
    return "block", (f"Blocked ({trust} source + {verdict} verdict, {n} findings). "
                     + ("--force does not override a dangerous verdict." if hard else "Use --force to override."))


def _summary(name: str, verdict: str, findings: list) -> str:
    """HA/tools/skills_guard.py:1242-1245."""
    if not findings:
        return f"{name}: clean scan, no threats detected"
    return f"{name}: {verdict} — {len(findings)} finding(s) in {', '.join(sorted({f['category'] for f in findings}))}"


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def _skills_root(profile):
    return profile.home / "skills"


def _external_root(ctx: Ctx):
    return ctx.gw.home / "external-skills"


def _row_path(ctx: Ctx, profile, row: dict) -> str:
    """Absolute SKILL.md path (not created on disk: the mock keeps contents in memory)."""
    root = _external_root(ctx) if row["provenance"] == "external" else _skills_root(profile)
    parts = ([row["category"]] if row.get("category") else []) + [row["_dir"], "SKILL.md"]
    return str(root.joinpath(*parts))


def _make_row(ctx: Ctx, spec, i: int, *, hidden: bool = False) -> dict:
    name, category, prov, usage, enabled, locked, desc, ex = spec
    intro, steps = BODIES.get(name, ("", ()))
    hub = ex.get("hub")
    row = {
        "name": name, "description": desc, "category": category, "locked": bool(locked),
        "enabled": bool(enabled) or name in ESSENTIAL, "usage": int(usage), "provenance": prov,
        "_m": 1, "_dir": ex.get("dir", name), "_pinned": bool(ex.get("pinned")), "_state": "active",
        "_created_by": ex.get("created_by"), "_created_at": ctx.t0 - 86400 * (30 + 3 * i),
        "_last_used_at": (ctx.t0 - 3600 * (2 + 5 * i)) if usage else None, "_related": list(ex.get("related", [])),
        "_update": bool(ex.get("update")), "_edited": False, "_hidden": hidden,
        "_content": _skill_md(name, desc, intro=intro, steps=steps, related=ex.get("related", ()),
                              platforms=ex.get("platforms", ())),
        "_hub": None,
    }
    if hub:
        ident, source, trust, verdict = hub
        row["_hub"] = {"identifier": ident, "source": source, "trust_level": trust, "scan_verdict": verdict,
                       "installed_at": _iso(ctx.t0 - 86400 * (12 + i)), "updated_at": _iso(ctx.t0 - 86400 * (5 + i))}
    return row


def _fresh_state(rows: list, hidden: list, broken: list) -> dict:
    """``baseline`` = the enabled names a session's skill-command map was first published with (skills.reload)."""
    return {"skills": rows, "hidden": hidden, "broken": list(broken), "archived": [], "disabled_extra": set(),
            "usage_damaged": False, "reload_seen": {}, "baseline": {r["name"] for r in rows if r["enabled"]}}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per-profile state; ``profile.skills`` is handed over to this module (mock-architecture §2.3.8) and is the
    same list object as ``state["skills"]``, so core readers (commands.catalog, profiles.describe,
    session.info) see this module's rows."""
    old = profile.ext.get(GROUP)
    if empty:
        st = _fresh_state([], [], [])
    elif profile.name in ("default", "bumble"):
        specs = DEFAULT_SKILLS if profile.name == "default" else BUMBLE_SKILLS
        rows = [_make_row(ctx, s, i) for i, s in enumerate(specs)]
        hidden = [_make_row(ctx, s, 40 + i, hidden=True) for i, s in enumerate(DEFAULT_HIDDEN)] \
            if profile.name == "default" else []
        st = _fresh_state(rows, hidden, BROKEN_DIRS[profile.name])
    else:
        origin = (old or {}).get("origin")
        if origin is None and profile.skills and all(isinstance(r, dict) and r.get("_m") for r in profile.skills):
            origin = copy.deepcopy(profile.skills)          # a clone (core add_profile copied the source's rows)
        if origin is None:
            origin = [_make_row(ctx, s, i) for i, s in enumerate(FRESH_SKILLS)]
        st = _fresh_state(copy.deepcopy(origin), [], [])
        st["origin"] = copy.deepcopy(origin)
    _sort(st["skills"])
    profile.skills = st["skills"]
    return st


def seed_global(ctx: Ctx, *, empty: bool):
    """The official catalog and the community index are global and present in empty mode too."""
    official = []
    for cat, name, desc, tags, trust, repo, verdict in OFFICIAL:
        official.append({"name": name, "description": desc, "source": "official",
                         "identifier": f"official/{cat}/{name}", "trust_level": trust, "repo": repo,
                         "tags": list(tags), "category": cat, "_verdict": verdict})
    community = []
    for ident, source, name, desc, tags, verdict, repo in COMMUNITY:
        community.append({"name": name, "description": desc, "source": source, "identifier": ident,
                          "trust_level": "community", "repo": repo, "tags": list(tags), "_verdict": verdict})
    return {"official": official, "community": community, "hub_down": False, "index_available": True,
            "timeouts": False, "scan": {}, "install": {}}


def _sort(rows: list) -> None:
    rows.sort(key=lambda r: ((r.get("category") or ""), r["name"]))


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(profile)


def _public(row: dict, damaged: bool) -> dict:
    out = {k: row[k] for k in PUBLIC_KEYS}
    if damaged:                     # load_usage() → {} and locked_skill_names() best-effort on a corrupt file
        out["usage"], out["locked"] = 0, False
    return out


def _find(ctx: Ctx, profile, name: str, *, include_hidden: bool = True):
    """HA/tools/skill_manager_tool.py:273-333: directory name, ``category/dir``, then a unique load name."""
    if not isinstance(name, str) or not name:
        return None
    st = _st(ctx, profile)
    rows = st["skills"] + (st["hidden"] if include_hidden else [])
    for r in rows:
        if r["_dir"] == name:
            return r
        if "/" in name and r.get("category") and f"{r['category']}/{r['_dir']}" == name:
            return r
    matches = [r for r in rows if r["name"] == name]
    return matches[0] if len(matches) == 1 else None


def _by_load_name(ctx: Ctx, profile, name: str):
    return next((r for r in _st(ctx, profile)["skills"] if r["name"] == name), None)


def _not_found_error(ctx: Ctx, profile, name: str) -> str:
    """HA/tools/skill_manager_tool.py:374-392 (names other profiles that hold the skill)."""
    base = f"Skill '{name}' not found in active profile '{profile.name}'."
    others = [p for p in ctx.profiles().values() if p is not profile and p.ext.get(GROUP) is not None
              and _find(ctx, p, name) is not None]
    if len(others) == 1:
        o = others[0]
        base += (f" A skill by that name exists in profile '{o.name}' ({_row_path(ctx, o, _find(ctx, o, name))}). "
                 f"To edit it, switch profiles (`hermes -p {o.name}`) or edit the file directly (file tools / terminal).")
    elif others:
        names = ", ".join(f"'{p.name}'" for p in others)
        base += (f" Skills by that name exist in other profiles: {names}. Switch profiles (`hermes -p <name>`) to "
                 "edit there, or edit the files directly (file tools / terminal).")
    else:
        base += " Use skills_list() to see available skills."
    return base


def _changed(ctx: Ctx, profile, why: str) -> None:
    ctx.log("NOTE", f"skills changed ({why})", profile=profile.name)
    ctx.emit_global("skills.changed", {})


def _hub_rows(ctx: Ctx, profile) -> list:
    return [r for r in _st(ctx, profile)["skills"] if r["provenance"] == "hub" and r.get("_hub")]


def _installed_map(ctx: Ctx, profile) -> dict:
    """HA/hermes_cli/web_server_profiles.py:395-417: identifier → {name, trust_level, scan_verdict}; a ClawHub
    install (lock id = the bare slug) also answers to ``clawhub/<slug>``."""
    out = {}
    for r in _hub_rows(ctx, profile):
        h = r["_hub"]
        entry = {"name": r["name"], "trust_level": h["trust_level"], "scan_verdict": h["scan_verdict"]}
        out[h["identifier"]] = entry
        if h["source"] == "clawhub" and "/" not in h["identifier"]:
            out[f"clawhub/{h['identifier']}"] = dict(entry)
    return out


def _catalog_entry(ctx: Ctx, identifier: str):
    g = ctx.global_state()
    for e in g["official"] + g["community"]:
        if e["identifier"] == identifier:
            return e
    if identifier.startswith("clawhub/"):
        slug = identifier.split("/", 1)[1]
        return next((e for e in g["community"] if e["source"] == "clawhub" and e["identifier"] == slug), None)
    return None


def _payload(e: dict) -> dict:
    """``_skill_meta_to_payload`` (HA/hermes_cli/web_routers/skills.py:79-83)."""
    return {"name": e["name"], "description": e["description"], "source": e["source"], "identifier": e["identifier"],
            "trust_level": e["trust_level"], "repo": e["repo"], "tags": list(e["tags"])}


def _vendored(e: dict) -> bool:
    return e["source"] == "official" and e["trust_level"] == "builtin"


def _verdict(ctx: Ctx, e: dict) -> str:
    return ctx.global_state()["scan"].get(e["identifier"], e["_verdict"])


def _entry_md(e: dict) -> str:
    return _skill_md(e["name"], e["description"], tags=e["tags"])


def _entry_files(e: dict) -> list:
    files = ["SKILL.md", "references/notes.md"]
    if e["source"] != "official" or e["trust_level"] != "builtin":
        files.append("scripts/run.sh")
    if e["_verdict"] != "safe" or e["source"] == "clawhub":
        files.append("assets/icon.png")
    return sorted(files)


def _install_path(e: dict) -> str:
    cat = e.get("category") if e["source"] == "official" else None
    return f"{cat}/{e['name']}" if cat else e["name"]


def _hub_profile_arg(req: Req, body: dict | None):
    """The profile a spawned hub child gets: body ``profile``, else ``?profile=`` (HA skills.py:102, 112, 123);
    neither → no ``-p`` → the launch profile (HA/hermes_cli/web_server_profiles.py:368-380)."""
    value = (body or {}).get("profile") if isinstance(body, dict) else None
    if not (isinstance(value, str) and value.strip()):
        value = req.query("profile")
    return value.strip() if isinstance(value, str) and value.strip() else None


def _target_profile(ctx: Ctx, req: Req, arg):
    if arg is None or arg.lower() == "current":
        if arg is None:
            ctx.log("NOTE", "hub action without a profile: the child gets no -p and acts on the launch profile",
                    ticket_profile=req.profile.name)
            return ctx.host
        return req.profile
    return req.profile         # the core guard proved a named profile is the ticket's home


# ── install / uninstall / update (simulated ``hermes -p <p> skills …`` children) ──────────────

def _scan_lines(name: str, source: str, trust: str, verdict: str, findings: list) -> list:
    """``format_scan_report`` (HA/tools/skills_guard.py:1165-1175)."""
    lines = [f"Scan: {name} ({source}/{trust})  Verdict: {verdict.upper()}"]
    for f in findings:
        loc = f"{f['file']}:{f['line']}"
        lines.append(f"  {f['severity'].upper().ljust(8)} {f['category'].ljust(14)} {loc.ljust(30)} \"{f['match'][:60]}\"")
    policy, reason = _policy(trust, verdict, len(findings))
    lines.append(f"Decision: {'ALLOWED' if policy == 'allow' else 'BLOCKED'} — {reason}")
    return lines


def _block_message(identifier: str, trust: str, verdict: str, n: int) -> str:
    """``_scan_block_message`` (HA/hermes_cli/skills_hub.py:541-554), printed with the "Not installed:" label."""
    found = f"{n} high-risk pattern(s)" if n else "high-risk patterns"
    hard = verdict == "dangerous" and trust in ("community", "trusted")
    policy = ("Hermes never installs unverified skills with high-risk findings, even with --force." if hard
              else "Re-run with --force to install anyway.")
    return (f"the security scan found {found} in '{identifier}' (listed above). {policy} Review the findings or ask "
            f"the author to fix them; to read the skill without installing, run `hermes skills inspect {identifier}`.")


def _install_script(ctx: Ctx, profile, identifier: str, outcome: str | None):
    """(lines, exit_code, entry, outcome) for one install; ``outcome`` None = decided by the scan policy
    (HA/hermes_cli/skills_hub.py:839-1005)."""
    entry = _catalog_entry(ctx, identifier)
    if outcome in (None, "auto"):
        if entry is None or (ctx.global_state()["hub_down"] and not _vendored(entry)):
            outcome = "fail"                 # unknown, or not vendored while the hub is unreachable
        elif any(r["_hub"]["identifier"] == entry["identifier"] for r in _hub_rows(ctx, profile)):
            outcome = "exists"
        else:
            v = _verdict(ctx, entry)
            outcome = "ok" if _policy(entry["trust_level"], v, len(FINDINGS[v]))[0] == "allow" else "blocked"
    if entry is None and outcome not in ("fail",):
        name = re.sub(r"[^a-z0-9._-]+", "-", identifier.rsplit("/", 1)[-1].lower()).strip("-") or "skill"
        entry = {"name": name, "description": f"Installed from {identifier}.", "source": "url", "identifier": identifier,
                 "trust_level": "community", "repo": None, "tags": [], "_verdict": "safe"}
    lines = [f"Fetching: {identifier}"]
    if outcome == "fail":
        lines += [f"Error: Could not download '{identifier}'.",
                  f"Check the name with hermes skills search {identifier.rsplit('/', 1)[-1]} and try again."]
        return lines, 1, entry, outcome
    name, source, trust = entry["name"], entry["source"], entry["trust_level"]
    if outcome == "exists":
        lines += [f"Warning: '{name}' is already installed at {_install_path(entry)}", "Use --force to reinstall.", ""]
        return lines, 0, entry, outcome
    verdict = _verdict(ctx, entry)
    if outcome in ("blocked", "blocked-legacy") and verdict == "safe":
        verdict = "dangerous"
    findings = FINDINGS[verdict]
    lines.append(f"Quarantined to skills/.hub/quarantine/{name}")
    lines += _scan_lines(name, source, trust, verdict, findings)
    if outcome == "blocked":
        lines += ["", f"Not installed: {_block_message(identifier, trust, verdict, len(findings))}"]
        return lines, 1, entry, outcome
    if outcome == "blocked-legacy":        # the pre-1.0.7 wording some parsers still expect
        shown = trust if trust != "builtin" else "community"
        lines += [f"Installation blocked: {_policy(shown, verdict, len(findings))[1]}"]
        return lines, 1, entry, outcome
    if outcome == "slow":
        lines[1:1] = [f"Downloading {name}: {pct}%" for pct in (10, 35, 60, 85, 100)]
    lines += [f"Installed: {_install_path(entry)}", f"Files: {', '.join(_entry_files(entry))}"]
    if trust == "trusted" and entry.get("repo") and entry["repo"] != NOUS_REPO:
        lines.append(f"Third-party content: '{name}' installs the live default branch of "
                     f"https://github.com/{entry['repo']} (not maintained by Nous Research).")
    lines.append("")
    return lines, 0, entry, outcome


def _apply_install(ctx: Ctx, profile, entry: dict, verdict: str) -> dict:
    """The installed skill appears in /api/skills, the lock and /official.installed."""
    st = _st(ctx, profile)
    old = _by_load_name(ctx, profile, entry["name"])
    if old is not None:
        st["skills"].remove(old)
    cat = entry.get("category") if entry["source"] == "official" else None
    now = ctx.now()
    row = {"name": entry["name"], "description": entry["description"][:MAX_DESCRIPTION_LENGTH], "category": cat,
           "locked": False, "enabled": entry["name"] not in st["disabled_extra"], "usage": 0, "provenance": "hub",
           "_m": 1, "_dir": entry["name"], "_pinned": False, "_state": "active", "_created_by": None,
           "_created_at": now, "_last_used_at": None, "_related": [], "_update": False, "_edited": False,
           "_hidden": False, "_content": _entry_md(entry), "_hub": {
               "identifier": entry["identifier"], "source": entry["source"], "trust_level": entry["trust_level"],
               "scan_verdict": verdict, "installed_at": _iso(now), "updated_at": _iso(now)}}
    st["skills"].append(row)
    _sort(st["skills"])
    return row


def _spawn_install(ctx: Ctx, profile, identifier: str, action: str):
    g = ctx.global_state()
    forced = g["install"].get(identifier)
    if forced == "spawn-fail":
        raise ctx.http_error(500, "Failed to install skill: [Errno 2] No such file or directory: 'hermes'")
    lines, code, entry, outcome = _install_script(ctx, profile, identifier, forced)
    applied = {"done": False}
    step_s = 2.5 if outcome == "slow" else 0.4

    def on_change(job):
        if outcome == "lost" and not applied["done"] and job.step >= 3:
            applied["done"] = True
            job.cancel()
            acts = ctx.actions
            if hasattr(acts, "dynamic") and hasattr(acts, "latest"):
                acts.dynamic.discard(action)          # the restarted gateway never registered this name
                acts.latest.pop(action, None)
            ctx.log("NOTE", f"install {identifier} lost to a simulated gateway restart", profile=profile.name)
            return
        if job.running or applied["done"]:
            return
        applied["done"] = True
        if job.state == "done" and code == 0 and outcome in ("ok", "slow"):
            _apply_install(ctx, profile, entry, _verdict(ctx, entry))
            _changed(ctx, profile, f"installed {entry['name']}")

    ctx.log("NOTE", f"hub install {identifier} -> {outcome}", profile=profile.name, action=action)
    return ctx.actions.spawn(action, profile, lines, exit_code=code, step_s=step_s, on_change=on_change)


def _spawn_uninstall(ctx: Ctx, profile, name: str, action: str):
    """``hermes -p <p> skills uninstall <name> --yes`` (HA/hermes_cli/skills_hub.py:1211-1223,
    HA/tools/skills_hub_install.py:246-265)."""
    row = next((r for r in _hub_rows(ctx, profile) if r["name"] == name), None)
    if row is None:
        lines, code = [f"Error: '{name}' is not a hub-installed skill (may be a builtin)"], 1
    else:
        lines, code = [f"Uninstalled '{name}' from {row['category'] + '/' if row.get('category') else ''}{row['_dir']}",
                       ""], 0
    applied = {"done": False}

    def on_change(job):
        if job.running or applied["done"]:
            return
        applied["done"] = True
        if job.state == "done" and row is not None and row in _st(ctx, profile)["skills"]:
            _st(ctx, profile)["skills"].remove(row)
            _changed(ctx, profile, f"uninstalled {name}")

    return ctx.actions.spawn(action, profile, lines, exit_code=code, step_s=0.4, on_change=on_change)


def _update_rows(ctx: Ctx, profile) -> list:
    return [r for r in _hub_rows(ctx, profile) if r.get("_update")]


def _spawn_update(ctx: Ctx, profile):
    """``hermes -p <p> skills update`` (HA/hermes_cli/skills_hub.py:1120-1177): locally edited skills are
    skipped, a scan-blocked new version fails the run (exit 1)."""
    rows = _update_rows(ctx, profile)
    lines, updated, failed, skipped = [], [], [], []
    if not rows:
        lines = ["No updates available.", ""]
    for r in rows:
        if r.get("_edited"):
            skipped.append(r)
            lines.append(f"Skipping: {r['name']} — you have local edits (update would overwrite them).")
            continue
        lines.append(f"Updating: {r['name']}")
        entry = _catalog_entry(ctx, r["_hub"]["identifier"]) or {
            "name": r["name"], "source": r["_hub"]["source"], "trust_level": r["_hub"]["trust_level"],
            "_verdict": "safe", "identifier": r["_hub"]["identifier"], "repo": None, "tags": [],
            "description": r["description"]}
        v = _verdict(ctx, entry)
        policy, _ = _policy(entry["trust_level"], v, len(FINDINGS[v]))
        lines += _scan_lines(r["name"], entry["source"], entry["trust_level"], v, FINDINGS[v])
        if policy != "allow":
            lines.append(f"Not installed: {_block_message(entry['identifier'], entry['trust_level'], v, len(FINDINGS[v]))}")
            failed.append(r)
        else:
            lines.append(f"Installed: {r['category'] + '/' if r.get('category') else ''}{r['_dir']}")
            updated.append(r)
    if updated:
        lines.append(f"Updated {len(updated)} skill(s).")
    if skipped:
        lines += [f"{len(skipped)} skill(s) kept your local edits: {', '.join(sorted(r['name'] for r in skipped))}.",
                  "Overwrite with: hermes skills update <name> --force"]
    if failed:
        lines.append(f"Not updated: {', '.join(sorted(r['name'] for r in failed))} (see the messages above).")
    code = 1 if failed else 0
    applied = {"done": False}

    def on_change(job):
        if job.running or applied["done"]:
            return
        applied["done"] = True
        if job.state not in ("done", "failed") or not updated:
            return
        now = _iso(ctx.now())
        for r in updated:
            r["_update"] = False
            r["_hub"]["updated_at"] = now
        _changed(ctx, profile, f"updated {len(updated)}")

    return ctx.actions.spawn("skills-update", profile, lines, exit_code=code, step_s=0.4, on_change=on_change)


# ── exports (M-memgraph's /api/learning/node, M-agents) ───────────────────────────────────────

def export_list(ctx: Ctx, profile) -> list:
    prof = ctx.profile(profile)
    st = _st(ctx, prof)
    out = []
    damaged = st["usage_damaged"]
    for r in st["skills"]:
        item = _public(r, damaged)
        # A corrupt .usage.json reads as no records (HA/tools/skill_usage.py:352-356, 383-): provenance, pin and
        # timestamps are gone with the counts, so the learning graph shows no learned skill.
        item.update({"dir": r["_dir"], "pinned": False if damaged else r["_pinned"], "state": r["_state"],
                     "created_by": None if damaged else r["_created_by"],
                     "created_at": r["_created_at"], "last_used_at": None if damaged else r["_last_used_at"],
                     "related_skills": list(r["_related"]), "identifier": (r["_hub"] or {}).get("identifier"),
                     "path": _row_path(ctx, prof, r)})
        out.append(item)
    return out


def export_detail(ctx: Ctx, profile, name: str) -> dict:
    """``_skill_detail`` (HA/agent/learning_mutations.py:151-159)."""
    prof = ctx.profile(profile)
    row = _find(ctx, prof, name)
    if row is None:
        if name in _st(ctx, prof)["broken"]:
            return {"ok": False, "message": f"SKILL.md missing for '{name}'"}
        return {"ok": False, "message": f"skill '{name}' not found"}
    return {"ok": True, "kind": "skill", "id": name, "label": name, "content": row["_content"]}


def _edit(ctx: Ctx, profile, name: str, content: str):
    """``_edit_skill`` (HA/tools/skill_manager_tool.py:541-551): (result, error)."""
    if not isinstance(content, str):
        return None, "Content cannot be empty."
    _, err = parse_frontmatter(content)
    err = err or _content_size_error(content)
    if err:
        return None, err
    row = _find(ctx, profile, name)
    if row is None:
        return None, _not_found_error(ctx, profile, name)
    err = _desc_budget_error(content, row["_content"])
    if err:
        return None, err
    fields, _ = parse_frontmatter(content)
    row["_content"] = content
    row["description"] = fields.get("description", row["description"])[:MAX_DESCRIPTION_LENGTH]
    # The learning graph re-reads related_skills from the new frontmatter (HA/agent/learning_graph.py:47-50).
    raw = fields.get("related_skills", "")
    row["_related"] = [r.strip().strip("'\"") for r in raw.strip("[]").split(",") if r.strip()] if raw else []
    if row["provenance"] == "hub":
        row["_edited"] = True
    path = _row_path(ctx, profile, row).rsplit("/", 1)[0]
    result = {"success": True, "message": f"Skill '{name}' updated (full rewrite).", "path": path,
              "_change": {"description": fields.get("description", "")[:120]}}
    _changed(ctx, profile, f"edited {name}")
    return result, None


def export_set_content(ctx: Ctx, profile, name: str, text: str) -> dict:
    """``_edit_skill`` of HA/agent/learning_mutations.py:193-199."""
    prof = ctx.profile(profile)
    result, err = _edit(ctx, prof, name, text)
    if err:
        return {"ok": False, "message": err}
    return {"ok": True, "message": f"updated '{name}'"}


def export_archive(ctx: Ctx, profile, name: str) -> dict:
    """``_delete_skill`` (HA/agent/learning_mutations.py:168-180) + ``archive_skill``
    (HA/tools/skill_usage.py:653-680, eligibility 278-291): pinned first, then external, hub, bundled."""
    prof = ctx.profile(profile)
    st = _st(ctx, prof)
    row = _find(ctx, prof, name, include_hidden=False)
    if row is not None and row["_pinned"]:
        return {"ok": False, "message": f"'{name}' is pinned — unpin it first (hermes curator unpin {name})"}
    if row is not None and row["provenance"] == "external":
        return {"ok": False, "message": f"skill '{name}' lives in skills.external_dirs; external skills are read-only "
                                        "to the curator"}
    if row is not None and row["provenance"] == "hub":
        return {"ok": False, "message": f"skill '{name}' is hub-installed; never archive"}
    if row is not None and row["provenance"] == "bundled":
        return {"ok": False, "message": f"skill '{name}' is a bundled built-in; enable curator.prune_builtins to "
                                        "allow pruning it"}
    if row is None:
        return {"ok": False, "message": f"skill '{name}' not found"}
    st["skills"].remove(row)
    row["_state"] = "archived"
    row["_archived_at"] = ctx.now()
    st["archived"].append(row)
    _changed(ctx, prof, f"archived {name}")
    return {"ok": True, "message": f"archived '{name}' — restore with: hermes curator restore {name}"}


def export_enabled_names(ctx: Ctx, profile) -> list:
    return [r["name"] for r in _st(ctx, ctx.profile(profile))["skills"] if r["enabled"]]


def export_set_disabled(ctx: Ctx, profile, names) -> dict:
    """``save_disabled_skills`` (HA/hermes_cli/skills_config.py:43-54) as profiles.configure's ``disabled_skills``
    section writes it (HA/tui_gateway/methods_profiles.py:664-670): replace semantics, essential skills dropped.
    profiles.describe matches folder names case-insensitively (:362-366), the skill loader the load name, so a row
    is off when either is listed."""
    prof = ctx.profile(profile)
    st = _st(ctx, prof)
    disabled = {str(n).strip() for n in (names or ()) if str(n).strip()} - ESSENTIAL
    low = {n.lower() for n in disabled}
    matched, moved = set(), []
    for row in st["skills"]:
        if row["name"] in ESSENTIAL:
            continue
        off = row["name"].lower() in low or row["_dir"].lower() in low
        if off:
            matched.update(n for n in disabled if n.lower() in (row["name"].lower(), row["_dir"].lower()))
        if row["enabled"] == off:
            row["enabled"] = not off
            moved.append(row["name"])
    st["disabled_extra"] = disabled - matched
    if moved:
        _changed(ctx, prof, f"disabled list replaced ({len(moved)} moved)")
    return {"ok": True, "disabled": sorted(disabled), "changed": sorted(moved)}


# ── admin ─────────────────────────────────────────────────────────────────────────────────────

def _profiles_arg(ctx: Ctx, kw: dict) -> list:
    if "profile" in kw:
        prof = ctx.profile(kw["profile"])
        if prof is None:
            raise ValueError(f"unknown profile {kw['profile']!r}")
        return [prof]
    return list(ctx.profiles().values())


def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = ctx.global_state()
    verb = args[0] if args else ""
    if verb == "hub" and len(args) >= 2:
        if args[1] in ("down", "up"):
            g["hub_down"] = args[1] == "down"
            return {"hub_down": g["hub_down"]}
        if args[1] in ("no-index", "index"):
            g["index_available"] = args[1] == "index"
            return {"index_available": g["index_available"]}
        if args[1] == "timeouts" and len(args) == 3 and args[2] in ("on", "off"):
            g["timeouts"] = args[2] == "on"
            return {"timeouts": g["timeouts"]}
    if verb == "scan" and len(args) == 3 and args[2] in ("safe", "caution", "dangerous", "clear"):
        if args[2] == "clear":
            g["scan"].pop(args[1], None)
        else:
            g["scan"][args[1]] = args[2]
        return {"scan": dict(g["scan"])}
    if verb == "install" and len(args) == 3 and args[2] in ("ok", "blocked", "blocked-legacy", "fail", "slow",
                                                           "exists", "lost", "spawn-fail", "auto"):
        if args[2] == "auto":
            g["install"].pop(args[1], None)
        else:
            g["install"][args[1]] = args[2]
        return {"install": dict(g["install"])}
    if verb == "updates" and len(args) == 2:
        n = max(0, int(args[1]))
        out = {}
        for prof in _profiles_arg(ctx, kw):
            rows = _hub_rows(ctx, prof)
            for i, r in enumerate(rows):
                r["_update"] = i < n
            out[prof.name] = [r["name"] for r in rows if r["_update"]]
        return {"updates": out}
    if verb == "usage-damaged" and len(args) == 2 and args[1] in ("on", "off"):
        profs = _profiles_arg(ctx, kw)
        for prof in profs:
            _st(ctx, prof)["usage_damaged"] = args[1] == "on"
        return {"usage_damaged": {p.name: args[1] == "on" for p in profs}}
    if verb == "many" and len(args) in (2, 3):
        n = max(0, min(5000, int(args[1])))
        cats = ["research", "writing", "household", "software", "media", "finance", "travel", "data"]
        words = ["notes", "planner", "helper", "digest", "tracker", "checker", "drafter", "sorter"]
        if len(args) == 3 and args[2] == "official":
            rng = ctx.rng("many-official")
            for i in range(n):
                cat = cats[i % len(cats)]
                name = f"extra-{rng.choice(words)}-{i:04d}"
                g["official"].append({"name": name, "description": f"Extra catalog entry number {i} for scroll checks.",
                                      "source": "official", "identifier": f"official/{cat}/{name}",
                                      "trust_level": "builtin", "repo": NOUS_REPO, "tags": [cat], "category": cat,
                                      "_verdict": "safe"})
            return {"official": len(g["official"])}
        if len(args) == 3:
            raise ValueError("skills many <n> [official] [profile=]")
        prof = ctx.profile(kw.get("profile", "default"))
        if prof is None:
            raise ValueError(f"unknown profile {kw.get('profile')!r}")
        rng = ctx.rng(prof.name, "many")
        provs = ["bundled", "agent", "external", "agent"]
        st = _st(ctx, prof)
        for i in range(n):
            name = f"bulk-{rng.choice(words)}-{i:04d}"
            spec = (name, cats[i % len(cats)] if i % 9 else None, provs[i % len(provs)], rng.randint(0, 40),
                    i % 7 != 3, i % 11 == 5, f"Bulk skill {i} for scroll and search checks.", {})
            st["skills"].append(_make_row(ctx, spec, i))
        _sort(st["skills"])
        _changed(ctx, prof, f"many {n}")
        return {"total": len(st["skills"]), "profile": prof.name}
    if verb == "add" and len(args) == 2:
        prof = ctx.profile(kw.get("profile", "default"))
        if prof is None:
            raise ValueError(f"unknown profile {kw.get('profile')!r}")
        name = args[1]
        if not VALID_NAME_RE.match(name) or _by_load_name(ctx, prof, name):
            raise ValueError(f"bad or existing skill name {name!r}")
        prov = kw.get("provenance", "agent")
        if prov not in ("agent", "bundled", "external"):
            raise ValueError("provenance must be agent, bundled or external")
        spec = (name, kw.get("category") or None, prov, 0, True, False, f"Added outside Capiz ({name}).",
                {"created_by": "agent" if prov == "agent" else None})
        st = _st(ctx, prof)
        st["skills"].append(_make_row(ctx, spec, len(st["skills"])))
        _sort(st["skills"])
        _changed(ctx, prof, f"added {name}")
        return {"added": name, "profile": prof.name}
    if verb == "archive" and len(args) == 2:
        return export_archive(ctx, kw.get("profile", "default"), args[1])
    if verb == "set-content" and len(args) == 2:
        content = (kw.get("json") or {}).get("content") if isinstance(kw.get("json"), dict) else None
        return export_set_content(ctx, kw.get("profile", "default"), args[1], content)
    raise ValueError("skills hub down|up|no-index|index|timeouts on|off | scan <identifier> safe|caution|dangerous|clear"
                     " | install <identifier> ok|blocked|blocked-legacy|fail|slow|exists|lost|spawn-fail|auto"
                     " | updates <n> [profile=] | usage-damaged on|off [profile=] | many <n> [official] [profile=]"
                     " | add <name> [profile=] [category=] [provenance=] | archive <name> [profile=]"
                     " | set-content <name> [profile=] {\"content\": …}")


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def _body_str(ctx: Ctx, body: dict, key: str) -> str:
    """A required ``str`` body field (FastAPI/Pydantic 422 shapes)."""
    if key not in body:
        raise ctx.http_422(("body", key), "Field required", type="missing")
    value = body[key]
    if not isinstance(value, str):
        raise ctx.http_422(("body", key), "Input should be a valid string", type="string_type")
    return value


def _body_bool(ctx: Ctx, body: dict, key: str) -> bool:
    if key not in body:
        raise ctx.http_422(("body", key), "Field required", type="missing")
    value = body[key]
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str) and value.strip().lower() in ("true", "false", "1", "0", "yes", "no", "on", "off"):
        return value.strip().lower() in ("true", "1", "yes", "on")
    raise ctx.http_422(("body", key), "Input should be a valid boolean", type="bool_type")


def _hub_unavailable(ctx: Ctx, prefix: str):
    if ctx.global_state()["hub_down"]:
        raise ctx.http_error(502, f"{prefix}: could not reach the skills hub (mock: skills hub down)")


def _search(ctx: Ctx, query: str, source: str):
    """(results, source_counts, timed_out) over the official catalog and the community index; substring match on
    name, description, tags and identifier (HA/tools/skills_hub_official.py:325-357)."""
    g = ctx.global_state()
    q = query.lower()

    def hit(e):
        hay = " ".join([e["name"], e["description"], " ".join(e["tags"]), e["identifier"]]).lower()
        return q in hay

    index = g["index_available"]
    if index:
        active = ["official", "hermes-index", "url", "browse-sh"]
    else:
        active = ["official", "skills-sh", "well-known", "url", "github", "clawhub", "lobehub", "browse-sh"]
    timed_out = []
    if g["timeouts"]:
        timed_out = ["browse-sh"] if index else ["lobehub", "browse-sh"]
    if source and source != "all":
        active = [s for s in active if s == source] or ([source] if source in dict(SOURCES) else [])
        timed_out = [s for s in timed_out if s in active]
    counts: dict = {}
    results = []
    for sid in active:
        if sid in timed_out:
            continue
        if sid == "official":
            got = [e for e in g["official"] if hit(e)]
        elif sid == "hermes-index":
            got = [e for e in g["community"] if e["source"] in API_SOURCE_IDS and hit(e)]
        elif sid == "url":
            got = []
        else:
            got = [e for e in g["community"] if e["source"] == sid and hit(e)]
        counts[sid] = len(got)
        results += got
    seen: dict = {}
    for e in results:
        prev = seen.get(e["identifier"])
        if prev is None or TRUST_RANK.get(e["trust_level"], 0) > TRUST_RANK.get(prev["trust_level"], 0):
            seen[e["identifier"]] = e
    return list(seen.values()), counts, timed_out


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("list", export_list)
    reg.export("detail", export_detail)
    reg.export("set_content", export_set_content)
    reg.export("archive", export_archive)
    reg.export("enabled_names", export_enabled_names)
    reg.export("set_disabled", export_set_disabled)

    # ── installed skills ──────────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/skills", override=True)
    def list_skills(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:366-401: a JSON array; disabled rows included; platform-excluded
        skills left out; ``usage`` = use+view+patch (HA/tools/skill_usage.py:145-147); provenance hub > bundled >
        external > agent; a damaged ``.usage.json`` reads as usage 0 / unlocked (skills.py:404-415)."""
        st = _st(ctx, req.profile)
        return [_public(r, st["usage_damaged"]) for r in st["skills"]]

    @reg.rest("GET", "/api/skills/content")
    def get_content(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:459-477 (lookup: HA/tools/skill_manager_tool.py:273-333)."""
        name = req.query("name")
        if name is None:
            raise ctx.http_422(("query", "name"), "Field required", type="missing")
        prof = req.profile
        row = _find(ctx, prof, name)
        if row is None:
            if name in _st(ctx, prof)["broken"]:
                raise ctx.http_error(404, f"Skill '{name}' has no SKILL.md.")
            raise ctx.http_error(404, f"Skill '{name}' not found.")
        return {"name": name, "content": row["_content"], "path": _row_path(ctx, prof, row)}

    @reg.rest("PUT", "/api/skills/toggle")
    def toggle(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:441-456 + HA/hermes_cli/skills_config.py:43-54: writes the global
        ``skills.disabled`` list; ``hermes-agent`` is silently kept on; an unknown name is stored too."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name")
        enabled = _body_bool(ctx, body, "enabled")
        prof = req.profile
        st = _st(ctx, prof)
        row = _by_load_name(ctx, prof, name)
        moved = False
        if name in ESSENTIAL:
            pass
        elif row is not None:
            moved = row["enabled"] != enabled
            row["enabled"] = enabled
        else:
            (st["disabled_extra"].discard if enabled else st["disabled_extra"].add)(name)
        if moved:
            _changed(ctx, prof, f"toggle {name} {'on' if enabled else 'off'}")
        return {"ok": True, "name": name, "enabled": enabled}

    @reg.rest("PUT", "/api/skills/lock")
    def lock(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:418-438: ``.usage.json`` ``locked`` keyed by the skill's folder."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name")
        locked = _body_bool(ctx, body, "locked")
        prof = req.profile
        row = _find(ctx, prof, name)
        if row is None:
            raise ctx.http_error(404, f"Skill '{name}' not found.")
        if _st(ctx, prof)["usage_damaged"]:
            verb = "lock" if locked else "unlock"
            raise ctx.http_error(500, f"Could not {verb} '{row['_dir']}': skills/.usage.json is damaged or not writable.")
        if row["locked"] != locked:
            row["locked"] = locked
            _changed(ctx, prof, f"lock {name} {locked}")
        return {"ok": True, "name": name, "locked": locked}

    @reg.rest("POST", "/api/skills")
    def create(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:480-492 → ``_create_skill`` (HA/tools/skill_manager_tool.py:500-538);
        400 with the refusal text."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name")
        content = _body_str(ctx, body, "content")
        category = body.get("category")
        if category is not None and not isinstance(category, str):
            raise ctx.http_422(("body", "category"), "Input should be a valid string", type="string_type")
        category = category.strip() if isinstance(category, str) and category.strip() else None
        prof = req.profile
        err = None
        if not name:
            err = "Skill name is required."
        elif len(name) > MAX_NAME_LENGTH:
            err = f"Skill name exceeds {MAX_NAME_LENGTH} characters."
        elif not VALID_NAME_RE.match(name):
            err = (f"Invalid skill name '{name}'. Use lowercase letters, numbers, hyphens, dots, and underscores. "
                   "Must start with a letter or digit.")
        elif category is not None and ("/" in category or "\\" in category or not VALID_NAME_RE.match(category)):
            err = (f"Invalid category '{category}'. Use lowercase letters, numbers, hyphens, dots, and underscores. "
                   "Categories must be a single directory name.")
        if err is None:
            fields, err = parse_frontmatter(content)
            err = err or _content_size_error(content)
        if err is None:
            existing = _find(ctx, prof, name)
            if existing is not None:
                err = f"A skill named '{name}' already exists at {_row_path(ctx, prof, existing).rsplit('/', 1)[0]}."
        if err is None:
            err = _desc_budget_error(content, None)
        if err:
            raise ctx.http_error(400, err)
        fields, _ = parse_frontmatter(content)
        st = _st(ctx, prof)
        row = {"name": name, "description": fields["description"][:MAX_DESCRIPTION_LENGTH], "category": category,
               "locked": False, "enabled": name not in st["disabled_extra"], "usage": 0, "provenance": "agent",
               "_m": 1, "_dir": name, "_pinned": False, "_state": "active", "_created_by": "user",
               "_created_at": ctx.now(), "_last_used_at": None, "_related": [], "_update": False, "_edited": False,
               "_hidden": False, "_content": content, "_hub": None}
        st["skills"].append(row)
        _sort(st["skills"])
        _changed(ctx, prof, f"created {name}")
        rel = f"{category}/{name}" if category else name
        result = {"success": True, "message": f"Skill '{name}' created.", "path": rel,
                  "skill_md": _row_path(ctx, prof, row), "_change": {"description": fields["description"][:120]},
                  "hint": "To add reference files, templates, or scripts, use skill_manage(action='write_file', "
                          f"name='{name}', file_path='references/example.md', file_content='...')"}
        if category:
            result["category"] = category
        return result

    @reg.rest("PUT", "/api/skills/content")
    def put_content(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:495-506 → ``_edit_skill`` (skill_manager_tool.py:541-551); 404 when
        the refusal says "not found", else 400."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name")
        content = _body_str(ctx, body, "content")
        result, err = _edit(ctx, req.profile, name, content)
        if err:
            raise ctx.http_error(404 if "not found" in err.lower() else 400, err)
        return result

    # ── hub reads ─────────────────────────────────────────────────────────────────────────────
    @reg.rest("GET", "/api/skills/hub/official")
    def official(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:147-168: local scan of the optional catalog; ``category`` = the
        identifier's first segment; ``installed`` matched by identifier against the profile's lock."""
        installed = _installed_map(ctx, req.profile)
        out = []
        for e in ctx.global_state()["official"]:
            row = _payload(e)
            row["category"] = e.get("category") or "general"
            row["installed"] = e["identifier"] in installed
            out.append(row)
        return {"skills": out}

    @reg.rest("GET", "/api/skills/hub/sources")
    def sources(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:171-206 (outbound in Hermes: index download, cache rewrite)."""
        _hub_unavailable(ctx, "Hub sources failed")
        g = ctx.global_state()
        index = g["index_available"]
        out = []
        for sid, label in SOURCES:
            entry = {"id": sid, "label": label}
            if sid == "github":
                entry["rate_limited"] = False
            if sid == "hermes-index":
                entry["available"] = index
            out.append(entry)
        for entry in out:
            entry["searchable"] = not (index and entry["id"] in API_SOURCE_IDS)
        featured = [_payload(e) for e in g["community"]][:12] if index else []
        return {"sources": out, "index_available": index, "featured": featured,
                "installed": _installed_map(ctx, req.profile)}

    @reg.rest("GET", "/api/skills/hub/search")
    def search(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:209-239: empty ``q`` → empty answer with no work; ``limit``
        clamped 1-50; deduped by identifier preferring builtin > trusted > community."""
        limit = req.query_int("limit", 20)        # FastAPI validates the query before the handler runs
        query = (req.query("q") or "").strip()
        if not query:
            return {"results": [], "source_counts": {}, "timed_out": [], "installed": {}}
        source = req.query("source") or "all"
        _hub_unavailable(ctx, "Hub search failed")
        results, counts, timed_out = _search(ctx, query, source)
        capped = min(max(limit, 1), 50)
        return {"results": [_payload(e) for e in results[:capped]], "source_counts": counts, "timed_out": timed_out,
                "installed": _installed_map(ctx, req.profile)}

    @reg.rest("GET", "/api/skills/hub/preview")
    def preview(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:251-286: SKILL.md + sorted file names; local for a vendored official
        skill, outbound otherwise (so "hub down" fails only those)."""
        ident = (req.query("identifier") or "").strip()
        if not ident:
            raise ctx.http_error(400, "identifier is required")
        e = _catalog_entry(ctx, ident)
        if e is None or not _vendored(e):
            _hub_unavailable(ctx, "Hub preview failed")
        if e is None:
            raise ctx.http_error(404, f"Skill not found: {ident}")
        return {**_payload(e), "skill_md": _entry_md(e), "files": _entry_files(e)}

    @reg.rest("GET", "/api/skills/hub/scan")
    def scan(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:289-363 (policy: HA/tools/skills_guard.py:35-42, 1149-1162). The
        verdict is the fixture's, or the one ``skills scan <identifier> …`` set."""
        ident = (req.query("identifier") or "").strip()
        if not ident:
            raise ctx.http_error(400, "identifier is required")
        e = _catalog_entry(ctx, ident)
        if e is None or not _vendored(e):
            _hub_unavailable(ctx, "Hub scan failed")
        if e is None:
            raise ctx.http_error(404, f"Skill not found: {ident}")
        verdict = _verdict(ctx, e)
        findings = [{k: f[k] for k in ("severity", "category", "file", "line", "description")} for f in FINDINGS[verdict]]
        counts = {sev: 0 for sev in ("critical", "high", "medium", "low")}
        for f in findings:
            counts[f["severity"]] += 1
        policy, reason = _policy(e["trust_level"], verdict, len(findings))
        return {"name": e["name"], "identifier": ident, "source": e["source"], "trust_level": e["trust_level"],
                "verdict": verdict, "summary": _summary(e["name"], verdict, findings), "policy": policy,
                "policy_reason": reason, "findings": findings, "severity_counts": counts,
                "tier1": copy.deepcopy(TIER1_DANGEROUS) if verdict == "dangerous" else None}

    @reg.rest("GET", "/api/skills/hub/updates")
    def updates(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:127-144: rows whose status is ``update_available``."""
        _hub_unavailable(ctx, "Update check failed")
        return {"updates": [{"name": r["name"], "identifier": r["_hub"]["identifier"], "source": r["_hub"]["source"]}
                            for r in _update_rows(ctx, req.profile)]}

    # ── hub writes (spawned actions) ──────────────────────────────────────────────────────────
    @reg.rest("POST", "/api/skills/hub/install")
    def install(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:99-106: ``hermes -p <p> skills install <id> --yes`` as action
        ``skills-install-<slug>-<sha1[:8]>`` (HA/hermes_cli/web_server_profiles.py:383-392); 400 blank identifier,
        500 spawn failure (HA/hermes_cli/web_routers/_common.py:162-177)."""
        body = req.require_json(dict)
        identifier = _body_str(ctx, body, "identifier").strip()
        if not identifier:
            raise ctx.http_error(400, "identifier is required")
        arg = _hub_profile_arg(req, body)
        prof = _target_profile(ctx, req, arg)
        return _spawn_install(ctx, prof, identifier, hub_action_name("install", identifier, arg))

    @reg.rest("POST", "/api/skills/hub/uninstall")
    def uninstall(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:109-116: ``hermes -p <p> skills uninstall <name> --yes``."""
        body = req.require_json(dict)
        name = _body_str(ctx, body, "name").strip()
        if not name:
            raise ctx.http_error(400, "name is required")
        arg = _hub_profile_arg(req, body)
        prof = _target_profile(ctx, req, arg)
        return _spawn_uninstall(ctx, prof, name, hub_action_name("uninstall", name, arg))

    @reg.rest("POST", "/api/skills/hub/update")
    def update(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/skills.py:119-124: ``hermes -p <p> skills update`` as action ``skills-update``
        (one shared name: a second run replaces the first)."""
        body = req.json()
        if body is not None and not isinstance(body, dict):
            raise ctx.http_422(("body",), "Input should be a valid dictionary", type="dict_type")
        prof = _target_profile(ctx, req, _hub_profile_arg(req, body))
        return _spawn_update(ctx, prof)

    # ── RPC ───────────────────────────────────────────────────────────────────────────────────
    @reg.rpc("skills.manage")
    async def skills_manage(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_tools.py:1403-1463 (legacy, profile-scoped; contract
        HA/tui_gateway/contracts/tools_mcp_plugins.py:167-228): unknown action → 4017, body errors → 5024,
        install refusal → 5031 with data {installed:false, name, log}. Capiz never sends it (FORBIDDEN_RPC)."""
        p = call.params
        action = p.get("action", "list")
        query = p.get("query", "") or ""
        if not isinstance(query, str):
            query = str(query)
        prof = call.profile
        g = ctx.global_state()
        if action == "list":
            groups: dict = {}
            for r in _st(ctx, prof)["skills"]:
                if r["enabled"]:
                    groups.setdefault(r.get("category") or "general", []).append(r["name"])
            return {"skills": groups}
        if action not in ("search", "install", "browse", "inspect"):
            raise ctx.rpc_error(4017, f"unknown skills action: {action}")
        if g["hub_down"] and action != "install":
            raise ctx.rpc_error(5024, "could not reach the skills hub (mock: skills hub down)")
        if action == "search":
            results, _, _ = _search(ctx, query, "all") if query.strip() else ([], {}, [])
            results.sort(key=lambda e: -TRUST_RANK.get(e["trust_level"], 0))
            return {"results": [{"name": e["name"], "description": e["description"]} for e in results[:20]]}
        if action == "browse":
            try:
                page = int(p.get("page", 0) or 0) or (int(query) if query.isdigit() else 1)
                size = max(1, min(int(p.get("page_size", 20)), 100))
            except (TypeError, ValueError) as exc:
                raise ctx.rpc_error(5024, str(exc))
            rows = sorted(g["official"] + g["community"], key=lambda e: (-TRUST_RANK.get(e["trust_level"], 0), e["name"]))
            if not rows:
                return {"items": [], "page": 1, "total_pages": 1, "total": 0}
            total_pages = max(1, -(-len(rows) // size))
            page = max(1, min(page, total_pages))
            chunk = rows[(page - 1) * size: page * size]
            return {"items": [{"name": e["name"], "description": e["description"], "source": e["source"],
                               "trust": e["trust_level"], "identifier": e["identifier"]} for e in chunk],
                    "page": page, "total_pages": total_pages, "total": len(rows)}
        if action == "inspect":
            e = _catalog_entry(ctx, query)
            if e is None:
                return {"info": {}}
            md = _entry_md(e)
            return {"info": {"name": e["name"], "description": e["description"], "source": e["source"],
                             "identifier": e["identifier"], "tags": list(e["tags"]), "skill_md_preview": md[:400]}}
        # install: inside the gateway process (no action, no scan report on success)
        forced = g["install"].get(query)
        if forced == "spawn-fail":
            forced = "fail"
        lines, code, entry, outcome = _install_script(ctx, prof, query, forced)
        if outcome == "slow":
            await ctx.sleep(3.0)
        if code != 0 or outcome in ("lost", "exists"):     # an "already installed" no-op is not installed=True
            log = "\n".join(lines[-12:]).strip()
            raise ctx.rpc_error(5031, log.splitlines()[-1] if log else "skill install failed",
                                data={"installed": False, "name": query, "log": log or None})
        if outcome in ("ok", "slow"):
            _apply_install(ctx, prof, entry, _verdict(ctx, entry))
            _changed(ctx, prof, f"installed {entry['name']} (skills.manage)")
        return {"installed": True, "name": query}

    @reg.rpc("skills.reload")
    def skills_reload(ctx: Ctx, call: Call):
        """HA/gateway/session_ancillary.py:110-136 (authority): only session_id and profile allowed, a session
        the authority holds is required; rescans that session's skill-command map."""
        p = call.params
        sid = p.get("session_id")
        if set(p) - {"session_id", "profile"} or not isinstance(sid, str) or not sid:
            raise ctx.refusal("invalid_params")
        session = ctx.find_session(call.profile, sid)
        if session is None:
            raise ctx.refusal("not_found")
        st = _st(ctx, call.profile)
        now = {r["name"]: r for r in st["skills"] if r["enabled"]}
        seen = st["reload_seen"].get(session.stored_id)
        if seen is None:
            seen = set(st.get("baseline") or now)
        added = [{"name": n, "description": now[n]["description"]} for n in sorted(set(now) - seen)]
        removed = [{"name": n, "description": ""} for n in sorted(seen - set(now))]
        st["reload_seen"][session.stored_id] = set(now)
        lines = ["Reloading skills..."] + ([] if added or removed else ["No new skills detected."])
        for label, items in (("Added skills:", added), ("Removed skills:", removed)):
            if items:
                lines.append(label)
                lines.extend(f"  - {item['name']}" for item in items)
        lines.append(f"{len(now)} skill(s) available")
        return {"output": "\n".join(lines),
                "result": {"added": added, "removed": removed, "unchanged": sorted(set(now) & seen),
                           "total": len(now), "commands": len(now)}}
