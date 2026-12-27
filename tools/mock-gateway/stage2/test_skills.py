"""Test for ``skills.py`` (Stage 2 Skills page mock): ``run(h)`` talks only over the wire.

Run: ``selftest.py --tag m-skills --only control,rest,profiles,stage2 --stage2 skills``.
Covers the seven points of mock-architecture §2.5: both profiles with different fixtures; a ticket for one
profile naming the other → 403; mutations with their ``skills.changed`` event and a re-read (toggle, lock,
create, edit, hub install/uninstall/update); faults on module routes and verbs; every admin verb of BUILD-PLAN
§6 (hub down, scan, install outcomes, updates, usage-damaged, many) plus the extra ones; empty mode; RPC
rules (legacy unknown key → 4000 without data, authority refusals). The group has no profile-less legacy verb,
so "a profile-less legacy verb given profile → 4000" does not apply (noted, not skipped silently). Also checks
the core hand-over of ``Profile.skills`` (commands.catalog, profiles.describe) and the exports M-memgraph uses
(through the ``skills archive`` / ``skills set-content`` admin verbs).
"""
from __future__ import annotations

import hashlib
import re
import time

SK = "/api/skills"
HUB = "/api/skills/hub"
PUBLIC = {"name", "description", "category", "locked", "enabled", "usage", "provenance"}


def _action_name(verb, key, profile):
    """The real naming rule (HA/hermes_cli/web_server_profiles.py:383-392)."""
    slug = re.sub(r"[^a-z0-9]+", "-", key.lower()).strip("-")[:48] or "skill"
    digest = hashlib.sha1(f"{(profile or 'current').strip().lower()}:{key}".encode()).hexdigest()[:8]
    return f"skills-{verb}-{slug}-{digest}"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _rows(h, profile):
    st, body = h.rest("GET", f"{SK}?profile={profile}", profile=profile)
    return st, (body if isinstance(body, list) else [])


def _by_name(rows):
    return {r["name"]: r for r in rows}


def _poll(h, name, profile="default", timeout=10.0):
    """Poll an action until it ends; returns (status, body) of the last poll (a 404 also ends it)."""
    deadline = time.monotonic() + timeout
    st, body = 0, {}
    while time.monotonic() < deadline:
        st, body = h.rest("GET", f"/api/actions/{name}/status?profile={profile}", profile=profile)
        if st != 200 or not body.get("running"):
            return st, body
        time.sleep(0.08)
    return st, body


def run(h):
    h.admin("reset skills")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty skills off")
        h.admin("event-latency instant")
        h.admin("jobs manual off")
        h.admin("reset skills")


def _run(h):
    # 1. both profiles, different fixtures ------------------------------------------------------
    st_d, d = _rows(h, "default")
    st_b, b = _rows(h, "bumble")
    dn, bn = _by_name(d), _by_name(b)
    h.check(st_d == 200 and st_b == 200 and len(d) >= 10 and 5 <= len(b) < len(d), "default and bumble lists",
            f"{st_d} {len(d)} / {st_b} {len(b)}")
    h.check(all(set(r) == PUBLIC for r in d + b), "rows carry exactly the 7 public keys", str(d[:1]))
    h.check(set(dn) != set(bn) and "bin-day" in bn and "bin-day" not in dn and "csv-tools" in dn
            and "csv-tools" not in bn, "the two profiles hold different skills", f"{sorted(dn)} / {sorted(bn)}")
    h.check({"bundled", "hub", "agent", "external"} <= {r["provenance"] for r in d}, "every provenance seeded (default)",
            str({r["provenance"] for r in d}))
    h.check(any(r["category"] is None for r in d) and any(r["category"] for r in d), "category null and nested")
    h.check(any(r["locked"] for r in d) and any(not r["locked"] for r in d), "locked and unlocked rows")
    h.check(any(r["usage"] == 0 for r in d) and any(r["usage"] > 0 for r in d), "usage 0 and > 0")
    h.check(any(not r["enabled"] for r in d) and any(not r["enabled"] for r in b), "a disabled row in each profile")
    h.check(dn.get("hermes-agent", {}).get("enabled") is True and bn.get("hermes-agent", {}).get("enabled") is True,
            "hermes-agent present and on")
    h.check({"web-research", "code-review", "meeting-notes", "travel-planner"} <= set(dn)
            and {"meeting-notes", "travel-planner"} <= set(bn), "core skill names kept")
    h.check("apt-helper" not in dn, "platform-hidden skill left out of the list")

    st, body = h.rest("GET", f"{SK}/content?name=web-research&profile=default")
    home_d = h.home_of("default")
    h.check(st == 200 and body.get("name") == "web-research" and body.get("content", "").startswith("---\nname: web-research")
            and body.get("path", "").startswith(home_d) and body["path"].endswith("/research/web-research/SKILL.md"),
            "content: SKILL.md with frontmatter and an absolute path", f"{st} {str(body)[:160]}")
    st, body = h.rest("GET", f"{SK}/content?name=changelog")
    st2, body2 = h.rest("GET", f"{SK}/content?name=software/changelog")
    h.check(st == 200 and st2 == 200 and "name: release-notes" in body.get("content", ""),
            "content by folder name and by category/folder", f"{st} {st2}")
    st, body = h.rest("GET", f"{SK}/content?name=apt-helper")
    h.check(st == 200 and "platforms: [linux]" in body.get("content", ""), "content of a platform-hidden skill", str(st))
    st, body = h.rest("GET", f"{SK}/content?name=nope")
    h.check(st == 404 and body == {"detail": "Skill 'nope' not found."}, "content: unknown -> 404", f"{st} {body}")
    st, body = h.rest("GET", f"{SK}/content?name=half-copied")
    h.check(st == 404 and body == {"detail": "Skill 'half-copied' has no SKILL.md."}, "content: no SKILL.md -> 404",
            f"{st} {body}")
    st, body = h.rest("GET", f"{SK}/content")
    h.check(st == 422 and body["detail"][0]["loc"] == ["query", "name"], "content: missing name -> 422", f"{st} {body}")
    st, body = h.rest("GET", f"{SK}/content?name=bin-day&profile=bumble", profile="bumble")
    h.check(st == 200 and body["path"].startswith(h.home_of("bumble")), "bumble content under bumble's home",
            f"{st} {str(body)[:120]}")

    st, off_d = h.rest("GET", f"{HUB}/official?profile=default")
    st2, off_b = h.rest("GET", f"{HUB}/official?profile=bumble", profile="bumble")
    rows_o = off_d.get("skills", []) if isinstance(off_d, dict) else []
    inst_d = {r["identifier"] for r in rows_o if r["installed"]}
    inst_b = {r["identifier"] for r in off_b.get("skills", []) if r["installed"]} if isinstance(off_b, dict) else set()
    h.check(st == 200 and st2 == 200 and len(rows_o) >= 10 and len({r["category"] for r in rows_o}) >= 3,
            "official catalog: >= 10 entries in >= 3 categories", f"{st} {len(rows_o)}")
    h.check(all(set(r) == {"name", "description", "source", "identifier", "trust_level", "repo", "tags", "category",
                           "installed"} for r in rows_o) and all(r["identifier"].startswith("official/") for r in rows_o),
            "official row shape", str(rows_o[:1]))
    h.check(any(r["trust_level"] == "trusted" and r["repo"] != "NousResearch/hermes-agent" for r in rows_o)
            and any(r["trust_level"] == "builtin" for r in rows_o), "builtin entries and trusted upstream stubs")
    h.check("official/software/code-review" in inst_d and "official/software/code-review" not in inst_b
            and "official/cooking/recipe-scaler" in inst_b and inst_d != inst_b,
            "installed flags per profile", f"{inst_d} / {inst_b}")

    # 2. a ticket for one profile naming the other -> 403 ----------------------------------------
    st, body = h.rest("GET", f"{SK}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, _ = h.rest("PUT", f"{SK}/toggle", profile="default", body={"name": "bin-day", "enabled": False,
                                                                   "profile": "bumble"})
    h.check(st == 403, "body profile naming another home -> 403", str(st))
    st, _ = h.rest("POST", f"{HUB}/install?profile=default", profile="bumble", body={"identifier": "x"})
    h.check(st == 403, "hub install with a foreign ?profile= -> 403", str(st))

    # 3. mutations: change, event, re-read ---------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    st, body = h.rest("PUT", f"{SK}/toggle?profile=bumble", profile="bumble",
                      body={"name": "birthday-cards", "enabled": False})
    h.check(st == 200 and body == {"ok": True, "name": "birthday-cards", "enabled": False}, "toggle answers",
            f"{st} {body}")
    ev = ws.wait(h.is_event("skills.changed"), 5)["params"]
    h.check(ev == {"type": "skills.changed", "session_id": "", "payload": {}}, "skills.changed {} with session_id ''",
            str(ev))
    _, b2 = _rows(h, "bumble")
    h.check(_by_name(b2)["birthday-cards"]["enabled"] is False, "re-read shows it off in bumble", str(_by_name(b2).get("birthday-cards")))
    st, body = h.rest("PUT", f"{SK}/toggle?profile=default", body={"name": "hermes-agent", "enabled": False})
    _, d2 = _rows(h, "default")
    h.check(st == 200 and body.get("ok") is True and _by_name(d2)["hermes-agent"]["enabled"] is True,
            "hermes-agent toggle-off answers ok but stays on", f"{st} {body}")
    st, body = h.rest("PUT", f"{SK}/toggle", body={"name": "web-research"})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "enabled"], "toggle without enabled -> 422", f"{st} {body}")
    st, body = h.rest("PUT", f"{SK}/toggle", body={"enabled": True})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "name"], "toggle without name -> 422", f"{st} {body}")

    _drain(ws)
    st, body = h.rest("PUT", f"{SK}/lock?profile=default", body={"name": "csv-tools", "locked": False})
    h.check(st == 200 and body == {"ok": True, "name": "csv-tools", "locked": False}, "unlock answers", f"{st} {body}")
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after lock")
    _, d3 = _rows(h, "default")
    h.check(_by_name(d3)["csv-tools"]["locked"] is False, "re-read shows it unlocked")
    st, body = h.rest("PUT", f"{SK}/lock", body={"name": "changelog", "locked": False})
    _, d3 = _rows(h, "default")
    h.check(st == 200 and _by_name(d3)["release-notes"]["locked"] is False, "lock by folder name (load name differs)",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{SK}/lock", body={"name": "nope", "locked": True})
    h.check(st == 404 and body == {"detail": "Skill 'nope' not found."}, "lock unknown -> 404", f"{st} {body}")

    md = "---\nname: porch-light\ndescription: Turn the porch light on at dusk.\n---\n\n# Porch light\n\nCheck sunset.\n"
    _drain(ws)
    st, body = h.rest("POST", f"{SK}?profile=bumble", profile="bumble",
                      body={"name": "porch-light", "content": md, "category": "household"})
    h.check(st == 200 and body.get("success") is True and body.get("path") == "household/porch-light"
            and body.get("category") == "household" and body.get("skill_md", "").endswith("/household/porch-light/SKILL.md"),
            "POST /api/skills creates a skill", f"{st} {body}")
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after create")
    _, b3 = _rows(h, "bumble")
    row = _by_name(b3).get("porch-light", {})
    h.check(row.get("provenance") == "agent" and row.get("usage") == 0 and row.get("enabled") is True
            and row.get("description") == "Turn the porch light on at dusk.", "created skill listed", str(row))
    st, body = h.rest("POST", f"{SK}?profile=bumble", profile="bumble", body={"name": "porch-light", "content": md})
    h.check(st == 400 and "already exists" in body.get("detail", ""), "create duplicate -> 400", f"{st} {body}")
    st, body = h.rest("POST", SK, body={"name": "Bad Name", "content": md})
    h.check(st == 400 and body.get("detail", "").startswith("Invalid skill name 'Bad Name'"), "create bad name -> 400",
            f"{st} {body}")
    st, body = h.rest("POST", SK, body={"name": "no-fm", "content": "# just a body\n"})
    h.check(st == 400 and "must start with YAML frontmatter" in body.get("detail", ""), "create without frontmatter -> 400",
            f"{st} {body}")
    st, body = h.rest("POST", SK, body={"name": "long-desc", "content": "---\nname: long-desc\ndescription: "
                                        + "x" * 80 + "\n---\n\nbody\n"})
    h.check(st == 400 and body.get("detail", "").startswith("Description is 80 chars"), "create over the 60-char index -> 400",
            f"{st} {body}")
    st, body = h.rest("POST", SK, body={"name": "x"})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "content"], "create without content -> 422", f"{st} {body}")

    md2 = md.replace("Turn the porch light on at dusk.", "Porch light on at dusk, off at midnight.")
    _drain(ws)
    st, body = h.rest("PUT", f"{SK}/content?profile=bumble", profile="bumble", body={"name": "porch-light", "content": md2})
    h.check(st == 200 and body.get("success") is True and body.get("message") == "Skill 'porch-light' updated (full rewrite).",
            "PUT /api/skills/content edits", f"{st} {body}")
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after edit")
    st, body = h.rest("GET", f"{SK}/content?name=porch-light&profile=bumble", profile="bumble")
    _, b4 = _rows(h, "bumble")
    h.check(body.get("content") == md2 and _by_name(b4)["porch-light"]["description"].startswith("Porch light on"),
            "re-read shows the new content and description", str(body)[:120])
    st, body = h.rest("PUT", f"{SK}/content?profile=default", body={"name": "bin-day", "content": md})
    h.check(st == 404 and "not found in active profile 'default'" in body.get("detail", "")
            and "exists in profile 'bumble'" in body.get("detail", ""), "edit unknown -> 404 naming the other profile",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{SK}/content", body={"name": "web-research", "content": "---\nname: x\n---\n\nbody\n"})
    h.check(st == 400 and "must include 'description'" in body.get("detail", ""), "edit with bad frontmatter -> 400",
            f"{st} {body}")

    # hub install (allowed), uninstall, blocked, exists, fetch failure, update -------------------------
    ident = "official/cooking/meal-prep"
    _drain(ws)
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble", body={"identifier": ident})
    want = _action_name("install", ident, "bumble")
    h.check(st == 200 and run_.get("ok") is True and run_.get("name") == want and isinstance(run_.get("pid"), int),
            "install spawns skills-install-<slug>-<sha1[:8]>", f"{st} {run_} want {want}")
    st, mid = h.rest("GET", f"/api/actions/{want}/status?profile=bumble", profile="bumble")
    h.check(st == 200 and mid.get("running") is True and mid.get("exit_code") is None, "install status while running",
            f"{st} {mid}")
    st, fin = _poll(h, want, "bumble")
    h.check(st == 200 and fin.get("exit_code") == 0 and any(ln.startswith("Installed: cooking/meal-prep") for ln in fin["lines"])
            and any("Verdict: CAUTION" in ln for ln in fin["lines"]), "install finished exit 0 (builtin + caution allowed)",
            str(fin))
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after install")
    _, b5 = _rows(h, "bumble")
    _, d5 = _rows(h, "default")
    h.check(_by_name(b5).get("meal-prep", {}).get("provenance") == "hub" and "meal-prep" not in _by_name(d5),
            "installed skill in bumble only", str(_by_name(b5).get("meal-prep")))
    _, ob = h.rest("GET", f"{HUB}/official?profile=bumble", profile="bumble")
    _, od = h.rest("GET", f"{HUB}/official?profile=default")
    h.check({r["identifier"]: r["installed"] for r in ob["skills"]}.get(ident) is True
            and {r["identifier"]: r["installed"] for r in od["skills"]}.get(ident) is False, "/official.installed follows")
    _, src = h.rest("GET", f"{HUB}/sources?profile=bumble", profile="bumble")
    h.check(src.get("installed", {}).get(ident, {}).get("name") == "meal-prep", "sources.installed lists it", str(src.get("installed")))

    _drain(ws)
    st, un = h.rest("POST", f"{HUB}/uninstall?profile=bumble", profile="bumble", body={"name": "meal-prep"})
    want_u = _action_name("uninstall", "meal-prep", "bumble")
    st2, fin = _poll(h, want_u, "bumble")
    h.check(st == 200 and un.get("name") == want_u and fin.get("exit_code") == 0
            and fin["lines"][0].startswith("Uninstalled 'meal-prep'"), "uninstall action", f"{st} {un} {fin}")
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after uninstall")
    _, b6 = _rows(h, "bumble")
    h.check("meal-prep" not in _by_name(b6), "uninstalled skill gone")
    st, un = h.rest("POST", f"{HUB}/uninstall?profile=default", body={"name": "web-research"})
    _, fin = _poll(h, un.get("name", "-"))
    h.check(fin.get("exit_code") == 1 and "not a hub-installed skill" in fin["lines"][0], "uninstall a bundled skill -> exit 1",
            str(fin))

    ident_b = "official/media/podcast-notes"          # trusted stub + dangerous verdict: blocked by default
    st, run_ = h.rest("POST", f"{HUB}/install?profile=default", body={"identifier": ident_b})
    _, fin = _poll(h, run_["name"])
    joined = "\n".join(fin.get("lines", []))
    h.check(fin.get("exit_code") == 1 and "Not installed: the security scan found 3 high-risk pattern(s) in "
            f"'{ident_b}'" in joined and "Decision: BLOCKED — Blocked (trusted source + dangerous verdict, 3 findings)" in joined
            and "Hermes never installs unverified skills" in joined, "scan-blocked install -> exit 1 with the block lines",
            joined[-400:])
    st, run_ = h.rest("POST", f"{HUB}/install?profile=default", body={"identifier": "official/software/code-review"})
    _, fin = _poll(h, run_["name"])
    h.check(fin.get("exit_code") == 0 and any("is already installed" in ln for ln in fin["lines"]),
            "already installed -> exit 0 with a warning", str(fin))
    st, run_ = h.rest("POST", f"{HUB}/install?profile=default", body={"identifier": "nobody/never/heard-of"})
    _, fin = _poll(h, run_["name"])
    h.check(fin.get("exit_code") == 1 and "Could not download 'nobody/never/heard-of'" in "\n".join(fin["lines"]),
            "unknown identifier -> fetch failure exit 1", str(fin))
    st, body = h.rest("POST", f"{HUB}/install", body={"identifier": "  "})
    h.check(st == 400 and body == {"detail": "identifier is required"}, "blank identifier -> 400", f"{st} {body}")
    st, body = h.rest("POST", f"{HUB}/install", body={})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "identifier"], "missing identifier -> 422", f"{st} {body}")
    st, run_ = h.rest("POST", f"{HUB}/install", profile="bumble", body={"identifier": "official/household/chore-rota"})
    _poll(h, run_.get("name", "-"))
    _, d7 = _rows(h, "default")
    _, b7 = _rows(h, "bumble")
    h.check(run_.get("name") == _action_name("install", "official/household/chore-rota", None)
            and "chore-rota" in _by_name(d7) and "chore-rota" not in _by_name(b7),
            "no profile anywhere -> the child acts on the launch profile (default)", f"{run_}")
    st, body = h.rest("GET", "/api/actions/skills-install-never-spawned-00000000/status")
    h.check(st == 404 and body == {"detail": "Unknown action: skills-install-never-spawned-00000000"},
            "unknown action name -> 404", f"{st} {body}")

    st, up = h.rest("GET", f"{HUB}/updates?profile=default")
    h.check(st == 200 and up == {"updates": [{"name": "pantry-planner", "identifier": "pantry-planner",
                                              "source": "clawhub"}]}, "updates: one hub skill (default)", f"{st} {up}")
    st, upb = h.rest("GET", f"{HUB}/updates?profile=bumble", profile="bumble")
    h.check(st == 200 and [u["name"] for u in upb["updates"]] == ["plant-care"], "updates differ in bumble", str(upb))
    _drain(ws)
    st, run_ = h.rest("POST", f"{HUB}/update?profile=default", body={})
    _, fin = _poll(h, "skills-update")
    h.check(st == 200 and run_.get("name") == "skills-update" and fin.get("exit_code") == 0
            and "Updating: pantry-planner" in fin["lines"] and "Updated 1 skill(s)." in fin["lines"],
            "update all action", f"{st} {run_} {fin}")
    h.check(bool(ws.wait(h.is_event("skills.changed"), 5)), "skills.changed after update")
    st, up = h.rest("GET", f"{HUB}/updates?profile=default")
    h.check(up == {"updates": []}, "no updates left after update all", str(up))
    st, run_ = h.rest("POST", f"{HUB}/update?profile=default")
    _, fin = _poll(h, "skills-update")
    h.check(fin.get("lines", [""])[0] == "No updates available.", "update with nothing to do", str(fin))

    # hub reads: preview, scan, sources, search ---------------------------------------------------
    st, pv = h.rest("GET", f"{HUB}/preview?identifier=official/research/paper-digest")
    h.check(st == 200 and pv.get("trust_level") == "builtin" and pv.get("skill_md", "").startswith("---\nname: paper-digest")
            and pv.get("files") == sorted(pv.get("files", [])) and "SKILL.md" in pv.get("files", [])
            and set(pv) == {"name", "description", "source", "identifier", "trust_level", "repo", "tags", "skill_md", "files"},
            "preview of a vendored official skill", f"{st} {str(pv)[:200]}")
    st, pv = h.rest("GET", f"{HUB}/preview?identifier=official/research/dataset-explorer")
    h.check(st == 200 and pv.get("trust_level") == "trusted" and pv.get("repo") == "openfield-labs/data-skills",
            "preview of an upstream stub", f"{st} {str(pv)[:160]}")
    st, body = h.rest("GET", f"{HUB}/preview?identifier=")
    st2, body2 = h.rest("GET", f"{HUB}/preview?identifier=official/x/none")
    h.check(st == 400 and body == {"detail": "identifier is required"} and st2 == 404
            and body2 == {"detail": "Skill not found: official/x/none"}, "preview 400 / 404", f"{st} {body} {st2} {body2}")
    scan_keys = {"name", "identifier", "source", "trust_level", "verdict", "summary", "policy", "policy_reason",
                 "findings", "severity_counts", "tier1"}
    st, sc = h.rest("GET", f"{HUB}/scan?identifier=official/household/energy-meter")
    h.check(st == 200 and set(sc) == scan_keys and sc["verdict"] == "safe" and sc["policy"] == "allow"
            and sc["findings"] == [] and sc["tier1"] is None and sc["summary"].endswith("clean scan, no threats detected"),
            "scan: safe / allow", f"{st} {sc}")
    st, sc = h.rest("GET", f"{HUB}/scan?identifier=skills-sh/standup-bot")
    h.check(st == 200 and sc["verdict"] == "caution" and sc["policy"] == "block" and sc["trust_level"] == "community"
            and sc["severity_counts"] == {"critical": 0, "high": 0, "medium": 1, "low": 1}
            and sc["policy_reason"] == "Blocked (community source + caution verdict, 2 findings). Use --force to override.",
            "scan: community caution -> block", f"{st} {sc}")
    st, sc = h.rest("GET", f"{HUB}/scan?identifier=quick-cleaner")
    h.check(st == 200 and sc["verdict"] == "dangerous" and sc["policy"] == "block" and isinstance(sc["tier1"], dict)
            and sc["tier1"]["findings"] and set(sc["findings"][0]) == {"severity", "category", "file", "line", "description"},
            "scan: dangerous with a tier1 report", f"{st} {str(sc)[:200]}")
    st, body = h.rest("GET", f"{HUB}/scan?identifier=nobody/none")
    h.check(st == 404 and body == {"detail": "Skill not found: nobody/none"}, "scan unknown -> 404", f"{st} {body}")

    st, src = h.rest("GET", f"{HUB}/sources?profile=default")
    ids = [s["id"] for s in src.get("sources", [])]
    by = {s["id"]: s for s in src.get("sources", [])}
    h.check(st == 200 and ids == ["official", "hermes-index", "skills-sh", "well-known", "url", "github", "clawhub",
                                  "lobehub", "browse-sh"] and by["official"]["label"] == "Official catalog",
            "sources: the nine sources with labels", f"{st} {ids}")
    h.check(src.get("index_available") is True and by["hermes-index"]["available"] is True
            and by["github"]["rate_limited"] is False and by["github"]["searchable"] is False
            and by["browse-sh"]["searchable"] is True and 0 < len(src.get("featured", [])) <= 12,
            "sources: index flags, searchable, featured", str(src)[:300])
    h.check("pantry-planner" in src.get("installed", {}) and "clawhub/pantry-planner" in src.get("installed", {}),
            "installed map answers to the ClawHub card id too", str(src.get("installed")))
    st, se = h.rest("GET", f"{HUB}/search?q=")
    h.check(st == 200 and se == {"results": [], "source_counts": {}, "timed_out": [], "installed": {}},
            "search: empty q short-circuit", f"{st} {se}")
    st, se = h.rest("GET", f"{HUB}/search?q=kitchen&source=all&limit=20&profile=default")
    names = {r["name"] for r in se.get("results", [])}
    h.check(st == 200 and {"recipe-scaler", "meal-prep", "pantry-planner", "recipe-card"} <= names
            and se.get("source_counts", {}).get("official", 0) >= 2 and "hermes-index" in se.get("source_counts", {})
            and se.get("timed_out") == [] and "pantry-planner" in se.get("installed", {}),
            "search: results, per-source counts, installed", f"{st} {str(se)[:300]}")
    st, se = h.rest("GET", f"{HUB}/search?q=kitchen&limit=1")
    h.check(st == 200 and len(se.get("results", [])) == 1, "search: limit", str(st))
    st, se = h.rest("GET", f"{HUB}/search?q=kitchen&source=clawhub")
    h.check(st == 200 and {r["source"] for r in se["results"]} <= {"clawhub"} and list(se["source_counts"]) == ["clawhub"],
            "search: source filter", str(se)[:200])
    st, se = h.rest("GET", f"{HUB}/search?q=a&limit=x")
    h.check(st == 422, "search: bad limit -> 422", str(st))

    # core hand-over of Profile.skills ----------------------------------------------------------------
    cat = ws.call("commands.catalog", {})
    h.check("csv-tools" in cat.get("skills", {}) and "travel-planner" not in cat.get("skills", {}),
            "commands.catalog reads this module's rows (enabled only)", str(cat.get("skills"))[:200])
    desc = ws.call("profiles.describe", {"name": "bumble"})
    h.check(any(s["name"] == "bin-day" for s in desc.get("skills", [])), "profiles.describe reads bumble's rows",
            str(desc.get("skills"))[:200])

    # 4. faults ----------------------------------------------------------------------------------
    h.admin(f"fail rest PUT {SK}/toggle 500 times=1 detail=boom")
    st, body = h.rest("PUT", f"{SK}/toggle", body={"name": "web-research", "enabled": False})
    st2, _ = h.rest("PUT", f"{SK}/toggle", body={"name": "web-research", "enabled": True})
    h.check(st == 500 and body == {"detail": "boom"} and st2 == 200, "fail rest on the toggle route (rollback scenario)",
            f"{st} {body} {st2}")
    h.admin(f"delay rest GET {HUB}/official 0.4")
    t0 = time.monotonic()
    st, _ = h.rest("GET", f"{HUB}/official")
    h.check(st == 200 and time.monotonic() - t0 >= 0.35, "delay rest on the official catalog",
            f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")
    h.admin("fail rpc skills.manage 5024 message=boom")
    e = h.err(ws.request("skills.manage", {"action": "list"}))
    h.check(e.get("code") == 5024 and e.get("message") == "boom" and "data" not in e, "fail rpc on skills.manage", str(e))
    h.admin("clear")

    # 5. admin scenarios -------------------------------------------------------------------------
    h.admin("skills hub down")
    st_s, body_s = h.rest("GET", f"{HUB}/sources")
    st_q, _ = h.rest("GET", f"{HUB}/search?q=kitchen")
    st_u, body_u = h.rest("GET", f"{HUB}/updates")
    st_p, _ = h.rest("GET", f"{HUB}/preview?identifier=quick-cleaner")
    st_v, _ = h.rest("GET", f"{HUB}/preview?identifier=official/research/paper-digest")
    st_o, _ = h.rest("GET", f"{HUB}/official")
    st_e, se = h.rest("GET", f"{HUB}/search?q=")
    h.check(st_s == 502 and body_s["detail"].startswith("Hub sources failed:") and st_q == 502 and st_u == 502
            and body_u["detail"].startswith("Update check failed:") and st_p == 502,
            "hub down: sources, search, updates, outbound preview -> 502", f"{st_s} {st_q} {st_u} {st_p}")
    h.check(st_v == 200 and st_o == 200 and st_e == 200, "hub down: official list and vendored preview stay local",
            f"{st_v} {st_o} {st_e}")
    e = h.err(ws.request("skills.manage", {"action": "search", "query": "kitchen"}))
    h.check(e.get("code") == 5024 and "data" not in e, "hub down: skills.manage search -> 5024", str(e))
    st, run_ = h.rest("POST", f"{HUB}/install?profile=default", body={"identifier": "lobehub/trip-budget"})
    _, fin = _poll(h, run_["name"])
    st, run2 = h.rest("POST", f"{HUB}/install?profile=default", body={"identifier": "official/writing/blog-outline"})
    _, fin2 = _poll(h, run2["name"])
    h.check(fin.get("exit_code") == 1 and "Could not download" in "\n".join(fin["lines"]) and fin2.get("exit_code") == 0,
            "hub down: a registry install fails to download, a vendored official one still installs",
            f"{fin} {fin2.get('exit_code')}")
    h.admin("skills hub up")
    st, _ = h.rest("GET", f"{HUB}/sources")
    h.check(st == 200, "hub up again", str(st))

    h.admin("skills hub no-index")
    _, src = h.rest("GET", f"{HUB}/sources")
    _, se = h.rest("GET", f"{HUB}/search?q=kitchen")
    h.check(src["index_available"] is False and src["featured"] == [] and all(s["searchable"] for s in src["sources"])
            and "hermes-index" not in se["source_counts"] and "clawhub" in se["source_counts"],
            "hub no-index: registries searched directly", f"{str(src)[:160]} {se['source_counts']}")
    h.admin("skills hub timeouts on")
    _, se = h.rest("GET", f"{HUB}/search?q=kitchen")
    h.check(se["timed_out"] == ["lobehub", "browse-sh"] and "lobehub" not in se["source_counts"],
            "hub timeouts: timed-out sources reported", str(se)[:200])
    h.admin("skills hub index")
    _, se = h.rest("GET", f"{HUB}/search?q=kitchen")
    h.check(se["timed_out"] == ["browse-sh"], "hub timeouts with the index", str(se["timed_out"]))
    h.admin("skills hub timeouts off")

    h.admin("skills scan plant-care dangerous")
    _, sc = h.rest("GET", f"{HUB}/scan?identifier=plant-care")
    h.check(sc["verdict"] == "dangerous" and sc["policy"] == "block", "admin scan sets the verdict", str(sc)[:120])
    h.admin("skills scan official/household/chore-rota caution")
    _, sc = h.rest("GET", f"{HUB}/scan?identifier=official/household/chore-rota")
    h.check(sc["verdict"] == "caution" and sc["policy"] == "allow", "builtin + caution stays allowed", str(sc)[:120])
    h.admin("skills scan official/household/energy-meter safe")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/household/energy-meter"})
    _, fin = _poll(h, run_["name"], "bumble")
    h.check(fin.get("exit_code") == 0, "scan safe -> install allowed", str(fin)[:200])
    h.admin("skills scan official/household/energy-meter clear")

    h.admin("skills install official/writing/letter-drafter blocked")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/writing/letter-drafter"})
    _, fin = _poll(h, run_["name"], "bumble")
    h.check(fin.get("exit_code") == 1 and any(ln.startswith("Not installed: the security scan found") for ln in fin["lines"]),
            "admin install blocked", str(fin)[-300:])
    h.admin("skills install official/writing/letter-drafter blocked-legacy")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/writing/letter-drafter"})
    _, fin = _poll(h, run_["name"], "bumble")
    h.check(fin.get("exit_code") == 1 and fin["lines"][-1].startswith("Installation blocked: Blocked (community source + "
                                                                       "dangerous verdict, 3 findings)"),
            "admin install blocked-legacy (old line format)", str(fin["lines"][-1:]))
    h.admin("skills install official/writing/letter-drafter fail")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/writing/letter-drafter"})
    _, fin = _poll(h, run_["name"], "bumble")
    h.check(fin.get("exit_code") == 1 and "Could not download" in "\n".join(fin["lines"]), "admin install fail", str(fin))
    h.admin("skills install official/media/podcast-notes ok")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/media/podcast-notes"})
    _, fin = _poll(h, run_["name"], "bumble")
    _, b8 = _rows(h, "bumble")
    h.check(fin.get("exit_code") == 0 and "podcast-notes" in _by_name(b8)
            and any(ln.startswith("Third-party content: 'podcast-notes'") for ln in fin["lines"]),
            "admin install ok (forced past the policy; third-party notice last)", str(fin)[-300:])
    h.admin("skills install official/writing/blog-outline slow")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/writing/blog-outline"})
    time.sleep(0.6)
    st, mid = h.rest("GET", f"/api/actions/{run_['name']}/status?profile=bumble", profile="bumble")
    h.check(mid.get("running") is True and 0 < len(mid.get("lines", [])) < 8, "admin install slow: still running, log growing",
            str(mid))
    _, fin = _poll(h, run_["name"], "bumble", timeout=15)
    h.check(fin.get("exit_code") == 0 and any("Downloading blog-outline" in ln for ln in fin["lines"]),
            "admin install slow finishes", str(fin)[-200:])
    h.admin("skills install official/productivity/focus-timer exists")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/productivity/focus-timer"})
    _, fin = _poll(h, run_["name"], "bumble")
    h.check(fin.get("exit_code") == 0 and any("already installed" in ln for ln in fin["lines"]), "admin install exists",
            str(fin))
    h.admin("skills install official/productivity/focus-timer lost")
    st, run_ = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/productivity/focus-timer"})
    st_l, body_l = _poll(h, run_["name"], "bumble")
    _, b9 = _rows(h, "bumble")
    h.check(st_l == 404 and body_l == {"detail": f"Unknown action: {run_['name']}"} and "focus-timer" not in _by_name(b9),
            "admin install lost: the name 404s after a simulated restart", f"{st_l} {body_l}")
    h.admin("skills install official/productivity/focus-timer spawn-fail")
    st, body = h.rest("POST", f"{HUB}/install?profile=bumble", profile="bumble",
                      body={"identifier": "official/productivity/focus-timer"})
    h.check(st == 500 and body.get("detail", "").startswith("Failed to install skill:"), "admin install spawn-fail -> 500",
            f"{st} {body}")
    h.admin("skills install official/productivity/focus-timer auto")

    res = h.admin("skills updates 2 profile=default")
    _, up = h.rest("GET", f"{HUB}/updates?profile=default")
    h.check(len(res["updates"]["default"]) == 2 and len(up["updates"]) == 2, "admin updates n", f"{res} {up}")
    h.admin("skills updates 0")
    _, up = h.rest("GET", f"{HUB}/updates?profile=bumble", profile="bumble")
    h.check(up == {"updates": []}, "admin updates 0 (every profile)", str(up))
    h.admin("skills scan pantry-planner dangerous")
    h.admin("skills updates 1 profile=default")
    h.rest("POST", f"{HUB}/update?profile=default", body={})
    _, fin = _poll(h, "skills-update")
    h.check(fin.get("exit_code") == 1 and any(ln.startswith("Not updated: ") for ln in fin["lines"]),
            "update refused by the scan -> exit 1", str(fin)[-300:])
    h.admin("skills scan pantry-planner clear")

    h.admin("skills usage-damaged on profile=default")
    _, d9 = _rows(h, "default")
    _, b10 = _rows(h, "bumble")
    st, body = h.rest("PUT", f"{SK}/lock", body={"name": "web-research", "locked": True})
    h.check(all(r["usage"] == 0 and not r["locked"] for r in d9) and any(r["usage"] > 0 for r in b10),
            "usage-damaged: usage 0 and unlocked (that profile only)", str(d9[:2]))
    h.check(st == 500 and body == {"detail": "Could not lock 'web-research': skills/.usage.json is damaged or not writable."},
            "usage-damaged: lock -> 500", f"{st} {body}")
    h.admin("skills usage-damaged off")
    _, d10 = _rows(h, "default")
    h.check(any(r["usage"] > 0 for r in d10), "usage-damaged off restores usage")

    n0 = len(_rows(h, "default")[1])
    res = h.admin("skills many 40")
    _, d11 = _rows(h, "default")
    h.check(res.get("total") == n0 + 40 and len(d11) == n0 + 40 and len({r["name"] for r in d11}) == len(d11),
            "admin many (installed rows)", f"{res} {len(d11)}")
    no = len(h.rest("GET", f"{HUB}/official")[1]["skills"])
    res = h.admin("skills many 25 official")
    _, off = h.rest("GET", f"{HUB}/official")
    h.check(len(off["skills"]) == no + 25 == res.get("official"), "admin many official", f"{res} {len(off['skills'])}")
    _drain(ws)
    res = h.admin("skills add hedge-trim profile=bumble category=garden")
    _, b11 = _rows(h, "bumble")
    h.check(res.get("added") == "hedge-trim" and _by_name(b11).get("hedge-trim", {}).get("category") == "garden"
            and bool(ws.wait(h.is_event("skills.changed"), 5)), "admin add (+ skills.changed)", str(res))
    bad = h.admin_raw("skills frobnicate")
    h.check(not bad.get("ok") and "skills hub down|up" in bad.get("error", ""), "unknown verb -> ok:false", str(bad)[:160])

    # exports for M-memgraph (archive / set_content) through the admin wrappers -------------------
    r = h.admin("skills archive garden-journal")
    h.check(r == {"ok": False, "message": "'garden-journal' is pinned — unpin it first (hermes curator unpin garden-journal)"},
            "archive: pinned refuses", str(r))
    r = h.admin("skills archive code-review")
    h.check(r.get("ok") is False and "hub-installed; never archive" in r.get("message", ""), "archive: hub refuses", str(r))
    r = h.admin("skills archive web-research")
    h.check(r.get("ok") is False and "bundled built-in" in r.get("message", ""), "archive: bundled refuses", str(r))
    r = h.admin("skills archive invoice-helper")
    h.check(r.get("ok") is False and "external skills are read-only" in r.get("message", ""), "archive: external refuses",
            str(r))
    r = h.admin("skills archive nope")
    h.check(r == {"ok": False, "message": "skill 'nope' not found"}, "archive: unknown", str(r))
    _drain(ws)
    r = h.admin("skills archive weekly-shop profile=bumble")
    _, b12 = _rows(h, "bumble")
    h.check(r == {"ok": True, "message": "archived 'weekly-shop' — restore with: hermes curator restore weekly-shop"}
            and "weekly-shop" not in _by_name(b12) and bool(ws.wait(h.is_event("skills.changed"), 5)),
            "archive: agent skill archived (+ skills.changed)", str(r))
    new_md = "---\nname: meeting-notes\ndescription: Notes and actions from a meeting.\n---\n\n# Notes\n\nShort.\n"
    r = h.admin_raw('skills set-content meeting-notes profile=bumble {"content": "' + new_md.replace("\n", "\\n") + '"}')
    _, b13 = _rows(h, "bumble")
    _, cont = h.rest("GET", f"{SK}/content?name=meeting-notes&profile=bumble", profile="bumble")
    h.check(r.get("result") == {"ok": True, "message": "updated 'meeting-notes'"}
            and _by_name(b13)["meeting-notes"]["description"] == "Notes and actions from a meeting."
            and cont.get("content") == new_md, "set_content export edits SKILL.md", str(r))
    r = h.admin('skills set-content meeting-notes {"content": "no frontmatter"}')
    h.check(r.get("ok") is False and "frontmatter" in r.get("message", ""), "set_content refuses bad content", str(r))

    # 6. empty mode ------------------------------------------------------------------------------
    h.admin("empty skills on")
    st_d, d = _rows(h, "default")
    st_b, b = _rows(h, "bumble")
    _, off = h.rest("GET", f"{HUB}/official")
    _, up = h.rest("GET", f"{HUB}/updates")
    st_s, src = h.rest("GET", f"{HUB}/sources")
    state = h.admin("state skills")
    cat = ws.call("commands.catalog", {})
    h.check(st_d == 200 and st_b == 200 and d == [] and b == [] and state.get("empty") is True,
            "empty mode: no skills in either profile (GET still 200)", f"{st_d} {d} {b}")
    h.check(len(off["skills"]) >= 10 and not any(r["installed"] for r in off["skills"]) and up == {"updates": []}
            and st_s == 200 and src["installed"] == {} and cat.get("skills") == {},
            "empty mode: official catalog and sources stay, nothing installed", f"{len(off['skills'])} {up}")
    h.admin("empty skills off")
    _, d = _rows(h, "default")
    h.check(len(d) >= 10, "empty off reseeds", str(len(d)))

    # 7. RPC rules -------------------------------------------------------------------------------
    r = ws.call("skills.manage", {"action": "list"})
    h.check("csv-tools" in r.get("skills", {}).get("data", []) and "bin-day" not in str(r), "skills.manage list (host)",
            str(r)[:200])
    r = ws.call("skills.manage", {"action": "list", "profile": "bumble"})
    h.check("bin-day" in r.get("skills", {}).get("household", []), "skills.manage list routed to bumble", str(r)[:200])
    e = h.err(ws.request("skills.manage", {"action": "list", "bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for skills.manage: bogus: Extra inputs are not permitted"),
            "legacy unknown key -> 4000 without data", str(e))
    e = h.err(ws.request("skills.manage", {"action": "frob"}))
    h.check(e.get("code") == 4017 and e.get("message") == "unknown skills action: frob" and "data" not in e,
            "unknown action -> 4017", str(e))
    r = ws.call("skills.manage", {"action": "search", "query": "kitchen"})
    h.check(r.get("results") and set(r["results"][0]) == {"name", "description"}, "skills.manage search", str(r)[:200])
    r = ws.call("skills.manage", {"action": "browse", "page": 2, "page_size": 5})
    h.check(r.get("page") == 2 and len(r.get("items", [])) == 5 and r.get("total", 0) >= 20
            and set(r["items"][0]) == {"name", "description", "source", "trust", "identifier"}, "skills.manage browse",
            str(r)[:200])
    r = ws.call("skills.manage", {"action": "inspect", "query": "official/research/paper-digest"})
    r2 = ws.call("skills.manage", {"action": "inspect", "query": "no/such"})
    h.check(r.get("info", {}).get("identifier") == "official/research/paper-digest" and "skill_md_preview" in r["info"]
            and r2 == {"info": {}}, "skills.manage inspect", f"{str(r)[:160]} {r2}")
    r = ws.call("skills.manage", {"action": "install", "query": "lobehub/trip-budget", "profile": "bumble"})
    _, b14 = _rows(h, "bumble")
    h.check(r == {"installed": True, "name": "lobehub/trip-budget"} and "trip-budget" in _by_name(b14),
            "skills.manage install (in-process)", str(r))
    e = h.err(ws.request("skills.manage", {"action": "install", "query": "skills-sh/standup-bot"}))
    h.check(e.get("code") == 5031 and e.get("data", {}).get("installed") is False
            and e["data"].get("name") == "skills-sh/standup-bot" and "Not installed:" in (e["data"].get("log") or ""),
            "skills.manage install refused -> 5031 with data.log", str(e)[:300])
    e = h.err(ws.request("skills.manage", {"action": "list", "profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch", str(e))

    e = h.err(ws.request("skills.reload", {}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "invalid_params", "skills.reload without session_id",
            str(e))
    e = h.err(ws.request("skills.reload", {"session_id": "nope", "profile": "bumble"}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "not_found", "skills.reload unknown session",
            str(e))
    st, ses = h.rest("GET", "/api/sessions?profile=bumble&limit=1", profile="bumble")
    sid = (ses.get("sessions") or [{}])[0].get("id") if isinstance(ses, dict) else None
    e = h.err(ws.request("skills.reload", {"session_id": sid or "x", "profile": "bumble", "extra": 1}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "invalid_params", "skills.reload extra key",
            str(e))
    if sid:
        r = ws.call("skills.reload", {"session_id": sid, "profile": "bumble"})
        added = [a["name"] for a in r.get("result", {}).get("added", [])]
        h.check(r.get("output", "").startswith("Reloading skills...") and "trip-budget" in added
                and r["result"]["total"] == len(r["result"]["unchanged"]) + len(added),
                "skills.reload reports what changed since the baseline", str(r)[:300])
        r = ws.call("skills.reload", {"session_id": sid, "profile": "bumble"})
        h.check("No new skills detected." in r.get("output", ""), "second reload: nothing new", str(r)[:200])
    else:
        h.check(False, "a bumble session for skills.reload", str(ses)[:200])
    h.check(True, "no profile-less legacy verb in this group (coverage point 7b n/a)")

    # event latency: the change watcher's 5 s poll ----------------------------------------------------
    h.admin("event-latency real")
    _drain(ws)
    t0 = time.monotonic()
    h.rest("PUT", f"{SK}/toggle", body={"name": "photo-sorter", "enabled": True})
    ws.wait(h.is_event("skills.changed"), 8)
    h.check(time.monotonic() - t0 >= 4.5, "event-latency real: skills.changed after ~5 s", f"{time.monotonic() - t0:.2f}s")
    h.admin("event-latency instant")
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("skills" in stats["loaded"] and "skills.manage" in stats["rpcs"] and "skills.reload" in stats["rpcs"],
            "stats list the module", str(stats)[:200])
