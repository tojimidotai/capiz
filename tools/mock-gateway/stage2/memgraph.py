"""Learning graph ("Memory graph" tab of the Memory page) and its node edits (group ``memgraph``, unit M-memgraph).

Shapes follow analysis/stage2/memory-graph-inbox-library.md §3 and §5, checked against the Hermes 1.0.7 source
(``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only).
Every fixture is invented. Nodes are built the way ``HA/agent/learning_graph.py`` builds them, from the skills and
the built-in memory files of the profile the ticket names.

Where the data comes from (each part independently, so the module also runs alone with ``--stage2 memgraph``)
  skills   M-skills loaded  -> ``skills.list(profile)`` rows; node GET/PUT/DELETE for a skill id pass through
                               ``skills.detail`` / ``skills.set_content`` / ``skills.archive`` (GET non-ok -> 404,
                               PUT/DELETE non-ok -> 400 with the message as ``detail``, as status.py does)
           otherwise        -> this module's own small invented skill store (same answers, same messages)
  memory   M-memory loaded -> entries read through ``memory.chunks(profile)`` ({"memory"|"user": {entries,
                               exists, mtime, …}}), limits through ``memory.limits``, writes (after this module's
                               own resolve and budget check) through ``memory.set_entries(profile, target, entries)``
           otherwise        -> this module's own MEMORY.md / USER.md entries (bumble near-full: 2,152/2,200 and
                               1,365/1,375 chars, so lengthening an entry is refused ``over_budget``)
  ``memgraph many`` adds graph-only stress nodes in this module's own overlay (see Admin).

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home)
  GET    /api/learning/graph?profile=            {nodes, edges, clusters, memory, stats}
                                                 HA/hermes_cli/web_routers/status.py:945-961,
                                                 HA/agent/learning_graph.py:218-256 (skills 82-122, edges/stats
                                                 125-140, memory cards 143-185, mentions 192-204, filter 207-215)
  GET    /api/learning/node?id=&profile=         {ok, kind, id, label, content}; non-ok -> 404 {detail: message};
                                                 no id -> 422 (FastAPI ``id: str``)
                                                 status.py:964-976, HA/agent/learning_mutations.py:139-159
  PUT    /api/learning/node?profile= {id, content[, profile]}   {ok, message: "updated memory in MEMORY.md" |
                                                 "updated '<skill>'"}; non-ok -> 400 (over_budget, empty, stale id,
                                                 bad id, skill edit refusals)
                                                 status.py:990-995, HA/hermes_cli/web_models.py:271-274,
                                                 learning_mutations.py:85-119, 189-207
  DELETE /api/learning/node?profile= {id[, profile]}            {ok, message: "deleted memory from USER.md" |
                                                 "archived 'x' — restore with: hermes curator restore x"}; non-ok
                                                 -> 400 (pinned, hub/bundled/external, stale id)
                                                 status.py:979-987, web_models.py:267-269, learning_mutations.py:164-184,
                                                 HA/tools/skill_usage.py:278-291, 653-680
  Body ``profile`` wins over the query in the real route; the core guard has already proved both name the ticket
  home, so the module reads ``req.profile``. A memory write is not announced by any event (no watcher covers the
  memories folder, HA/tui_gateway/change_watcher.py:919-943); a skill edit/archive emits ``skills.changed {}``
  (M-skills does it when it is loaded, this module otherwise).
RPC (legacy, contracts with NO ``profile`` key: they act on the launch home ``default``; sending ``profile``
     answers 4000 "invalid params … profile: Extra inputs are not permitted", so bumble is REST-only)
  learning.detail {id?}            node_detail(str(id))  -> the result object, ``ok:false`` is a result, not an error
  learning.edit   {id?, content?}  edit_node(str(id), str(content))
  learning.delete {id?}            delete_node(str(id))
  learning.frames {cols?, rows?, frames?}   the /journey timeline pre-render {frames, legend, categories, buckets,
                                   summary, axis, count, cols, rows} (simplified grids, same keys)
  HA/tui_gateway/methods_tools.py:1372-1400, HA/tui_gateway/contracts/tools_mcp_plugins.py:262-362,
  HA/agent/learning_graph_render.py:333-426
Memory rules modelled (HA/tools/memory_tool_store.py:25, 355-406, 704-712; HA/agent/learning_mutations.py:23-119)
  entries split on "\\n§\\n", stripped, blanks dropped; ids ``memory:<memory|profile>:<global index>:<sha256[:12]>``
  (MEMORY.md cards first); a fingerprinted id resolves by text (stale -> "memory node id is stale — refresh the
  graph"), a 3-part legacy id by position; a missing file -> "<file> not found"; a replacement is stripped, an
  empty one refused ("empty memory — use delete to remove it"), the joined file must stay within the limit
  ("Replacement would put memory at 2,345/2,200 chars. Shorten the new content."); a delete is never budget-
  checked; identical entries collapse on every write; limits from ``memory.limits(profile)`` when M-memory
  exports it, else 2200 / 1375 (HA/hermes_cli/config_defaults.py:1254-1268).
Exports (``ctx.call("memgraph.<name>", profile, …)``)
  graph(profile)                    the GET /api/learning/graph payload
  memory_entries(profile)           {"memory": [...] | None, "user": [...] | None} (None = file missing), from
                                    whichever memory backend is in use
  memory_reset(profile, target)     drop this module's own MEMORY.md/USER.md ("all"|"memory"|"user"); returns the
                                    deleted names (standalone runs only: M-memory's reset clears its own store, which
                                    this module then reads)
Admin (``mock-admin "memgraph <verb> …"``)
  many <n> [memories=<m>] [profile=default]   n stress skill nodes (+ m memory cards, default min(50, n // 8)) in
                                    this module's overlay: related edges, 12 categories, a year of timestamps; their
                                    ids answer GET/PUT/DELETE here; overlay memory cards are not budget-checked
  many off [profile=]               drop the overlay
  edit refuse [times=N|*] [message=…]   the next edits (REST PUT and RPC learning.edit) answer {ok:false, message}
                                    (default "MEMORY.md write failed" / "USER.md write failed" / "edit failed",
                                    the real fallbacks); ``edit ok`` disarms
  delete refuse [times=N|*] [message=…] the same for deletes (default "<file> write failed" / "delete failed");
                                    ``delete ok`` disarms
  agent-forget <memory|user> <index> [profile=]    the agent's memory tool removes that entry out of band (ids of
                                    later entries shift; their fingerprints still resolve)
  agent-rewrite <memory|user> <index> [profile=]   the agent rewrites that entry (its old id goes stale)
  source [profile=]                 which stores are in use: {skills: own|skills-module, memory: own|memory-module,
                                    memory_reader, limits, empty, overlay} (mock-only introspection for tests)
  Empty mode (``empty memgraph on``): nothing learned yet. The graph is empty for every profile, whatever
  M-skills / M-memory hold (so the Memory page's Notes tab, which lists entries from this graph, is empty too),
  and this module's own stores are empty; node routes still reach M-skills / M-memory when they are loaded. For a
  consistent "nothing at all" state use ``empty all on``.
Whether another module is loaded is read from the loader's export table (``_export_fn``); every call to it goes
through ``ctx.call``. Loaded modules are detected per request, so the module never caches another group's data.
Fixtures (own stores, used when M-skills / M-memory are not loaded)
  default ("power user"): 12 learned skills over 7 categories (hub and agent-made, one uncategorised so it
  falls in "skills" as on disk, learning_graph.py:117; one pinned, one stale, one
  user-made skill learned by use, related links incl. one to an external skill that is dropped) + 3 skills that
  must NOT show (bundled, external, unused user skill); MEMORY.md 6 entries (one over 1200 chars, a markdown
  heading, a title over 80 chars), USER.md 3. bumble: 9 learned skills over 5 categories (a pinned and a stale
  one) + 3 hidden; MEMORY.md 8 entries = 2,152 chars, USER.md 10 entries = 1,365 chars. Skill names overlap
  M-skills' learned names so memory→skill mention edges exist in every combination.
"""
from __future__ import annotations

import datetime
import hashlib
import inspect
import math
import re
from collections import Counter

from _api import Call, Ctx, Registry, Req

GROUP = "memgraph"

ENTRY_DELIMITER = "\n§\n"                               # HA/tools/memory_tool_store.py:25
MEMORY_FILES = {"memory": "MEMORY.md", "profile": "USER.md"}   # HA/agent/learning_mutations.py:19
STORE_TARGETS = {"memory": "memory", "profile": "user"}       # learning_mutations.py:20
TARGET_SOURCES = {"memory": "memory", "user": "profile"}
DEFAULT_LIMITS = {"memory": 2200, "user": 1375}          # HA/hermes_cli/config_defaults.py:1262-1263
USAGE_TS_KEYS = ("last_activity_at", "last_used_at", "last_viewed_at", "last_patched_at", "created_at")
DESC_LIMIT = 60                                          # HA/agent/skill_utils.py:818-829 (index width)
MAX_DESCRIPTION_LENGTH = 1024
MAX_SKILL_CONTENT_CHARS = 100_000
_FRONTMATTER_END_RE = re.compile(r"\n---\s*\n")
_MISSING = object()

# ── invented fixtures ─────────────────────────────────────────────────────────────────────────
# (name, category, provenance, created_by, usage, pinned, state, related, description)
DEFAULT_SKILLS = [
    ("code-review", "software", "hub", None, 5, False, "active", ["git-tidy", "release-notes"],
     "Review a diff for correctness issues."),
    ("git-tidy", "software", "hub", None, 1, False, "active", [], "Prune merged branches and stale remotes."),
    ("release-notes", "software", "agent", "learn", 2, False, "active", ["code-review", "git-tidy"],
     "Draft release notes from merged changes."),
    ("meeting-notes", "productivity", "agent", "agent", 9, False, "active", ["release-notes", "standup-summary"],
     "Turn a transcript into notes and actions."),
    ("standup-summary", "productivity", "agent", "agent", 2, False, "active", [],
     "Post yesterday, today and blockers to the team."),
    ("pantry-planner", None, "hub", None, 7, False, "active", [], "Track what is in the pantry and what runs out."),
    ("lab-log", "research", "agent", "agent", 3, False, "active", ["paper-notes"],
     "Keep a dated log of experiments and results."),
    ("paper-notes", "research", "agent", "learn", 6, False, "active", ["lab-log", "reading-list"],
     "Summarise a paper into claims and open questions."),
    ("reading-list", "research", "agent", "agent", 0, False, "active", [], "Keep the reading list in order."),
    ("budget-tracker", "finance", "agent", "agent", 11, True, "active", ["invoice-helper"],
     "Track monthly spending against the budget."),
    ("trip-checklist", "lifestyle", "agent", "agent", 0, False, "stale", [], "Packing and booking checklist."),
    ("sql-helper", "data", "agent", "user", 4, False, "active", [], "Write and explain SQL queries."),
    # not learned: bundled (base), external mount, user-made and never used
    ("web-research", "research", "bundled", None, 12, False, "active", [], "Search the web and summarize sources."),
    ("invoice-helper", "finance", "external", None, 2, False, "active", [], "Number, total and file invoices."),
    ("garden-journal", None, "agent", "user", 0, True, "active", [], "Keep a dated log of the garden."),
]
BUMBLE_SKILLS = [
    ("bin-day", "household", "agent", "learn", 14, False, "active", ["weekly-shop"],
     "Say which bins go out and when."),
    ("weekly-shop", "household", "agent", "agent", 0, False, "active", [],
     "Build the weekly shopping list from meal plans."),
    ("boiler-log", "household", "agent", "agent", 1, False, "stale", [], "Log boiler pressure and service visits."),
    ("recipe-scaler", "cooking", "hub", None, 6, False, "active", ["meal-plan"],
     "Scale a recipe to a new number of servings."),
    ("meal-plan", "cooking", "agent", "agent", 8, True, "active", ["weekly-shop", "recipe-scaler"],
     "Plan the week's dinners around the rules."),
    ("plant-care", None, "hub", None, 3, False, "active", [], "Watering and feeding reminders for house plants."),
    ("meeting-notes", "productivity", "agent", "agent", 9, False, "active", [],
     "Turn a transcript into notes and actions."),
    ("school-calendar", "family", "agent", "learn", 5, False, "active", ["school-run"],
     "Keep term dates and kit days in the calendar."),
    ("gift-ideas", "family", "agent", "user", 2, False, "active", [], "Keep a running list of gift ideas."),
    # not learned
    ("travel-planner", "lifestyle", "bundled", None, 0, False, "active", [], "Plan trips day by day."),
    ("school-run", None, "external", None, 2, False, "active", [], "Work out school-run times and who drives."),
    ("birthday-cards", "writing", "bundled", None, 0, False, "active", [], "Write short birthday card messages."),
]

DEFAULT_MEMORY = [
    "Release routine: run the full test suite, tag the version, then draft release notes from the merged changes "
    "grouped as Added, Changed and Fixed.",
    "Code review preference: list correctness problems before style, and suggest a concrete fix for each one.",
    "Pantry: oat milk, rice and lentils run out fastest. Check the pantry list before the Saturday shop.",
    "Git habits: prune merged branches every Friday; never delete a branch without asking first.",
    "Standup summary goes to the team chat at 09:30 with yesterday, today and blockers.",
    "## Home server checklist\n"
    "- Weekly: check that the nightly backup finished and that the backup disk has at least 20% free space.\n"
    "- Weekly: look at the container list and restart anything that has been unhealthy for more than an hour.\n"
    "- Monthly: apply operating system updates on the first Saturday, then reboot and confirm that every service "
    "comes back on its own without a manual start.\n"
    "- Monthly: rotate the application logs older than 30 days into the archive folder and compress them.\n"
    "- Quarterly: test a restore of one random folder from the backup to a scratch location and compare file "
    "counts and sizes with the original.\n"
    "- Quarterly: review which ports are open on the router and close anything that is no longer needed.\n"
    "- Twice a year: replace the dust filter in the cabinet and check the fan speeds after the swap.\n"
    "- When the disk warning email arrives, clear the download cache first, then the old snapshots, and only "
    "then think about buying a bigger disk.\n"
    "- Keep the admin passwords in the password manager, never in this file, and keep the recovery codes printed "
    "in the folder in the desk drawer.\n"
    "- The lab-log skill keeps the change history; add a line there after every maintenance session with the date, "
    "what changed and anything that looked odd, so the next check has something to compare against.",
]
DEFAULT_USER = [
    "Name: Sam. Software developer, mostly Python and TypeScript.",
    "Prefers short answers with the command first and the explanation after.",
    "Time zone is Central European; usually online 08:00 to 18:00 on weekdays.",
]
BUMBLE_MEMORY = [   # 2,152 / 2,200 chars joined
    "Bin day is Tuesday night: black bin every week, blue recycling and the brown garden bin on alternate weeks. "
    "The council calendar for the year is pinned on the fridge; check it before saying which bins go out, because "
    "bank holiday weeks move collection back by one day. Bulky items need a booked slot.",
    "Weekly shop happens on Saturday morning at the big supermarket. Build the shopping list from the meal plan, "
    "group it by aisle, and always check the pantry first so we do not buy a fourth jar of cumin. Bring the cool bag "
    "for frozen things and the folding crate for bottles.",
    "Meal plan rules: two vegetarian dinners a week, fish on Friday, nothing spicy on school nights. Use the recipe "
    "scaler for six portions when the grandparents visit on Sundays, and keep one freezer meal spare for busy evenings. "
    "Leftovers go in labelled tubs with the date.",
    "House plant care: the fern in the bathroom wants water twice a week; the cactus on the landing once a month. "
    "Feed them all with the green bottle from April to September, and move the basil inside before the first "
    "frost. The orchid gets three ice cubes each Saturday.",
    "Boiler service is due every October. The engineer's number is in the household folder under Boiler. Log the "
    "pressure reading after each service and after any reset; normal pressure sits between 1.2 and 1.5 bar. A "
    "flashing amber light means call, not reset.",
    "School calendar: term dates are on the school website; inset days go into the family calendar as soon as the "
    "newsletter arrives. Swimming kit on Wednesdays, PE kit on Thursdays, library books back every Monday. Trips "
    "need the consent form signed by Friday.",
    "Meeting notes from the residents' association go in the shared Notes folder, one file per meeting, named by "
    "date. Keep the actions list at the top with an owner for each item, and copy the next meeting date into the "
    "family calendar. Minutes go out within a week.",
    "Gift ideas live in a running list: add anything mentioned in passing, with the person's name and a rough price. "
    "Birthdays this spring: two cousins in March, a neighbour in April. Wrap and post cards a week early. Keep "
    "spare cards in the hall drawer.",
]
BUMBLE_USER = [     # 1,365 / 1,375 chars joined
    "Household of four: two adults and two children aged 8 and 11, plus a very old cat called Biscuit who needs "
    "tablets twice a day with breakfast and with dinner.",
    "Prefers reminders the evening before, not the morning of, and a short summary of tomorrow at 19:00 on weekdays "
    "only. Weekend summaries are not needed.",
    "Likes lists with checkboxes rather than long paragraphs; headings only when a list is longer than ten items. "
    "No emoji. Short lines read best.",
    "Shops at the big supermarket on Saturday and does a small top-up shop on Wednesday after school pick-up, "
    "usually bread, milk and fruit.",
    "Vegetarian twice a week; the younger child does not eat mushrooms and the older one avoids anything too spicy "
    "or too sour.",
    "Works from home on Mondays and Fridays; office days are Tuesday to Thursday with a train at 07:42 and back by "
    "18:30. Fridays end at 16:00.",
    "Wants costs shown in pounds with no decimals when rounding is fine, and a running monthly total for groceries "
    "and fuel.",
    "Does not want reminders after 21:00 unless something is urgent, such as a school form due the next morning or "
    "a bin day.",
    "Calls the boiler engineer only for the annual service or a fault code; small leaks are handled at home first "
    "with the spare kits.",
    "Keeps receipts for anything over fifty pounds in the household folder, scanned and named by shop and date, "
    "for two full years.",
]
# (profile, file) -> hours before mock start for the file's mtime
FILE_AGE_H = {("default", "memory"): 50, ("default", "user"): 240, ("bumble", "memory"): 3, ("bumble", "user"): 30}

MANY_CATEGORIES = ["research", "writing", "household", "software", "media", "finance", "travel", "data", "cooking",
                   "health", "garden", "family"]
MANY_WORDS = ["notes", "planner", "helper", "digest", "tracker", "checker", "drafter", "sorter", "log", "finder"]


# ── small ports of the Hermes helpers ───────────────────────────────────────────────────────

def _to_int_ts(value):
    """HA/agent/learning_graph.py:66-79."""
    try:
        if value is None or not (s := str(value).strip()):
            return None
        if isinstance(value, (int, float)):
            return int(value)
        try:
            return int(float(s))
        except ValueError:
            parsed = datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=datetime.timezone.utc)
            return int(parsed.timestamp())
    except Exception:
        return None


def parse_entries(raw: str) -> list:
    """HA/tools/memory_tool_store.py:704-707: stripped, non-empty, split on the FULL delimiter."""
    return [e for e in (x.strip() for x in (raw or "").split(ENTRY_DELIMITER)) if e]


def memory_fingerprint(entry: str) -> str:
    """HA/agent/learning_graph.py:143-153."""
    return hashlib.sha256(entry.strip().encode("utf-8")).hexdigest()[:12]


def memory_node_id(card: dict, index: int) -> str:
    """HA/agent/learning_graph.py:156-158."""
    return f"memory:{card['source']}:{index}:{card['fingerprint']}"


def _tokenize(text: str) -> set:
    """HA/agent/learning_graph.py:188-189."""
    return {t for t in re.split(r"[^a-z0-9]+", text.lower()) if len(t) >= 3}


def _title(name: str) -> str:
    return " ".join(w.capitalize() for w in re.split(r"[-_.]+", name) if w)


def _skill_md(name: str, description: str, related=()) -> str:
    """An invented SKILL.md with frontmatter (same layout as the M-skills fixtures)."""
    fm = [f"name: {name}", f"description: {description}"]
    if related:
        fm.append(f"related_skills: [{', '.join(related)}]")
    body = [f"# {_title(name)}", "", f"Use this skill to {description[:1].lower() + description[1:]}", "",
            "## Steps", "", "1. Ask what the person needs.", "2. Do the smallest useful thing first.",
            "3. Say what changed and what is left.", "", "## Notes", "", "- Keep answers short and plain.", ""]
    return "---\n" + "\n".join(fm) + "\n---\n\n" + "\n".join(body)


def parse_frontmatter(content: str):
    """(fields, error) as HA/tools/skill_manager_tool.py:166-190 for the cases the mock models."""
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


def _related_from_md(content: str) -> list:
    """``related_skills`` from frontmatter (HA/agent/learning_graph.py:39-52)."""
    fields, _ = parse_frontmatter(content)
    raw = (fields or {}).get("related_skills", "")
    return [r.strip() for r in raw.strip("[]").split(",") if r.strip()] if raw else []


# ── state ───────────────────────────────────────────────────────────────────────────────────

def _skill_row(ctx: Ctx, spec, i: int) -> dict:
    name, category, prov, created_by, usage, pinned, state, related, desc = spec
    return {"name": name, "category": category, "provenance": prov, "created_by": created_by, "usage": usage,
            "pinned": pinned, "state": state, "related_skills": list(related), "description": desc,
            "created_at": ctx.t0 - 86400 * (20 + 4 * i), "last_used_at": (ctx.t0 - 3600 * (5 + 19 * i)) if usage else None,
            "content": _skill_md(name, desc, related)}


def _file_ts(ctx: Ctx, profile_name: str, target: str) -> int:
    return int(ctx.t0 - 3600 * FILE_AGE_H.get((profile_name, target), 72))


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Own stores (used only when M-skills / M-memory are not loaded) + the stress overlay. Memory files are
    ``None`` when missing (a new profile has none yet)."""
    if empty or profile.name not in ("default", "bumble"):
        skills, mem, user = [], None, None
    elif profile.name == "default":
        skills = [_skill_row(ctx, s, i) for i, s in enumerate(DEFAULT_SKILLS)]
        mem, user = list(DEFAULT_MEMORY), list(DEFAULT_USER)
    else:
        skills = [_skill_row(ctx, s, i) for i, s in enumerate(BUMBLE_SKILLS)]
        mem, user = list(BUMBLE_MEMORY), list(BUMBLE_USER)
    return {
        "skills": skills, "archived": [],
        "files": {"memory": mem, "user": user},
        "mtime": {"memory": _file_ts(ctx, profile.name, "memory"), "user": _file_ts(ctx, profile.name, "user")},
        "extra": {"skills": [], "memory": [], "user": []},
    }


def seed_global(ctx: Ctx, *, empty: bool):
    return {"refuse": {"edit": [0, None], "delete": [0, None]}}


def _st(ctx: Ctx, prof) -> dict:
    return ctx.state(prof)


def _prof(ctx: Ctx, profile):
    prof = ctx.profile(profile)
    if prof is None:
        raise ValueError(f"unknown profile {profile!r}")
    return prof


# ── memory backends ─────────────────────────────────────────────────────────────────────────

class _OwnBackend:
    """This module's MEMORY.md / USER.md (``state["files"]``)."""
    kind = "own"

    def __init__(self, ctx: Ctx, prof):
        self.ctx, self.prof, self.st = ctx, prof, _st(ctx, prof)

    def entries(self, target: str):
        files = self.st["files"]
        return None if files.get(target) is None else parse_entries(ENTRY_DELIMITER.join(files[target]))

    def mtime(self, target: str):
        return self.st["mtime"].get(target)

    def limit(self, target: str) -> int:
        lim = self.ctx.call_optional("memory.limits", self.prof, default=None)
        if isinstance(lim, dict) and isinstance(lim.get(target), int):
            return lim[target]
        return DEFAULT_LIMITS[target]

    def write(self, target: str, entries: list):
        """Atomic rewrite of the whole file (HA/tools/memory_tool_store.py:715-720); re-parsed, so a "\\n§\\n" typed
        into a replacement splits it into two entries, as on disk."""
        self.st["files"][target] = parse_entries(ENTRY_DELIMITER.join(entries))
        self.st["mtime"][target] = int(self.ctx.now())
        return None


def _normalize_chunks(raw):
    """M-memory's entries in any of the plausible shapes → {"memory": list|None, "user": list|None, "mtime": {}}.
    Accepted: {"memory"|"MEMORY.md": X, "user"|"profile"|"USER.md": X} with X a list of strings, a raw file string,
    a list of {"text"|"content"|"body"} or {"entries": [...], "mtime": ts, "exists": bool}; or a list of
    {"source"|"target"|"file", "text"|"content"|"body"} rows. Anything else → None (fall back to own store)."""
    aliases = {"memory": "memory", "MEMORY.md": "memory", "memory.md": "memory",
               "user": "user", "profile": "user", "USER.md": "user", "user.md": "user"}
    out = {"memory": None, "user": None, "mtime": {}}

    def text_of(item):
        if isinstance(item, str):
            return item
        if isinstance(item, dict):
            for k in ("text", "content", "body", "entry"):
                if isinstance(item.get(k), str):
                    return item[k]
        return None

    def as_entries(value, target):
        if value is None:
            return None
        if isinstance(value, str):
            return parse_entries(value)
        if isinstance(value, dict):
            if value.get("exists") is False:
                return None
            ts = _to_int_ts(value.get("mtime") or value.get("updated_at") or value.get("timestamp"))
            if ts is not None:
                out["mtime"][target] = ts
            inner = value.get("entries", value.get("chunks", value.get("items")))
            return as_entries(inner if inner is not None else value.get("text", value.get("content")), target)
        if isinstance(value, (list, tuple)):
            texts = [text_of(v) for v in value]
            if any(t is None for t in texts):
                raise TypeError("unrecognised entry")
            return parse_entries(ENTRY_DELIMITER.join(texts))
        raise TypeError("unrecognised entries")

    try:
        if isinstance(raw, dict):
            hit = False
            for key, value in raw.items():
                target = aliases.get(key)
                if target:
                    hit = True
                    out[target] = as_entries(value, target)
            return out if hit else None
        if isinstance(raw, (list, tuple)):
            rows = {"memory": [], "user": []}
            seen = set()
            for row in raw:
                if not isinstance(row, dict):
                    return None
                target = aliases.get(str(row.get("source") or row.get("target") or row.get("file") or ""))
                text = text_of(row)
                if target is None or text is None:
                    return None
                rows[target].append(text)
                seen.add(target)
            for target in ("memory", "user"):
                out[target] = parse_entries(ENTRY_DELIMITER.join(rows[target])) if target in seen else []
            return out
    except TypeError:
        return None
    return None


class _MemoryModuleBackend:
    """M-memory's store: read through ``memory.chunks(profile)`` (else ``memory.entries``), whose answer is
    ``{"memory"|"user": {entries: [str], exists, mtime, file, limit, bytes}}``, and written back through
    ``memory.set_entries(profile, target, entries)`` (a whole-file rewrite after this module's own resolve and budget
    check, as learning_mutations.py:85-119 does under the store's lock). Without that writer a write answers the
    real fallback ``"<file> write failed"`` (learning_mutations.py:117-118) and is logged."""
    kind = "memory-module"

    def __init__(self, ctx: Ctx, prof, data: dict, reader: str):
        self.ctx, self.prof, self.data, self.reader = ctx, prof, data, reader
        self.own = _OwnBackend(ctx, prof)

    def entries(self, target: str):
        return self.data.get(target)

    def mtime(self, target: str):
        ts = self.data.get("mtime", {}).get(target)
        return ts if ts is not None else self.own.mtime(target)

    def limit(self, target: str) -> int:
        return self.own.limit(target)

    def write(self, target: str, entries: list):
        name = MEMORY_FILES[TARGET_SOURCES[target]]
        if _export_fn(self.ctx, "memory.set_entries") is None:
            self.ctx.log("NOTE", "M-memory exports no set_entries; memory write refused", profile=self.prof.name,
                         target=target)
            return f"{name} write failed"
        return _writer_error(self.ctx.call("memory.set_entries", self.prof, target, list(entries)), name)


def _export_fn(ctx: Ctx, name: str):
    """The raw export function, or None when that module is not loaded (calls still go through ctx.call)."""
    target = getattr(ctx, "_loader").exports.get(name)
    return target[1] if target else None


def _writer_error(res, name: str):
    if isinstance(res, dict) and (res.get("ok") is False or res.get("success") is False):
        return str(res.get("message") or res.get("error") or f"{name} write failed")
    if res is False:
        return f"{name} write failed"
    return None


def _memory_backend(ctx: Ctx, prof):
    for reader in ("memory.chunks", "memory.entries"):
        raw = ctx.call_optional(reader, prof, default=_MISSING)
        if raw is _MISSING or inspect.isawaitable(raw):
            if inspect.isawaitable(raw):
                raw.close()
            continue
        data = _normalize_chunks(raw)
        if data is not None:
            return _MemoryModuleBackend(ctx, prof, data, reader)
        ctx.log("NOTE", f"{reader} answered a shape this module does not read; using its own memory store",
                profile=prof.name)
    return _OwnBackend(ctx, prof)


class _MemView:
    """MEMORY.md / USER.md as the graph and the mutations see them: the backend's entries plus the ``many``
    overlay (appended after the file's own entries; never budget-checked)."""

    def __init__(self, ctx: Ctx, prof):
        self.ctx, self.prof = ctx, prof
        self.backend = _memory_backend(ctx, prof)
        self.extra = _st(ctx, prof)["extra"]

    def exists(self, source: str) -> bool:
        target = STORE_TARGETS[source]
        return self.backend.entries(target) is not None or bool(self.extra[target])

    def file_entries(self, source: str) -> list:
        return list(self.backend.entries(STORE_TARGETS[source]) or [])

    def overlay(self, source: str) -> list:
        return self.extra[STORE_TARGETS[source]]

    def chunks(self, source: str) -> list:
        """``MemoryStore._read_file`` (HA/tools/memory_tool_store.py:709-712)."""
        return self.file_entries(source) + list(self.overlay(source))

    def mtime(self, source: str):
        return self.backend.mtime(STORE_TARGETS[source])

    def cards(self) -> list:
        """``_memory_cards`` (HA/agent/learning_graph.py:161-185): MEMORY.md cards first, then USER.md."""
        cards = []
        for source in ("memory", "profile"):
            if not self.exists(source):
                continue
            file_ts = _to_int_ts(self.mtime(source))
            for idx, chunk in enumerate(self.chunks(source)):
                first = chunk.splitlines()[0].strip().lstrip("# ").strip()
                cards.append({"source": source, "timestamp": file_ts + idx if file_ts is not None else None,
                              "title": (first[:80] + "…") if len(first) > 80 else first, "body": chunk[:1200],
                              "fingerprint": memory_fingerprint(chunk)})
        return cards


# ── skills (M-skills or own store) ──────────────────────────────────────────────────────────

def _skills_loaded(ctx: Ctx) -> bool:
    return _export_fn(ctx, "skills.list") is not None


def _skill_rows(ctx: Ctx, prof) -> list:
    """Rows with name, category, provenance, created_by, usage, pinned, state, related_skills, timestamps."""
    rows = ctx.call_optional("skills.list", prof, default=_MISSING)
    if rows is _MISSING:
        rows = [dict(r) for r in _st(ctx, prof)["skills"]]
    return list(rows) + [dict(r) for r in _st(ctx, prof)["extra"]["skills"]]


def _learned(row: dict) -> bool:
    """Non-base (bundled skills live in the base root and win the name, learning_graph.py:93-107, 223-226),
    not an external mount, and agent-made, /learn-taught or used (``_has_learning_signal``, 207-215).
    Archived skills sit under ``.archive`` and are skipped (``EXCLUDED_SKILL_DIRS``, skill_utils.py:28-31)."""
    if row.get("provenance") in ("bundled", "external") or row.get("state") == "archived":
        return False
    return row.get("created_by") in ("agent", "learn") or int(row.get("usage") or 0) > 0


def _own_skill(ctx: Ctx, prof, name: str):
    """(row, list it lives in) from the stress overlay or the own store (``_find_skill`` by name)."""
    st = _st(ctx, prof)
    lists = [st["extra"]["skills"]]
    if not _skills_loaded(ctx):
        lists.append(st["skills"])
    for rows in lists:
        for row in rows:
            if row["name"] == name:
                return row, rows
    return None, None


def _skill_changed(ctx: Ctx, prof, why: str) -> None:
    """The skills change watcher sees SKILL.md moves (HA/tui_gateway/change_watcher.py:919-943)."""
    ctx.log("NOTE", f"skills changed ({why})", profile=prof.name)
    ctx.emit_global("skills.changed", {})


def _skill_detail(ctx: Ctx, prof, node_id: str) -> dict:
    """``_skill_detail`` (HA/agent/learning_mutations.py:151-159)."""
    row, _ = _own_skill(ctx, prof, node_id)
    if row is None and _skills_loaded(ctx):
        return dict(ctx.call("skills.detail", prof, node_id))
    if row is None:
        return {"ok": False, "message": f"skill '{node_id}' not found"}
    return {"ok": True, "kind": "skill", "id": node_id, "label": node_id, "content": row["content"]}


def _not_found_error(ctx: Ctx, prof, name: str) -> str:
    """HA/tools/skill_manager_tool.py:374-392 (own store only)."""
    base = f"Skill '{name}' not found in active profile '{prof.name}'."
    others = [p for p in ctx.profiles().values() if p is not prof and p.ext.get(GROUP) is not None
              and any(r["name"] == name for r in p.ext[GROUP]["skills"])]
    if len(others) == 1:
        o = others[0]
        base += (f" A skill by that name exists in profile '{o.name}' ({o.home / 'skills' / name / 'SKILL.md'}). "
                 f"To edit it, switch profiles (`hermes -p {o.name}`) or edit the file directly (file tools / terminal).")
    elif others:
        names = ", ".join(f"'{p.name}'" for p in others)
        base += (f" Skills by that name exist in other profiles: {names}. Switch profiles (`hermes -p <name>`) to "
                 "edit there, or edit the files directly (file tools / terminal).")
    else:
        base += " Use skills_list() to see available skills."
    return base


def _edit_skill(ctx: Ctx, prof, name: str, content: str) -> dict:
    """``_edit_skill`` (HA/agent/learning_mutations.py:193-199 → HA/tools/skill_manager_tool.py:541-551)."""
    row, _ = _own_skill(ctx, prof, name)
    if row is None and _skills_loaded(ctx):
        return dict(ctx.call("skills.set_content", prof, name, content))
    fields, err = parse_frontmatter(content)
    if not err and len(content) > MAX_SKILL_CONTENT_CHARS:
        err = (f"SKILL.md content is {len(content):,} characters (limit: {MAX_SKILL_CONTENT_CHARS:,}). Consider "
               "splitting into a smaller SKILL.md with supporting files in references/ or templates/.")
    if err:
        return {"ok": False, "message": err}
    if row is None:
        return {"ok": False, "message": _not_found_error(ctx, prof, name)}
    old = (parse_frontmatter(row["content"])[0] or {}).get("description")
    desc = fields.get("description", "")
    if len(desc) > DESC_LIMIT and desc != old:     # HA/tools/skill_manager_tool.py:192-205
        return {"ok": False, "message": (
            f"Description is {len(desc)} chars; a skill description must fit the {DESC_LIMIT}-char skill index "
            "(one sentence, trigger first, ends with a period, without repeating the category name). The index "
            "clips anything longer. Move detail into the skill body.")}
    row["content"] = content
    row["description"] = desc
    row["related_skills"] = _related_from_md(content)
    row["last_patched_at"] = ctx.now()
    _skill_changed(ctx, prof, f"edited {name}")
    return {"ok": True, "message": f"updated '{name}'"}


def _delete_skill(ctx: Ctx, prof, name: str) -> dict:
    """``_delete_skill`` (learning_mutations.py:168-180) + ``archive_skill`` (HA/tools/skill_usage.py:278-291,
    653-680): pinned first, then external, hub, bundled, not found."""
    row, home = _own_skill(ctx, prof, name)
    if row is None and _skills_loaded(ctx):
        return dict(ctx.call("skills.archive", prof, name))
    if row is not None and row.get("pinned"):
        return {"ok": False, "message": f"'{name}' is pinned — unpin it first (hermes curator unpin {name})"}
    prov = (row or {}).get("provenance")
    if prov == "external":
        return {"ok": False, "message": f"skill '{name}' lives in skills.external_dirs; external skills are read-only "
                                        "to the curator"}
    if prov == "hub":
        return {"ok": False, "message": f"skill '{name}' is hub-installed; never archive"}
    if prov == "bundled":
        return {"ok": False, "message": f"skill '{name}' is a bundled built-in; enable curator.prune_builtins to "
                                        "allow pruning it"}
    if row is None:
        return {"ok": False, "message": f"skill '{name}' not found"}
    home.remove(row)
    row["state"] = "archived"
    row["archived_at"] = ctx.now()
    _st(ctx, prof)["archived"].append(row)
    _skill_changed(ctx, prof, f"archived {name}")
    return {"ok": True, "message": f"archived '{name}' — restore with: hermes curator restore {name}"}


# ── memory node ids and mutations (HA/agent/learning_mutations.py) ──────────────────────────

def parse_node_kind(node_id: str) -> str:
    return "memory" if node_id.startswith("memory:") else "skill"


def _parse_memory_id(node_id: str):
    """learning_mutations.py:27-37."""
    parts = node_id.split(":")
    try:
        if len(parts) not in (3, 4) or parts[0] != "memory" or parts[1] not in MEMORY_FILES:
            raise ValueError
        return parts[1], int(parts[2]), parts[3] if len(parts) == 4 else ""
    except ValueError as exc:
        raise ValueError(f"bad memory node id: {node_id!r}") from exc


def _locate_memory(view: _MemView, node_id: str):
    """learning_mutations.py:53-82: (chunks, local index)."""
    source, gidx, fingerprint = _parse_memory_id(node_id)
    if not view.exists(source):
        raise ValueError(f"{MEMORY_FILES[source]} not found")
    chunks = view.chunks(source)
    if fingerprint:
        local = next((i for i, chunk in enumerate(chunks) if memory_fingerprint(chunk) == fingerprint), None)
        if local is None:
            raise ValueError("memory node id is stale — refresh the graph")
        return chunks, local
    cards = view.cards()
    if not 0 <= gidx < len(cards):
        raise IndexError(f"memory index {gidx} out of range")
    if cards[gidx].get("source") != source:
        raise ValueError("memory node id is stale — refresh the graph")
    local = gidx if source == "memory" else gidx - sum(1 for c in cards if c.get("source") == "memory")
    if not 0 <= local < len(chunks):
        raise ValueError("memory node id is stale — refresh the graph")
    return chunks, local


def _memory_detail(ctx: Ctx, prof, node_id: str) -> dict:
    """learning_mutations.py:145-148."""
    chunks, local = _locate_memory(_MemView(ctx, prof), node_id)
    body = chunks[local].strip()
    return {"ok": True, "kind": "memory", "id": node_id, "label": body.splitlines()[0][:80], "content": body}


def _mutate_memory(ctx: Ctx, prof, node_id: str, replacement):
    """learning_mutations.py:85-119 with ``MemoryStore._mutate`` (HA/tools/memory_tool_store.py:355-406): the id is
    resolved to its entry text, matched against the de-duplicated entries, the replacement budget-checked against
    the whole file (never on a removal), then the file rewritten."""
    source, _, _ = _parse_memory_id(node_id)
    name = MEMORY_FILES[source]
    target = STORE_TARGETS[source]
    message = f"deleted memory from {name}" if replacement is None else f"updated memory in {name}"
    view = _MemView(ctx, prof)
    chunks, local = _locate_memory(view, node_id)
    text = chunks[local].strip()
    entries = list(dict.fromkeys(view.file_entries(source)))
    overlay = view.overlay(source)
    if text in entries:
        idx = entries.index(text)
        new_entries = entries[:idx] + ([] if replacement is None else [replacement]) + entries[idx + 1:]
        limit = view.backend.limit(target)
        if replacement is not None and (total := len(ENTRY_DELIMITER.join(new_entries))) > limit:
            return {"ok": False, "message": f"Replacement would put memory at {total:,}/{limit:,} chars. Shorten "
                                            "the new content."}
        err = view.backend.write(target, new_entries)
        if err:
            return {"ok": False, "message": err}
    elif text in overlay:
        idx = overlay.index(text)
        overlay[idx:idx + 1] = [] if replacement is None else parse_entries(replacement)
    else:
        return {"ok": False, "message": "memory node id is stale — refresh the graph"}
    ctx.log("NOTE", f"memory {'removed' if replacement is None else 'replaced'}", profile=prof.name, file=name,
            backend=view.backend.kind)
    return {"ok": True, "message": message}


def _refused(ctx: Ctx, kind: str, node_id: str):
    """``memgraph edit|delete refuse``: the next armed call answers {ok:false, message}."""
    slot = ctx.global_state()["refuse"][kind]
    if not slot[0]:
        return None
    if slot[0] > 0:
        slot[0] -= 1
    if slot[1]:
        return slot[1]
    if parse_node_kind(node_id) == "memory":
        try:
            return f"{MEMORY_FILES[_parse_memory_id(node_id)[0]]} write failed"
        except ValueError:
            return None
    return "edit failed" if kind == "edit" else "delete failed"


def _dispatch(fn, *args) -> dict:
    """learning_mutations.py:130-134."""
    try:
        return fn(*args)
    except (ValueError, IndexError) as exc:
        return {"ok": False, "message": str(exc)}


def node_detail(ctx: Ctx, prof, node_id: str) -> dict:
    if parse_node_kind(node_id) == "memory":
        return _dispatch(_memory_detail, ctx, prof, node_id)
    return _dispatch(_skill_detail, ctx, prof, node_id)


def edit_node(ctx: Ctx, prof, node_id: str, content: str) -> dict:
    """learning_mutations.py:189-207 (id errors win over the empty-body message)."""
    if parse_node_kind(node_id) == "memory":
        def run():
            _parse_memory_id(node_id)
            body = content.strip()
            if not body:
                return {"ok": False, "message": "empty memory — use delete to remove it"}
            refusal = _refused(ctx, "edit", node_id)
            if refusal:
                return {"ok": False, "message": refusal}
            return _mutate_memory(ctx, prof, node_id, body)
        return _dispatch(run)
    refusal = _refused(ctx, "edit", node_id)
    if refusal:
        return {"ok": False, "message": refusal}
    return _dispatch(_edit_skill, ctx, prof, node_id, content)


def delete_node(ctx: Ctx, prof, node_id: str) -> dict:
    """learning_mutations.py:164-184."""
    if parse_node_kind(node_id) == "memory":
        def run():
            _parse_memory_id(node_id)
            refusal = _refused(ctx, "delete", node_id)
            if refusal:
                return {"ok": False, "message": refusal}
            return _mutate_memory(ctx, prof, node_id, None)
        return _dispatch(run)
    refusal = _refused(ctx, "delete", node_id)
    if refusal:
        return {"ok": False, "message": refusal}
    return _dispatch(_delete_skill, ctx, prof, node_id)


# ── the graph (HA/agent/learning_graph.py:82-256) ───────────────────────────────────────────

def build_graph(ctx: Ctx, prof) -> dict:
    if ctx.empty():
        learned, cards = [], []
    else:
        learned = []
        seen = set()
        for row in _skill_rows(ctx, prof):
            name = str(row.get("name") or "").strip()
            if not name or name in seen:
                continue
            seen.add(name)
            if not _learned(row):
                continue
            ts = next((t for t in (_to_int_ts(row.get(k)) for k in USAGE_TS_KEYS) if t is not None), None)
            learned.append({"name": name, "category": str(row.get("category") or "skills"),
                            "timestamp": ts if ts is not None else int(ctx.t0 - 86400 * 45),
                            "use_count": int(row.get("usage") or 0), "state": str(row.get("state") or "active"),
                            "created_by": row.get("created_by"), "pinned": bool(row.get("pinned")),
                            "related": [str(r).strip() for r in (row.get("related_skills") or []) if str(r).strip()]})
        cards = _MemView(ctx, prof).cards()
    names = {n["name"] for n in learned}
    skill_edges = list(dict.fromkeys((min(n["name"], t), max(n["name"], t)) for n in learned
                                     for t in n["related"] if t in names and t != n["name"]))
    memory_edges = []
    skill_meta = [(n["name"], _tokenize(n["name"]), n["name"].lower()) for n in learned]
    for idx, card in enumerate(cards):
        text = f"{card.get('title', '')}\n{card.get('body', '')}".lower()
        text_tokens = _tokenize(text)
        scored = sorted(((score, name) for name, tokens, low in skill_meta
                         if (score := (6 if low in text else 0) + len(tokens & text_tokens)) > 0),
                        key=lambda x: (-x[0], x[1]))
        memory_edges.extend((memory_node_id(card, idx), name) for _, name in scored[:4])
    clusters = Counter(n["category"] for n in learned)
    if cards:
        clusters["memory"] = len(cards)
    linked = {x for edge in skill_edges for x in edge}
    cats = Counter(n["category"] for n in learned)
    count = len(learned) or 1
    nodes = [{"id": n["name"], "label": n["name"], "kind": "skill", "timestamp": n["timestamp"],
              "category": n["category"], "useCount": n["use_count"], "state": n["state"],
              "createdBy": n["created_by"], "pinned": n["pinned"]} for n in learned]
    nodes += [{"id": memory_node_id(card, i), "label": card["title"], "kind": "memory", "memorySource": card["source"],
               "timestamp": card.get("timestamp"), "category": "memory", "useCount": 0, "state": "active",
               "createdBy": "memory", "pinned": False} for i, card in enumerate(cards)]
    return {
        "nodes": nodes,
        "edges": [{"source": a, "target": b} for a, b in skill_edges + memory_edges],
        "clusters": [{"category": c, "count": k} for c, k in sorted(clusters.items(), key=lambda kv: -kv[1])],
        "memory": cards,
        "stats": {
            "nodes": len(learned), "related_edges": len(skill_edges), "edges_per_node": round(len(skill_edges) / count, 3),
            "linked_nodes": len(linked), "isolated_pct": round(100 * (count - len(linked)) / count, 1),
            "categories": len(cats), "agent_created": sum(1 for n in learned if n["created_by"] == "agent"),
            "used": sum(1 for n in learned if n["use_count"] > 0),
            "top_categories": [[c, k] for c, k in sorted(cats.items(), key=lambda kv: -kv[1])[:8]],
            "memory_nodes": len(cards), "memory_skill_edges": len(memory_edges), "learned_skills": len(learned),
        },
    }


# ── learning.frames (HA/agent/learning_graph_render.py, simplified grids) ───────────────────

LEAD_IN = 0.06
AGE_OLD_INK, AGE_MID_INK, AGE_NEW_INK, AGE_MID = 0.42, 0.74, 0.95, 0.52


def _clamp(v, lo, hi):
    return lo if v < lo else min(v, hi)


def _smooth(p):
    p = _clamp(p, 0.0, 1.0)
    return p * p * (3 - 2 * p)


def _ink(rec):
    """recency_ink (learning_graph_render.py:73-76)."""
    t = _clamp(rec, 0.0, 1.0)
    if t <= AGE_MID:
        return AGE_OLD_INK + (AGE_MID_INK - AGE_OLD_INK) * _smooth(t / AGE_MID)
    return AGE_MID_INK + (AGE_NEW_INK - AGE_MID_INK) * _smooth((t - AGE_MID) / (1 - AGE_MID))


def _utc(ts):
    return datetime.datetime.fromtimestamp(float(ts), datetime.timezone.utc)


def _fmt_date(ts):
    """format_date (learning_graph_render.py:79-84)."""
    try:
        dt = _utc(ts) if ts else None
    except (ValueError, OSError, OverflowError):
        dt = None
    return f"{dt.day} {dt.strftime('%b %Y')}" if dt else "unknown"


def _hsl_hex(h, s, light):
    """_hsl_to_rgb + rgb_to_hex (learning_graph_render.py:122-155)."""
    hue = ((h % 360) + 360) % 360
    c = (1 - abs(2 * light - 1)) * s
    x, m = c * (1 - abs(((hue / 60) % 2) - 1)), light - c / 2
    r, g, b = [(c, x, 0.0), (x, c, 0.0), (0.0, c, x), (0.0, x, c), (x, 0.0, c), (c, 0.0, x)][min(int(hue // 60), 5)]
    return "#{:02X}{:02X}{:02X}".format(round((r + m) * 255), round((g + m) * 255), round((b + m) * 255))


def _node_ts(node):
    try:
        return None if node.get("timestamp") is None else float(node["timestamp"])
    except (TypeError, ValueError):
        return None


def _category_counts(payload):
    clusters = [(str(c.get("category")), int(c.get("count", 0))) for c in payload.get("clusters", [])
                if c.get("category") and c.get("category") != "memory"]
    if clusters:
        return clusters
    counts = Counter(str(n.get("category") or "skill") for n in payload.get("nodes", []) if n.get("kind") != "memory")
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))


def _node_card(node):
    """_node_card (learning_graph_render.py:176-187)."""
    mem = node.get("kind") == "memory"
    text = str(node.get("label") or node.get("id") or "unknown").strip()
    date = _fmt_date(_node_ts(node))
    if mem:
        meta = f"{'profile memory' if node.get('memorySource') == 'profile' else 'memory'} · {date}"
    else:
        n = int(node.get("useCount", 0) or 0)
        meta = " · ".join([str(node.get("category") or "skill"), date] + ([f"x{n}"] if n else [])
                          + (["pinned"] if node.get("pinned") else []))
    return {"glyph": "◆" if mem else "●", "label": text if len(text) <= 26 else text[:23].rstrip() + "…",
            "meta": meta, "style": "memory" if mem else "skill"}


def _buckets(nodes, max_rows):
    """_build_chart_buckets (learning_graph_render.py:229-262), day/month/year periods; untimed → ordinal bins."""
    known = [t for t in (_node_ts(n) for n in nodes) if t is not None]
    lo, hi = (min(known), max(known)) if known else (None, None)
    if not nodes:
        return [], lo, hi
    if lo is None or hi is None or hi <= lo:
        ordered = sorted(nodes, key=lambda n: str(n.get("id", "")))
        size = min(max_rows, len(ordered))
        out = [{"label": f"#{i + 1}", "ts": float(i), "nodes": []} for i in range(size)]
        for i, node in enumerate(ordered):
            out[min(size - 1, i * size // len(ordered))]["nodes"].append(node)
        return out, lo, hi
    periods = {"day": lambda d: ((d.year, d.month, d.day), f"{d.day} {d.strftime('%b')}"),
               "month": lambda d: ((d.year, d.month), d.strftime("%b %Y")),
               "year": lambda d: ((d.year,), d.strftime("%Y"))}
    for gran in ("day", "month", "year"):
        groups: dict = {}
        for node in nodes:
            ts = _node_ts(node)
            if ts is not None:
                key, label = periods[gran](_utc(ts))
                groups.setdefault(key, {"label": label, "ts": ts, "nodes": []})["nodes"].append(node)
        if len(groups) <= max_rows or (gran == "day" and len(groups) <= 32):
            return [groups[k] for k in sorted(groups)], lo, hi
    n_bins = max(1, max_rows)                    # even yearly buckets overflow → even time bins
    out = [{"label": _fmt_date(lo + i / max(1, n_bins - 1) * (hi - lo)), "ts": lo + i / max(1, n_bins - 1) * (hi - lo),
            "nodes": []} for i in range(n_bins)]
    for node in nodes:
        ts = _node_ts(node)
        out[int(_clamp(math.floor(((ts - lo) / (hi - lo) if ts is not None else 0) * n_bins), 0, n_bins - 1))][
            "nodes"].append(node)
    return out, lo, hi


def render_frames(payload: dict, cols: int, rows: int, frames: int) -> dict:
    """render_frames (learning_graph_render.py:408-426): same keys; each frame's grid is a simple bar chart of the
    buckets revealed so far (style runs ``[text, style, alpha, hex?]``)."""
    frames = max(2, min(frames, 240))
    nodes = list(payload.get("nodes", []))
    buckets, lo, hi = _buckets(nodes, max(4, rows - 3))
    cats = _category_counts(payload)
    cmap = {cat: _hsl_hex((i * 137.508) % 360, 0.55, 0.62) for i, (cat, _c) in enumerate(cats)}
    span = (hi - lo) if lo is not None and hi is not None and hi > lo else 0
    max_total = max((len(b["nodes"]) for b in buckets), default=1) or 1
    bar_w = max(14, cols - 25)

    def dominant(bucket):
        counts = Counter(str(n.get("category") or "skill") for n in bucket["nodes"] if n.get("kind") != "memory")
        return max(counts, key=lambda k: counts[k]) if counts else None

    out_frames = []
    for f in range(frames):
        reveal = f / (frames - 1)
        if not nodes:
            out_frames.append({"reveal": reveal, "date": "", "visible": 0, "labels": [],
                               "grid": [[["no learning yet — keep using Hermes and it maps out here", "dim", 0.7]]]})
            continue
        shown = int(_clamp(math.ceil(reveal * len(buckets)), 0, len(buckets)))
        grid, visible = [], 0
        for b in buckets[:shown]:
            total = len(b["nodes"])
            mems = sum(1 for n in b["nodes"] if n.get("kind") == "memory")
            visible += total
            rec = LEAD_IN + (1 - LEAD_IN) * ((b["ts"] - lo) / span) if span else 1.0
            ink = round(_ink(rec), 3)
            bar = max(1, round(total / max_total * bar_w)) if total else 0
            skill_len = max(1, round((total - mems) / total * bar)) if total - mems else 0
            cat = dominant(b)
            row = [[f"{b['label']:>9} ", "label", ink], ["│ ", "dim", 0.55]]
            row += [["━" * skill_len, "skill", ink, cmap.get(cat)]] if skill_len else []
            row += [["◆" * (bar - skill_len), "memory", max(0.65, ink)]] if bar - skill_len else []
            row += [["  ", "bg", 1.0], [str(total - mems), "skill", max(0.72, ink)]]
            row += [["+", "dim", 0.6], [str(mems), "memory", max(0.72, ink)]] if mems else []
            grid.append(row)
        grid += [[] for _ in buckets[shown:]]
        date = _fmt_date(round(lo + reveal * (hi - lo))) if span else ""
        out_frames.append({"reveal": reveal, "date": date, "visible": visible, "grid": grid, "labels": []})
    memory_lookup = {memory_node_id(card, i): card for i, card in enumerate(payload.get("memory", []))}
    bucket_rows = []
    for i, b in enumerate(buckets):
        cat = dominant(b)
        mems = sum(1 for n in b["nodes"] if n.get("kind") == "memory")
        bucket_rows.append({
            "index": i, "label": b["label"], "date": _fmt_date(b["ts"]), "skills": len(b["nodes"]) - mems,
            "memories": mems, "total": len(b["nodes"]), "category": cat, "color": cmap.get(cat) if cat else None,
            "nodes": [{"id": str(n.get("id", "")), **{k: v for k, v in _node_card(n).items()},
                       "fullLabel": str(n.get("label") or n.get("id") or "unknown").strip(),
                       "body": str(memory_lookup.get(str(n.get("id")), {}).get("body", ""))}
                      for n in sorted(b["nodes"], key=lambda n: _node_ts(n) or b["ts"])],
        })
    memories = sum(1 for n in nodes if n.get("kind") == "memory")
    stats = payload.get("stats", {}) or {}
    summary = [f"{stats.get('learned_skills', stats.get('nodes', 0))} learned skills · {stats.get('memory_nodes', 0)} "
               f"memories · {stats.get('related_edges', 0)} skill links"]
    days = Counter((d.year, d.month, d.day) for d in (_utc(t) for t in (_node_ts(n) for n in nodes) if t is not None))
    extra = [f"{stats['memory_skill_edges']} memory↔skill links"] if stats.get("memory_skill_edges") else []
    if days:
        best = max(days, key=lambda k: days[k])
        extra.append(f"busiest day {best[2]} {datetime.date(*best).strftime('%b')} · {days[best]} learned")
    if extra:
        summary.append(" · ".join(extra))
    legend_cats = [{"glyph": "●", "color": cmap.get(c, ""), "label": f"{c} ({k})"} for c, k in cats[:4]]
    if len(cats) > 4:
        legend_cats.append({"glyph": "·", "color": "", "label": f"+{len(cats) - 4}"})
    return {
        "frames": out_frames,
        "legend": [{"glyph": "●", "style": "skill", "label": f"skills ({len(nodes) - memories})"},
                   {"glyph": "◆", "style": "memory", "label": f"memories ({memories})"}],
        "categories": legend_cats, "buckets": bucket_rows, "summary": summary,
        "axis": {"start": _fmt_date(lo), "end": _fmt_date(hi)} if span else {"start": "oldest", "end": "now"},
        "count": len(nodes), "cols": cols, "rows": rows,
    }


# ── exports ─────────────────────────────────────────────────────────────────────────────────

def export_graph(ctx: Ctx, profile) -> dict:
    return build_graph(ctx, _prof(ctx, profile))


def export_memory_entries(ctx: Ctx, profile) -> dict:
    backend = _memory_backend(ctx, _prof(ctx, profile))
    return {t: (None if backend.entries(t) is None else list(backend.entries(t))) for t in ("memory", "user")}


def export_memory_reset(ctx: Ctx, profile, target: str = "all") -> list:
    """Unlink this module's own file(s) (HA/hermes_cli/web_routers/ops.py:558-578 semantics); names deleted."""
    if target not in ("all", "memory", "user"):
        raise ValueError(f"bad target {target!r}")
    st = _st(ctx, _prof(ctx, profile))
    deleted = []
    for t in ("memory", "user"):
        if target in ("all", t) and st["files"].get(t) is not None:
            st["files"][t] = None
            deleted.append(MEMORY_FILES[TARGET_SOURCES[t]])
    return deleted


# ── admin ───────────────────────────────────────────────────────────────────────────────────

def _many(ctx: Ctx, prof, n: int, m: int) -> dict:
    """n stress skills (+ m memory cards) in the overlay, deterministic per profile."""
    rng = ctx.rng(prof.name, "many", n, m)
    st = _st(ctx, prof)
    skills = []
    for i in range(n):
        name = f"stress-{rng.choice(MANY_WORDS)}-{i:04d}"
        skills.append({"name": name, "category": MANY_CATEGORIES[i % len(MANY_CATEGORIES)] if i % 13 else None,
                       "provenance": "agent", "created_by": "agent" if i % 3 else "learn",
                       "usage": rng.randint(0, 60) if i % 5 else 0, "pinned": i % 47 == 0,
                       "state": "stale" if i % 19 == 7 else "active", "related_skills": [],
                       "description": f"Stress skill {i} for graph layout checks.",
                       "created_at": ctx.t0 - 86400 * rng.uniform(1, 365),
                       "last_used_at": ctx.t0 - 3600 * rng.uniform(1, 24 * 300) if i % 4 else None})
    by_cat: dict = {}
    for row in skills:
        by_cat.setdefault(row["category"], []).append(row["name"])
    for row in skills:                        # 0-3 related links into the same category
        same = by_cat[row["category"]]
        picks = rng.sample(same, min(len(same), rng.randint(0, 3) + 1))
        row["related_skills"] = sorted(n for n in picks if n != row["name"])[:3]
        row["content"] = _skill_md(row["name"], row["description"], row["related_skills"])
    st["extra"]["skills"] = skills
    words = ["kettle", "budget", "garden", "router", "backup", "recipe", "school", "meeting", "invoice", "travel"]
    mem_cards, user_cards = [], []
    for i in range(m):
        text = f"Stress memory {i}: the {rng.choice(words)} note for layout checks, kept short on purpose."
        (user_cards if i % 3 == 2 else mem_cards).append(text)
    st["extra"]["memory"], st["extra"]["user"] = mem_cards, user_cards
    return {"profile": prof.name, "skills": len(skills), "memories": len(mem_cards) + len(user_cards)}


def _arm(ctx: Ctx, kind: str, args: list, kw: dict) -> dict:
    slot = ctx.global_state()["refuse"][kind]
    if args[1:] == ["refuse"]:
        times = kw.get("times", "1")
        slot[0] = -1 if times == "*" else max(1, int(times))
        slot[1] = kw.get("message") or None
    elif args[1:] == ["ok"]:
        slot[0], slot[1] = 0, None
    else:
        raise ValueError(f"memgraph {kind} refuse [times=N|*] [message=…] | {kind} ok")
    return {kind: {"armed": slot[0], "message": slot[1]}}


def _agent_change(ctx: Ctx, prof, verb: str, target: str, index: int) -> dict:
    """The agent's memory tool changes a file out of band (through whichever backend is in use)."""
    if target not in ("memory", "user"):
        raise ValueError("target must be memory or user")
    backend = _memory_backend(ctx, prof)
    entries = backend.entries(target)
    if not entries or not 0 <= index < len(entries):
        raise ValueError(f"no entry {index} in {MEMORY_FILES[TARGET_SOURCES[target]]}")
    new = list(entries)
    if verb == "agent-forget":
        result = {"removed": new.pop(index)}
    else:
        words = new[index].split()
        new[index] = " ".join(words[:max(3, len(words) - 4)]) + " (updated by Hermes)"
        result = {"rewritten": new[index]}
    err = backend.write(target, new)
    if err:
        raise ValueError(err)
    ctx.log("NOTE", f"{verb} {target} {index}", profile=prof.name, backend=backend.kind)
    return {"profile": prof.name, "file": MEMORY_FILES[TARGET_SOURCES[target]], **result}


def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    verb = args[0] if args else ""
    if verb == "many" and len(args) == 2:
        prof = _prof(ctx, kw.get("profile", "default"))
        if args[1] == "off":
            _st(ctx, prof)["extra"] = {"skills": [], "memory": [], "user": []}
            return {"profile": prof.name, "skills": 0, "memories": 0}
        n = max(0, min(5000, int(args[1])))
        m = max(0, min(500, int(kw["memories"]))) if "memories" in kw else min(50, n // 8)
        return _many(ctx, prof, n, m)
    if verb in ("edit", "delete") and len(args) >= 2:
        return _arm(ctx, verb, args, kw)
    if verb in ("agent-forget", "agent-rewrite") and len(args) == 3:
        return _agent_change(ctx, _prof(ctx, kw.get("profile", "default")), verb, args[1], int(args[2]))
    if verb == "source" and len(args) == 1:
        prof = _prof(ctx, kw.get("profile", "default"))
        backend = _memory_backend(ctx, prof)
        return {"profile": prof.name, "skills": "skills-module" if _skills_loaded(ctx) else "own",
                "memory": backend.kind, "memory_reader": getattr(backend, "reader", None),
                "limits": {t: backend.limit(t) for t in ("memory", "user")}, "empty": ctx.empty(),
                "overlay": {k: len(v) for k, v in _st(ctx, prof)["extra"].items()}}
    raise ValueError("memgraph many <n> [memories=<m>] [profile=] | many off [profile=] | source [profile=]"
                     " | edit refuse [times=N|*] [message=…] | edit ok | delete refuse [times=N|*] [message=…]"
                     " | delete ok | agent-forget <memory|user> <index> [profile=]"
                     " | agent-rewrite <memory|user> <index> [profile=]")


# ── declarations ────────────────────────────────────────────────────────────────────────────

def _node_body(ctx: Ctx, req: Req, *, need_content: bool):
    """``LearningNodeRef`` / ``LearningNodeEdit`` (HA/hermes_cli/web_models.py:267-274) as FastAPI validates them."""
    if not req.body:
        raise ctx.http_422(["body"], "Field required", type="missing")
    body = req.json()
    if not isinstance(body, dict):
        raise ctx.http_422(["body"], "Input should be a valid dictionary or object to extract fields from",
                           type="model_attributes_type")
    errors = []
    for key in ("id", "content") if need_content else ("id",):
        if key not in body:
            errors.append({"type": "missing", "loc": ["body", key], "msg": "Field required"})
        elif not isinstance(body[key], str):
            errors.append({"type": "string_type", "loc": ["body", key], "msg": "Input should be a valid string"})
    if errors:
        exc = ctx.http_422(errors[0]["loc"], errors[0]["msg"], type=errors[0]["type"])
        exc.body = {"detail": errors}           # FastAPI lists every field error
        raise exc
    return body


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("graph", export_graph)
    reg.export("memory_entries", export_memory_entries)
    reg.export("memory_reset", export_memory_reset)

    @reg.rest("GET", "/api/learning/graph")
    def get_graph(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/status.py:945-961 → HA/agent/learning_graph.py:218-256 (500 "Failed to build
        learning graph" via ``fail rest``)."""
        prof = req.profile
        graph = build_graph(ctx, prof)
        ctx.log("NOTE", "learning graph", profile=prof.name, nodes=len(graph["nodes"]), edges=len(graph["edges"]))
        return graph

    @reg.rest("GET", "/api/learning/node")
    def get_node(ctx: Ctx, req: Req):
        """status.py:972-976: ``id: str`` (required query) → node_detail; non-ok → 404 {detail: message}."""
        node_id = req.query("id")
        if node_id is None:
            raise ctx.http_422(["query", "id"], "Field required", type="missing")
        res = node_detail(ctx, req.profile, node_id)
        if not res.get("ok"):
            raise ctx.http_error(404, res.get("message", "not found"))
        return res

    @reg.rest("PUT", "/api/learning/node")
    def put_node(ctx: Ctx, req: Req):
        """status.py:990-995: body ``{id, content, profile?}`` → edit_node; non-ok → 400 {detail: message}."""
        body = _node_body(ctx, req, need_content=True)
        res = edit_node(ctx, req.profile, body["id"], body["content"])
        if not res.get("ok"):
            raise ctx.http_error(400, res.get("message", "edit failed"))
        return res

    @reg.rest("DELETE", "/api/learning/node")
    def delete_node_route(ctx: Ctx, req: Req):
        """status.py:979-987: JSON body ``{id, profile?}`` on DELETE → delete_node; non-ok → 400."""
        body = _node_body(ctx, req, need_content=False)
        res = delete_node(ctx, req.profile, body["id"])
        if not res.get("ok"):
            raise ctx.http_error(400, res.get("message", "delete failed"))
        return res

    def _rpc_arg(params: dict, key: str) -> str:
        """``str(params.get(k, ""))`` (HA/tui_gateway/methods_tools.py:1385-1391): an explicit null is "None"."""
        return str(params.get(key, ""))

    @reg.rpc("learning.detail")
    def rpc_detail(ctx: Ctx, call: Call):
        """methods_tools.py:1394-1399 (legacy, no ``profile``: the launch home); the result may carry ok:false."""
        return node_detail(ctx, call.profile, _rpc_arg(call.params, "id"))

    @reg.rpc("learning.edit")
    def rpc_edit(ctx: Ctx, call: Call):
        """methods_tools.py:1394-1399: edit_node(id, content)."""
        return edit_node(ctx, call.profile, _rpc_arg(call.params, "id"), _rpc_arg(call.params, "content"))

    @reg.rpc("learning.delete")
    def rpc_delete(ctx: Ctx, call: Call):
        """methods_tools.py:1394-1399: delete_node(id)."""
        return delete_node(ctx, call.profile, _rpc_arg(call.params, "id"))

    @reg.rpc("learning.frames")
    def rpc_frames(ctx: Ctx, call: Call):
        """methods_tools.py:1372-1382: cols/rows/frames (bad values → 80/24/48), then render_frames of the launch
        home's graph (HA/agent/learning_graph_render.py:408-426)."""
        try:
            cols, rows, frames = (int(call.params.get(k, d) or d) for k, d in (("cols", 80), ("rows", 24),
                                                                             ("frames", 48)))
        except (TypeError, ValueError):
            cols, rows, frames = 80, 24, 48
        return render_frames(build_graph(ctx, call.profile), max(20, cols), max(10, rows), frames)
