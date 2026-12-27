"""Test for ``memory.py`` (M-memory): ``run(h)`` talks only over the wire (REST, the control socket, one /api/ws).

Run it: ``python3 tools/mock-gateway/selftest.py --tag m-memory --only control,rest,profiles,stage2 --stage2 memory``
(and once with ``--stage2 all``). Covers mock-architecture §2.5:
 1. default and bumble differ (memory status, files, providers, config, curator, provider panel);
 2. a ticket for one profile naming the other → 403 (GET, POST reset, PUT config body profile);
 3. mutations with a re-read (curator pause, provider select, provider panel save, config save + unset, reset,
    curator run, setup, OAuth); the "event" half: 1.0.7 has no event for memory, the curator or provider
    settings, so the test proves the mock broadcasts none;
 4. faults on module routes (fail / delay);
 5. every admin verb of BUILD-PLAN §6 (provider-state ×4, curator running|paused|idle, curator-run fail,
    reset fail, setup ok|fail|slow) plus the extras (provider-oauth, managed, add, rewrite, long-entry, many,
    limits, chunks/rows/usage/detail/edit/delete);
 6. empty mode;
 7. RPC: the group owns no RPC (memory is REST-only in 1.0.7), so the 4000/4001 rules have nothing to apply to;
    the test proves no memory RPC is served (-32601) and that the module registers none.
When M-memgraph is loaded too (``--stage2 all``), its /api/learning/* routes are checked against this module's
store (cards, ids, edit, over-budget refusal, delete), since that is how the Memory page edits notes.
"""
from __future__ import annotations

import hashlib
import json
import time

MEM = "/api/memory"
DELIM = "\n§\n"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _events(ws, quiet: float = 0.4) -> list[dict]:
    """Every event frame already queued or arriving within *quiet* seconds."""
    got = [f for f in ws.inbox if f.get("method") == "event"]
    ws.inbox.clear()
    try:
        while True:
            frame = ws.recv_json(quiet)
            if frame.get("method") == "event":
                got.append(frame)
    except TimeoutError:
        pass
    return got


def _get(h, path, profile="bumble", **kw):
    sep = "&" if "?" in path else "?"
    return h.rest("GET", f"{path}{sep}profile={profile}", profile=profile, **kw)


def _memory(h, profile):
    st, body = _get(h, MEM, profile)
    return body if st == 200 else {"status": st, "body": body}


def _config(h, profile, extra=""):
    st, body = _get(h, "/api/config" + extra, profile)
    return body if st == 200 else {}


def _rows(h, profile):
    return h.admin(f"memory rows profile={profile}")["rows"]


def _usage(h, profile):
    return h.admin(f"memory usage profile={profile}")


def _panel(h, profile, name="hindsight", surface="?surface=declared"):
    return _get(h, f"/api/memory/providers/{name}/config{surface}", profile)


def _fields(body) -> dict:
    return {f["key"]: f for f in (body or {}).get("fields", [])} if isinstance(body, dict) else {}


def _row(body, name):
    return next((r for r in (body or {}).get("providers", []) if r.get("name") == name), {})


def run(h):
    h.admin("reset memory")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("jobs release curator-run")
        h.admin("jobs manual off")
        h.admin("event-latency instant")
        h.admin("empty memory off")
        for verb in ("setup ok", "managed off", "curator-run ok", "reset ok", "provider-oauth oauthdemo auto"):
            h.admin(f"memory {verb}")
        h.admin("reset memory")


def _run(h):
    loaded = h.admin("stats")["stage2"]["loaded"]

    # 1. both profiles ---------------------------------------------------------------------------
    b = _memory(h, "bumble")
    d = _memory(h, "default")
    h.check(set(b) == {"active", "providers", "builtin_files"} and b["active"] == "hindsight",
            "bumble: hindsight active", str(b)[:200])
    h.check([r["name"] for r in b["providers"]] == ["hindsight", "oauthdemo"], "bumble: providers sorted by name",
            str([r.get("name") for r in b.get("providers", [])]))
    hs = _row(b, "hindsight")
    h.check(set(hs) == {"name", "description", "available", "configured", "status", "setup"}
            and hs["status"] == "ready" and hs["available"] is True and hs["configured"] is True,
            "provider row: exact keys, hindsight ready", str(hs))
    h.check(set(hs.get("setup", {})) == {"pip_dependencies", "python_dependencies_declared", "external_dependencies",
                                         "required_env", "dependencies_installed"}
            and hs["setup"]["dependencies_installed"] is True and hs["setup"]["external_dependencies"] == []
            and hs["setup"]["pip_dependencies"], "provider row: setup block", str(hs.get("setup")))
    od = _row(b, "oauthdemo")
    h.check(od.get("status") == "needs_config" and od.get("configured") is False and od["setup"]["required_env"]
            == ["OAUTHDEMO_API_KEY"] and od["setup"]["external_dependencies"][0]["name"] == "demo-sync",
            "oauthdemo: installed but needs config", str(od))
    h.check(d == {"active": "", "providers": [], "builtin_files": {"memory": 51, "user": 0}},
            "default: built-in only, 51-byte MEMORY.md, no USER.md", str(d))

    rows_b, rows_d = _rows(h, "bumble"), _rows(h, "default")
    mem_rows = [r for r in rows_b if r["target"] == "memory"]
    user_rows = [r for r in rows_b if r["target"] == "user"]
    h.check(len(mem_rows) == 8 and len(user_rows) == 10 and len(rows_d) == 1, "entry counts 8 + 10 / 1",
            f"{len(mem_rows)} {len(user_rows)} {len(rows_d)}")
    ids_ok = all(r["id"] == f"memory:{r['source']}:{r['index']}:{r['fingerprint']}"
                 and r["fingerprint"] == hashlib.sha256(r["text"].strip().encode()).hexdigest()[:12]
                 for r in rows_b)
    h.check(ids_ok and rows_b[8]["id"].startswith("memory:profile:8:"), "ids: memory:<source>:<index>:<sha256[:12]>",
            rows_b[8]["id"] if len(rows_b) > 8 else "")
    h.check(rows_b[0]["title"] == "Household routines" and rows_b[4]["title"].endswith("…")
            and len(rows_b[4]["title"]) == 81 and "\n" in rows_b[4]["text"], "titles: '# ' stripped, 80 chars + …",
            f"{rows_b[0]['title']!r} {rows_b[4]['title']!r}")
    use = _usage(h, "bumble")
    um, uu = use["usage"]["memory"], use["usage"]["user"]
    chars_m = sum(len(r["text"]) for r in mem_rows) + 3 * (len(mem_rows) - 1)
    chars_u = sum(len(r["text"]) for r in user_rows) + 3 * (len(user_rows) - 1)
    h.check(um["chars"] == chars_m and uu["chars"] == chars_u and 0.95 * 2200 <= chars_m <= 2200
            and 0.95 * 1375 <= chars_u <= 1375, "bumble near-full: sum(len)+3*(n-1) within 95-100% of the caps",
            f"{chars_m}/2200 {chars_u}/1375")
    h.check(b["builtin_files"] == {"memory": um["bytes"], "user": uu["bytes"]} and um["bytes"] > chars_m,
            "builtin_files are byte sizes (non-ASCII: bytes > chars)", f"{b['builtin_files']} {um} {uu}")
    h.check(use["limits"] == {"memory": 2200, "user": 1375}, "limits from the config", str(use["limits"]))

    cb, cd = _config(h, "bumble"), _config(h, "default")
    mb = cb.get("memory", {})
    h.check(mb.get("memory_char_limit") == 2200 and mb.get("user_char_limit") == 1375 and mb.get("memory_enabled") is True
            and mb.get("user_profile_enabled") is True and mb.get("provider") == "hindsight"
            and mb.get("write_approval") is False, "GET /api/config: bumble memory section", str(mb))
    h.check(isinstance(cb.get("model"), str) and cb.get("model_context_length") == 0
            and not any(k.startswith("_") for k in cb), "GET /api/config: model flattened, _keys stripped",
            f"{cb.get('model')!r} {[k for k in cb if k.startswith('_')]}")
    h.check(cd.get("memory", {}).get("provider") == "" and cd.get("delegation", {}).get("api_key", "").startswith("mock-")
            and cd["delegation"]["api_key"].endswith("-redacted") and cd.get("curator", {}).get("interval_hours") == 168,
            "GET /api/config: default differs, fake inline credential", str(cd.get("memory")))
    raw = _config(h, "default", "?include_defaults=false")
    h.check("curator" not in raw and "memory" not in raw and isinstance(raw.get("model"), str),
            "include_defaults=false answers the saved values only", str(sorted(raw)))

    st, cur_b = _get(h, "/api/curator", "bumble")
    st2, cur_d = _get(h, "/api/curator", "default")
    keys = ["enabled", "paused", "interval_hours", "last_run_at", "min_idle_hours", "stale_after_days",
            "archive_after_days"]
    h.check(st == 200 and list(cur_b) == keys and cur_b["interval_hours"] == 72 and cur_b["last_run_at"]
            and cur_b["last_run_at"].endswith("+00:00") and cur_b["paused"] is False and cur_b["min_idle_hours"] == 2.0,
            "bumble curator: every 72 h, last run ISO", str(cur_b))
    h.check(st2 == 200 and cur_d["last_run_at"] is None and cur_d["interval_hours"] == 168
            and cur_d["stale_after_days"] == 14 and cur_d["archive_after_days"] == 30, "default curator: never run",
            str(cur_d))

    st, panel = _panel(h, "bumble")
    f = _fields(panel)
    h.check(st == 200 and set(panel) == {"name", "label", "docs_url", "fields"} and len(f) == 9
            and panel["docs_url"].startswith("https://") and ".invalid" in panel["docs_url"],
            "declared panel: 9 fields, no real host", f"{st} {sorted(f)}")
    h.check(set(f.get("api_key", {})) == {"key", "label", "kind", "description", "info", "placeholder", "inline", "group",
                                         "options", "value", "is_set"},
            "declared field: exact keys", str(sorted(f.get("api_key", {}))))
    h.check(f["api_key"]["value"] == "" and f["api_key"]["is_set"] is True and f["mode"]["value"] == "local_embedded"
            and f["bank_id"]["value"] == "hermes" and f["recall_budget"]["value"] == "mid"
            and not any(k.startswith("llm_") for k in f), "declared values: secret write-only, defaults, llm_* hidden",
            f"{f['api_key']} {f['mode']['value']}")
    st, empty_panel = _panel(h, "default")
    h.check(st == 200 and empty_panel == {"name": "hindsight", "label": "hindsight", "docs_url": "", "fields": []},
            "default: provider not installed → empty panel", f"{st} {empty_panel}")
    st, legacy = _panel(h, "bumble", surface="")
    h.check(st == 200 and "setup" in legacy and legacy["label"] == "Hindsight"
            and all(x.get("required") is False for x in legacy.get("fields", [])) and legacy["fields"][1]["value"] == "",
            "legacy panel (no surface)", f"{st} {str(legacy)[:160]}")
    st, body = _panel(h, "bumble", name="bad%20name%21")
    h.check(st == 404 and body == {"detail": "Unknown memory provider: bad name!"}, "bad provider name → 404",
            f"{st} {body}")
    st, body = _get(h, "/api/memory/providers/hindsight/oauth/status", "bumble")
    h.check(st == 404 and body == {"detail": "hindsight does not support OAuth connect"}, "hindsight OAuth → 404",
            f"{st} {body}")
    st, body = _get(h, "/api/memory/providers/bad-name/oauth/status", "bumble")
    h.check(st == 404 and body == {"detail": "unknown memory provider 'bad-name'"}, "OAuth name not an identifier → 404",
            f"{st} {body}")
    st, body = _get(h, "/api/actions/curator-run/status?lines=50", "bumble")
    h.check(st == 200 and body.get("running") is False and body.get("name") == "curator-run",
            "curator-run action is known before any run", f"{st} {body}")

    # 2. cross-profile tickets → 403 -------------------------------------------------------------
    st, body = h.rest("GET", f"{MEM}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble → 403",
            f"{st} {body}")
    st, _ = h.rest("POST", "/api/memory/reset?profile=bumble", profile="default", body={"target": "all"})
    h.check(st == 403 and len(_rows(h, "bumble")) == 18, "reset with a foreign ticket → 403, nothing deleted", str(st))
    st, _ = h.rest("PUT", "/api/config?profile=default", profile="default",
                   body={"config": {"memory": {"memory_enabled": False}}, "profile": "bumble"})
    h.check(st == 403 and _config(h, "bumble")["memory"]["memory_enabled"] is True, "PUT /api/config body profile → 403",
            str(st))

    # 3. mutations, re-reads, and no event ----------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    st, body = h.rest("PUT", "/api/curator/paused?profile=bumble", profile="bumble", body={"paused": True})
    h.check(st == 200 and body == {"ok": True, "paused": True}, "pause the curator", f"{st} {body}")
    h.check(_get(h, "/api/curator", "bumble")[1]["paused"] is True and _get(h, "/api/curator", "default")[1]["paused"]
            is False, "re-read: bumble paused, default not")
    st, body = h.rest("PUT", "/api/curator/paused?profile=bumble", profile="bumble", body={})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "paused"], "paused missing → 422", f"{st} {body}")
    st, body = h.rest("PUT", "/api/curator/paused?profile=bumble", profile="bumble", body={"paused": "maybe"})
    h.check(st == 422, "paused not a boolean → 422", f"{st} {body}")
    h.rest("PUT", "/api/curator/paused?profile=bumble", profile="bumble", body={"paused": "false"})
    h.check(_get(h, "/api/curator", "bumble")[1]["paused"] is False, "resume ('false' coerces like pydantic)")

    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={"provider": "built-in"})
    after = _memory(h, "bumble")
    h.check(st == 200 and body == {"ok": True, "active": ""} and after["active"] == ""
            and len(after["providers"]) == 2 and _config(h, "bumble")["memory"]["provider"] == "",
            "select built-in only (core name → \"\")", f"{st} {body} {after.get('active')!r}")
    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={"provider": "oauthdemo"})
    h.check(st == 400 and body == {"detail": "Memory provider 'oauthdemo' is not ready (needs config). "
                                             "Configure it in the dashboard first."}, "not ready → 400", f"{st} {body}")
    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={"provider": "nope"})
    h.check(st == 400 and body == {"detail": "Unknown memory provider 'nope'."}, "unknown provider → 400", f"{st} {body}")
    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "provider"], "provider missing → 422", f"{st} {body}")
    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={"provider": "hindsight"})
    h.check(st == 200 and body == {"ok": True, "active": "hindsight"} and _memory(h, "bumble")["active"] == "hindsight",
            "select hindsight again", f"{st} {body}")

    put = "/api/memory/providers/{}/config?surface=declared&profile={}"
    st, body = h.rest("PUT", put.format("hindsight", "bumble"), profile="bumble",
                      body={"values": {"recall_budget": "high", "api_key": "", "bank_id": "",
                                       "trusted_project_dirs": "~/Projects/garden", "mirror_to_own_bank": True}})
    f = _fields(_panel(h, "bumble")[1])
    h.check(st == 200 and body == {"ok": True} and f["recall_budget"]["value"] == "high"
            and f["bank_id"]["value"] == "hermes" and f["api_key"]["is_set"] is True
            and f["trusted_project_dirs"]["value"] == "~/Projects/garden" and f["mirror_to_own_bank"]["value"] == "true",
            "panel save: changed keys, blank secret kept, blank text back to default, bool native",
            f"{st} {body} {f.get('recall_budget')}")
    dump = h.admin("state memory bumble")
    vals = dump["profiles"]["bumble"]["providers"]["hindsight"]["values"]
    h.check(vals.get("llm_model") == "mock-small-1" and vals.get("mirror_to_own_bank") is True
            and "bank_id" not in vals, "flat file merge keeps undeclared llm_* keys", str(vals))
    st, body = h.rest("PUT", put.format("hindsight", "bumble"), profile="bumble", body={"values": {"mode": "orbit"}})
    h.check(st == 400 and body == {"detail": "Invalid value for 'mode'"}, "bad select → 400", f"{st} {body}")
    secret = h.secret("mock-hindsight-key-" + "9d1e7c42")
    st, body = h.rest("PUT", put.format("hindsight", "bumble"), profile="bumble", body={"values": {"api_key": secret}})
    dump = h.admin("state memory bumble")
    h.check(st == 200 and secret not in str(dump)
            and dump["profiles"]["bumble"]["env"]["HINDSIGHT_API_KEY"] == f"•••• (len {len(secret)})",
            "secret stored masked, never in the state dump", f"{st} {dump['profiles']['bumble']['env']}")
    st, body = h.rest("PUT", put.format("oauthdemo", "bumble"), profile="bumble",
                      body={"values": {"workspace": "home", "sync_minutes": "abc"}})
    h.check(st == 400 and body == {"detail": "Invalid number for 'sync_minutes'"}, "bad number → 400", f"{st} {body}")
    st, body = h.rest("PUT", put.format("oauthdemo", "bumble"), profile="bumble",
                      body={"values": {"workspace": "home", "tags": '["home"]', "sync_minutes": "30"}})
    after = _memory(h, "bumble")
    f = _fields(_panel(h, "bumble", name="oauthdemo")[1])
    h.check(st == 200 and after["active"] == "oauthdemo" and _row(after, "oauthdemo")["status"] == "needs_config"
            and f["workspace"]["value"] == "home" and f["tags"]["value"] == '["home"]' and f["sync_minutes"]["value"] == "30",
            "declared save activates the provider even when it needs config", f"{st} {after.get('active')}")
    st, body = h.rest("PUT", put.format("oauthdemo", "bumble"), profile="bumble", body={"values": {"tags": "7"}})
    h.check(st == 400 and body == {"detail": "'tags' must be a JSON object or array"}, "json field must be an object",
            f"{st} {body}")
    st, body = h.rest("PUT", put.format("hindsight", "default"), profile="default", body={"values": {}})
    h.check(st == 404 and body == {"detail": "Unknown memory provider: hindsight"}, "save on a profile without it → 404",
            f"{st} {body}")
    st, body = h.rest("PUT", "/api/memory/providers/oauthdemo/config?profile=bumble", profile="bumble",
                      body={"values": {}})
    h.check(st == 400 and "is not ready (needs config)" in body.get("detail", ""), "legacy save checks readiness",
            f"{st} {body}")
    st, body = h.rest("PUT", "/api/memory/providers/hindsight/config?profile=bumble", profile="bumble",
                      body={"values": {}})
    h.check(st == 200 and body == {"ok": True, "active": "hindsight"} and _memory(h, "bumble")["active"] == "hindsight",
            "legacy save: {ok, active}", f"{st} {body}")

    st, body = h.rest("PUT", "/api/config?profile=bumble", profile="bumble",
                      body={"config": {"memory": {"memory_enabled": False, "user_char_limit": 1500}}})
    cb = _config(h, "bumble")
    h.check(st == 200 and body == {"ok": True} and cb["memory"]["memory_enabled"] is False
            and cb["memory"]["user_char_limit"] == 1500 and cb["memory"]["memory_char_limit"] == 2200
            and cb["memory"]["provider"] == "hindsight" and _usage(h, "bumble")["limits"]["user"] == 1500
            and _config(h, "default")["memory"]["memory_enabled"] is True,
            "PUT /api/config deep-merges the memory section (bumble only)", f"{st} {cb.get('memory')}")
    st, body = h.rest("PUT", "/api/config?profile=bumble", profile="bumble",
                      body={"config": {}, "unset": [["personalities", "chef"]]})
    h.check(st == 200 and set(_config(h, "bumble")["personalities"]) == {"concise"}, "unset removes one entry",
            f"{st} {_config(h, 'bumble').get('personalities')}")
    st, body = h.rest("PUT", "/api/config?profile=bumble", profile="bumble", body={"config": {}, "unset": [["memory"]]})
    h.check(st == 422 and "cannot unset memory" in body["detail"][0]["msg"], "unset of a section → 422", f"{st} {body}")
    st, body = h.rest("PUT", "/api/config?profile=bumble", profile="bumble", body={"nope": 1})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "config"], "config missing → 422", f"{st} {body}")
    h.rest("PUT", "/api/config?profile=default", profile="default",
           body={"config": {"model": "mock-large-2", "model_context_length": 64000}})
    cd = _config(h, "default")
    h.check(cd.get("model") == "mock-large-2" and cd.get("model_context_length") == 64000,
            "model string + context length round-trip", f"{cd.get('model')} {cd.get('model_context_length')}")
    h.rest("PUT", "/api/config?profile=bumble", profile="bumble",
           body={"config": {"curator": {"interval_hours": 0, "stale_after_days": 21}}})
    cur = _get(h, "/api/curator", "bumble")[1]
    h.check(cur["interval_hours"] == 168 and cur["stale_after_days"] == 21,
            "curator reads the config section (a value < 1 falls back to the default)", str(cur))
    h.rest("PUT", "/api/config?profile=bumble", profile="bumble",
           body={"config": {"curator": {"interval_hours": 72}, "memory": {"memory_enabled": True}}})

    noise = [e["params"]["type"] for e in _events(ws)
             if e["params"]["type"].split(".")[0] in ("memory", "curator", "config", "learning")]
    h.check(noise == [], "no memory/curator/config event after any of these writes (none exists in 1.0.7)", str(noise))

    # reset -----------------------------------------------------------------------------------------
    st, body = h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "files"})
    h.check(st == 400 and body == {"detail": "target must be all, memory, or user"}, "bad target → 400", f"{st} {body}")
    st, body = h.rest("POST", MEM + "/reset", profile="bumble", body={})
    h.check(st == 400 and body["detail"].startswith("POST /api/memory/reset requires an explicit profile"),
            "reset without ?profile= → 400 (destructive route)", f"{st} {body}")
    st, body = h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "user"})
    m = _memory(h, "bumble")
    h.check(st == 200 and body == {"ok": True, "deleted": ["USER.md"]} and m["builtin_files"]["user"] == 0
            and m["builtin_files"]["memory"] > 2000 and len(_rows(h, "bumble")) == 8,
            "reset user: USER.md gone, MEMORY.md kept", f"{st} {body} {m.get('builtin_files')}")
    st, body = h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "user"})
    h.check(st == 200 and body == {"ok": True, "deleted": []}, "reset again: nothing left to delete", f"{st} {body}")
    h.check(_memory(h, "bumble")["active"] == "hindsight", "reset does not touch the provider")
    h.admin("reset memory")

    # curator run -------------------------------------------------------------------------------------
    st, body = h.rest("POST", "/api/curator/run", profile="bumble")
    h.check(st == 400 and "requires an explicit profile" in body.get("detail", ""), "curator run without ?profile= → 400",
            f"{st} {body}")
    before = _get(h, "/api/curator", "default")[1]
    st, body = h.rest("POST", "/api/curator/run?profile=default", profile="default")
    h.check(st == 200 and body.get("ok") is True and body.get("name") == "curator-run" and isinstance(body.get("pid"), int),
            "curator run → {ok, pid, name}", f"{st} {body}")
    st, mid = _get(h, "/api/actions/curator-run/status?lines=200", "default")
    h.check(st == 200 and mid.get("running") is True and mid.get("exit_code") is None, "status while it runs", str(mid))
    final = h.poll_action("curator-run")
    after = _get(h, "/api/curator", "default")[1]
    h.check(final.get("exit_code") == 0 and final["lines"][0] == "curator: running review pass..."
            and final["lines"][-1].startswith("auto: checked=") and before["last_run_at"] is None
            and after["last_run_at"], "run ends exit 0 and last_run_at moves", f"{final} {after}")

    # 4. faults on module routes --------------------------------------------------------------------
    h.admin(f"fail rest GET {MEM} 500 times=1 detail=boom")
    st, body = _get(h, MEM, "bumble")
    h.check(st == 500 and body == {"detail": "boom"}, "fail rest GET /api/memory", f"{st} {body}")
    h.check(_get(h, MEM, "bumble")[0] == 200, "fault used up")
    h.admin("fail rest POST /api/memory/providers/{name}/setup 502 times=1")
    st, _ = h.rest("POST", "/api/memory/providers/hindsight/setup?profile=bumble", profile="bumble", body={})
    h.check(st == 502, "fail rest by template on setup", str(st))
    h.admin(f"delay rest GET {MEM} 0.4")
    t0 = time.monotonic()
    st, _ = _get(h, MEM, "default")
    h.check(st == 200 and time.monotonic() - t0 >= 0.35, "delay rest on GET /api/memory (slow response)",
            f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")

    # 5. admin scenarios ----------------------------------------------------------------------------
    for state_, status, avail in (("needs_config", "needs_config", True), ("unavailable", "unavailable", False),
                                  ("ready", "ready", True)):
        res = h.admin(f"memory provider-state {state_}")
        row = _row(_memory(h, "bumble"), "hindsight")
        h.check(res.get("status") == status and row.get("status") == status and row.get("available") is avail
                and row["setup"]["dependencies_installed"] is (state_ != "unavailable"),
                f"provider-state {state_}", f"{res} {row}")
    res = h.admin("memory provider-state missing")
    m = _memory(h, "bumble")
    miss = _row(m, "hindsight")
    h.check(m["active"] == "hindsight" and miss == {"name": "hindsight", "description": "Configured provider was not found.",
                                                   "available": False, "configured": False, "status": "missing",
                                                   "setup": miss.get("setup")} and miss["setup"]["dependencies_installed"]
            is False, "provider-state missing: configured but not installed", str(miss))
    st, body = h.rest("PUT", "/api/memory/provider?profile=bumble", profile="bumble", body={"provider": "hindsight"})
    h.check(st == 400 and "is not ready (missing)" in body.get("detail", ""), "missing provider cannot be selected",
            f"{st} {body}")
    st, body = h.rest("POST", "/api/memory/providers/hindsight/setup?profile=bumble", profile="bumble", body={})
    h.check(st == 404 and body == {"detail": "Unknown memory provider: hindsight"}, "setup of a missing provider → 404",
            f"{st} {body}")
    res = h.admin("memory provider-state ready profile=default")
    h.check(_memory(h, "default")["active"] == "hindsight" and res.get("status") == "ready",
            "provider-state on default installs and activates", str(res))
    h.admin("reset memory")

    h.admin("memory provider-state unavailable")
    h.admin("memory setup ok")
    t0 = time.monotonic()
    st, body = h.rest("POST", "/api/memory/providers/hindsight/setup?profile=bumble", profile="bumble", body={})
    took = time.monotonic() - t0
    h.check(st == 200 and body.get("ok") is True and body.get("provider") == "hindsight"
            and body["results"][0] == {"kind": "pip", "name": "hindsight", "status": "installed",
                                       "command": "hermes pm install", "returncode": None, "stdout": "", "stderr": ""}
            and body["status"]["status"] == "ready" and _row(_memory(h, "bumble"), "hindsight")["status"] == "ready",
            "setup ok: dependencies installed, provider ready", f"{st} {str(body)[:300]}")
    h.admin("memory provider-state unavailable")
    h.admin("memory setup fail")
    st, body = h.rest("POST", "/api/memory/providers/hindsight/setup?profile=bumble", profile="bumble", body={})
    h.check(st == 200 and body.get("ok") is False and body["results"][0]["status"] == "failed"
            and body["results"][0]["stderr"] and body["status"]["status"] == "unavailable",
            "setup fail: a failed row with stderr, still unavailable", f"{st} {str(body)[:300]}")
    h.admin("memory setup slow")
    t0 = time.monotonic()
    st, body = h.rest("POST", "/api/memory/providers/oauthdemo/setup?profile=bumble", profile="bumble", body={})
    slow = time.monotonic() - t0
    kinds = [(r["kind"], r["status"]) for r in body.get("results", [])]
    h.check(st == 200 and slow > took * 3 and kinds == [("pip", "installed"), ("external_check", "already_installed")],
            "setup slow (and an external dependency check)", f"{slow:.1f}s vs {took:.1f}s {kinds}")
    h.admin("memory setup ok")
    h.admin("memory provider-state unavailable provider=oauthdemo")
    st, body = h.rest("POST", "/api/memory/providers/oauthdemo/setup?profile=bumble", profile="bumble", body={})
    kinds = [(r["kind"], r["status"]) for r in body.get("results", [])]
    h.check(kinds == [("pip", "installed"), ("external_check", "missing"), ("external_install", "installed"),
                      ("external_check", "verified")], "external dependency: check → install → verify", str(kinds))
    h.admin("memory managed on")
    st, body = h.rest("POST", "/api/memory/providers/oauthdemo/setup?profile=bumble", profile="bumble",
                      body={"values": {"workspace": "x"}})
    h.check(st == 409 and "managed by" in body.get("detail", ""), "setup with values on a managed install → 409",
            f"{st} {body}")
    h.admin("reset memory")

    res = h.admin("memory curator paused")
    h.check(res["curator"]["paused"] is True and _get(h, "/api/curator", "bumble")[1]["paused"] is True,
            "admin curator paused", str(res))
    res = h.admin("memory curator running")
    time.sleep(0.9)
    st, mid = _get(h, "/api/actions/curator-run/status", "bumble")
    h.check(res.get("running") is True and res["curator"]["paused"] is False and mid.get("running") is True
            and len(mid.get("lines", [])) >= 2, "admin curator running: a run that stays running", str(mid))
    time.sleep(0.5)
    st, mid2 = _get(h, "/api/actions/curator-run/status", "bumble")
    h.check(mid2.get("running") is True, "still running while held", str(mid2))
    last_before = _get(h, "/api/curator", "bumble")[1]["last_run_at"]
    res = h.admin("memory curator idle")
    final = h.poll_action("curator-run", profile="bumble")
    h.check(final.get("running") is False and final.get("exit_code") == 0 and res["curator"]["paused"] is False
            and _get(h, "/api/curator", "bumble")[1]["last_run_at"] != last_before,
            "admin curator idle: the held run finishes", str(final))
    h.admin("memory curator-run fail")
    h.rest("POST", "/api/curator/run?profile=bumble", profile="bumble")
    final = h.poll_action("curator-run", profile="bumble")
    h.check(final.get("exit_code") == 1 and final["lines"][-1].startswith("error:"), "curator-run fail → exit 1",
            str(final))
    h.admin("memory curator disabled")
    h.check(_get(h, "/api/curator", "bumble")[1]["enabled"] is False, "admin curator disabled")
    h.rest("POST", "/api/curator/run?profile=bumble", profile="bumble")
    final = h.poll_action("curator-run", profile="bumble")
    h.check(final.get("exit_code") == 1 and "disabled via config" in final["lines"][0], "a disabled curator run exits 1",
            str(final))
    h.admin("memory curator idle")
    h.check(_get(h, "/api/curator", "bumble")[1]["enabled"] is True, "curator idle re-enables")

    h.admin("memory reset fail")
    st, body = h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "all"})
    h.check(st == 500 and body == {"detail": "Could not delete MEMORY.md: [Errno 13] Permission denied"}
            and len(_rows(h, "bumble")) == 18, "reset fail → 500, nothing deleted", f"{st} {body}")
    st, body = h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "all"})
    h.check(st == 200 and body["deleted"] == ["MEMORY.md", "USER.md"] and _rows(h, "bumble") == [],
            "the fault is used up: reset all", f"{st} {body}")
    h.admin("reset memory")

    h.admin("memory managed on")
    for method, path, payload in (("PUT", "/api/config?profile=bumble", {"config": {}}),
                                  ("PUT", "/api/memory/provider?profile=bumble", {"provider": ""}),
                                  ("PUT", put.format("hindsight", "bumble"), {"values": {}})):
        st, body = h.rest(method, path, profile="bumble", body=payload)
        h.check(st == 409 and body["detail"].startswith("Cannot ") and "managed by Homebrew" in body["detail"],
                f"managed on: {method} {path.split('?')[0]} → 409", f"{st} {body}")
    h.admin("memory managed off")

    # OAuth (oauthdemo) ------------------------------------------------------------------------------
    oauth = "/api/memory/providers/oauthdemo/oauth/{}?profile=bumble"
    st, body = h.rest("GET", oauth.format("status"), profile="bumble")
    h.check(st == 200 and body == {"state": "idle", "connected": False, "auth": None}, "oauth idle", f"{st} {body}")
    st, body = h.rest("POST", oauth.format("start"), profile="bumble")
    h.check(st == 200 and body == {"ok": True, "state": "pending"}, "oauth start", f"{st} {body}")
    s1 = h.rest("GET", oauth.format("status"), profile="bumble")[1]
    s2 = h.rest("GET", oauth.format("status"), profile="bumble")[1]
    h.check(s1["state"] == "pending" and s2 == {"state": "connected", "connected": True, "auth": "oauth"}
            and _row(_memory(h, "bumble"), "oauthdemo")["status"] == "ready",
            "oauth auto: connected on the second poll, provider ready", f"{s1} {s2}")
    h.admin("reset memory")
    h.admin("memory provider-oauth oauthdemo manual")
    h.rest("POST", oauth.format("start"), profile="bumble")
    states = [h.rest("GET", oauth.format("status"), profile="bumble")[1]["state"] for _ in range(4)]
    h.check(states == ["pending"] * 4, "oauth manual: stays pending (timeout path)", str(states))
    res = h.admin("memory provider-oauth oauthdemo deny")
    body = h.rest("GET", oauth.format("status"), profile="bumble")[1]
    h.check(body.get("state") == "error" and body.get("detail") and body.get("connected") is False
            and res["status"]["state"] == "error", "oauth deny → error with detail", str(body))
    h.rest("POST", oauth.format("start"), profile="bumble")
    h.admin("memory provider-oauth oauthdemo approve")
    body = h.rest("GET", oauth.format("status"), profile="bumble")[1]
    h.check(body.get("state") == "connected" and body.get("auth") == "oauth", "oauth approve → connected", str(body))
    bad = h.admin_raw("memory provider-oauth oauthdemo approve")
    h.check(not bad.get("ok") and "no pending OAuth flow" in bad.get("error", ""), "approve without a pending flow → error",
            str(bad))
    st, body = h.rest("POST", "/api/memory/providers/oauthdemo/oauth/start?profile=default", profile="default")
    h.check(st == 404 and body == {"detail": "oauthdemo does not support OAuth connect"},
            "oauth on a profile without the provider → 404", f"{st} {body}")
    h.admin("memory provider-oauth oauthdemo auto")
    h.admin("reset memory")

    # entries: add, rewrite, long entry, many, limits, exports ------------------------------------------
    res = h.admin("memory add memory profile=default")
    rows = _rows(h, "default")
    h.check(len(rows) == 2 and res["added"]["id"] == rows[1]["id"] and rows[1]["text"].startswith("Noted during a chat"),
            "admin add (the agent saved a memory)", str(res))
    res = h.admin('memory add user profile=default {"text": "Has a cat called Pixel."}')
    m = _memory(h, "default")
    h.check(res["added"]["source"] == "profile" and m["builtin_files"]["user"] == len("Has a cat called Pixel."),
            "admin add to USER.md creates the file", f"{res} {m['builtin_files']}")
    old_id = _rows(h, "bumble")[2]["id"]
    res = h.admin("memory rewrite memory 2")
    det = h.admin(f"memory detail {old_id}")
    h.check(res["rewritten"] != old_id and det == {"ok": False, "message": "memory node id is stale — refresh the graph"},
            "admin rewrite: the old id goes stale", f"{res} {det}")
    res = h.admin("memory long-entry")
    long_row = next((r for r in _rows(h, "default") if r["id"] == res["added"].get("id")), {})
    h.check(len(long_row.get("text", "")) > 1290 and len(long_row.get("body", "")) == 1200
            and long_row.get("target") == "memory", "long-entry: body capped at 1200",
            f"{len(long_row.get('text', ''))} {len(long_row.get('body', ''))}")
    res = h.admin("memory many 30")
    use = _usage(h, "bumble")
    h.check(res["cards"] == 48 and use["usage"]["memory"]["chars"] <= use["limits"]["memory"]
            and use["usage"]["user"]["chars"] <= use["limits"]["user"], "many 30: 48 cards, limits raised to fit",
            str(res))
    res = h.admin("memory limits 1800 1000")
    h.check(res["limits"] == {"memory": 1800, "user": 1000}
            and _config(h, "bumble")["memory"]["memory_char_limit"] == 1800, "admin limits writes the config", str(res))
    h.admin("reset memory")

    rows = _rows(h, "bumble")
    chunks = h.admin("memory chunks profile=bumble")["chunks"]
    h.check(set(chunks) == {"memory", "user"} and chunks["memory"]["entries"] == [r["text"] for r in rows[:8]]
            and chunks["user"]["exists"] is True and isinstance(chunks["memory"]["mtime"], int)
            and chunks["memory"]["limit"] == 2200, "chunks export: per-file entries, mtime, limit",
            str({k: {kk: vv for kk, vv in v.items() if kk != "entries"} for k, v in chunks.items()}))
    dchunks = h.admin("memory chunks profile=default")["chunks"]
    h.check(dchunks["user"] == {"entries": [], "exists": False, "mtime": None, "file": "USER.md", "limit": 1375,
                                "bytes": 0}, "chunks export: a missing file", str(dchunks["user"]))
    det = h.admin(f"memory detail {rows[0]['id']}")
    h.check(det == {"ok": True, "kind": "memory", "id": rows[0]["id"], "label": "# Household routines",
                    "content": rows[0]["text"]}, "detail export (node GET shape)", str(det)[:200])
    legacy_id = f"memory:profile:{8 + 3}"
    det = h.admin(f"memory detail {legacy_id}")
    h.check(det.get("ok") is True and det["content"] == rows[11]["text"], "a legacy 3-part id resolves by position",
            str(det)[:120])
    for bad_id, msg in (("memory:diary:1:abc", "bad memory node id: 'memory:diary:1:abc'"),
                        ("memory:memory:99", "memory index 99 out of range"),
                        ("memory:profile:0", "memory node id is stale — refresh the graph")):
        det = h.admin(f"memory detail {bad_id}")
        h.check(det == {"ok": False, "message": msg}, f"detail {bad_id} → {msg}", str(det))
    target = rows[3]
    res = h.admin(f'memory edit {target["id"]} ' + json.dumps({"content": "Boiler service every October; call the engineer."}))
    h.check(res == {"ok": True, "message": "updated memory in MEMORY.md"}
            and _rows(h, "bumble")[3]["text"] == "Boiler service every October; call the engineer.",
            "edit export: replaced in place", str(res))
    res = h.admin(f'memory edit {rows[13]["id"]} '
                  + json.dumps({"content": rows[13]["text"] + " And a much longer tail that will not fit in the cap."}))
    h.check(res.get("ok") is False and res["message"].startswith("Replacement would put memory at 1,4")
            and res["message"].endswith("/1,375 chars. Shorten the new content."), "edit export: over_budget", str(res))
    res = h.admin(f'memory edit {rows[13]["id"]} ' + json.dumps({"content": "   "}))
    h.check(res == {"ok": False, "message": "empty memory — use delete to remove it"}, "edit export: empty body", str(res))
    res = h.admin(f"memory delete {rows[9]['id']}")
    after = _rows(h, "bumble")
    h.check(res == {"ok": True, "message": "deleted memory from USER.md"} and len(after) == 17
            and rows[9]["text"] not in [r["text"] for r in after], "delete export: removed for good", str(res))
    res = h.admin(f"memory delete {rows[9]['id']}")
    h.check(res == {"ok": False, "message": "memory node id is stale — refresh the graph"}, "delete twice → stale",
            str(res))
    h.admin("reset memory")

    # 6. empty mode -----------------------------------------------------------------------------------
    h.admin("empty memory on")
    eb, ed = _memory(h, "bumble"), _memory(h, "default")
    h.check(eb == {"active": "", "providers": [], "builtin_files": {"memory": 0, "user": 0}} and ed == eb,
            "empty: no files, no providers in either profile", f"{eb} {ed}")
    h.check(_get(h, "/api/curator", "bumble")[1]["last_run_at"] is None and _rows(h, "bumble") == []
            and _config(h, "bumble")["memory"]["provider"] == "" and _get(h, "/api/skills", "bumble")[0] == 200,
            "empty: curator never run, config defaults, /api/skills still 200")
    st, body = h.rest("POST", "/api/memory/reset?profile=default", profile="default", body={})
    h.check(st == 200 and body == {"ok": True, "deleted": []}, "empty: reset deletes nothing", f"{st} {body}")
    h.admin("empty memory off")
    h.check(_memory(h, "bumble")["active"] == "hindsight", "empty off reseeds")

    # 7. RPC: none in this group ------------------------------------------------------------------------
    stats = h.admin("stats")["stage2"]
    e = h.err(ws.request("memory.status", {"profile": "bumble"}))
    h.check(e.get("code") == -32601 and not any(r.startswith(("memory.", "curator.")) for r in stats["rpcs"]),
            "no memory RPC (REST only, as in 1.0.7)", f"{e} {stats['rpcs']}")
    bad = h.admin_raw("memory frobnicate")
    h.check(not bad.get("ok") and "provider-state" in bad.get("error", ""), "unknown admin verb → usage", str(bad)[:160])

    # with M-memgraph: the Memory page's note edits go through /api/learning/node --------------------------
    if "memgraph" in loaded:
        _with_memgraph(h)
    ws.close()


def _with_memgraph(h):
    h.admin("reset memory")
    rows = _rows(h, "bumble")
    st, graph = _get(h, "/api/learning/graph", "bumble")
    cards = graph.get("memory", []) if st == 200 else []
    mine = [{"source": r["source"], "timestamp": r["timestamp"], "title": r["title"], "body": r["body"],
             "fingerprint": r["fingerprint"]} for r in rows]
    h.check(st == 200 and cards == mine, "memgraph: graph memory cards come from this module", f"{st} {len(cards)}")
    mem_ids = [n["id"] for n in graph.get("nodes", []) if n.get("kind") == "memory"]
    h.check(mem_ids == [r["id"] for r in rows], "memgraph: memory node ids match", f"{mem_ids[:2]}")
    st, body = h.rest("GET", f"/api/learning/node?id={rows[10]['id']}&profile=bumble", profile="bumble")
    h.check(st == 200 and body.get("content") == rows[10]["text"], "memgraph: node GET reads this module's entry",
            f"{st} {str(body)[:120]}")
    st, body = h.rest("PUT", "/api/learning/node?profile=bumble", profile="bumble",
                      body={"id": rows[10]["id"], "content": "Works from home on Mondays and Tuesdays."})
    h.check(st == 200 and body.get("message") == "updated memory in USER.md"
            and _rows(h, "bumble")[10]["text"] == "Works from home on Mondays and Tuesdays.",
            "memgraph: node PUT writes this module's USER.md", f"{st} {body}")
    st, body = h.rest("PUT", "/api/learning/node?profile=bumble", profile="bumble",
                      body={"id": rows[1]["id"], "content": rows[1]["text"] + " Also order extra milk at weekends, please."})
    h.check(st == 400 and str(body.get("detail", "")).startswith("Replacement would put memory at 2,2")
            and body["detail"].endswith("/2,200 chars. Shorten the new content."),
            "memgraph: over_budget against this module's limit", f"{st} {body}")
    st, body = h.rest("PUT", "/api/learning/node?profile=bumble", profile="bumble",
                      body={"id": rows[1]["id"], "content": "x"})   # stale? no: id still valid, short edit is fine
    h.check(st == 200, "memgraph: a shortening edit passes", f"{st} {body}")
    before = _memory(h, "bumble")["builtin_files"]["memory"]
    st, body = h.rest("DELETE", "/api/learning/node?profile=bumble", profile="bumble", body={"id": rows[5]["id"]})
    m = _memory(h, "bumble")
    h.check(st == 200 and body.get("message") == "deleted memory from MEMORY.md"
            and m["builtin_files"]["memory"] < before and rows[5]["text"] not in [r["text"] for r in _rows(h, "bumble")],
            "memgraph: node DELETE removes it here (sizes follow)", f"{st} {body}")
    st, body = h.rest("DELETE", "/api/learning/node?profile=bumble", profile="bumble", body={"id": rows[5]["id"]})
    h.check(st == 400 and body.get("detail") == "memory node id is stale — refresh the graph", "memgraph: stale id → 400",
            f"{st} {body}")
    h.rest("POST", "/api/memory/reset?profile=bumble", profile="bumble", body={"target": "memory"})
    st, graph = _get(h, "/api/learning/graph", "bumble")
    h.check(st == 200 and all(c["source"] == "profile" for c in graph.get("memory", [])),
            "memgraph: a reset here empties the graph's MEMORY.md cards", str(len(graph.get("memory", []))))
    h.admin("reset memory")
