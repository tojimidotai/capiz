"""Test for ``agents.py`` (Stage 2 Agents page mock): ``run(h)`` talks only over the wire.

Run: ``selftest.py --tag m-agents --only control,rest,profiles,stage2 --stage2 agents`` (alone: the local fallbacks
for skills / toolsets / MCP / config) and ``--stage2 all`` (then the agent views are checked against skills.py,
tools.py, mcp.py and memory.py). Covers the seven points of mock-architecture §2.5: both profiles with different
fixtures (REST roster, canonical roster, describe, avatar, SOUL, schema, issues, auxiliary, model picker); a ticket
for one profile naming the other → 403 (path name, query, body, create / registry purposes); mutations with their
event and a re-read (create → ``sessions.changed`` + identify + roster; rename; delete; SOUL; description; model;
ui_meta CAS; avatar; overlays; export); faults on module routes and verbs; every admin verb of BUILD-PLAN §6
(create-conflict, create slow, delete fail, confirm-model, soul-conflict, ``profile serve-delay``) plus the extra
ones; empty mode; RPC rules (legacy unknown key → 4000 without data, canonical unknown key / non-bool
include_sessions → 4001 invalid_params, authority model.options flag checks). Point 7b (a profile-less legacy verb
given ``profile`` → 4000) does not apply: every profiles.* contract carries ``profile``.
"""
from __future__ import annotations

import base64
import gzip
import io
import tarfile
import time

P = "/api/profiles"
ROW_KEYS = ["name", "path", "is_default", "model", "provider", "has_env", "skill_count", "gateway_running",
            "description", "description_auto", "display_name", "bot_title", "ui_meta", "distribution_name",
            "distribution_version", "distribution_source", "has_alias"]
ROSTER_KEYS = ["id", "resolved_id", "title", "root_title", "preview", "started_at", "last_active", "message_count"]
DESCRIBE_KEYS = ["name", "description", "soul", "model", "skills", "toolsets", "toolsets_pinned", "mcp_servers"]
PNG_1PX = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
JPEG_HEAD = b"\xff\xd8\xff\xe0" + b"\x00" * 60
WEBP_HEAD = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 40
OTHER_EVENTS = {"cron.changed", "skills.changed", "platforms.changed", "pairing.changed", "connection.update",
                "model_catalog.changed", "gateway.ready", "projects.changed"}
TEST_PREFIX = "t-ag-"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _served(h) -> list:
    ident = h.identify()
    root = ident["hermes_home"]
    return ["default" if e["home"] == root else e["home"].rsplit("/", 1)[-1] for e in ident["served_profiles"]]


def _roster(h, profile="default"):
    st, body = h.rest("GET", f"{P}?profile={profile}", profile=profile)
    rows = body.get("profiles", []) if isinstance(body, dict) else []
    return st, body, {r["name"]: r for r in rows}


def _rpc_err(ws, method, params, timeout=10.0):
    return ws.request(method, params, timeout).get("error") or {}


def run(h):
    h.admin("reset agents")
    h.admin("clear")
    loaded = set(h.admin("stats")["stage2"]["loaded"])
    try:
        _run(h, loaded)
    finally:
        h.admin_raw("agents team clear")             # before "reset agents", which forgets what the team made
        h.admin_raw("rooms sync-pending room-launch off")
        h.admin("clear")
        h.admin("empty agents off")
        for action in ("agents create normal", "agents delete normal", "agents describe-auto ok", "agents issues ok",
                       "agents configure-ignored off", "agents many clear", "agents moa clear profile=default",
                       "agents moa clear profile=bumble", "agents aux-pin compression clear profile=default",
                       "profile serve-delay 0"):
            h.admin_raw(action)
        for name in _served(h):
            if name.startswith(TEST_PREFIX):
                h.admin_raw(f"profile remove {name}")
        if "memory" in loaded:      # put the models back in memory.py's config document too
            for prof, model in (("default", "claude-sonnet-4-5"), ("bumble", "claude-haiku-4-5")):
                h.rest("PUT", f"/api/config?profile={prof}", profile=prof, body={"config": {"model": model}})
        for group in ("skills", "tools", "mcp"):   # profiles.configure wrote into their state (setter exports)
            if group in loaded:
                h.admin(f"reset {group}")
        h.admin("reset agents")


def _run(h, loaded):
    ws = h.ws()

    # 1. both profiles, different fixtures ------------------------------------------------------------------------
    st, body, rows = _roster(h)
    names = [r["name"] for r in body.get("profiles", [])]
    h.check(st == 200 and names[:2] == ["default", "bumble"] and body.get("unfinished_deletes") == [],
            "GET /api/profiles: default then bumble, no unfinished deletes", f"{st} {names}")
    d, b = rows.get("default", {}), rows.get("bumble", {})
    h.check(list(d) == ROW_KEYS and list(b) == ROW_KEYS, "roster rows carry the _profile_to_dict keys in order",
            f"{list(d)}")
    h.check(d.get("is_default") is True and b.get("is_default") is False and d["path"] == h.identify()["hermes_home"]
            and b["path"].endswith("/profiles/bumble"), "is_default and paths", f"{d.get('path')} {b.get('path')}")
    h.check(d["description"] != b["description"] and b["display_name"] == "Bumble" and d["display_name"] == ""
            and d["bot_title"] == "Desk" and b["bot_title"] == "Bumble" and b["has_alias"] and not d["has_alias"],
            "the two agents differ (description, display name, bot title, alias)", f"{d} / {b}")
    h.check(d["model"] == "claude-sonnet-4-5" and b["model"] == "claude-haiku-4-5" and d["provider"] == "anthropic"
            and d["gateway_running"] and b["gateway_running"] and d["skill_count"] > 0 and b["skill_count"] > 0,
            "models, running state and skill counts", f"{d['model']} {b['model']} {d['skill_count']} {b['skill_count']}")
    st, body_b, rows_b = _roster(h, "bumble")
    h.check(st == 200 and list(rows_b) == list(rows), "a bumble ticket reads the same roster", f"{st} {list(rows_b)}")

    r = ws.call("profiles.list", {"include_sessions": True})
    rl = r.get("profiles", [])
    h.check([x["name"] for x in rl][:2] == ["default", "bumble"] and r.get("bot_mode_protocol") is True
            and r.get("install_id") == "mock-install", "profiles.list: routed profile first, protocol flags",
            str(r)[:200])
    own, sib = rl[0], rl[1]
    h.check(own["model"] == "claude-sonnet-4-5" and own["skill_count"] == d["skill_count"]
            and own["ui_meta_revisions"] == {"hermes-bots": 3} and own["has_avatar"] is False
            and isinstance(own.get("last_session"), dict) and list(own["last_session"]) == ROSTER_KEYS,
            "profiles.list own row: full fields + RosterSession shape", str(own)[:300])
    h.check(sib["model"] == "" and sib["provider"] == "" and sib["skill_count"] == 0 and sib["has_avatar"] is True
            and sib["description"] == b["description"] and sib["display_name"] == "Bumble"
            and sib["ui_meta_revisions"] == {"hermes-bots": 5, "studio": 1} and "ui_meta" in sib
            and "last_session" in sib and "canonical_session" in sib and "worker_session" in sib,
            "profiles.list sibling row: metadata only, session fields on a host-scoped socket", str(sib)[:300])
    h.check(len(own["last_session"]["preview"]) <= 83, "last_session preview capped at 80 chars + '...'",
            own["last_session"]["preview"])
    rb = ws.call("profiles.list", {"profile": "bumble", "include_sessions": False})
    h.check(rb["profiles"][0]["name"] == "bumble" and rb["profiles"][0]["model"] == "claude-haiku-4-5"
            and "last_session" not in rb["profiles"][0] and rb["profiles"][1]["name"] == "default"
            and rb["profiles"][1]["model"] == "", "profiles.list routed to bumble: bumble full, default metadata-only",
            str(rb)[:300])

    dd = ws.call("profiles.describe", {"name": "default"})
    db = ws.call("profiles.describe", {"name": "bumble"})
    h.check(list(dd) == DESCRIBE_KEYS and list(db) == DESCRIBE_KEYS, "profiles.describe keys", f"{list(dd)}")
    h.check(dd["soul"] != db["soul"] and dd["model"] == {"provider": "anthropic", "default": "claude-sonnet-4-5"}
            and db["model"]["default"] == "claude-haiku-4-5"
            and {s["name"] for s in dd["skills"]} != {s["name"] for s in db["skills"]},
            "describe differs per agent (SOUL, model, skills)", f"{dd['model']} {db['model']}")
    h.check(len(dd["skills"]) == d["skill_count"] and len(db["skills"]) == b["skill_count"]
            and all(set(t) == {"name", "label", "description", "tool_count", "enabled"} for t in dd["toolsets"])
            and all(set(m) == {"name", "enabled", "transport"} for m in dd["mcp_servers"] + db["mcp_servers"]),
            "describe counts match the roster; toolset and MCP rows shaped", f"{len(dd['skills'])} {d['skill_count']}")
    h.check(ws.call("profiles.describe", {"name": "bumble", "profile": "bumble"})["name"] == "bumble",
            "describe with profile routes to the sibling and still targets name")
    e = _rpc_err(ws, "profiles.describe", {})
    e2 = _rpc_err(ws, "profiles.describe", {"name": "nobody"})
    h.check(e == {"code": 4063, "message": "name required"} and e2 == {"code": 4064, "message": "profile 'nobody' not found"},
            "describe without a name → 4063, an unknown name → 4064 (legacy, no data)", f"{e} {e2}")

    if "skills" in loaded:
        st, sk = h.rest("GET", "/api/skills?profile=bumble", profile="bumble")
        h.check(st == 200 and len(sk) == len(db["skills"])
                and sum(1 for s in sk if s["enabled"]) == sum(1 for s in db["skills"] if s["enabled"]),
                "describe skills = skills.py rows (count and enabled)", f"{len(sk)} {len(db['skills'])}")
    if "tools" in loaded:
        ex = h.admin("tools exports profile=bumble")
        desc = ex.get("describe_toolsets") or {}
        h.check([t["name"] for t in desc.get("toolsets", [])] == [t["name"] for t in db["toolsets"]]
                and desc.get("pinned") == db["toolsets_pinned"], "describe toolsets = tools.py describe_toolsets",
                f"{str(ex)[:200]}")
    if "mcp" in loaded:
        srv = ws.call("mcp.servers.list", {"profile": "bumble"})["servers"]
        cfg = sorted(s["name"] for s in srv if s.get("source") == "config")
        h.check([m["name"] for m in db["mcp_servers"]] == cfg, "describe MCP servers = mcp.py config servers",
                f"{cfg} {db['mcp_servers']}")

    h.check(ws.call("profiles.get_asset", {"name": "default", "asset": "avatar"}) == {"found": False},
            "default has no avatar (found:false)")
    ab = ws.call("profiles.get_asset", {"name": "bumble"})
    raw = base64.b64decode(ab.get("data", "data:,").split(",", 1)[1]) if ab.get("found") else b""
    h.check(ab.get("found") is True and ab.get("mime") == "image/png" and raw.startswith(b"\x89PNG")
            and ab.get("size") == len(raw), "bumble avatar: a PNG data URL", str(ab)[:120])
    h.check(ws.call("profiles.get_asset", {"name": "bumble", "asset": "banner"}) == {"found": False},
            "an unknown asset name is found:false")

    st, sd = h.rest("GET", f"{P}/default/soul")
    st2, sb = h.rest("GET", f"{P}/bumble/soul", profile="bumble")
    h.check(st == 200 and st2 == 200 and sd == {"content": dd["soul"], "exists": True}
            and sb == {"content": db["soul"], "exists": True}, "SOUL over REST (bumble 200 with a bumble ticket)",
            f"{st} {st2}")
    st, ov = h.rest("GET", f"{P}/bumble/desktop-overlay", profile="bumble")
    st2, sc = h.rest("GET", f"{P}/bumble/setup-command", profile="bumble")
    st3, scd = h.rest("GET", f"{P}/default/setup-command")
    h.check(ov == {"exists": False, "desktop": None} and sc == {"command": "bumble setup"}
            and scd == {"command": "hermes setup"}, "desktop-overlay and setup-command", f"{ov} {sc} {scd}")

    st, sch = h.rest("GET", "/api/config/schema?profile=default")
    st2, schb = h.rest("GET", "/api/config/schema?profile=bumble", profile="bumble")
    f, fb = sch.get("fields", {}), schb.get("fields", {})
    keys = list(f)
    h.check(st == 200 and sch.get("category_order", [None])[0] == "general"
            and f.get("approvals.mode", {}).get("options") == ["manual", "smart", "off"]
            and f["approvals.mode"].get("category") == "security"
            and keys.index("model_context_length") == keys.index("model") + 1
            and f.get("agent.max_turns") == {"type": "number", "description": "Agent → Max Turns", "category": "agent"},
            "schema: overrides, category merge, virtual field after model", str(f.get("approvals.mode")))
    h.check(f["memory.provider"]["options"] == [""] and "hindsight" in fb["memory.provider"]["options"],
            "schema memory.provider options differ per agent", f"{f['memory.provider']} {fb['memory.provider']}")
    st, sch0 = h.rest("GET", "/api/config/schema", ticket=None)
    st2, dfl = h.rest("GET", "/api/config/defaults", ticket=None)
    h.check(st == 200 and st2 == 200 and dfl.get("approvals") == {"mode": "manual", "timeout": 60}
            and "_config_version" in dfl and "_config_version" not in sch0.get("fields", {}),
            "schema and defaults are public paths", f"{st} {st2}")
    st, iss = h.rest("GET", "/api/config/issues?profile=default")
    st2, issb = h.rest("GET", "/api/config/issues?profile=bumble", profile="bumble")
    h.check(st == 200 and len(iss.get("issues", [])) == 1 and set(iss["issues"][0]) == {"severity", "message", "hint"}
            and issb == {"issues": []}, "config issues per agent", f"{iss} {issb}")
    st, aux = h.rest("GET", "/api/model/auxiliary?profile=default")
    st2, auxb = h.rest("GET", "/api/model/auxiliary?profile=bumble", profile="bumble")
    tasks, tasks_b = aux.get("tasks", []), auxb.get("tasks", [])
    vision_b = next((t for t in tasks_b if t["task"] == "vision"), {})
    h.check(st == 200 and len(tasks) == 12 and len(tasks_b) == 11 and [t["task"] for t in tasks_b][0] == "vision"
            and tasks[-1].get("plugin") == "garden-sensors" and tasks[-1].get("inherit_from") == "compression"
            and "effective" in tasks[-1] and vision_b.get("provider") == "custom"
            and aux.get("main") == {"provider": "anthropic", "model": "claude-sonnet-4-5"},
            "auxiliary: 11 slots (+ a plugin row on default), bumble vision pinned", f"{tasks[-1]} {vision_b}")
    h.check(all(set(t) >= {"task", "provider", "model", "base_url", "reasoning_effort", "local_endpoint"} for t in tasks)
            and tasks[1]["provider"] == "auto" and tasks[1]["reasoning_effort"] is None, "auxiliary row shape",
            str(tasks[1]))
    st, moa = h.rest("GET", "/api/model/moa?profile=default")
    h.check(st == 200 and moa.get("default_preset") == "default" and moa.get("active_preset") == ""
            and set(moa.get("presets", {})) == {"default"} and moa.get("privacy_filter") == ""
            and moa.get("fanout") == "user_turn" and all(r.get("enabled") for r in moa.get("reference_models", [])),
            "moa defaults when the config has no moa section", str(moa)[:200])
    mo_d = ws.call("model.options", {})
    mo_b = ws.call("model.options", {"profile": "bumble"})
    local = ["llamacpp"] if "localmodels" in loaded else []     # the "Local" row of staged GGUFs (inventory.py)
    h.check([p_["slug"] for p_ in mo_d["providers"]] == ["anthropic", "openrouter", "local", *local]
            and mo_d["model"] == "claude-sonnet-4-5" and mo_d["providers"][0]["is_current"]
            and [p_["slug"] for p_ in mo_b["providers"]] == ["anthropic", "home-lab", *local]
            and mo_b["model"] == "claude-haiku-4-5" and mo_b["providers"][1].get("is_user_defined"),
            "model.options: a different catalog per agent", f"{mo_d['providers'][0]} / {mo_b['providers'][1]}")
    st, mo_r = h.rest("GET", "/api/model/options?profile=bumble", profile="bumble")
    st2, mo_rd = h.rest("GET", "/api/model/options")
    st3, bad = h.rest("GET", "/api/model/options?refresh=maybe")
    h.check(st == 200 and mo_r == mo_b and mo_rd == mo_d and st3 == 422,
            "GET /api/model/options = the RPC payload per agent; bad bool → 422", f"{st} {st2} {st3}")
    mo_u = ws.call("model.options", {"include_unconfigured": True})
    h.check(mo_u["providers"][-1]["slug"] == "openai" and not mo_u["providers"][-1]["authenticated"],
            "model.options include_unconfigured adds unconfigured rows", str(mo_u["providers"][-1]))
    if "memory" in loaded:
        st, cfg = h.rest("GET", "/api/config?profile=bumble", profile="bumble")
        h.check(st == 200 and cfg.get("model") == "claude-haiku-4-5", "GET /api/config (memory.py) shows the agent model",
                f"{st} {cfg.get('model')}")

    # 2. tickets for one profile naming another → 403 --------------------------------------------------------------
    for label, (method, path, kw) in {
        "path name (K7)": ("GET", f"{P}/bumble/soul", {}),
        "query profile": ("GET", "/api/config/schema?profile=bumble", {}),
        "body profile": ("PUT", f"{P}/default/soul", {"body": {"content": "x", "profile": "bumble"}}),
        "create with a native-http ticket": ("POST", P, {"body": {"name": "t-ag-nope"}}),
        "registry write with a native-http ticket": ("DELETE", f"{P}/bumble", {"profile": "bumble"}),
        "registry ticket for another name": ("PATCH", f"{P}/bumble", {"ticket": "profile-registry:default",
                                                                       "body": {"new_name": "x"}}),
        "launch home DELETE": ("DELETE", f"{P}/default", {"ticket": "profile-registry:default"}),
        "set the sticky active profile": ("POST", f"{P}/active", {"body": {"name": "bumble"}}),
        "import": ("POST", f"{P}/import", {"body": {"archive": "/x.tar.gz"}}),
    }.items():
        st, body = h.rest(method, path, **kw)
        h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, f"403: {label}", f"{st} {body}")
    st, _ = h.rest("GET", P, ticket=None)
    h.check(st == 401, "no ticket → 401 before the module route", str(st))

    # 3. mutations, events, re-reads ------------------------------------------------------------------------------
    _drain(ws)
    t0 = time.monotonic()
    r = ws.call("profiles.create", {"name": "t-ag-alpha", "description": "Test agent alpha", "no_alias": True}, 15)
    h.check(r.get("ok") is True and r.get("name") == "t-ag-alpha" and r.get("path", "").endswith("/profiles/t-ag-alpha")
            and r.get("soul_written") is False and r.get("model_set") is False and r.get("warnings") == []
            and r.get("mirrored") == {"env": True, "auth": "shared", "model_inherited": True, "voice": False}
            and time.monotonic() - t0 < 3, "profiles.create (no_alias) answers the 1.0.7 result", str(r))
    ev = ws.wait(h.is_event("sessions.changed"), 5)["params"]
    h.check(ev.get("session_id") == "" and "t-ag-alpha" in (ev.get("payload") or {}).get("profiles", []),
            "create broadcasts sessions.changed naming the new agent", str(ev))
    h.check("t-ag-alpha" in _served(h), "identify serves the new agent", str(_served(h)))
    _, _, rows = _roster(h)
    a = rows.get("t-ag-alpha", {})
    h.check(a.get("skill_count") == 0 and a.get("gateway_running") is True and a.get("has_alias") is False
            and a.get("description") == "Test agent alpha" and a.get("model") == "claude-sonnet-4-5"
            and a.get("ui_meta") == {} and a.get("display_name") == "", "new agent row (lazy skill_count 0)", str(a))
    _, _, rows = _roster(h)
    da = ws.call("profiles.describe", {"name": "t-ag-alpha"})
    h.check(rows["t-ag-alpha"]["skill_count"] == len(da["skills"]), "skill_count real on the next read",
            f"{rows['t-ag-alpha']['skill_count']} {len(da['skills'])}")
    st, sa = h.rest("GET", f"{P}/t-ag-alpha/soul", profile="t-ag-alpha")
    h.check(st == 200 and sa.get("exists") is True and sa.get("content") and sa["content"] != db["soul"],
            "new agent has a plain SOUL.md", f"{st} {sa}")
    h.check("t-ag-alpha" in [x["name"] for x in ws.call("profiles.list", {})["profiles"]], "profiles.list lists it")

    r = ws.call("profiles.create", {"name": "t-ag-beta", "clone_from": "bumble", "soul": "# Beta\n\nTest soul.\n",
                                    "model": "claude-sonnet-4-5", "provider": "anthropic", "no_alias": True,
                                    "report": True}, 15)
    dbeta = ws.call("profiles.describe", {"name": "t-ag-beta"})
    h.check(r.get("model_set") is True and r.get("soul_written") is True and isinstance(r.get("receipt"), dict)
            and r["receipt"].get("source_label") == "bumble" and dbeta["soul"] == "# Beta\n\nTest soul.\n"
            and dbeta["model"] == {"provider": "anthropic", "default": "claude-sonnet-4-5"},
            "create with clone_from, soul, model and report", f"{str(r)[:200]} {dbeta['model']}")

    st, rc = h.rest("POST", P, ticket="profile-create",
                    body={"name": "T-Ag-Gamma", "description": "REST-made", "hub_skills": ["official/csv-tools"]})
    h.check(st == 200 and rc.get("ok") and rc.get("name") == "T-Ag-Gamma" and rc.get("path", "").endswith("/t-ag-gamma")
            and set(rc) == {"ok", "name", "path", "model_set", "model_error", "mcp_written", "skills_disabled",
                            "hub_installs", "soul_set", "warnings"}
            and len(rc.get("hub_installs", [])) == 1 and isinstance(rc["hub_installs"][0].get("pid"), int),
            "POST /api/profiles (profile-create ticket): canonical folder, hub install spawned", f"{st} {rc}")
    action = None
    if rc.get("hub_installs"):
        listing = h.admin("jobs list").get("jobs", [])
        action = next((j["kind"] for j in listing if j["kind"].startswith("skills-install-official-csv-tools-")), None)
    final = h.poll_action(action) if action else {}
    h.check(action and final.get("exit_code") == 0, "the hub install action runs to the end", f"{action} {final}")
    _, _, rows = _roster(h)
    h.check(rows.get("t-ag-gamma", {}).get("has_alias") is True, "REST create writes the alias wrapper",
            str(rows.get("t-ag-gamma")))
    st, body = h.rest("POST", P, ticket="profile-create", body={"description": "no name"})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "name"], "REST create without name → 422", f"{st} {body}")
    st, body = h.rest("POST", P, ticket="profile-create", body={"name": "Bad Name!"})
    h.check(st == 400 and "is not a valid profile name" in body.get("detail", ""), "REST create refusal → 400",
            f"{st} {body}")

    _drain(ws)
    st, rn = h.rest("PATCH", f"{P}/t-ag-gamma", ticket="profile-registry:t-ag-gamma", body={"new_name": "T-Ag-Delta"})
    h.check(st == 200 and rn.get("name") == "t-ag-delta" and rn.get("path", "").endswith("/profiles/t-ag-delta"),
            "PATCH renames (registry ticket)", f"{st} {rn}")
    srv = _served(h)
    h.check("t-ag-delta" in srv and "t-ag-gamma" not in srv, "identify follows the rename", str(srv))
    ev = ws.wait(h.is_event("sessions.changed"), 5)["params"]
    h.check("t-ag-delta" in (ev.get("payload") or {}).get("profiles", []), "rename broadcasts sessions.changed", str(ev))
    h.check(ws.call("profiles.describe", {"name": "t-ag-delta"})["description"] == "REST-made",
            "the renamed agent keeps its state")
    for label, nb, want in (("existing name", {"new_name": "bumble"}, "already exists"),
                            ("bad name", {"new_name": "Bad Name!"}, "is not a valid profile name"),
                            ("reserved name", {"new_name": "hermes"}, "is reserved"),
                            ("default", {"new_name": "default"}, "reserved")):
        st, body = h.rest("PATCH", f"{P}/t-ag-delta", ticket="profile-registry:t-ag-delta", body=nb)
        h.check(st == 400 and want in body.get("detail", ""), f"rename refusal: {label} → 400", f"{st} {body}")
    st, body = h.rest("PATCH", f"{P}/t-ag-delta", ticket="profile-registry:t-ag-delta", body={})
    h.check(st == 422, "rename without new_name → 422", f"{st} {body}")
    # rev-fix: 1.0.7 renames inside the request after the multiplexer let go of the agent (profiles.py 2247-2253,
    # profiles_remove.py OWNER_RELEASE_WAIT_SECONDS); a client that gives up does not stop it.
    h.admin("agents owner-wait 0.8")
    t0 = time.monotonic()
    st, rn = h.rest("PATCH", f"{P}/t-ag-delta", ticket="profile-registry:t-ag-delta", body={"new_name": "t-ag-eps"})
    took = time.monotonic() - t0
    h.check(st == 200 and rn.get("name") == "t-ag-eps" and took >= 0.75, "owner-wait: the rename answers after the wait",
            f"{st} {rn} {took:.2f}s")
    import http.client as _http
    import json as _json
    import socket as _socket
    h.identify()   # the harness mints tickets from identify's served list (now with t-ag-eps)
    conn = _http.HTTPConnection("127.0.0.1", h.request.__globals__["port"](), timeout=0.3)
    gave_up = False
    try:
        conn.request("PATCH", f"{P}/t-ag-eps", body=_json.dumps({"new_name": "t-ag-delta"}).encode(),
                     headers={"Content-Type": "application/json",
                              "X-Hermes-Gateway-Ticket": h._ticket_header("profile-registry:t-ag-eps", "default")})
        conn.getresponse().read()
    except (_socket.timeout, TimeoutError, OSError):
        gave_up = True
    finally:
        conn.close()
    time.sleep(1.0)
    srv = _served(h)
    h.check(gave_up and "t-ag-delta" in srv and "t-ag-eps" not in srv,
            "owner-wait: a client that times out mid-wait does not stop the rename", f"gave_up={gave_up} {srv}")
    h.admin("agents owner-wait 0")
    st, rd = h.rest("PATCH", f"{P}/default", ticket="profile-registry:default", body={"new_name": "  Main desk "})
    _, _, rows = _roster(h)
    h.check(st == 200 and rd.get("name") == "default" and rd.get("display_name") == "Main desk"
            and rows["default"]["display_name"] == "Main desk", "renaming default sets only its display name",
            f"{st} {rd}")

    _drain(ws)
    st, dl = h.rest("DELETE", f"{P}/t-ag-delta", ticket="profile-registry:t-ag-delta")
    _, _, rows = _roster(h)
    h.check(st == 200 and dl.get("ok") is True and dl.get("path", "").endswith("/profiles/t-ag-delta")
            and "t-ag-delta" not in _served(h) and "t-ag-delta" not in rows, "DELETE removes the agent", f"{st} {dl}")
    ev = ws.wait(h.is_event("sessions.changed"), 5)["params"]
    h.check(ev.get("session_id") == "", "delete broadcasts sessions.changed", str(ev))

    secret_soul = h.secret("# Bumble\n\nPrivate household notes for the test " + "7c1e9a" + ".\n")
    st, body = h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={"content": secret_soul})
    st2, sb2 = h.rest("GET", f"{P}/bumble/soul", profile="bumble")
    h.check(st == 200 and body == {"ok": True} and sb2 == {"content": secret_soul, "exists": True}
            and ws.call("profiles.describe", {"name": "bumble"})["soul"] == secret_soul,
            "PUT SOUL, re-read over REST and RPC", f"{st} {body}")
    st, body = h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "content"], "PUT SOUL without content → 422", str(body))
    r = ws.call("profiles.configure", {"name": "bumble", "soul": "# Bumble\n\nShorter.\n"})
    h.check(r == {"ok": True, "applied": {"soul": True}}, "profiles.configure soul", str(r))

    st, body = h.rest("PUT", f"{P}/bumble/description", profile="bumble", body={"description": "  Runs the house  "})
    _, _, rows = _roster(h)
    h.check(st == 200 and body == {"ok": True, "description": "Runs the house", "description_auto": False}
            and rows["bumble"]["description"] == "Runs the house", "PUT description", f"{st} {body}")
    st, body = h.rest("POST", f"{P}/bumble/describe-auto", profile="bumble", body={})
    h.check(st == 200 and body.get("ok") is False and "user-authored" in body.get("reason", ""),
            "describe-auto keeps a user description unless overwrite", f"{st} {body}")
    st, body = h.rest("POST", f"{P}/bumble/describe-auto", profile="bumble", body={"overwrite": True})
    _, _, rows = _roster(h)
    h.check(st == 200 and body.get("ok") is True and body.get("description_auto") is True and body.get("description")
            and rows["bumble"]["description_auto"] is True, "describe-auto overwrite", f"{st} {body}")

    for label, mb, want in (("blank", {"provider": " ", "model": "x"}, 400), ("missing", {"provider": "anthropic"}, 422),
                            ("unknown provider", {"provider": "nowhere", "model": "m1"}, 400)):
        st, body = h.rest("PUT", f"{P}/bumble/model", profile="bumble", body=mb)
        h.check(st == want, f"PUT model refusal: {label} → {want}", f"{st} {body}")
    st, body = h.rest("PUT", f"{P}/bumble/model", profile="bumble", body={"provider": "home-lab", "model": "wren-35b"})
    _, _, rows = _roster(h)
    h.check(st == 200 and body == {"ok": True, "provider": "home-lab", "model": "wren-35b"}
            and rows["bumble"]["model"] == "wren-35b" and rows["bumble"]["provider"] == "home-lab"
            and ws.call("model.options", {"profile": "bumble"})["providers"][1]["is_current"],
            "PUT model, re-read in the roster and the picker", f"{st} {body}")
    st, info = h.rest("GET", "/api/model/info?profile=bumble", profile="bumble")
    cg = ws.call("config.get", {"key": "model", "profile": "bumble"})
    h.check(st == 200 and (info.get("model"), info.get("provider")) == ("wren-35b", "home-lab")
            and (cg.get("model"), cg.get("provider")) == ("wren-35b", "home-lab"),
            "the core's /api/model/info and config.get model follow the change (agents.model_of)", f"{info} {cg}")
    if "memory" in loaded:
        st, cfg = h.rest("GET", "/api/config?profile=bumble", profile="bumble")
        h.check(cfg.get("model") == "wren-35b", "GET /api/config shows the new model", str(cfg.get("model")))
        st, _ = h.rest("PUT", "/api/config?profile=bumble", profile="bumble", body={"config": {"model": "qwen-small-2"}})
        _, _, rows = _roster(h)
        h.check(st == 200 and rows["bumble"]["model"] == "qwen-small-2",
                "PUT /api/config model reaches the roster (agents.config_saved)", f"{st} {rows['bumble']['model']}")

    r = ws.call("profiles.configure", {"name": "default", "model": "claude-opus-4-1", "provider": "anthropic"})
    _, _, rows = _roster(h)
    h.check(r.get("ok") is True and r.get("applied") == {} and r.get("confirm_required") is True
            and "claude-opus-4-1" in r.get("confirm_message", "") and rows["default"]["model"] == "claude-sonnet-4-5",
            "a guarded model asks for confirmation and writes nothing", str(r))
    r = ws.call("profiles.configure", {"name": "default", "model": "claude-opus-4-1", "provider": "anthropic",
                                       "confirm_expensive_model": True})
    _, _, rows = _roster(h)
    h.check(r == {"ok": True, "applied": {"model": True}} and rows["default"]["model"] == "claude-opus-4-1",
            "confirm_expensive_model writes it", str(r))
    r = ws.call("profiles.configure", {"name": "default", "model": "m1", "provider": "nowhere"})
    h.check(r == {"ok": False, "applied": {"model": False}}, "a rejected pick → applied.model false, ok false", str(r))

    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"hermes-bots": {"title": "Housekeeper"}},
                                       "ui_meta_expected_revisions": {"hermes-bots": 5}})
    _, _, rows = _roster(h)
    h.check(r == {"ok": True, "applied": {"ui_meta": True, "ui_meta_revisions": {"hermes-bots": 6}}}
            and rows["bumble"]["bot_title"] == "Housekeeper", "ui_meta CAS write bumps the revision", str(r))
    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"hermes-bots": {"title": "Stale"}},
                                       "ui_meta_expected_revisions": {"hermes-bots": 5}})
    _, _, rows = _roster(h)
    h.check(r.get("ok") is False and r["applied"].get("ui_meta") is False
            and r["applied"].get("ui_meta_conflicts") == {"hermes-bots": {"expected": 5, "actual": 6}}
            and rows["bumble"]["bot_title"] == "Housekeeper", "a stale revision is refused whole", str(r))
    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"studio": None}})
    lst = ws.call("profiles.list", {"profile": "bumble", "include_sessions": False})["profiles"][0]
    h.check(r["applied"]["ui_meta"] is True and "studio" not in lst.get("ui_meta", {})
            and lst["ui_meta_revisions"].get("studio") == 2, "ui_meta None deletes a key (its revision survives)",
            f"{r} {lst.get('ui_meta_revisions')}")

    first_skill = next(s_["name"] for s_ in db["skills"] if s_["name"] != "hermes-agent")   # essential: never off
    r = ws.call("profiles.configure", {"name": "bumble", "disabled_skills": [first_skill],
                                       "enabled_toolsets": [db["toolsets"][0]["name"]], "enabled_mcp_servers": []})
    db2 = ws.call("profiles.describe", {"name": "bumble"})
    h.check(r == {"ok": True, "applied": {"skills": True, "toolsets": True, "mcp_servers": True}}
            and not next(s for s in db2["skills"] if s["name"] == first_skill)["enabled"]
            and sum(1 for s in db2["skills"] if not s["enabled"]) == 1
            and [t["name"] for t in db2["toolsets"] if t["enabled"]] == [db["toolsets"][0]["name"]]
            and db2["toolsets_pinned"] is True and not any(m["enabled"] for m in db2["mcp_servers"]),
            "skills / toolsets / MCP sections (replace semantics)", f"{r}")
    if "skills" in loaded:
        st, sk = h.rest("GET", "/api/skills?profile=bumble", profile="bumble")
        off = sorted(r_["name"] for r_ in sk if not r_["enabled"]) if st == 200 else None
        h.check(off == [first_skill],
                "the skills section lands in skills.py (/api/skills agrees; skills.set_disabled)", str(off))
    if "tools" in loaded:
        st, ts = h.rest("GET", "/api/tools/toolsets?profile=bumble", profile="bumble")
        on = sorted(t["name"] for t in ts if t["enabled"]) if st == 200 and isinstance(ts, list) else ts
        h.check(on == [db["toolsets"][0]["name"]], "the toolsets section lands in tools.py (tools.set_enabled_toolsets)",
                str(on)[:200])
    if "mcp" in loaded:
        srv = ws.call("mcp.servers.list", {"profile": "bumble"}).get("servers", [])
        h.check(srv and not any(x["enabled"] for x in srv if x.get("source") == "config")
                and all(x["enabled"] for x in srv if x.get("source") == "plugin"),
                "the MCP section lands in mcp.py: config servers off, plugin servers untouched (mcp.set_enabled)",
                str([(x["name"], x["enabled"]) for x in srv]))
    r = ws.call("profiles.configure", {"name": "bumble", "enabled_toolsets": []})
    db3 = ws.call("profiles.describe", {"name": "bumble"})
    h.check(r["applied"] == {"toolsets": True} and db3["toolsets_pinned"] == db["toolsets_pinned"],
            "an empty toolset selection clears the pin", f"{db3['toolsets_pinned']}")
    if dd["mcp_servers"]:
        launch_only = next((m["name"] for m in dd["mcp_servers"]
                            if m["name"] not in {x["name"] for x in db["mcp_servers"]}), None)
        if launch_only:
            ws.call("profiles.configure", {"name": "bumble", "enabled_mcp_servers": [launch_only]})
            db4 = ws.call("profiles.describe", {"name": "bumble"})
            h.check(any(m["name"] == launch_only and m["enabled"] for m in db4["mcp_servers"]),
                    "an MCP server only the launch profile defines is copied in", str(db4["mcp_servers"]))
            if "mcp" in loaded:
                srv = ws.call("mcp.servers.list", {"profile": "bumble"}).get("servers", [])
                h.check(any(x["name"] == launch_only and x["enabled"] for x in srv),
                        "… into mcp.py's own list for bumble", str([x["name"] for x in srv]))

    for label, params, code in (
            ("no name", {"asset": "avatar", "data": "x"}, 4063),
            ("unknown asset", {"name": "bumble", "asset": "banner", "data": "x"}, 4066),
            ("unknown agent", {"name": "nobody", "data": "x"}, 4064),
            ("no data", {"name": "bumble"}, 4067),
            ("bad base64", {"name": "bumble", "data": "data:image/png;base64,@@@"}, 4068),
            ("too large", {"name": "bumble", "data": base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\0" * 2_000_001).decode()},
             4069),
            ("not an image", {"name": "bumble", "data": base64.b64encode(b"GIF89a" + b"\0" * 20).decode()}, 4070)):
        e = _rpc_err(ws, "profiles.set_asset", params)
        h.check(e.get("code") == code and "data" not in e, f"set_asset {label} → {code}", str(e))
    for fmt, blob, mime in (("png", PNG_1PX, "image/png"), ("jpeg", JPEG_HEAD, "image/jpeg"),
                            ("webp", WEBP_HEAD, "image/webp")):
        url = f"data:{mime};base64,{base64.b64encode(blob).decode()}" if fmt != "webp" else \
            base64.b64encode(blob).decode()
        r = ws.call("profiles.set_asset", {"name": "default", "asset": "avatar", "data": url})
        got = ws.call("profiles.get_asset", {"name": "default"})
        h.check(r == {"ok": True, "asset": "avatar", "size": len(blob)} and got.get("mime") == mime
                and got.get("size") == len(blob), f"set_asset {fmt} (format sniffed), get_asset reads it back", str(r))
    r = ws.call("profiles.set_asset", {"name": "default", "clear": True})
    h.check(r == {"ok": True, "asset": "avatar", "size": 0, "removed": 1}
            and ws.call("profiles.get_asset", {"name": "default"}) == {"found": False}
            and ws.call("profiles.list", {})["profiles"][0]["has_avatar"] is False, "clear removes the avatar", str(r))

    st, ex = h.rest("POST", f"{P}/bumble/export", profile="bumble", body={})
    h.check(st == 200 and ex.get("ok") is True and "/profile-exports/bumble-" in ex.get("archive", "")
            and ex["archive"].endswith(".tar.gz"), "POST export answers the managed archive path", f"{st} {ex}")
    st, hdrs, raw = h.request("POST", f"{P}/bumble/export/download", profile="bumble",
                              body={"extra_files": {"notes.txt": "hello"}})
    members = []
    if st == 200:
        with tarfile.open(fileobj=io.BytesIO(gzip.decompress(raw))) as tar:
            members = sorted(tar.getnames())
    h.check(st == 200 and hdrs.get("content-type") == "application/gzip"
            and 'filename="bumble.tar.gz"' in hdrs.get("content-disposition", "")
            and hdrs.get("cache-control") == "no-store"
            and members == ["bumble/SOUL.md", "bumble/config.yaml", "bumble/notes.txt", "bumble/profile.yaml"],
            "export/download streams a gzip tarball", f"{st} {hdrs.get('content-type')} {members}")
    st, ot = h.rest("POST", f"{P}/bumble/open-terminal", profile="bumble")
    h.check(st == 200 and ot == {"ok": True, "command": "bumble setup"}, "open-terminal (mock: nothing opened)",
            f"{st} {ot}")

    # 4. faults ---------------------------------------------------------------------------------------------------
    h.admin(f"fail rest GET {P} 500 times=1 detail=roster_down")
    st, body = h.rest("GET", P)
    h.check(st == 500 and body == {"detail": "roster_down"}, "fail rest on the roster", f"{st} {body}")
    st, _ = h.rest("GET", P)
    h.check(st == 200, "fault used up", str(st))
    h.admin(f"delay rest PUT {P}/{{name}}/soul 0.4")
    t0 = time.monotonic()
    h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={"content": "# Bumble\n"})
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on a templated module route", f"{time.monotonic() - t0:.2f}s")
    h.admin("fail rpc profiles.describe 5063 message=boom")
    e = _rpc_err(ws, "profiles.describe", {"name": "default"})
    h.check(e == {"code": 5063, "message": "boom"}, "fail rpc on a module verb (legacy shape)", str(e))
    h.admin("clear")

    # 5. admin scenarios ------------------------------------------------------------------------------------------
    h.admin("agents create-conflict")
    e = _rpc_err(ws, "profiles.create", {"name": "t-ag-eps", "no_alias": True})
    h.check(e.get("code") == 4062 and e.get("data", {}).get("type") == "FileExistsError"
            and "already exists" in e.get("message", "") and "".join(e["data"]["message_parts"]) == e["message"]
            and "t-ag-eps" not in _served(h), "create-conflict → 4062 FileExistsError, nothing created", str(e))
    h.admin("agents create-conflict")
    st, body = h.rest("POST", P, ticket="profile-create", body={"name": "t-ag-eps"})
    h.check(st == 400 and "already exists" in body.get("detail", ""), "create-conflict over REST → 400", f"{st} {body}")

    h.admin("agents create slow 2")
    t0 = time.monotonic()
    r = ws.call("profiles.create", {"name": "t-ag-slow", "no_alias": True}, 15)
    took = time.monotonic() - t0
    h.check(r.get("ok") and took >= 2 * h.speed * 0.9 and "t-ag-slow" in _served(h), "create slow takes its time",
            f"{took:.2f}s {r}")
    h.admin("agents create warnings")
    r = ws.call("profiles.create", {"name": "t-ag-warn", "no_alias": True}, 15)
    h.check(r.get("ok") and len(r.get("warnings", [])) == 2 and r["warnings"][0].startswith("default plugins:"),
            "create warnings", str(r.get("warnings")))
    h.admin("agents create fail")
    e = _rpc_err(ws, "profiles.create", {"name": "t-ag-part", "no_alias": True}, 15)
    h.check(e.get("code") == 5062 and e.get("data", {}).get("type") == "RuntimeError" and "t-ag-part" in _served(h),
            "create fail → 5062 after the agent was made", str(e))
    h.admin("agents create normal")

    h.admin("profile serve-delay 1.5")
    r = ws.call("profiles.create", {"name": "t-ag-late", "no_alias": True}, 15)
    _, _, rows = _roster(h)
    h.check(r.get("ok") and "t-ag-late" not in _served(h) and rows.get("t-ag-late", {}).get("gateway_running") is False,
            "serve delay: created but not served yet (roster says not running)", str(rows.get("t-ag-late")))
    e = _rpc_err(ws, "profiles.describe", {"name": "t-ag-late", "profile": "t-ag-late"})
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "runtime_draining",
            "RPC naming it → runtime_draining while it starts", str(e))
    time.sleep(1.7)
    _, _, rows = _roster(h)
    h.check("t-ag-late" in _served(h) and rows.get("t-ag-late", {}).get("gateway_running") is True
            and ws.call("profiles.describe", {"name": "t-ag-late"})["name"] == "t-ag-late", "served after the delay",
            str(rows.get("t-ag-late")))

    h.admin("agents delete fail")
    st, body = h.rest("DELETE", f"{P}/t-ag-slow", ticket="profile-registry:t-ag-slow")
    h.check(st == 500 and "t-ag-slow" in _served(h), "delete fail → 500, agent kept", f"{st} {body}")
    h.admin("agents delete settlement-pending")
    st, body = h.rest("DELETE", f"{P}/t-ag-slow", ticket="profile-registry:t-ag-slow")
    h.check(st == 200 and body.get("settlement_pending") is True and body.get("identity_settled") is False
            and body.get("retry_command") == "hermes profile delete t-ag-slow --yes" and "t-ag-slow" not in _served(h),
            "delete settlement-pending → ok with settlement_pending, agent gone", f"{st} {body}")

    h.admin("agents confirm-model claude-sonnet-4-5")
    r = ws.call("profiles.configure", {"name": "bumble", "model": "claude-sonnet-4-5", "provider": "anthropic"})
    h.check(r.get("confirm_required") is True and r.get("applied") == {}, "confirm-model guards that model", str(r))
    h.admin("agents confirm-model clear")
    r = ws.call("profiles.configure", {"name": "bumble", "model": "claude-sonnet-4-5", "provider": "anthropic"})
    h.check(r == {"ok": True, "applied": {"model": True}}, "confirm-model clear lets every model through", str(r))

    _, before = h.rest("GET", f"{P}/bumble/soul", profile="bumble")
    h.admin("agents soul-conflict")
    _, after = h.rest("GET", f"{P}/bumble/soul", profile="bumble")
    st, body = h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={"content": before["content"]})
    st2, _ = h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={"content": before["content"]})
    h.check(after["content"] != before["content"] and "terminal" in after["content"] and st == 409
            and "changed on disk" in body.get("detail", "") and st2 == 200,
            "soul-conflict: an outside edit, then one 409, then the save goes through", f"{st} {body} {st2}")
    h.admin("agents soul-conflict mode=edit")
    st, _ = h.rest("PUT", f"{P}/bumble/soul", profile="bumble", body={"content": "# Bumble\n"})
    h.check(st == 200, "soul-conflict mode=edit: outside edit only (last writer wins)", str(st))

    h.admin("agents unfinished-delete ghost")
    st, body = h.rest("GET", P)
    h.check(body.get("unfinished_deletes", [{}])[0].get("name") == "ghost"
            and set(body["unfinished_deletes"][0]) == {"name", "path", "message"}, "unfinished-delete notice",
            str(body.get("unfinished_deletes")))
    h.admin("agents unfinished-delete clear")
    h.admin("agents describe-auto fail")
    st, body = h.rest("POST", f"{P}/bumble/describe-auto", profile="bumble", body={"overwrite": True})
    h.check(st == 200 and body == {"ok": False, "reason": "LLM error: TimeoutError", "description": None,
                                   "description_auto": False}, "describe-auto fail → ok:false with a reason", str(body))
    h.admin("agents describe-auto ok")
    h.admin("agents issues 3 profile=bumble")
    st, body = h.rest("GET", "/api/config/issues?profile=bumble", profile="bumble")
    h.check(len(body.get("issues", [])) == 3 and body["issues"][1]["severity"] == "error", "issues <n>", str(body)[:160])
    h.admin("agents issues unavailable")
    st, body = h.rest("GET", "/api/config/issues?profile=bumble", profile="bumble")
    h.check(st == 503 and "unavailable" in body.get("detail", ""), "issues unavailable → 503", f"{st} {body}")
    h.admin("agents issues ok")
    h.admin("agents configure-ignored on")
    e = _rpc_err(ws, "profiles.configure", {"name": "bumble", "description": "x"})
    h.check(e.get("code") == 5064 and "data" not in e, "configure-ignored → 5064", str(e))
    h.admin("agents configure-ignored off")
    h.admin("agents moa configured profile=default")
    st, moa = h.rest("GET", "/api/model/moa?profile=default")
    deep = moa.get("presets", {}).get("deep-review", {})
    h.check(moa.get("default_preset") == "everyday" and set(moa.get("presets", {})) == {"everyday", "deep-review"}
            and deep.get("fanout") == "per_iteration" and deep["reference_models"][1]["enabled"] is False
            and moa.get("aggregator") == {"provider": "anthropic", "model": "claude-sonnet-4-5"},
            "moa configured: two presets, flat view of the default one", str(moa)[:200])
    if "memory" in loaded:
        st, cfg = h.rest("GET", "/api/config?profile=default")
        h.check(isinstance(cfg.get("moa"), dict) and cfg["moa"].get("default_preset") == "everyday",
                "the moa section lives in memory.py's config document", str(cfg.get("moa"))[:120])
    h.admin("agents moa clear profile=default")
    st, moa = h.rest("GET", "/api/model/moa?profile=default")
    h.check(moa.get("default_preset") == "default", "moa clear → defaults again", str(moa)[:80])
    h.admin("agents aux-pin compression anthropic claude-haiku-4-5 base_url=http://127.0.0.1:8080/v1 profile=default")
    st, aux = h.rest("GET", "/api/model/auxiliary?profile=default")
    comp = next(t for t in aux["tasks"] if t["task"] == "compression")
    plug = aux["tasks"][-1]
    h.check(comp["provider"] == "anthropic" and comp["local_endpoint"] is True
            and plug.get("effective") == {"provider": "anthropic", "model": "claude-haiku-4-5",
                                          "base_url": "http://127.0.0.1:8080/v1"}
            and plug["provider"] == "auto", "aux-pin: a local pin, inherited by the plugin row", f"{comp} {plug}")
    h.admin("agents aux-pin compression clear profile=default")
    h.admin("agents lazy-count profile=bumble")
    _, _, r1 = _roster(h)
    _, _, r2 = _roster(h)
    h.check(r1["bumble"]["skill_count"] == 0 and r2["bumble"]["skill_count"] > 0, "lazy-count", "")
    h.admin("agents avatar off profile=bumble")
    h.check(ws.call("profiles.get_asset", {"name": "bumble"}) == {"found": False}, "avatar off")
    h.admin("agents avatar on profile=bumble")
    h.check(ws.call("profiles.get_asset", {"name": "bumble"}).get("found") is True, "avatar on")
    h.admin("agents bot-chat profile=t-ag-alpha")
    h.admin("agents worker profile=t-ag-alpha")
    alpha = next(x for x in ws.call("profiles.list", {})["profiles"] if x["name"] == "t-ag-alpha")
    h.check((alpha.get("canonical_session") or {}).get("title") == "Bot Chat"
            and (alpha.get("worker_session") or {}).get("source") == "kanban"
            and (alpha.get("last_session") or {}).get("title") == "Bot Chat"
            and list(alpha["canonical_session"]) == ROSTER_KEYS
            and set(alpha["worker_session"]) == {"id", "source", "title", "last_active"},
            "bot-chat / worker: canonical and worker session fields", str(alpha)[:300])
    res = h.admin("agents many 3")
    _, _, rows = _roster(h)
    h.check(res.get("created") == ["helper-01", "helper-02", "helper-03"] and "helper-02" in rows
            and rows["helper-02"]["description"] == "Practice agent number 2", "many <n>", str(res))
    res = h.admin("agents many clear")
    _, _, rows = _roster(h)
    h.check(sorted(res.get("removed", [])) == ["helper-01", "helper-02", "helper-03"] and "helper-01" not in rows,
            "many clear", str(res))
    bad = h.admin_raw("agents frobnicate")
    h.check(not bad.get("ok") and "agents create-conflict" in bad.get("error", ""), "unknown verb → usage", str(bad))
    state = h.admin("agents state")
    h.check("bumble" in state.get("agents", {}) and "pending" not in state.get("global", {}), "agents state", "")

    # 6. empty mode -----------------------------------------------------------------------------------------------
    h.admin("empty agents on")
    _, body, rows = _roster(h)
    h.check([r_["name"] for r_ in body["profiles"]][:2] == ["default", "bumble"]
            and all(rows[n]["description"] == "" and rows[n]["display_name"] == "" and rows[n]["ui_meta"] == {}
                    and rows[n]["bot_title"] == "" for n in ("default", "bumble")),
            "empty mode: both agents, no profile.yaml metadata", str(rows.get("bumble"))[:200])
    _, sb = h.rest("GET", f"{P}/bumble/soul", profile="bumble")
    _, iss = h.rest("GET", "/api/config/issues?profile=default")
    _, aux = h.rest("GET", "/api/model/auxiliary?profile=default")
    h.check(ws.call("profiles.get_asset", {"name": "bumble"}) == {"found": False} and sb.get("exists") is True
            and iss == {"issues": []} and len(aux["tasks"]) == 11, "empty mode: no avatar, plain SOUL, no issues",
            f"{sb} {iss}")
    st_ = h.admin("state agents bumble")
    h.check(st_.get("empty") is True, "state dump says empty", str(st_.get("empty")))
    h.admin("empty agents off")
    _, _, rows = _roster(h)
    h.check(rows["bumble"]["display_name"] == "Bumble", "empty off reseeds", str(rows["bumble"]["display_name"]))

    # 7. RPC contract rules ---------------------------------------------------------------------------------------
    e = _rpc_err(ws, "profiles.describe", {"name": "default", "bogus": 1})
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for profiles.describe: bogus: Extra inputs"),
            "legacy unknown key → 4000, no data", str(e))
    e = _rpc_err(ws, "profiles.list", {"bogus": 1})
    h.check(e.get("code") == 4001 and e.get("data") == {"reason": "invalid_params", "fields": ["bogus"]},
            "canonical unknown key → 4001 invalid_params", str(e))
    e = _rpc_err(ws, "profiles.list", {"include_sessions": "yes"})
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "invalid_params",
            "include_sessions must be a real boolean", str(e))
    e = _rpc_err(ws, "profiles.describe", {"name": "nobody"})
    h.check(e == {"code": 4064, "message": "profile 'nobody' not found"}, "describe unknown name → 4064", str(e))
    e = _rpc_err(ws, "profiles.describe", {"name": "x", "profile": "nobody"})
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown routing profile", str(e))
    for params, code in (({}, 4063), ({"name": "nobody"}, 4064)):
        e = _rpc_err(ws, "profiles.configure", params)
        h.check(e.get("code") == code, f"configure {params} → {code}", str(e))
    e = _rpc_err(ws, "profiles.create", {"name": "  "})
    h.check(e.get("code") == 4061 and e.get("message") == "name required"
            and e.get("data") == {"type": "ValueError", "message_parts": ["profile name cannot be empty"]},
            "create without a name → 4061 with data", str(e))
    for label, params, kind, want in (
            ("bad name", {"name": "Bad Name!"}, "ValueError", "is not a valid profile name"),
            ("reserved", {"name": "hermes"}, "ValueError", "is reserved"),
            ("default", {"name": "Default"}, "ValueError", "built-in profile"),
            ("exists", {"name": "bumble"}, "FileExistsError", "already exists"),
            ("missing source", {"name": "t-ag-x1", "clone_from": "nobody"}, "FileNotFoundError", "does not exist"),
            ("no_skills + clone", {"name": "t-ag-x2", "clone_from": "bumble", "no_skills": True}, "ValueError",
             "mutually exclusive")):
        e = _rpc_err(ws, "profiles.create", params)
        h.check(e.get("code") == 4062 and e.get("data", {}).get("type") == kind and want in e.get("message", ""),
                f"create refusal: {label} → 4062 {kind}", str(e)[:200])
    for label, params in (("non-bool flag", {"refresh": "yes"}), ("extra key", {"bogus": True})):
        e = _rpc_err(ws, "model.options", params)
        h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "invalid_params",
                f"model.options {label} → 4001 invalid_params", str(e))
    e = _rpc_err(ws, "model.options", {"session_id": "nope"})
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "not_found", "model.options unknown chat",
            str(e))
    h.check(ws.call("model.options", {"picker_usage": True}) == {"providers": []},
            "model.options picker_usage answers the usage read only")
    stored = ws.call("session.list", {"scope": "stored", "limit": 5})["sessions"]
    if stored:
        sid = stored[0]["session_id"] if "session_id" in stored[0] else stored[0].get("id")
        mo = ws.call("model.options", {"session_id": sid})
        h.check(mo.get("model") and mo.get("provider"), "model.options with a chat reads that chat's model", str(mo)[:80])
    h.check(_rpc_err(ws, "profiles.describe", {"profile": "bumble"}) == {"code": 4063, "message": "name required"},
            "describe without name → 4063 even when routed (1.0.7; selftest.py now sends name)")
    _stage3(h, ws, loaded)
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("agents" in stats["loaded"] and {"profiles.create", "profiles.configure", "model.options"} <= set(stats["rpcs"]),
            "stats list the module", str(stats)[:200])



def _list_rows(ws) -> dict:
    return {r["name"]: r for r in ws.call("profiles.list", {"include_sessions": True})["profiles"]}


def _stage3(h, ws, loaded) -> None:
    """Stage 3 (M1 s3-mock): the hermes-studio ui_meta round trip, ``agents conflict``, the team fixture with its
    rooms and projection, ``rooms sync-pending`` (when rooms is loaded) and ``agents team clear``."""
    check = h.check
    # hermes-studio: per-key compare-and-set next to hermes-bots (HA/tui_gateway/methods_profiles.py:507-548)
    rows = _list_rows(ws)
    bots_rev = rows["bumble"]["ui_meta_revisions"].get("hermes-bots")
    have = rows["bumble"]["ui_meta_revisions"].get("hermes-studio", 0)
    recipe = {"v": 1, "picture": {"kind": "monogram", "hue": "teal", "mark": "ring", "initials": "BU"}}
    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"hermes-studio": recipe},
                                       "ui_meta_expected_revisions": {"hermes-studio": have}})
    check(r["applied"].get("ui_meta") is True and r["applied"].get("ui_meta_revisions") == {"hermes-studio": have + 1},
          "hermes-studio: a write with the right revision lands", str(r))
    row = _list_rows(ws)["bumble"]
    check(row.get("ui_meta", {}).get("hermes-studio") == recipe and row["ui_meta_revisions"]["hermes-studio"] == have + 1
          and row["ui_meta_revisions"].get("hermes-bots") == bots_rev,
          "hermes-studio: read back from profiles.list; hermes-bots untouched", str(row.get("ui_meta_revisions")))
    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"hermes-bots": {"title": "Bumble"},
                                                                     "hermes-studio": recipe},
                                       "ui_meta_expected_revisions": {"hermes-bots": bots_rev, "hermes-studio": have}})
    check(r["applied"].get("ui_meta") is False
          and r["applied"].get("ui_meta_conflicts") == {"hermes-studio": {"expected": have, "actual": have + 1}}
          and _list_rows(ws)["bumble"]["ui_meta_revisions"].get("hermes-bots") == bots_rev,
          "a stale hermes-studio revision rejects the whole write (hermes-bots not written)", str(r["applied"]))
    res = h.admin("agents conflict bumble hermes-studio")
    check(res.get("revision") == have + 2, "agents conflict bumps that key's revision", str(res))
    r = ws.call("profiles.configure", {"name": "bumble", "ui_meta": {"hermes-studio": recipe},
                                       "ui_meta_expected_revisions": {"hermes-studio": have + 1}})
    check(r["applied"].get("ui_meta_conflicts") == {"hermes-studio": {"expected": have + 1, "actual": have + 2}},
          "after agents conflict the card's revision is stale → ui_meta_conflicts", str(r["applied"]))
    h.admin("agents conflict bumble hermes-bots title=Bumble-from-elsewhere")
    check(_list_rows(ws)["bumble"]["ui_meta"]["hermes-bots"]["title"] == "Bumble-from-elsewhere",
          "agents conflict title= changes the hermes-bots title too")
    check(not h.admin_raw("agents conflict nobody hermes-bots").get("ok"), "agents conflict: unknown agent refused")

    # the team fixture
    res = h.admin("agents team")
    check([n for n in res.get("agents", []) if not n.startswith(TEST_PREFIX)] == ["default", "atlas", "bumble", "desk",
                                                                                 "juniper"]
          and res.get("rooms") == ["room-launch", "room-trip"], "agents team: five agents, two rooms", str(res))
    check(h.admin("agents team").get("team") == "already seeded", "agents team twice is a no-op")
    rows = _list_rows(ws)
    check("ui_meta" not in rows["desk"] and rows["desk"]["description"] == "" and rows["desk"]["has_avatar"] is False,
          "team: desk is names only", str(rows["desk"])[:200])
    jb = rows["juniper"].get("ui_meta", {}).get("hermes-bots", {})
    ab = rows["atlas"].get("ui_meta", {}).get("hermes-bots", {})
    check(jb.get("imageKind") == "shape" and jb.get("shape") and jb.get("color") and ab.get("pet")
          and ab.get("imageKind") == "photo" and rows["bumble"]["has_avatar"] is True,
          "team: juniper a legacy shape, atlas a pet, bumble a PNG", f"{jb} {ab}")
    check(rows["default"]["ui_meta"]["hermes-bots"]["title"] == "Hermes"
          and rows["juniper"].get("canonical_session", {}).get("title") == "Bot Chat"
          and rows["desk"].get("canonical_session") is None and rows["atlas"].get("last_session"),
          "team: default retitled Hermes; juniper has a Bot Chat, desk none, atlas a chat",
          str({k: v.get("canonical_session") for k, v in rows.items()})[:200])
    av = ws.call("profiles.get_asset", {"name": "bumble", "asset": "avatar"})
    check(av.get("found") is True and isinstance(av.get("size"), int) and av["size"] > 0, "get_asset carries size")
    proj = rows["default"]["ui_meta"].get("hermes-bots-groups", {})
    check(proj.get("version") == 3 and sorted(proj.get("rooms", {})) == ["id:room-launch", "id:room-trip"]
          and proj["rooms"]["id:room-launch"]["roomId"] == "room-launch"
          and len(proj["rooms"]["id:room-launch"]["log"]) == 5
          and rows["default"]["ui_meta_revisions"].get("hermes-bots-groups", 0) >= 1,
          "team: the v3 projection on default lists both rooms", str(proj)[:200])
    if "rooms" in loaded:
        listed = {r["room_id"]: r for r in ws.call("groups.list", {})["rooms"]}
        launch = listed.get("room-launch", {})
        check({"room-launch", "room-trip"} <= set(listed) and launch.get("latest_seq", 0) >= 9
              and [m["member_id"] for m in launch.get("members", [])] == ["bumble", "desk", "juniper", "atlas"]
              and listed["room-launch"]["updated_at"] > listed["room-trip"]["updated_at"],
              "team: both rooms hosted by default, launch room newest", str(sorted(listed)))
        log = ws.call("groups.log", {"room_id": "room-launch", "limit": 500})["events"]
        kinds = [e["kind"] for e in log]
        check(kinds[0] == "message.user" and kinds.count("message.member") == 4 and kinds[-1] == "room.activity"
              and log[0]["created_at"] < log[-1]["created_at"] < h_now(),
              "team: launch room log = message, 4 replies, settled, room.activity (back-dated)", str(kinds))
        res = h.admin("rooms sync-pending room-launch")
        check(res.get("projection", {}).get("removed_from") == ["default"], "sync-pending drops it from the projection",
              str(res))
        rows = _list_rows(ws)
        proj = rows["default"]["ui_meta"]["hermes-bots-groups"]
        rev = rows["default"]["ui_meta_revisions"]["hermes-bots-groups"]
        check("id:room-launch" not in proj["rooms"] and "id:room-trip" in proj["rooms"],
              "sync-pending: the launch room is no longer saved in the projection")
        r = ws.call("profiles.configure", {"name": "default", "ui_meta": {"hermes-bots-groups": proj},
                                           "ui_meta_expected_revisions": {"hermes-bots-groups": rev}})
        check(r["applied"].get("ui_meta") is False and "ui_meta_conflicts" not in r["applied"],
              "sync-pending: a projection write is refused (no conflicts)", str(r["applied"]))
        h.admin("rooms sync-pending room-launch off")
        r = ws.call("profiles.configure", {"name": "default", "ui_meta": {"hermes-bots-groups": proj},
                                           "ui_meta_expected_revisions": {"hermes-bots-groups": rev}})
        check(r["applied"].get("ui_meta") is True, "sync-pending off: projection writes land again", str(r["applied"]))
    res = h.admin("agents team clear")
    rows = _list_rows(ws)
    check(sorted(n for n in rows if not n.startswith(TEST_PREFIX)) == ["bumble", "default"]
          and rows["default"]["ui_meta"]["hermes-bots"]["title"] == "Desk"
          and "hermes-bots-groups" not in rows["default"]["ui_meta"], "agents team clear undoes the fixture", str(res))
    if "rooms" in loaded:
        ids = {r["room_id"] for r in ws.call("groups.list", {"include_disbanded": True})["rooms"]}
        check(not ids & {"room-launch", "room-trip"}, "team clear removes the team rooms")


def h_now() -> float:
    return time.time() + 1
