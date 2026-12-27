"""Test for ``memgraph.py`` (group ``memgraph``): ``run(h)`` talks only over the wire.

Run it: ``python3 tools/mock-gateway/selftest.py --tag <label> --only control,rest,profiles,stage2 --stage2 memgraph``
(own stores) and again with ``--stage2 all`` (skills from M-skills, memory from M-memory when it exports its
entries). Checks that depend on the invented fixtures run only for the stores this module owns
(``memgraph source`` says which are in use); every other check holds for any backend. Covers the seven points
of mock-architecture §2.5: both profiles; a cross-profile 403; mutations with their event (``skills.changed``
after a skill edit/archive, none after a memory write) and a re-read; faults; every admin scenario (``many``,
``edit refuse``, ``delete refuse``, ``agent-forget``, ``agent-rewrite``, ``source``); empty mode; the legacy
``learning.*`` RPC rules (unknown key → 4000, ``profile`` → 4000).
"""
from __future__ import annotations

import hashlib
import re
import time

GRAPH = "/api/learning/graph"
NODE = "/api/learning/node"
DELIM = "\n§\n"
STATS_KEYS = {"nodes", "related_edges", "edges_per_node", "linked_nodes", "isolated_pct", "categories",
              "agent_created", "used", "top_categories", "memory_nodes", "memory_skill_edges", "learned_skills"}
NODE_KEYS = {"id", "label", "kind", "timestamp", "category", "useCount", "state", "createdBy", "pinned"}
STALE = "memory node id is stale — refresh the graph"


def _fp(text: str) -> str:
    return hashlib.sha256(text.strip().encode("utf-8")).hexdigest()[:12]


def _tokens(text: str) -> set:
    return {t for t in re.split(r"[^a-z0-9]+", text.lower()) if len(t) >= 3}


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _graph(h, profile: str) -> dict:
    st, body = h.rest("GET", f"{GRAPH}?profile={profile}", profile=profile)
    if st != 200 or not isinstance(body, dict):
        h.check(False, f"graph {profile} answers 200", f"{st} {str(body)[:200]}")
        return {"nodes": [], "edges": [], "clusters": [], "memory": [], "stats": {}}
    return body


def _skills(g: dict) -> dict:
    return {n["id"]: n for n in g["nodes"] if n["kind"] == "skill"}


def _cards(g: dict, source: str | None = None) -> list:
    """[(id, card)] in payload order, optionally only one source."""
    out = []
    for i, card in enumerate(g["memory"]):
        if source is None or card["source"] == source:
            out.append((f"memory:{card['source']}:{i}:{card['fingerprint']}", card))
    return out


def _node(h, profile: str, node_id: str):
    from urllib.parse import quote
    return h.rest("GET", f"{NODE}?id={quote(node_id, safe='')}&profile={profile}", profile=profile)


def _put(h, profile: str, node_id: str, content: str):
    return h.rest("PUT", f"{NODE}?profile={profile}", profile=profile, body={"id": node_id, "content": content})


def _delete(h, profile: str, node_id: str):
    return h.rest("DELETE", f"{NODE}?profile={profile}", profile=profile, body={"id": node_id})


def _check_invariants(h, g: dict, label: str) -> None:
    """Rules of HA/agent/learning_graph.py that hold for any backend."""
    h.check(set(g) == {"nodes", "edges", "clusters", "memory", "stats"} and set(g["stats"]) == STATS_KEYS,
            f"{label}: payload keys", f"{sorted(g)} {sorted(g.get('stats', {}))}")
    skills = _skills(g)
    cards = _cards(g)
    mem_nodes = [n for n in g["nodes"] if n["kind"] == "memory"]
    h.check(all(set(n) == NODE_KEYS for n in skills.values())
            and all(set(n) == NODE_KEYS | {"memorySource"} for n in mem_nodes), f"{label}: node keys",
            str(g["nodes"][:2])[:300])
    h.check([n["id"] for n in mem_nodes] == [cid for cid, _ in cards]
            and [n["label"] for n in mem_nodes] == [c["title"] for _, c in cards]
            and all(n["memorySource"] == c["source"] and n["category"] == "memory" and n["createdBy"] == "memory"
                    for n, (_, c) in zip(mem_nodes, cards)),
            f"{label}: memory nodes mirror memory[] (id memory:<source>:<index>:<fingerprint>)",
            str([n["id"] for n in mem_nodes])[:300])
    order = [c["source"] for _, c in cards]
    h.check(order == sorted(order, key=lambda s: s != "memory"), f"{label}: MEMORY.md cards before USER.md", str(order))
    ok_cards = True
    for _, c in cards:
        first = c["body"].splitlines()[0].strip().lstrip("# ").strip() if c["body"] else ""
        title = first[:80] + "…" if len(first) > 80 else first
        if c["title"] != title or len(c["body"]) > 1200 or (len(c["body"]) < 1200 and c["fingerprint"] != _fp(c["body"])):
            ok_cards = False
    h.check(ok_cards, f"{label}: card title/body/fingerprint rules", str(cards[:1])[:300])
    st = g["stats"]
    skill_edges = [e for e in g["edges"] if not e["source"].startswith("memory:")]
    mem_edges = [e for e in g["edges"] if e["source"].startswith("memory:")]
    ids = {n["id"] for n in g["nodes"]}
    h.check(all(e["source"] in ids and e["target"] in ids for e in g["edges"])
            and all(e["source"] < e["target"] for e in skill_edges)
            and len({(e["source"], e["target"]) for e in skill_edges}) == len(skill_edges),
            f"{label}: edges join existing nodes, skill links undirected and de-duplicated", str(g["edges"][:4]))
    h.check(st["nodes"] == st["learned_skills"] == len(skills) and st["memory_nodes"] == len(cards)
            and st["related_edges"] == len(skill_edges) and st["memory_skill_edges"] == len(mem_edges),
            f"{label}: stats agree with the nodes and edges", str(st))
    clusters = {c["category"]: c["count"] for c in g["clusters"]}
    counts = [c["count"] for c in g["clusters"]]
    h.check(sum(counts) == len(skills) + len(cards) and counts == sorted(counts, reverse=True)
            and clusters.get("memory", 0) == len(cards), f"{label}: clusters", str(g["clusters"]))
    # memory → skill mentions, recomputed independently (top 4 per card, name hit weighs 6)
    want = []
    meta = [(name, _tokens(name), name.lower()) for name in skills]
    for cid, c in cards:
        text = f"{c['title']}\n{c['body']}".lower()
        tt = _tokens(text)
        scored = sorted(((6 if low in text else 0) + len(tok & tt), name) for name, tok, low in meta)
        scored = sorted([x for x in scored if x[0] > 0], key=lambda x: (-x[0], x[1]))
        want += [(cid, name) for _, name in scored[:4]]
    h.check([(e["source"], e["target"]) for e in mem_edges] == want, f"{label}: mention edges = top-4 lexical matches",
            f"{[(e['source'][-12:], e['target']) for e in mem_edges][:6]} vs {[(a[-12:], b) for a, b in want][:6]}")


def _agent_checks(h, mem: list, res: dict) -> None:
    """``memgraph agent-forget`` / ``agent-rewrite`` (bumble): out-of-band changes by the agent's memory tool."""
    h.check(res.get("file") == "MEMORY.md" and res.get("removed"), "agent-forget", str(res))
    st, body = _node(h, "bumble", mem[0][0])
    h.check(st == 404 and body == {"detail": STALE}, "after agent-forget the forgotten card's id is stale", f"{st} {body}")
    st, body = _node(h, "bumble", mem[1][0])
    h.check(st == 200 and body.get("content", "").startswith(mem[1][1]["body"][:60]),
            "after agent-forget a later card's old id still resolves", f"{st}")
    users = _cards(_graph(h, "bumble"), "profile")
    res = h.admin("memgraph agent-rewrite user 0 profile=bumble")
    h.check(res.get("file") == "USER.md" and "(updated by Hermes)" in res.get("rewritten", ""), "agent-rewrite", str(res))
    st, body = _put(h, "bumble", users[0][0], "Short.")
    h.check(st == 400 and body == {"detail": STALE}, "after agent-rewrite the old id is stale", f"{st} {body}")
    h.check(any("(updated by Hermes)" in c["body"] for _, c in _cards(_graph(h, "bumble"), "profile")),
            "re-read shows the rewritten entry")


def run(h):
    loaded = set(h.admin("stats")["stage2"]["loaded"])
    others = [g for g in ("skills", "memory") if g in loaded]
    h.admin("reset memgraph")
    for g in others:
        h.admin(f"reset {g}")
    h.admin("clear")
    try:
        _run(h, loaded)
    finally:
        h.admin("clear")
        h.admin("empty memgraph off")
        h.admin("memgraph edit ok")
        h.admin("memgraph delete ok")
        h.admin("event-latency instant")
        h.admin("reset memgraph")
        for g in others:
            h.admin(f"reset {g}")


def _run(h, loaded: set):
    src_d = h.admin("memgraph source profile=default")
    src_b = h.admin("memgraph source profile=bumble")
    own_skills = src_b["skills"] == "own"
    own_mem = src_b["memory"] == "own"
    h.check(src_b["skills"] == ("skills-module" if "skills" in loaded else "own")
            and src_d["memory"] in ("own", "memory-module") and src_b["limits"]["memory"] > 0,
            "source: which stores are in use", f"{src_d} {src_b}")
    limit_mem, limit_user = src_b["limits"]["memory"], src_b["limits"]["user"]

    # 1. both profiles ---------------------------------------------------------------------------
    gd, gb = _graph(h, "default"), _graph(h, "bumble")
    _check_invariants(h, gd, "default")
    _check_invariants(h, gb, "bumble")
    sd, sb = _skills(gd), _skills(gb)
    h.check({"code-review", "git-tidy", "meeting-notes", "pantry-planner", "release-notes"} <= set(sd)
            and not {"web-research", "invoice-helper", "garden-journal", "hermes-agent", "csv-tools"} & set(sd),
            "default: learned skills only (no bundled, external or unused user skill)", str(sorted(sd)))
    h.check({"bin-day", "weekly-shop", "recipe-scaler", "plant-care", "meeting-notes"} <= set(sb)
            and not {"school-run", "travel-planner", "birthday-cards", "hermes-agent"} & set(sb),
            "bumble: learned skills only", str(sorted(sb)))
    h.check(set(sd) != set(sb) and [c["body"] for c in gd["memory"]] != [c["body"] for c in gb["memory"]],
            "default and bumble graphs differ")
    h.check(sd["pantry-planner"]["category"] == "skills" and sb["plant-care"]["category"] == "skills",
            "an uncategorised skill falls in 'skills' (its folder's parent)", str(sd["pantry-planner"]))
    h.check(sb["weekly-shop"]["useCount"] == 0 and sb["weekly-shop"]["createdBy"] == "agent"
            and sb["bin-day"]["createdBy"] == "learn" and isinstance(sb["bin-day"]["timestamp"], int),
            "agent-made and /learn-taught skills show even unused", str(sb["weekly-shop"]))
    if own_skills:
        h.check(len(sd) == 12 and len(sb) == 9, "own store: 12 / 9 learned skills", f"{len(sd)} {len(sb)}")
        st = gd["stats"]
        h.check(st["related_edges"] == 7 and st["linked_nodes"] == 8 and st["edges_per_node"] == 0.583
                and st["isolated_pct"] == 33.3 and st["categories"] == 7 and st["agent_created"] == 6
                and st["used"] == 10 and st["top_categories"][:2] == [["software", 3], ["research", 3]],
                "own store: default density stats", str(st))
        h.check(sd["budget-tracker"]["pinned"] and sd["trip-checklist"]["state"] == "stale"
                and sb["meal-plan"]["pinned"] and sb["boiler-log"]["state"] == "stale"
                and sd["sql-helper"]["createdBy"] == "user" and sd["sql-helper"]["useCount"] == 4,
                "own store: pinned, stale and user-made-but-used skills", "")
        h.check(not any(e["target"] == "invoice-helper" or e["source"] == "invoice-helper" for e in gd["edges"]),
                "a related link to a skill outside the graph is dropped")
    if own_mem:
        bm, bu = [c for _, c in _cards(gb, "memory")], [c for _, c in _cards(gb, "profile")]
        h.check(len(bm) == 8 and len(bu) == 10 and len(DELIM.join(c["body"] for c in bm)) == 2152
                and len(DELIM.join(c["body"] for c in bu)) == 1365,
                "own store: bumble MEMORY.md 2,152 chars / USER.md 1,365 chars (near full)",
                f"{len(bm)} {len(bu)}")
        dm = [c for _, c in _cards(gd, "memory")]
        long_id, long_card = _cards(gd, "memory")[5]
        h.check(len(dm) == 6 and len(_cards(gd, "profile")) == 3 and long_card["title"] == "Home server checklist"
                and len(long_card["body"]) == 1200 and long_card["fingerprint"] != _fp(long_card["body"])
                and dm[0]["title"].endswith("…") and len(dm[0]["title"]) == 81,
                "own store: default cards (long entry cut to 1200, heading stripped, long title cut)",
                str([(len(c["body"]), c["title"][:20]) for c in dm]))
        st, full = _node(h, "default", long_id)
        h.check(st == 200 and full["kind"] == "memory" and len(full["content"]) > 1200
                and _fp(full["content"]) == long_card["fingerprint"] and full["label"] == "## Home server checklist",
                "node GET returns the whole entry (fingerprint of the full text)", f"{st} {str(full)[:200]}")
        times = [c["timestamp"] for c in bm]
        h.check(times == list(range(times[0], times[0] + 8)), "card timestamps = file mtime + index", str(times))

    if src_b["memory"] == "memory-module" and "memory" in loaded:
        for prof, g in (("default", gd), ("bumble", gb)):
            rows = h.admin(f"memory rows profile={prof}").get("rows", [])
            h.check([cid for cid, _ in _cards(g)] == [r["id"] for r in rows]
                    and [c["body"] for _, c in _cards(g)] == [r["body"] for r in rows],
                    f"{prof}: memory cards and ids agree with M-memory's own view", f"{len(rows)} rows")
            st, mem = h.rest("GET", f"/api/memory?profile={prof}", profile=prof)
            for source, key in (("memory", "memory"), ("profile", "user")):
                bodies = [c["body"] for _, c in _cards(g, source)]
                if st == 200 and all(len(b) < 1200 for b in bodies):
                    want = len(DELIM.join(bodies).encode("utf-8")) if bodies else 0
                    h.check(mem["builtin_files"][key] == want, f"{prof}: /api/memory {key} size matches the cards",
                            f"{mem['builtin_files']} vs {want}")

    # 2. a ticket for one profile naming the other -> 403 ------------------------------------------
    st, body = h.rest("GET", f"{GRAPH}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "graph: default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, _ = h.rest("PUT", NODE, profile="default", body={"id": "bin-day", "content": "x", "profile": "bumble"})
    h.check(st == 403, "node PUT: body profile naming another home -> 403", str(st))
    st, _ = h.rest("DELETE", f"{NODE}?profile=default", profile="bumble", body={"id": "bin-day"})
    h.check(st == 403, "node DELETE: bumble ticket + ?profile=default -> 403", str(st))
    st, _ = h.rest("GET", f"{GRAPH}?profile=bumble", profile="bumble", ticket=None)
    h.check(st == 401, "no ticket -> 401", str(st))
    st, _ = h.rest("GET", f"{NODE}?id=bin-day&profile=bumble", profile="bumble", origin="hermes-studio://app")
    h.check(st == 401, "Origin -> 401", str(st))

    # 3. mutations ---------------------------------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    # 3a memory edit (bumble MEMORY.md): over budget, then a shorter replacement
    (cid, card) = _cards(gb, "memory")[0]
    st, detail = _node(h, "bumble", cid)
    h.check(st == 200 and detail.get("ok") is True and detail["kind"] == "memory" and detail["id"] == cid
            and detail["content"].startswith(card["body"][:100]) and detail["label"] == detail["content"].splitlines()[0][:80],
            "memory node GET", f"{st} {str(detail)[:200]}")
    content = detail.get("content", "")
    too_long = content + " " + "z" * limit_mem
    st, body = _put(h, "bumble", cid, too_long)
    msg = (body or {}).get("detail", "") if isinstance(body, dict) else ""
    h.check(st == 400 and msg.startswith("Replacement would put memory at ")
            and msg.endswith(f"/{limit_mem:,} chars. Shorten the new content."), "lengthening past the limit -> over_budget",
            f"{st} {body}")
    if own_mem:
        total = 2152 - len(content) + len(too_long.strip())
        h.check(msg == f"Replacement would put memory at {total:,}/2,200 chars. Shorten the new content.",
                "own store: exact over_budget text", msg)
        near = content + " Bring two bags."               # +16 chars: 2,168 fits, as the real cap counts the join
        st, body = _put(h, "bumble", cid, near)
        h.check(st == 200, "a small lengthening that still fits is allowed", f"{st} {body}")
        st, back = _node(h, "bumble", f"memory:memory:0:{_fp(near)}")
        h.check(st == 200 and back.get("content") == near, "the lengthened entry resolves by its new fingerprint",
                f"{st} {str(back)[:120]}")
        cid, content = f"memory:memory:0:{_fp(near)}", near
    new_text = "Bin day is Tuesday night; check the council calendar on the fridge first."
    st, body = _put(h, "bumble", cid, "  " + new_text + "\n")
    h.check(st == 200 and body == {"ok": True, "message": "updated memory in MEMORY.md"}, "memory edit -> 200",
            f"{st} {body}")
    gb2 = _graph(h, "bumble")
    (cid2, card2) = _cards(gb2, "memory")[0]
    h.check(card2["body"] == new_text and cid2 == f"memory:memory:0:{_fp(new_text)}" and cid2 != cid,
            "re-read: the card has the stripped text and a new fingerprint", f"{cid2} {card2['body'][:60]}")
    st, body = _node(h, "bumble", cid)
    h.check(st == 404 and body == {"detail": STALE}, "the old id is stale -> 404", f"{st} {body}")
    st, body = _put(h, "bumble", cid, "Anything")
    h.check(st == 400 and body == {"detail": STALE}, "editing with the old id -> 400 stale", f"{st} {body}")
    try:
        ws.wait(h.is_event("skills.changed"), 0.4)
        h.check(False, "a memory write sends no event (no watcher covers the memories folder)")
    except TimeoutError:
        h.check(True, "a memory write sends no event (no watcher covers the memories folder)")
    st, body = _put(h, "bumble", cid2, "   ")
    h.check(st == 400 and body == {"detail": "empty memory — use delete to remove it"}, "empty replacement refused",
            f"{st} {body}")
    # 3b memory delete (bumble USER.md): later ids shift but still resolve by fingerprint
    users = _cards(gb2, "profile")
    (del_id, del_card), (next_id, next_card) = users[0], users[1]
    st, body = _delete(h, "bumble", del_id)
    h.check(st == 200 and body == {"ok": True, "message": "deleted memory from USER.md"}, "memory delete -> 200",
            f"{st} {body}")
    gb3 = _graph(h, "bumble")
    users3 = _cards(gb3, "profile")
    h.check(len(users3) == len(users) - 1 and users3[0][1]["body"] == next_card["body"]
            and users3[0][0] != next_id, "re-read: one card fewer, the next card's index moved",
            f"{len(users3)} {users3[0][0] if users3 else ''}")
    st, body = _node(h, "bumble", next_id)
    h.check(st == 200 and body.get("content") == next_card["body"], "an id minted before the delete still resolves "
            "(fingerprint, not position)", f"{st} {str(body)[:120]}")
    st, body = _delete(h, "bumble", del_id)
    h.check(st == 400 and body == {"detail": STALE}, "deleting it again -> stale", f"{st} {body}")
    legacy_idx = int(users3[0][0].split(":")[2])
    st, body = _node(h, "bumble", f"memory:profile:{legacy_idx}")
    h.check(st == 200 and body.get("content") == next_card["body"], "a legacy id (no fingerprint) resolves by position",
            f"{st} {str(body)[:120]}")
    st, body = _node(h, "bumble", "memory:memory:999")
    h.check(st == 404 and body == {"detail": "memory index 999 out of range"}, "legacy id out of range", f"{st} {body}")
    st, body = _node(h, "bumble", f"memory:memory:{legacy_idx}")
    h.check(st == 404 and body == {"detail": STALE}, "legacy id whose position is another file's card -> stale",
            f"{st} {body}")
    st, body = _node(h, "bumble", "memory:notes:0:abc")
    h.check(st == 404 and body == {"detail": "bad memory node id: 'memory:notes:0:abc'"}, "bad memory id", f"{st} {body}")
    st, body = _put(h, "bumble", "memory:memory:x:abc", "  ")
    h.check(st == 400 and body == {"detail": "bad memory node id: 'memory:memory:x:abc'"},
            "id errors win over the empty-body message", f"{st} {body}")
    # 3c skill archive (bumble weekly-shop): skills.changed + re-read
    _drain(ws)
    st, body = _delete(h, "bumble", "weekly-shop")
    h.check(st == 200 and body == {"ok": True, "message": "archived 'weekly-shop' — restore with: hermes curator "
                                                          "restore weekly-shop"}, "skill archive -> 200", f"{st} {body}")
    ev = ws.wait(h.is_event("skills.changed"), 5)["params"]
    h.check(ev == {"type": "skills.changed", "session_id": "", "payload": {}}, "skills.changed after the archive", str(ev))
    h.check("weekly-shop" not in _skills(_graph(h, "bumble")), "re-read: the archived skill left the graph")
    st, body = _node(h, "bumble", "weekly-shop")
    h.check(st == 404 and body == {"detail": "skill 'weekly-shop' not found"}, "archived skill GET -> 404", f"{st} {body}")
    if "skills" in loaded:
        st, rows = h.rest("GET", "/api/skills?profile=bumble", profile="bumble")
        h.check(st == 200 and "weekly-shop" not in {r["name"] for r in rows}, "the Skills list agrees (M-skills)",
                str(st))
    # 3d skill edit (bumble bin-day)
    st, sk = _node(h, "bumble", "bin-day")
    h.check(st == 200 and sk == {"ok": True, "kind": "skill", "id": "bin-day", "label": "bin-day",
                                 "content": sk.get("content")} and sk["content"].startswith("---\n"),
            "skill node GET (whole SKILL.md)", f"{st} {str(sk)[:160]}")
    edited = sk.get("content", "").rstrip("\n") + "\n- Edited from the memory graph.\n"
    _drain(ws)
    st, body = _put(h, "bumble", "bin-day", edited)
    h.check(st == 200 and body == {"ok": True, "message": "updated 'bin-day'"}, "skill edit -> 200", f"{st} {body}")
    h.check(ws.wait(h.is_event("skills.changed"), 5) is not None, "skills.changed after the edit")
    st, sk2 = _node(h, "bumble", "bin-day")
    h.check(st == 200 and sk2.get("content") == edited, "re-read shows the new SKILL.md", f"{st}")
    if "skills" in loaded:
        # M-skills: bin-day is a pinned learned skill; an edit re-reads related_skills (graph edges follow)
        gb0 = _graph(h, "bumble")
        h.check(_skills(gb0).get("bin-day", {}).get("pinned") is True, "M-skills: a pinned learned node (bin-day)",
                str(_skills(gb0).get("bin-day")))
        relinked = re.sub(r"(?m)^related_skills: .*$", "related_skills: [meeting-notes, recipe-scaler]", edited, count=1)
        st, _ = _put(h, "bumble", "bin-day", relinked)
        edges = {tuple(sorted((e["source"], e["target"]))) for e in _graph(h, "bumble")["edges"]}
        h.check(st == 200 and ("bin-day", "meeting-notes") in edges and ("bin-day", "recipe-scaler") in edges,
                "M-skills: an edit's related_skills move the graph edges", f"{st} {sorted(edges)[:6]}")
        _put(h, "bumble", "bin-day", edited)
        h.admin("skills usage-damaged on profile=bumble")
        try:
            dmg = _skills(_graph(h, "bumble"))
        finally:
            h.admin("skills usage-damaged off profile=bumble")
        h.check(dmg == {}, "M-skills usage-damaged: no learned skills (created_by, pin and usage gone)",
                str(sorted(dmg)))
    long_desc = "Say which bins go out and when, including garden waste in the summer."
    bad = re.sub(r"(?m)^description: .*$", f"description: {long_desc}", edited, count=1)
    st, body = _put(h, "bumble", "bin-day", bad)
    h.check(st == 400 and body.get("detail", "").startswith(f"Description is {len(long_desc)} chars; a skill "
                                                            "description must fit the 60-char skill index"),
            "skill edit: description over the index width -> 400", f"{st} {body}")
    st, body = _put(h, "bumble", "bin-day", "no frontmatter here")
    h.check(st == 400 and body == {"detail": "SKILL.md must start with YAML frontmatter (---). See existing skills "
                                             "for format."}, "skill edit: no frontmatter -> 400", f"{st} {body}")
    # 3e archive refusals (default)
    for name, want in (("garden-journal", "'garden-journal' is pinned — unpin it first (hermes curator unpin "
                                          "garden-journal)"),
                       ("code-review", "skill 'code-review' is hub-installed; never archive"),
                       ("invoice-helper", "skill 'invoice-helper' lives in skills.external_dirs; external skills are "
                                          "read-only to the curator"),
                       ("web-research", "skill 'web-research' is a bundled built-in; enable curator.prune_builtins to "
                                        "allow pruning it"),
                       ("nope-skill", "skill 'nope-skill' not found")):
        st, body = _delete(h, "default", name)
        h.check(st == 400 and body == {"detail": want}, f"archive refused: {name}", f"{st} {body}")
    st, body = _node(h, "default", "nope-skill")
    h.check(st == 404 and body == {"detail": "skill 'nope-skill' not found"}, "unknown skill GET -> 404", f"{st} {body}")
    st, body = _put(h, "default", "nope-skill", "---\nname: nope-skill\ndescription: Nothing.\n---\n\nBody.\n")
    h.check(st == 400 and body.get("detail", "").startswith("Skill 'nope-skill' not found in active profile 'default'."),
            "unknown skill edit -> 400 with Hermes' not-found text", f"{st} {body}")
    # 3f FastAPI body/query validation
    st, body = h.rest("PUT", f"{NODE}?profile=default", body={})
    h.check(st == 422 and [e["loc"] for e in body["detail"]] == [["body", "id"], ["body", "content"]],
            "PUT {} -> 422 listing both fields", f"{st} {body}")
    st, body = h.rest("PUT", f"{NODE}?profile=default", body={"id": 5, "content": "x"})
    h.check(st == 422 and body["detail"][0]["type"] == "string_type", "PUT id not a string -> 422", f"{st} {body}")
    st, body = h.rest("PUT", f"{NODE}?profile=default", body=[1])
    h.check(st == 422 and body["detail"][0]["type"] == "model_attributes_type", "PUT a list -> 422", f"{st} {body}")
    st, body = h.rest("DELETE", f"{NODE}?profile=default")
    h.check(st == 422 and body["detail"][0]["loc"] == ["body"], "DELETE without a body -> 422", f"{st} {body}")
    st, body = h.rest("GET", f"{NODE}?profile=default")
    h.check(st == 422 and body["detail"][0]["loc"] == ["query", "id"], "GET without id -> 422", f"{st} {body}")
    st, body = h.rest("PATCH", NODE)
    h.check(st == 405, "PATCH -> 405", str(st))

    # 4. faults ------------------------------------------------------------------------------------
    h.admin(f"fail rest GET {GRAPH} 500 times=1 detail=\"Failed to build learning graph\"")
    st, body = h.rest("GET", f"{GRAPH}?profile=default")
    h.check(st == 500 and body == {"detail": "Failed to build learning graph"}, "fail rest on the graph route",
            f"{st} {body}")
    st, _ = h.rest("GET", f"{GRAPH}?profile=default")
    h.check(st == 200, "fault used up", str(st))
    h.admin(f"delay rest PUT {NODE} 0.4")
    t0 = time.monotonic()
    _put(h, "default", "nope-skill", "x")
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on the node route", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")
    h.admin("fail rpc learning.detail 5000 message=\"learning.detail failed: boom\"")
    e = h.err(ws.request("learning.detail", {"id": "x"}))
    h.check(e.get("code") == 5000 and e.get("message") == "learning.detail failed: boom" and "data" not in e,
            "fail rpc on a learning verb (legacy shape)", str(e))
    h.admin("clear")

    # 5. admin scenarios ---------------------------------------------------------------------------
    base = _graph(h, "default")
    res = h.admin("memgraph many 400")
    t0 = time.monotonic()
    big = _graph(h, "default")
    took = time.monotonic() - t0
    bs = _skills(big)
    stress = sorted(n for n in bs if n.startswith("stress-"))
    h.check(res == {"profile": "default", "skills": 400, "memories": 50} and len(stress) == 400
            and len(big["memory"]) == len(base["memory"]) + 50 and big["stats"]["related_edges"] > 100
            and took < 3.0, "many 400: 400 skills + 50 memory cards, linked, served quickly",
            f"{res} {len(stress)} {len(big['memory'])} {big['stats'].get('related_edges')} {took:.2f}s")
    _check_invariants(h, big, "many 400")
    h.check(any(bs[n]["pinned"] for n in stress) and any(bs[n]["state"] == "stale" for n in stress)
            and len({bs[n]["category"] for n in stress}) >= 12, "stress nodes cover pinned, stale and 12+ categories")
    st, body = _node(h, "default", stress[1])
    h.check(st == 200 and body.get("kind") == "skill" and body["content"].startswith("---\n"),
            "a stress skill answers node GET", f"{st} {str(body)[:100]}")
    again = h.admin("memgraph many 400")
    h.check(again == res and sorted(n for n in _skills(_graph(h, "default")) if n.startswith("stress-")) == stress,
            "many is deterministic")
    h.check(not any(n.startswith("stress-") for n in _skills(_graph(h, "bumble"))), "many touches one profile only")
    h.admin("memgraph many off")
    h.check(len(_graph(h, "default")["nodes"]) == len(base["nodes"]), "many off drops the overlay")
    res = h.admin("memgraph many 30 memories=6 profile=bumble")
    gbm = _graph(h, "bumble")
    over = [x for x in _cards(gbm) if x[1]["body"].startswith("Stress memory")]
    h.check(res["memories"] == 6 and len(over) == 6, "many memories=6 profile=bumble", f"{res} {len(over)}")
    st, body = _put(h, "bumble", over[0][0], over[0][1]["body"] + " Longer now, overlay cards are not budget-checked.")
    h.check(st == 200, "an overlay card can be edited", f"{st} {body}")
    h.admin("memgraph many off profile=bumble")
    # edit refuse / delete refuse
    gd = _graph(h, "default")
    (dcid, dcard) = _cards(gd, "memory")[0]
    st, dfull = _node(h, "default", dcid)
    h.admin("memgraph edit refuse")
    st, body = _put(h, "default", dcid, dfull["content"])
    h.check(st == 400 and body == {"detail": "MEMORY.md write failed"}, "edit refuse: memory -> '<file> write failed'",
            f"{st} {body}")
    st, body = _put(h, "default", dcid, dfull["content"])
    h.check(st == 200, "edit refuse is used up after one edit", f"{st} {body}")
    h.admin("memgraph edit refuse times=* message=\"Hermes is busy, try again\"")
    r = ws.call("learning.edit", {"id": dcid, "content": dfull["content"]})
    h.check(r == {"ok": False, "message": "Hermes is busy, try again"}, "edit refuse: RPC learning.edit result", str(r))
    st, body = _put(h, "bumble", "bin-day", edited)
    h.check(st == 400 and body == {"detail": "Hermes is busy, try again"}, "edit refuse times=*: skill edit too",
            f"{st} {body}")
    h.admin("memgraph edit ok")
    st, body = _put(h, "bumble", "bin-day", edited)
    h.check(st == 200, "edit ok disarms", f"{st} {body}")
    h.admin("memgraph delete refuse times=2")
    gbx = _graph(h, "bumble")                     # bumble has both files with every backend
    (ucid, _ucard) = _cards(gbx, "profile")[0]
    st, body = _delete(h, "bumble", ucid)
    h.check(st == 400 and body == {"detail": "USER.md write failed"}, "delete refuse: memory", f"{st} {body}")
    st, body = _delete(h, "default", "release-notes")
    h.check(st == 400 and body == {"detail": "delete failed"}, "delete refuse: skill -> 'delete failed'", f"{st} {body}")
    h.admin("memgraph delete ok")
    st, body = _node(h, "bumble", ucid)
    h.check(st == 200, "a refused delete removed nothing", f"{st} {body}")
    # agent-forget / agent-rewrite (out-of-band memory changes, bumble)
    mem = _cards(gbx, "memory")
    raw = h.admin_raw("memgraph agent-forget memory 0 profile=bumble")
    if not raw.get("ok") and not own_mem:
        h.check(True, "agent-forget/rewrite skipped: the memory backend refused the write", str(raw))
        mem = []
    res = raw.get("result") or {}
    if mem:
        _agent_checks(h, mem, res)
    bad = h.admin_raw("memgraph frobnicate")
    h.check(not bad.get("ok") and "memgraph many" in bad.get("error", ""), "unknown memgraph verb -> ok:false", str(bad))
    bad = h.admin_raw("memgraph agent-forget memory 99 profile=bumble")
    h.check(not bad.get("ok") and "no entry 99" in bad.get("error", ""), "agent-forget out of range -> ok:false",
            str(bad))

    # 6. empty mode --------------------------------------------------------------------------------
    h.admin("empty memgraph on")
    ed, eb = _graph(h, "default"), _graph(h, "bumble")
    h.check(all(g["nodes"] == [] and g["edges"] == [] and g["clusters"] == [] and g["memory"] == []
                and g["stats"]["nodes"] == 0 and g["stats"]["isolated_pct"] == 100.0 for g in (ed, eb)),
            "empty mode: nothing learned yet in either profile", str(ed)[:200])
    src = h.admin("memgraph source profile=bumble")
    h.check(src["empty"] is True, "source reports empty mode", str(src))
    if own_mem:
        st, body = _node(h, "bumble", "memory:memory:0:abc")
        h.check(st == 404 and body == {"detail": "MEMORY.md not found"}, "empty mode: no memory files", f"{st} {body}")
    st, body = _node(h, "bumble", "bin-day")
    if own_skills:
        h.check(st == 404, "empty mode: own skill store is empty", f"{st} {body}")
    else:
        h.check(st == 200, "empty mode: skill ids still reach M-skills", f"{st} {body}")
    h.admin("empty memgraph off")
    h.check(len(_graph(h, "bumble")["nodes"]) > 0, "empty off reseeds")

    # 7. RPC contract rules --------------------------------------------------------------------------
    gd = _graph(h, "default")
    (rcid, rcard) = _cards(gd, "memory")[0]
    r = ws.call("learning.detail", {"id": rcid})
    h.check(r.get("ok") is True and r.get("kind") == "memory" and r.get("id") == rcid
            and r.get("content", "").startswith(rcard["body"][:60]), "learning.detail acts on the launch home (default)",
            str(r)[:200])
    gb = _graph(h, "bumble")
    r = ws.call("learning.detail", {"id": _cards(gb, "memory")[0][0]})
    h.check(r.get("ok") is False and r.get("message") == STALE, "a bumble id is unknown to the launch home (ok:false "
            "is a result, not an error)", str(r))
    e = h.err(ws.request("learning.detail", {"id": rcid, "profile": "bumble"}))
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for learning.detail: profile: Extra inputs are not "
                                                "permitted"), "learning.detail with profile -> 4000", str(e))
    for verb, params in (("learning.edit", {"id": rcid, "content": "x", "profile": "bumble"}),
                         ("learning.delete", {"id": rcid, "profile": "bumble"}),
                         ("learning.frames", {"profile": "bumble"})):
        e = h.err(ws.request(verb, params))
        h.check(e.get("code") == 4000 and "profile" in e.get("message", ""), f"{verb} with profile -> 4000", str(e))
    e = h.err(ws.request("learning.detail", {"id": rcid, "bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e and "bogus" in e.get("message", ""), "unknown key -> 4000", str(e))
    r = ws.call("learning.detail", {})
    h.check(r == {"ok": False, "message": "skill '' not found"}, "learning.detail without id", str(r))
    r = ws.call("learning.edit", {"id": rcid, "content": "  "})
    h.check(r == {"ok": False, "message": "empty memory — use delete to remove it"}, "learning.edit refusal is a result",
            str(r))
    r = ws.call("learning.edit", {"id": rcid, "content": rcard["body"] + " (checked)"})
    h.check(r == {"ok": True, "message": "updated memory in MEMORY.md"}, "learning.edit writes default's file", str(r))
    h.check(any(c["body"].endswith(" (checked)") for _, c in _cards(_graph(h, "default"), "memory"))
            and not any(c["body"].endswith(" (checked)") for _, c in _cards(_graph(h, "bumble"), "memory")),
            "the RPC edit landed in default only")
    r = ws.call("learning.delete", {"id": "garden-journal"})
    h.check(r.get("ok") is False and "pinned" in r.get("message", ""), "learning.delete refusal is a result", str(r))
    r = ws.call("learning.frames", {"cols": 60, "rows": 16, "frames": 5})
    h.check(set(r) == {"frames", "legend", "categories", "buckets", "summary", "axis", "count", "cols", "rows"}
            and len(r["frames"]) == 5 and r["cols"] == 60 and r["rows"] == 16 and r["count"] == len(gd["nodes"])
            and r["frames"][0]["reveal"] == 0 and r["frames"][-1]["reveal"] == 1
            and r["legend"][0]["label"] == f"skills ({len(_skills(gd))})"
            and sum(b["total"] for b in r["buckets"]) == len(gd["nodes"])
            and r["summary"][0].startswith(f"{gd['stats']['learned_skills']} learned skills · "),
            "learning.frames shape (default home)", str({k: r.get(k) for k in ("count", "cols", "rows", "summary")})[:300])
    r = ws.call("learning.frames", {"cols": "wide"})
    h.check(r.get("cols") == 80 and r.get("rows") == 24 and len(r.get("frames", [])) == 48,
            "learning.frames: a bad number falls back to 80x24x48", str({k: r.get(k) for k in ("cols", "rows")}))
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("memgraph" in stats["loaded"] and {"learning.detail", "learning.edit", "learning.delete",
                                               "learning.frames"} <= set(stats["rpcs"]), "stats list the module",
            str(stats)[:200])
