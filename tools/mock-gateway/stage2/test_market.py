"""Test for ``market.py``: ``run(h)`` talks only over the wire (REST with tickets, the session socket, mock-admin).

Run it: ``python3 tools/mock-gateway/selftest.py --tag m-market --only control,rest,profiles,stage2 --stage2 market``.
Covers the seven points of mock-architecture §2.5 (both profiles; a cross-profile 403; mutations with their event
and a re-read; faults; every admin verb of BUILD-PLAN §6 for M-market; empty mode; the RPC 4000/4001 rules) plus
the install / update / settings / remove flows the Market page draws.
"""
from __future__ import annotations

import hashlib
import time

CAT = "/api/dashboard/plugins/catalog"
DASH = "/api/dashboard/plugins"
ENTRY_KEYS = {"name", "repo", "sha", "description", "maintainer", "tier", "category", "requires_hermes", "subdir",
              "docs_url", "version", "image", "screenshots", "readme", "platforms", "title", "onboarding", "default",
              "capabilities", "known_issues", "sha_short", "capability_summary", "installed", "installed_sha",
              "update_available", "runtime_status"}
ROW_KEYS = {"name", "key", "version", "description", "source", "status", "portable", "install_dir",
            "has_desktop_half", "settings_schema", "servers", "tools"}
# The three catalog image host shapes (HA/hermes_cli/plugin_catalog.py:72-82) under the reserved .invalid TLD: the
# mock never points a test run at GitHub.
IMAGE_HOSTS = ("raw.githubusercontent.com.invalid", "github.com.invalid")


def _host(url: str) -> str:
    return url.split("/")[2] if url.startswith("https://") else ""


def _catalog(h, profile="default"):
    st, body = h.rest("GET", f"{CAT}?profile={profile}", profile=profile)
    return st, body


def _by_name(body) -> dict:
    return {e["name"]: e for e in (body or {}).get("entries", [])} if isinstance(body, dict) else {}


def _pm(ws, params, timeout=10.0):
    return ws.request("plugins.manage", params, timeout)


def _ok(h, ws, params, name, timeout=10.0):
    frame = _pm(ws, params, timeout)
    h.check("result" in frame, name, str(frame.get("error"))[:300])
    return frame.get("result") or {}


def _rows(h, ws, profile):
    res = ws.call("plugins.manage", {"action": "list", "profile": profile})
    return {r["name"]: r for r in res["plugins"]}, res


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def run(h):
    h.admin("reset market")
    h.admin("empty market off")
    h.admin("clear")
    h.admin("event-latency instant")
    h.admin("market timing fast")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty market off")
        h.admin("plugin kanban enable")
        h.admin("reset market")


def _run(h):
    ws = h.ws()

    # 1. both profiles: catalog, installed rows, dashboard plugins ----------------------------------
    st_d, d = _catalog(h, "default")
    st_b, b = _catalog(h, "bumble")
    ed, eb = _by_name(d), _by_name(b)
    h.check(st_d == 200 and st_b == 200 and len(ed) == 42 and len(d.get("removed", [])) == 2
            and isinstance(d.get("generated_at"), str) and d["generated_at"].endswith("Z"),
            "catalog: 42 entries, 2 removed, generated_at", f"{st_d} {st_b} {len(ed)} {len(d.get('removed', []))}")
    h.check(all(set(e) == ENTRY_KEYS for e in ed.values()), "catalog entry keys = to_dict + merge fields",
            str(set(next(iter(ed.values()))) ^ ENTRY_KEYS))
    inst_d = {n for n, e in ed.items() if e["installed"]}
    inst_b = {n for n, e in eb.items() if e["installed"]}
    h.check(inst_d == {"weather-brief", "csv-tools", "pantry-tracker", "focus-timer", "home-lights", "spotlight-search"}
            and inst_b == {"voice-studio", "recipe-box", "chore-rota", "inbox-digest", "budget-buddy", "recall-plus",
                           "spotlight-search"}, "installed state differs per profile", f"{sorted(inst_d)} / {sorted(inst_b)}")
    h.check(ed["csv-tools"]["update_available"] and ed["csv-tools"]["installed_sha"] != ed["csv-tools"]["sha"]
            and ed["pantry-tracker"]["runtime_status"] == "disabled" and ed["focus-timer"]["runtime_status"] == "inactive"
            and ed["weather-brief"]["runtime_status"] == "enabled" and ed["git-helper"]["runtime_status"] is None
            and ed["spotlight-search"]["installed"] and ed["spotlight-search"]["installed_sha"] is None,
            "runtime_status / update_available / bundled match by plain name",
            str({k: (ed[k]["runtime_status"], ed[k]["update_available"]) for k in ("csv-tools", "pantry-tracker")}))
    tiers = {e["tier"] for e in ed.values()}
    cats = {e["category"] for e in ed.values()}
    h.check(tiers == {"official", "verified", "community", ""} and cats == {
        "desktop", "memory", "platform", "web", "tools", "voice", "automation", "models", "general", ""},
        "every tier and category (+ none)", f"{tiers} {cats}")
    h.check(ed["linux-desktop-notify"]["platforms"] == ["linux"] and ed["future-lab"]["requires_hermes"] == ">=9.0"
            and ed["mac-menubar-clock"]["platforms"] == ["macos"] and ed["rss-reader"]["known_issues"]
            and ed["sms-relay"]["capabilities"]["requires_env"] == ["SMS_RELAY_KEY", "SMS_RELAY_NUMBER"],
            "edge entries: linux-only, newer Hermes, macos alias, known issues, env vars")
    urls = [e["image"] for e in ed.values() if e["image"]] + [s for e in ed.values() for s in e["screenshots"]]
    hosts = {_host(u) for u in urls}
    h.check(urls and all(u.startswith("https://") and (_host(u) in IMAGE_HOSTS
                                                       or _host(u).endswith(".githubusercontent.com.invalid"))
                         for u in urls)
            and {"raw.githubusercontent.com.invalid", "github.com.invalid",
                 "user-images.githubusercontent.com.invalid"} <= hosts
            and any(not e["image"] for e in ed.values()) and any(e["screenshots"] for e in ed.values()),
            "images and screenshots in the three catalog image host shapes, on .invalid hosts (some entries without)",
            str(sorted(hosts)))
    docs = [e["docs_url"] for e in ed.values() if e["docs_url"]]
    h.check(docs and all(_host(u).endswith(".invalid") for u in docs), "docs links on an .invalid host", str(docs[:2]))
    h.check("registers tool(s): get_forecast, get_alerts" in ed["weather-brief"]["capability_summary"]
            and ed["weather-brief"]["sha_short"] == ed["weather-brief"]["sha"][:7], "capability_summary and sha_short")

    rd, res_d = _rows(h, ws, "default")
    rb, res_b = _rows(h, ws, "bumble")
    h.check(res_d["user_count"] == 7 and res_d["bundled_count"] == 3 and res_b["user_count"] == 7
            and set(rd) != set(rb) and all(ROW_KEYS <= set(r) for r in rd.values()),
            "list: counts, row keys, differs per profile", f"{res_d['user_count']} {res_b['user_count']} {sorted(rd)}")
    h.check(rd["csv-tools"].get("update_available") is True and rd["csv-tools"]["catalog_sha"] != rd["csv-tools"]["installed_sha"]
            and rd["note-sync"].get("update_target") and rd["note-sync"].get("update_available") is True
            and rd["lab-tools"].get("pinned_sha") and "catalog_name" not in rd["note-sync"]
            and rd["kanban"]["source"] == "bundled" and rd["quicknotes"]["key"] == "memory/quicknotes",
            "list: pin update, git update_target, --ref pinned_sha, bundled rows")
    states = {s["state"] for s in rd["home-lights"]["servers"]}
    h.check(rd["home-lights"]["portable"] and states == {"connected", "app_not_running", "endpoint_unavailable"},
            "portable plugin servers in several states", str(states))
    h.check(rb["voice-studio"]["has_desktop_half"] and not rd["weather-brief"]["has_desktop_half"],
            "bumble voice-studio has a Desktop half")
    schema = {f["key"]: f for f in rb["inbox-digest"]["settings_schema"]}
    types = {f["type"] for f in schema.values()}
    h.check(types == {"string", "number", "boolean", "enum", "json", "secret"}
            and schema["mail_token"]["has_value"] is True and schema["webhook_secret"]["has_value"] is False
            and "value" not in schema["mail_token"] and schema["tone"]["value"] == "friendly"
            and schema["tone"]["choices"] == ["brief", "friendly", "detailed"],
            "settings_schema: every field type, secrets carry has_value only", str(types))
    st, dd = h.rest("GET", f"{DASH}?profile=default")
    st2, db = h.rest("GET", f"{DASH}?profile=bumble", profile="bumble")
    h.check(st == 200 and [x["name"] for x in dd] == ["kanban", "trophy-shelf"] and [x["name"] for x in db] == ["kanban"]
            and dd[0]["has_api"] is True and "_dir" not in dd[0], "dashboard plugins per profile", f"{dd} {db}")
    st, dpub = h.rest("GET", DASH, ticket=None)
    h.check(st == 200 and [x["name"] for x in dpub] == ["kanban", "trophy-shelf"], "dashboard plugins is public",
            f"{st}")

    # 2. a ticket for one profile naming the other -> 403 -------------------------------------------
    st, body = h.rest("GET", f"{CAT}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "catalog: default ticket + ?profile=bumble",
            f"{st} {body}")
    st, _ = h.rest("PUT", "/api/env", profile="default", body={"key": "X_KEY", "value": "v", "profile": "bumble"})
    h.check(st == 403, "PUT /api/env: body profile naming another home -> 403", str(st))
    st, _ = h.rest("GET", CAT, ticket=None)
    h.check(st == 401, "catalog needs a ticket", str(st))

    # 3. mutations, events, re-reads -----------------------------------------------------------------
    _drain(ws)
    res = _ok(h, ws, {"action": "settings", "key": "inbox-digest", "values": {"max_items": 5, "tone": "detailed",
                                                                              "quiet_senders": ["a@b.c"]},
                      "profile": "bumble"}, "settings write")
    ev = ws.wait(h.is_event("plugin.inbox-digest.settings.changed"), 5)["params"]
    h.check(res.get("written") == ["max_items", "tone", "quiet_senders"] and res.get("name") == "inbox-digest"
            and ev == {"type": "plugin.inbox-digest.settings.changed", "session_id": "",
                       "payload": {"written": ["max_items", "tone", "quiet_senders"]}},
            "settings: written + global event", f"{res.get('written')} {ev}")
    rb, _ = _rows(h, ws, "bumble")
    vals = {f["key"]: f.get("value") for f in rb["inbox-digest"]["settings_schema"]}
    h.check(vals["max_items"] == 5 and vals["tone"] == "detailed" and res["plugin"]["key"] == "inbox-digest",
            "settings: re-read shows the values", str(vals))
    for values, code, frag in (({"tone": "shouty"}, 4021, "declared choices"), ({"max_items": "7"}, 4021, "should be number"),
                               ({"mail_token": "x"}, 4021, "is a secret"), ({"nope": 1}, 4021, "not declared"),
                               ({"include_newsletters": 1}, 4021, "should be boolean")):
        e = h.err(_pm(ws, {"action": "settings", "key": "inbox-digest", "values": values, "profile": "bumble"}))
        h.check(e.get("code") == code and frag in e.get("message", "") and "data" not in e,
                f"settings refusal: {frag}", str(e))
    e = h.err(_pm(ws, {"action": "settings", "key": "nosuch", "values": {}, "profile": "bumble"}))
    h.check(e.get("code") == 4020, "settings: unknown plugin -> 4020", str(e))
    e = h.err(_pm(ws, {"action": "settings", "key": "inbox-digest", "profile": "bumble"}))
    h.check(e.get("code") == 4019, "settings: no values -> 4019", str(e))

    # PUT /api/env (secrets): only the key is recorded
    secret = h.secret("mock-webhook-" + "7d1e4a9b2c")
    st, body = h.rest("PUT", "/api/env?profile=bumble", profile="bumble",
                      body={"key": "INBOX_DIGEST_WEBHOOK_SECRET", "value": secret, "profile": "bumble"})
    h.check(st == 200 and body == {"ok": True, "key": "INBOX_DIGEST_WEBHOOK_SECRET", "config_updates": []},
            "PUT /api/env answers {ok, key, config_updates}", f"{st} {body}")
    rb, _ = _rows(h, ws, "bumble")
    schema = {f["key"]: f for f in rb["inbox-digest"]["settings_schema"]}
    h.check(schema["webhook_secret"]["has_value"] is True, "PUT /api/env: the secret field now has_value")
    dump = h.admin("state market bumble")
    h.check(secret not in str(dump) and "•••• (len" in str(dump), "state dump keeps only a masked marker")
    st, body = h.rest("PUT", "/api/env", body={"key": "WEATHER_BRIEF_API_KEY", "value": "«redacted:abc»"})
    h.check(st == 400 and "redacted" in body.get("detail", ""), "PUT /api/env refuses a redacted preview", f"{st} {body}")
    st, body = h.rest("PUT", "/api/env", body={"key": "WEATHER_BRIEF_API_KEY"})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "value"], "PUT /api/env: missing value -> 422", f"{st}")

    # toggle: disable is config-only (restart_required), enable reloads
    res = _ok(h, ws, {"action": "toggle", "key": "weather-brief", "enable": False, "profile": "default"}, "toggle off")
    h.check(res.get("restart_required") is True and res.get("gateway_reloaded") is False and res["plugin"]["status"] == "disabled"
            and res.get("name") == "weather-brief" and res.get("unchanged") is False, "toggle off: restart_required", str(res)[:200])
    _, d2 = _catalog(h, "default")
    h.check(_by_name(d2)["weather-brief"]["runtime_status"] == "disabled", "catalog re-read shows disabled")
    res = _ok(h, ws, {"action": "toggle", "key": "weather-brief", "enable": True, "profile": "default"}, "toggle on")
    h.check(res.get("gateway_reloaded") is True and res.get("activation", {}).get("key") == "weather-brief"
            and res["plugin"]["status"] == "enabled", "toggle on: gateway_reloaded + activation", str(res)[:200])
    res = _ok(h, ws, {"action": "toggle", "key": "weather-brief", "enable": True, "profile": "default"}, "toggle on again")
    h.check(res.get("unchanged") is True, "toggle: unchanged")
    e = h.err(_pm(ws, {"action": "toggle", "key": "nosuch", "enable": True}))
    h.check(e.get("code") == 5026 and "data" not in e, "toggle unknown plugin -> 5026", str(e))
    e = h.err(_pm(ws, {"action": "toggle", "enable": True}))
    h.check(e.get("code") == 4019, "toggle without key -> 4019", str(e))
    # Kanban presence follows the bundled row and the generic plugin gate
    _ok(h, ws, {"action": "toggle", "key": "kanban", "enable": False, "profile": "bumble"}, "kanban off in bumble")
    _, db = h.rest("GET", f"{DASH}?profile=bumble", profile="bumble")
    _, dd = h.rest("GET", f"{DASH}?profile=default")
    h.check(db == [] and [x["name"] for x in dd] == ["kanban", "trophy-shelf"], "kanban off in bumble only", f"{db}")
    _ok(h, ws, {"action": "toggle", "key": "kanban", "enable": True, "profile": "bumble"}, "kanban on in bumble")
    h.admin("plugin kanban disable")
    _, dd = h.rest("GET", f"{DASH}?profile=default")
    h.check([x["name"] for x in dd] == ["trophy-shelf"], "generic plugin gate hides kanban", str(dd))
    h.admin("plugin kanban enable")

    # install flow: inspect -> consent -> install -> activation report
    ins = _ok(h, ws, {"action": "inspect", "catalog_name": "git-helper", "profile": "bumble"}, "inspect git-helper")
    caps = ins.get("capabilities") or {}
    h.check(ins.get("ok") and ins.get("agent") and not ins.get("desktop") and ins.get("sha") == eb["git-helper"]["sha"]
            and caps.get("declared") == ["tools.override"]
            and caps.get("hash") == hashlib.sha256("tools.override".encode()).hexdigest()
            and set(caps.get("descriptions", {})) == {"tools.override"}, "inspect: capabilities disclosure", str(ins))
    res = _ok(h, ws, {"action": "install", "catalog_name": "git-helper", "inspected_sha": ins["sha"], "enable": True,
                      "capability_consent": {"sha": ins["sha"], "hash": caps["hash"]}, "profile": "bumble"},
              "install with consent")
    h.check(res.get("ok") and res.get("plugin_name") == "git-helper" and res.get("enabled") is True
            and res.get("gateway_reloaded") is True and res.get("restart_required") is False
            and res["activation"]["deferred"].get("tools") == ["git_explain", "git_commit_message"]
            and set(res) >= {"warnings", "python_dependencies", "missing_env", "after_install_path", "known_issues"},
            "install: result with activation", str(res)[:300])
    rb, _ = _rows(h, ws, "bumble")
    _, b2 = _catalog(h, "bumble")
    h.check("git-helper" in rb and rb["git-helper"]["catalog_name"] == "git-helper" and _by_name(b2)["git-helper"]["installed"]
            and not _by_name(_catalog(h, "default")[1])["git-helper"]["installed"], "install: re-read (bumble only)")
    ins = _ok(h, ws, {"action": "inspect", "catalog_name": "model-router", "profile": "bumble"}, "inspect model-router")
    e = h.err(_pm(ws, {"action": "install", "catalog_name": "model-router", "inspected_sha": ins["sha"],
                       "capability_consent": {"sha": ins["sha"], "hash": "0" * 64}, "profile": "bumble"}))
    h.check(e.get("code") == 5026 and e.get("data") == {"reason": "source_moved"}, "install: stale consent -> source_moved",
            str(e))
    e = h.err(_pm(ws, {"action": "install", "catalog_name": "model-router",
                       "capability_consent": {"sha": "x", "hash": "y", "extra": 1}}))
    h.check(e.get("code") == 4000 and "capability_consent.extra" in e.get("message", "") and "data" not in e,
            "install: extra key inside capability_consent -> 4000", str(e))
    res = _ok(h, ws, {"action": "install", "catalog_name": "weather-brief", "inspected_sha": ed["weather-brief"]["sha"],
                      "profile": "bumble"}, "install weather-brief in bumble")
    h.check(res.get("missing_env") == ["WEATHER_BRIEF_API_KEY"] and res.get("after_install_path", "").endswith(
        "weather-brief/after-install.md") and res["activation"]["live_now"]["skills"], "install: missing_env (bumble has no key)",
        str(res)[:200])
    # natural refusals
    for cname, frag in (("linux-desktop-notify", "unavailable on darwin"), ("future-lab", "needs Hermes >=9.0"),
                        ("coin-miner-helper", "not in the Hermes plugin catalog"), ("nope-nope", "not in the Hermes plugin catalog"),
                        ("theme-pack-dusk", "only ships a Hermes Desktop part"), ("weather-brief", "already exists")):
        e = h.err(_pm(ws, {"action": "install", "catalog_name": cname, "profile": "default"}))
        h.check(e.get("code") == 5026 and frag in e.get("message", "") and "data" not in e, f"install refused: {frag}",
                str(e)[:200])
    e = h.err(_pm(ws, {"action": "install", "identifier": "https://github.com/cpu-hog/coin-miner-helper"}))
    h.check(e.get("code") == 5026 and "removed from the Hermes plugin catalog" in e.get("message", ""),
            "install refused: removed repo (custom source)", str(e)[:200])
    e = h.err(_pm(ws, {"action": "install"}))
    h.check(e.get("code") == 4019 and "data" not in e, "install without a source -> 4019", str(e))
    ins = _ok(h, ws, {"action": "inspect", "identifier": "http://example.test/owner/tiny-tool.git"}, "inspect custom")
    h.check(ins.get("ok") and ins.get("insecure") is True and ins.get("warnings") and ins.get("agent_name") == "tiny-tool",
            "inspect: insecure custom source", str(ins))
    res = _ok(h, ws, {"action": "install", "identifier": "http://example.test/owner/tiny-tool.git",
                      "inspected_sha": ins["sha"]}, "install custom")
    rd, _ = _rows(h, ws, "default")
    h.check(any("Custom (unreviewed)" in w for w in res.get("warnings", [])) and "tiny-tool" in rd
            and "catalog_name" not in rd["tiny-tool"], "install custom source: warning + git row", str(res.get("warnings")))
    ins = _ok(h, ws, {"action": "inspect", "catalog_name": "coin-miner-helper"}, "inspect removed name")
    h.check(ins.get("ok") is False and "not in the Hermes plugin catalog" in ins.get("error", "")
            and ins.get("agent") is False, "inspect: a removed name is not in the catalog", str(ins))
    ins = _ok(h, ws, {"action": "inspect", "identifier": "https://github.com/relay-nowhere/free-chat-proxy"}, "inspect removed repo")
    h.check(ins.get("ok") is False and "removed from the Hermes plugin catalog" in ins.get("error", ""),
            "inspect: a removed repo is refused", str(ins)[:200])
    e = h.err(_pm(ws, {"action": "inspect"}))
    h.check(e.get("code") == 4019, "inspect without a source -> 4019", str(e))

    # remove
    res = _ok(h, ws, {"action": "remove", "name": "recall-plus", "profile": "bumble"}, "remove recall-plus")
    rb, _ = _rows(h, ws, "bumble")
    h.check(res == {"ok": True, "name": "recall-plus", "cleared_memory_provider": True} and "recall-plus" not in rb
            and not _by_name(_catalog(h, "bumble")[1])["recall-plus"]["installed"],
            "remove: memory provider cleared, row and catalog state gone", str(res))
    e = h.err(_pm(ws, {"action": "remove", "name": "kanban", "profile": "bumble"}))
    h.check(e.get("code") == 5026 and "Bundled plugins cannot be removed" in e.get("message", ""), "remove bundled -> 5026",
            str(e))
    e = h.err(_pm(ws, {"action": "remove", "name": "nosuch"}))
    h.check(e.get("code") == 5026 and "was not found" in e.get("message", ""), "remove unknown -> 5026", str(e))

    # update: seeded edge states
    res = _ok(h, ws, {"action": "update", "name": "csv-tools", "profile": "default"}, "update csv-tools")
    rd, _ = _rows(h, ws, "default")
    h.check(res.get("ok") and res.get("unchanged") is False and res.get("sha") == ed["csv-tools"]["sha"]
            and res.get("gateway_reloaded") is True and "activation" in res and rd["csv-tools"]["update_available"] is False,
            "update: catalog re-pin applied", str(res)[:200])
    res = _ok(h, ws, {"action": "update", "name": "csv-tools", "profile": "default"}, "update csv-tools again")
    h.check(res == {"ok": True, "unchanged": True, "name": "csv-tools", "warnings": []}, "update: unchanged", str(res))
    res = _ok(h, ws, {"action": "update", "name": "chore-rota", "profile": "bumble"}, "update chore-rota")
    h.check(res.get("ok") is False and res.get("consent_required") is True
            and res.get("delta") == {"capabilities": ["conversation.cards"], "tools": ["rota_swap"]}
            and res.get("delta_lines") == ["host capabilities: conversation.cards", "tools: rota_swap"]
            and list(res) == ["ok", "name", "sha", "error", "consent_required", "delta", "delta_lines"],
            "update: seeded consent_required (key order as _plugins_update)", str(res))
    res = _ok(h, ws, {"action": "update", "name": "chore-rota", "accept_capabilities": True, "profile": "bumble"},
              "update chore-rota accepted")
    h.check(res.get("ok") and res.get("unchanged") is False, "update: accept_capabilities applies", str(res)[:200])
    res = _ok(h, ws, {"action": "update", "name": "tidy-files", "profile": "bumble"}, "update tidy-files")
    h.check(res.get("scan_blocked") and res.get("scan_verdict") == "caution" and res["scan_findings"][0]["line"] == 42
            and set(res["scan_findings"][0]) == {"pattern_id", "severity", "category", "file", "line", "description"},
            "update: seeded git scan caution", str(res)[:200])
    res = _ok(h, ws, {"action": "update", "name": "tidy-files", "force": True, "profile": "bumble"}, "update forced")
    h.check(res.get("ok") and res.get("unchanged") is False, "update: force applies a caution scan", str(res)[:200])
    for name, frag in (("lab-tools", "is pinned to"), ("kanban", "was not found"), ("nosuch", "was not found")):
        e = h.err(_pm(ws, {"action": "update", "name": name}))
        h.check(e.get("code") == 4021 and frag in e.get("message", ""), f"update refused: {frag}", str(e))
    e = h.err(_pm(ws, {"action": "update"}))
    h.check(e.get("code") == 4019, "update without a name -> 4019", str(e))

    # update_all, check, auto_update
    h.admin("market update-available csv-tools")
    h.admin("market update-outcome pantry-tracker consent_required")
    res = _ok(h, ws, {"action": "update_all", "profile": "default"}, "update_all")
    by = {r["name"]: r for r in res.get("results", [])}
    h.check(by.get("csv-tools", {}).get("status") == "updated" and by.get("note-sync", {}).get("status") == "updated"
            and by.get("pantry-tracker", {}).get("status") == "needs_review"
            and {"name": "lab-tools", "reason": "pinned to " + rd["lab-tools"]["pinned_sha"][:8] + " (--ref install)"}
            in res.get("skipped", []) and isinstance(res.get("current"), int) and res["current"] >= 2,
            "update_all: updated / needs_review / skipped / current", str(res)[:400])
    h.admin("market update-outcome pantry-tracker clear")
    res = _ok(h, ws, {"action": "check", "profile": "bumble"}, "check")
    rows = {r["name"]: r for r in res.get("check_results", [])}
    h.check(rows and all(set(r) == {"name", "class", "current", "latest", "update_available", "needs_fixing",
                                    "min_hermes", "reason"} for r in rows.values())
            and isinstance(res.get("plugins"), list) and rows["budget-buddy"]["update_available"] is True,
            "check: check_results rows + plugins", str(rows.get("budget-buddy")))
    r1 = ws.call("plugins.manage", {"action": "auto_update", "profile": "default"})
    r2 = ws.call("plugins.manage", {"action": "auto_update", "profile": "bumble"})
    r3 = ws.call("plugins.manage", {"action": "auto_update", "enable": True, "profile": "bumble"})
    r4 = ws.call("plugins.manage", {"action": "auto_update", "profile": "bumble"})
    h.check(r1 == {"auto_apply": True, "check_hours": 24.0} and r2["auto_apply"] is False and r3["auto_apply"] is True
            and r4["auto_apply"] is True, "auto_update: read per profile, write, re-read", f"{r1} {r2} {r4}")

    # plugins.catalog.lookup
    r = ws.call("plugins.catalog.lookup", {"name": "weather-brief", "profile": "bumble"})
    h.check(r.get("status") == "found" and r["entry"] == {"name": "weather-brief", "repo": ed["weather-brief"]["repo"],
                                                           "sha": ed["weather-brief"]["sha"], "subdir": "",
                                                           "tier": "official"}, "lookup: found", str(r))
    h.check(ws.call("plugins.catalog.lookup", {"name": "Bad Name!"}) == {"status": "invalid_name"}
            and ws.call("plugins.catalog.lookup", {"name": "coin-miner-helper"}) == {"status": "unknown"}
            and ws.call("plugins.catalog.lookup", {"name": "not-a-plugin"}) == {"status": "unknown"},
            "lookup: invalid_name / unknown (removed, missing)")

    # 4. faults ------------------------------------------------------------------------------------
    h.admin(f"fail rest GET {CAT} 500 times=1 detail=boom")
    st, body = _catalog(h)
    h.check(st == 500 and body == {"detail": "boom"}, "fail rest on the catalog route", f"{st} {body}")
    h.check(_catalog(h)[0] == 200, "fault used up")
    h.admin("fail rpc plugins.manage 5026 message=mock-failure")
    e = h.err(_pm(ws, {"action": "list"}))
    h.check(e.get("code") == 5026 and e.get("message") == "mock-failure" and "data" not in e, "fail rpc on plugins.manage",
            str(e))
    h.admin(f"delay rest {CAT} 0.4")
    t0 = time.monotonic()
    _catalog(h)
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on the catalog route", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")

    # 5. admin scenarios ---------------------------------------------------------------------------
    h.admin("reset market")
    h.admin("market timing fast")
    h.admin("market catalog unavailable")
    st, body = _catalog(h)
    rd, _ = _rows(h, ws, "default")
    lk = ws.call("plugins.catalog.lookup", {"name": "weather-brief"})
    e = h.err(_pm(ws, {"action": "install", "catalog_name": "git-helper"}))
    h.check(st == 500 and body == {"detail": "Failed to build plugins catalog."} and lk == {"status": "unavailable"}
            and "catalog_sha" not in rd["csv-tools"] and rd["csv-tools"].get("catalog_name") == "csv-tools"
            and e.get("code") == 5026, "catalog unavailable: 500, lookup unavailable, rows lose pins, installs refused",
            f"{st} {body} {lk}")
    h.admin("market catalog empty")
    st, body = _catalog(h)
    h.check(st == 200 and body["entries"] == [] and len(body["removed"]) == 2, "catalog empty", f"{st}")
    h.admin("market catalog slow 0.5")
    t0 = time.monotonic()
    st, body = _catalog(h)
    h.check(time.monotonic() - t0 >= 0.45 and st == 200, "catalog slow <s>", f"{time.monotonic() - t0:.2f}s")
    h.admin("market catalog ok")
    t0 = time.monotonic()
    st, body = _catalog(h)
    h.check(time.monotonic() - t0 < 0.4 and len(body["entries"]) == 42, "catalog ok", f"{time.monotonic() - t0:.2f}s")

    def inst(name, profile="default", **extra):
        sha = _ok(h, ws, {"action": "inspect", "catalog_name": name, "profile": profile}, f"inspect {name}").get("sha")
        return sha, _pm(ws, {"action": "install", "catalog_name": name, "inspected_sha": sha, "profile": profile, **extra})

    h.admin("market install-outcome pdf-toolkit activation:live")
    _, fr = inst("pdf-toolkit")
    act = (fr.get("result") or {}).get("activation") or {}
    srv = act.get("live_now", {}).get("mcp_servers", [])
    h.check(fr.get("result", {}).get("gateway_reloaded") is True and fr["result"].get("restart_required") is False
            and any(s["connected"] and s["tools"] for s in srv) and any(not s["connected"] and s["error"] for s in srv)
            and act["live_now"]["skills"] and act["deferred"]["tools"], "install-outcome activation:live", str(act)[:300])
    h.admin("market install-outcome data-viz-lab activation:restart")
    _, fr = inst("data-viz-lab")
    res = fr.get("result") or {}
    h.check(res.get("restart_required") is True and res["activation"]["missing_dependencies"] == ["plotkit>=0.9"]
            and res["activation"]["missing_in"] == ["gateway"] and res.get("python_dependencies") == ["plotkit>=0.9"],
            "install-outcome activation:restart", str(res)[:300])
    h.admin("market install-outcome web-clipper missing_env")
    _, fr = inst("web-clipper")
    h.check((fr.get("result") or {}).get("missing_env") == ["WEB_CLIPPER_API_KEY"], "install-outcome missing_env",
            str(fr)[:200])
    rd, _ = _rows(h, ws, "default")
    field = next((f for f in rd["web-clipper"]["settings_schema"] if f.get("env") == "WEB_CLIPPER_API_KEY"), {})
    h.rest("PUT", "/api/env", body={"key": "WEB_CLIPPER_API_KEY", "value": h.secret("mock-clip-" + "55aa21")})
    rd, _ = _rows(h, ws, "default")
    field2 = next((f for f in rd["web-clipper"]["settings_schema"] if f.get("env") == "WEB_CLIPPER_API_KEY"), {})
    h.check(field.get("type") == "secret" and field.get("has_value") is False and field2.get("has_value") is True,
            "missing_env: a secret field to store it, has_value after PUT /api/env", f"{field} {field2}")
    h.admin("market install-outcome rss-reader kept_disabled")
    _, fr = inst("rss-reader")
    res = fr.get("result") or {}
    rd, _ = _rows(h, ws, "default")
    h.check(res.get("enabled") is False and res.get("kept_disabled") is True and res.get("activation") is None
            and res.get("known_issues") == ["Feeds larger than 5 MB are skipped."]
            and "Known issue: Feeds larger than 5 MB are skipped." in res.get("warnings", [])
            and rd["rss-reader"]["status"] == "not enabled", "install-outcome kept_disabled (+ known issues)", str(res)[:300])
    h.admin("market install-outcome translate-lite exists")
    sha, fr = inst("translate-lite")
    e = h.err(fr)
    fr2 = _pm(ws, {"action": "install", "catalog_name": "translate-lite", "inspected_sha": sha, "force": True})
    h.check(e.get("code") == 5026 and "already exists" in e.get("message", "") and "data" not in e
            and (fr2.get("result") or {}).get("ok"), "install-outcome exists -> 5026 (no data), force replaces",
            f"{e} {fr2.get('error')}")
    h.admin("market install-outcome long-term-notes source_moved")
    sha, fr = inst("long-term-notes")
    e = h.err(fr)
    sha2, fr2 = inst("long-term-notes")
    h.check(e.get("code") == 5026 and e.get("data") == {"reason": "source_moved"} and sha2 != sha
            and (fr2.get("result") or {}).get("ok"), "install-outcome source_moved -> re-inspect -> installs",
            f"{e} {fr2.get('error')}")
    h.admin("market install-outcome memory-garden scan:dangerous")
    sha, fr = inst("memory-garden")
    e = h.err(fr)
    e2 = h.err(_pm(ws, {"action": "install", "catalog_name": "memory-garden", "inspected_sha": sha, "force": True}))
    h.check(e.get("code") == 5026 and "Security scan blocked" in e.get("message", "") and "dangerous" in e["message"]
            and "data" not in e and e2.get("code") == 5026, "install-outcome scan:dangerous (force never helps)", str(e)[:200])
    h.admin("market install-outcome cron-helpers scan:caution")
    _, fr = inst("cron-helpers")
    h.check(any("Security scan" in w for w in (fr.get("result") or {}).get("warnings", [])),
            "install-outcome scan:caution at a catalog pin: accepted with a warning", str(fr)[:200])
    h.admin("market install-outcome odd-tool scan:caution")
    e = h.err(_pm(ws, {"action": "install", "identifier": "https://github.com/someone/odd-tool"}))
    fr2 = _pm(ws, {"action": "install", "identifier": "https://github.com/someone/odd-tool", "force": True})
    h.check(e.get("code") == 5026 and "caution" in e.get("message", "") and (fr2.get("result") or {}).get("ok"),
            "install-outcome scan:caution blocks a custom source until force", str(e)[:200])
    h.admin("market install-outcome backup-nudge fail")
    _, fr = inst("backup-nudge")
    h.check(h.err(fr).get("code") == 5026 and "Could not clone" in h.err(fr).get("message", ""), "install-outcome fail",
            str(fr)[:200])
    h.admin("market install-outcome trivia-night timeout hold=1.5")
    sha = _ok(h, ws, {"action": "inspect", "catalog_name": "trivia-night"}, "inspect trivia-night")["sha"]
    t0 = time.monotonic()
    try:
        _pm(ws, {"action": "install", "catalog_name": "trivia-night", "inspected_sha": sha}, timeout=0.6)
        h.check(False, "install-outcome timeout: no reply within the client timeout", "answered")
    except TimeoutError:
        h.check(True, "install-outcome timeout: no reply within the client timeout")
    rd, _ = _rows(h, ws, "default")
    h.check("trivia-night" in rd and rd["trivia-night"]["status"] == "enabled", "install-outcome timeout: re-list shows it")
    late = ws.wait(lambda f: "result" in f and f.get("result", {}).get("plugin_name") == "trivia-night", 5)
    h.check(late and time.monotonic() - t0 >= 1.4, "install-outcome timeout: the reply comes after hold=",
            f"{time.monotonic() - t0:.2f}s")

    h.admin("market update-outcome weather-brief consent_required")
    res = ws.call("plugins.manage", {"action": "update", "name": "weather-brief"})
    res2 = ws.call("plugins.manage", {"action": "update", "name": "weather-brief", "accept_capabilities": True})
    h.check(res.get("consent_required") and res.get("delta_lines") == ["tools: weather_brief_extra"]
            and res2.get("ok") and res2.get("unchanged") is False, "update-outcome consent_required", f"{res} {res2}")
    h.admin("market update-outcome home-lights scan:caution")
    res = ws.call("plugins.manage", {"action": "update", "name": "home-lights"})
    res2 = ws.call("plugins.manage", {"action": "update", "name": "home-lights", "force": True})
    h.check(res.get("scan_blocked") and res.get("scan_verdict") == "caution" and res2.get("ok"),
            "update-outcome scan:caution (force applies)", f"{res} {res2}")
    h.admin("market update-outcome note-sync scan:dangerous")
    res = ws.call("plugins.manage", {"action": "update", "name": "note-sync"})
    res2 = ws.call("plugins.manage", {"action": "update", "name": "note-sync", "force": True})
    h.check(res.get("scan_verdict") == "dangerous" and res2.get("scan_blocked") and res2.get("scan_verdict") == "dangerous",
            "update-outcome scan:dangerous (force never helps)", f"{res2}")
    h.admin("market update-outcome note-sync fail")
    e = h.err(_pm(ws, {"action": "update", "name": "note-sync"}))
    h.check(e.get("code") == 4021, "update-outcome fail -> 4021", str(e))

    for mode, want in (("agent", (True, False, None)), ("agent+desktop", (True, True, "recipe-box")),
                       ("desktop-only", (False, True, "recipe-box"))):
        h.admin(f"market inspect recipe-box {mode}")
        r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "recipe-box"})
        h.check((r.get("agent"), r.get("desktop"), r.get("desktop_name")) == want and r.get("ok"),
                f"inspect scenario {mode}", str(r))
    h.admin("market inspect recipe-box capabilities")
    r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "recipe-box"})
    h.check(r.get("capabilities", {}).get("declared") == ["conversation.cards", "llm.side_question"],
            "inspect scenario capabilities", str(r))
    # P-market: a consent given for the scenario's disclosure is recorded as granted (not the fixture's own list).
    h.admin("market inspect pdf-toolkit capabilities")
    r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "pdf-toolkit", "profile": "bumble"})
    res = _ok(h, ws, {"action": "install", "catalog_name": "pdf-toolkit", "inspected_sha": r.get("sha"),
                      "capability_consent": {"sha": r.get("sha"), "hash": (r.get("capabilities") or {}).get("hash")},
                      "profile": "bumble"}, "install with the scenario's capability consent")
    granted = [p.get("granted") for p in h.admin("state market bumble").get("profiles", {}).get("bumble", {}).get("plugins", [])
               if p.get("name") == "pdf-toolkit"]
    h.check(res.get("ok") and granted == [["conversation.cards", "llm.side_question"]],
            "consent for the capabilities scenario is recorded as granted", str(granted))
    h.admin("market inspect pdf-toolkit clear")
    h.admin("market inspect recipe-box insecure")
    r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "recipe-box"})
    h.check(r.get("insecure") is True and r.get("warnings"), "inspect scenario insecure", str(r))
    h.admin("market inspect recipe-box fail")
    r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "recipe-box"})
    h.check(r.get("ok") is False and r.get("error") and r.get("agent") is False, "inspect scenario fail", str(r))
    h.admin("market inspect recipe-box clear")
    h.admin("market inspect voice-studio desktop-only")
    r = ws.call("plugins.manage", {"action": "inspect", "catalog_name": "voice-studio"})
    e = h.err(_pm(ws, {"action": "install", "catalog_name": "voice-studio", "inspected_sha": r.get("sha"),
                       "profile": "default"}))
    h.check(r.get("agent") is False and e.get("code") == 5026, "inspect desktop-only: no install", str(e)[:120])
    h.admin("market inspect voice-studio clear")

    h.admin("market update-available pantry-tracker")
    rd, _ = _rows(h, ws, "default")
    _, dcat = _catalog(h)
    h.check(rd["pantry-tracker"]["update_available"] is True and _by_name(dcat)["pantry-tracker"]["update_available"],
            "update-available (catalog pin moves)")
    res = h.admin("market update-available tidy-files profile=bumble")
    rb, _ = _rows(h, ws, "bumble")
    h.check(res.get("git") == "tidy-files" and rb["tidy-files"].get("update_target"), "update-available (git target)",
            str(res))
    bad = h.admin_raw("market update-available nosuch-thing")
    h.check(not bad.get("ok"), "update-available unknown name -> ok:false", str(bad)[:120])

    res = h.admin("market many 300")
    st, body = _catalog(h)
    names = [e["name"] for e in body["entries"]]
    st2, body2 = _catalog(h)
    h.check(res.get("entries") == 342 and len(names) == 342 and names == [e["name"] for e in body2["entries"]]
            and len(set(names)) == 342, "many <n>: deterministic extra entries", str(res))
    h.admin("market many 0")
    h.check(len(_catalog(h)[1]["entries"]) == 42, "many 0 drops the generated batch")

    h.admin("market timing real")
    t0 = time.monotonic()
    ws.call("plugins.manage", {"action": "inspect", "catalog_name": "pdf-toolkit"})
    took = time.monotonic() - t0
    h.check(took >= 6.0 * h.speed * 0.9, "timing real: inspect takes ~6 s × speed", f"{took:.2f}s")
    h.admin("market timing fast")

    _drain(ws)
    res = h.admin("market plugin-request plugin=voice-studio name=status")
    srq = ws.wait(lambda f: f.get("method") == "plugin.request", 5)
    ws.send({"jsonrpc": "2.0", "id": srq["id"],
             "result": {"ok": False, "error": "Capiz has no desktop plugin halves"}})
    answers = []
    for _ in range(30):
        answers = h.admin("state market default").get("global", {}).get("plugin_requests", [])
        if answers:
            break
        time.sleep(0.05)
    h.check(res.get("sent", 0) >= 1 and srq["params"].get("plugin") == "voice-studio"
            and answers and answers[-1]["answer"] == {"ok": False, "error": "Capiz has no desktop plugin halves"},
            "plugin-request: server request sent, answer recorded", f"{res} {answers}")

    h.admin("market enable-refused focus-timer")
    e = h.err(_pm(ws, {"action": "toggle", "key": "focus-timer", "enable": True}))
    res = _ok(h, ws, {"action": "toggle", "key": "focus-timer", "enable": True}, "enable after refusal")
    h.check(e.get("code") == 5026 and "enable refused" in e.get("message", "") and res["plugin"]["status"] == "enabled",
            "enable-refused (one shot)", str(e))
    h.admin("market managed-config on profile=bumble")
    e1 = h.err(_pm(ws, {"action": "auto_update", "enable": False, "profile": "bumble"}))
    e2 = h.err(_pm(ws, {"action": "settings", "key": "inbox-digest", "values": {"max_items": 3}, "profile": "bumble"}))
    st, body = h.rest("PUT", "/api/dashboard/plugins/auto-update?profile=bumble", profile="bumble", body={"enabled": True})
    h.check(e1.get("code") == 4021 and e2.get("code") == 4021 and st == 400, "managed-config on -> 4021 / 400",
            f"{e1} {e2} {st}")
    h.admin("market managed-config off profile=bumble")
    bad = h.admin_raw("market frobnicate")
    h.check(not bad.get("ok") and "install-outcome" in bad.get("error", ""), "unknown verb -> ok:false with usage")
    bad = h.admin_raw("market install-outcome x sideways")
    h.check(not bad.get("ok"), "bad outcome -> ok:false")

    # REST twins (the page uses the RPC; the dashboard twins exist for completeness)
    st, body = h.rest("GET", "/api/dashboard/plugins/auto-update")
    st2, body2 = h.rest("PUT", "/api/dashboard/plugins/auto-update", body={"enabled": False})
    st3, body3 = h.rest("PUT", "/api/dashboard/plugins/auto-update", body={"enabled": "yes"})
    h.check(st == 200 and body["auto_apply"] is True and st2 == 200 and body2["auto_apply"] is False and st3 == 422,
            "REST auto-update GET/PUT", f"{body} {body2} {st3}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/install?profile=bumble", profile="bumble",
                      body={"identifier": "", "catalog_name": "weather-brief"})
    h.check(st == 200 and body.get("ok") and "after_install_path" not in body, "REST install strips after_install_path",
            f"{st} {str(body)[:120]}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/install", body={"identifier": "", "catalog_name": "future-lab"})
    h.check(st == 400 and "needs Hermes" in body.get("detail", ""), "REST install refusal -> 400 detail", f"{st} {body}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/install", body={"identifier": ""})
    h.check(st == 400 and body == {"detail": "Provide an identifier or a catalog_name."}, "REST install without source",
            f"{st} {body}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/pantry-tracker/disable")
    st2, body2 = h.rest("POST", "/api/dashboard/agent-plugins/nosuch/enable")
    h.check(st == 200 and body.get("ok") and st2 == 400, "REST enable/disable", f"{st} {body} {st2}")
    h.admin("market update-outcome pantry-tracker consent_required")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/pantry-tracker/update", body={})
    h.check(st == 200 and body.get("consent_required"), "REST update: consent_required is a 200 result", f"{st} {body}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/pantry-tracker/update", body={"accept_capabilities": True})
    h.check(st == 200 and body.get("ok"), "REST update with accept_capabilities", f"{st} {str(body)[:120]}")
    st, body = h.rest("DELETE", "/api/dashboard/agent-plugins/pantry-tracker")
    st2, body2 = h.rest("DELETE", "/api/dashboard/agent-plugins/..%2Fetc")
    h.check(st == 200 and body == {"ok": True, "name": "pantry-tracker"} and st2 == 400, "REST remove (+ invalid name)",
            f"{st} {body} {st2} {body2}")
    st, body = h.rest("POST", "/api/dashboard/agent-plugins/update-all", body={})
    st2, body2 = h.rest("GET", "/api/dashboard/plugins/rescan")
    h.check(st == 200 and set(body) == {"results", "skipped", "current"} and body2 == {"ok": True, "count": 2},
            "REST update-all and rescan", f"{st} {body2}")
    e = h.err(_pm(ws, {"action": "install_desktop", "catalog_name": "voice-studio"}))
    h.check(e.get("code") == 5026, "install_desktop (Capiz must never send it) is refused", str(e))
    r = ws.call("plugins.manage", {"action": "onboarding"})
    h.check([x["name"] for x in r.get("onboarding", [])] == ["weather-brief"], "onboarding (not used by Capiz)", str(r))

    # 6. empty mode --------------------------------------------------------------------------------
    h.admin("empty market on")
    rd, res_d = _rows(h, ws, "default")
    rb, res_b = _rows(h, ws, "bumble")
    _, dcat = _catalog(h)
    _, dd = h.rest("GET", f"{DASH}?profile=default")
    state = h.admin("state market")
    h.check(res_d["user_count"] == 0 and res_b["user_count"] == 0 and set(rd) == {"kanban", "spotlight-search", "quicknotes"}
            and len(dcat["entries"]) == 42 and {e["name"] for e in dcat["entries"] if e["installed"]} == {"spotlight-search"}
            and [x["name"] for x in dd] == ["kanban", "trophy-shelf"] and state.get("empty") is True
            and ws.call("plugins.manage", {"action": "auto_update"})["auto_apply"] is False,
            "empty mode: only bundled plugins, catalog still shipped", f"{sorted(rd)} {res_b['user_count']}")
    h.admin("empty market off")
    rd, res_d = _rows(h, ws, "default")
    h.check(res_d["user_count"] == 7, "empty off reseeds", str(res_d["user_count"]))

    # 7. RPC contract rules ------------------------------------------------------------------------
    e = h.err(_pm(ws, {"action": "list", "bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for plugins.manage: bogus: Extra inputs are not permitted"),
            "plugins.manage unknown key -> 4000, no data", str(e))
    e = h.err(_pm(ws, {"action": "frobnicate"}))
    h.check(e.get("code") == 4017 and e.get("message") == "unknown plugins action: frobnicate", "unknown action -> 4017",
            str(e))
    e = h.err(ws.request("plugins.catalog.lookup", {"name": "x", "extra": True}))
    h.check(e.get("code") == 4000 and "data" not in e, "plugins.catalog.lookup unknown key -> 4000", str(e))
    e = h.err(ws.request("plugins.list", {"profile": "bumble"}))
    h.check(e.get("code") == 4001 and (e.get("data") or {}).get("reason") == "invalid_params",
            "plugins.list (authority, no params) given profile -> 4001 invalid_params", str(e))
    r = ws.call("plugins.list", {})
    h.check({p["name"] for p in r.get("plugins", [])} >= {"weather-brief", "kanban"} and "toolsets" in r
            and "portable_mcp_servers" in r, "plugins.list answers for the host", str(r)[:160])
    e = h.err(_pm(ws, {"action": "list", "profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch", str(e))
    r = ws.call("plugins.manage", {"profile": "bumble"})
    h.check("plugins" in r and any(p["name"] == "voice-studio" for p in r["plugins"]), "action defaults to list (bumble)")
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("market" in stats["loaded"] and {"plugins.manage", "plugins.catalog.lookup", "plugins.list"} <= set(stats["rpcs"]),
            "stats list the module", str(stats)[:200])
