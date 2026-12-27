"""Test for ``tools.py`` (Stage 2 Tools page mock): ``run(h)`` talks only over the wire.

Run: ``selftest.py --tag m-tools --only control,rest,profiles,stage2 --stage2 tools``.
Covers the seven points of mock-architecture §2.5: both profiles with different fixtures; a ticket for one
profile naming the other → 403 (query and body); mutations with a re-read (toggle + install-on-enable,
provider, model, env keys, post-setup, terminal backend, Computer Use grant) and the absence of any global event
(Hermes has none for this group, skills-tools §1.4); faults on module routes and verbs; every admin verb of
BUILD-PLAN §6 (computer-use states, post-setup fail, backend unavailable, managed-config) plus the extra ones;
empty mode; RPC rules (legacy unknown key → 4000 without data, the profile-less legacy verbs tools.list and
toolsets.list given ``profile`` → 4000, authority refusals for tools.show, and tools.configure writing the launch
profile whatever ``profile`` says).
"""
from __future__ import annotations

import time

TS = "/api/tools/toolsets"
TB = "/api/tools/terminal"
CU = "/api/tools/computer-use"
ROW_KEYS = {"name", "label", "description", "platform", "platform_label", "enabled", "available", "configured", "tools"}
CU_KEYS = ["platform", "platform_supported", "installed", "version", "ready", "can_grant", "checks", "source", "error",
           "accessibility", "screen_recording", "screen_recording_capturable"]
PROV_KEYS = ["name", "badge", "tag", "env_vars", "post_setup", "requires_nous_auth", "managed_nous_feature",
             "is_active", "status"]


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


# Events other groups own (another module's delayed event may still be in flight when this test runs).
OTHER_EVENTS = {"sessions.changed", "cron.changed", "skills.changed", "platforms.changed", "pairing.changed",
                "connection.update", "model_catalog.changed", "gateway.ready", "projects.changed"}


def _no_event(ws, wait: float = 0.4) -> list:
    """Events this group could have caused within *wait* seconds (Hermes has none for toolsets, terminal backend
    or Computer Use, so this should stay empty)."""
    got = []
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        try:
            frame = ws.recv_json(max(0.05, deadline - time.monotonic()))
        except TimeoutError:
            break
        etype = frame["params"].get("type") if frame.get("method") == "event" else None
        if etype and etype not in OTHER_EVENTS and not etype.startswith("plugin."):
            got.append(etype)
    return got


def _rows(h, profile):
    st, body = h.rest("GET", f"{TS}?profile={profile}", profile=profile)
    return st, (body if isinstance(body, list) else [])


def _by(rows):
    return {r["name"]: r for r in rows}


def _cfg(h, name, profile="default"):
    return h.rest("GET", f"{TS}/{name}/config?profile={profile}", profile=profile)


def _prov(cfg, name):
    return next((p for p in cfg.get("providers", []) if p["name"] == name), {})


def _poll(h, name, profile="default", timeout=15.0):
    """Poll an action until it ends; (status, body) of the last poll."""
    deadline = time.monotonic() + timeout
    st, body = 0, {}
    while time.monotonic() < deadline:
        st, body = h.rest("GET", f"/api/actions/{name}/status?profile={profile}", profile=profile)
        if st != 200 or not body.get("running"):
            return st, body
        time.sleep(0.08)
    return st, body


def _toggle(h, name, enabled, profile="default", **kw):
    return h.rest("PUT", f"{TS}/{name}?profile={profile}", profile=profile, body={"enabled": enabled, **kw})


def run(h):
    h.admin("reset tools")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty tools off")
        h.admin("jobs manual off")
        h.admin("jobs release tools-post-setup")
        h.admin("reset tools")


def _run(h):
    # 1. both profiles, different fixtures ------------------------------------------------------
    st_d, d = _rows(h, "default")
    st_b, b = _rows(h, "bumble")
    dn, bn = _by(d), _by(b)
    h.check(st_d == 200 and st_b == 200 and len(d) == 28 and len(b) == 25, "default 28 rows, bumble 25",
            f"{st_d} {len(d)} / {st_b} {len(b)}")
    h.check(all(set(r) == ROW_KEYS for r in d + b), "rows carry exactly the toolset keys", str(d[:1]))
    h.check([r["name"] for r in d[:3]] == ["web", "browser", "terminal"] and d[21]["name"] == "computer_use"
            and not {"context_engine", "discord", "discord_admin"} & set(dn),
            "built-ins in Hermes' order without the unlisted three", str([r["name"] for r in d][:24]))
    h.check({"moa", "yuanbao"} <= set(dn) and "garden_sensors" in dn and "garden_sensors" not in bn
            and "messaging" in bn and "messaging" not in dn, "plugin toolsets differ per profile (hidden names kept)",
            f"{sorted(set(dn) - set(bn))} / {sorted(set(bn) - set(dn))}")
    h.check(all(r["platform"] == "cli" and r["platform_label"] == "CLI" and r["available"] == r["enabled"]
                for r in d + b), "platform cli/CLI, available == enabled")
    h.check(dn["web"]["label"] == "Web search & reading" and dn["moa"]["label"] == "Model panel"
            and dn["vision"]["label"] == "Image understanding", "labels lose their emoji prefix",
            f"{dn['web']['label']!r} {dn['moa']['label']!r} {dn['vision']['label']!r}")
    h.check(dn["stt"]["tools"] == [] and dn["stt"]["enabled"] is True and bn["stt"]["enabled"] is False,
            "stt is config-only (no tools; its own enabled flag)", f"{dn['stt']} / {bn['stt']}")
    h.check(dn["kanban"]["enabled"] and not bn["kanban"]["enabled"] and not dn["browser"]["enabled"]
            and bn["browser"]["enabled"] and dn["computer_use"]["enabled"] and not bn["computer_use"]["enabled"],
            "enabled sets differ (kanban on in default, browser off, computer_use off in bumble)")
    h.check(dn["web"]["tools"] == ["web_extract", "web_search"], "tools sorted", str(dn["web"]["tools"]))
    h.check(any(not r["configured"] for r in d) and any(r["configured"] for r in d)
            and not bn["homeassistant"]["configured"] and dn["homeassistant"]["configured"]
            and dn["vision"]["configured"] and not bn["vision"]["configured"] and not dn["x_search"]["configured"],
            "configured mixed (keys, vision model, sign-ins)")

    st, tb_d = h.rest("GET", f"{TB}/backends?profile=default")
    st2, tb_b = h.rest("GET", f"{TB}/backends?profile=bumble", profile="bumble")
    bd = {r["name"]: r for r in tb_d.get("backends", [])}
    bb = {r["name"]: r for r in tb_b.get("backends", [])}
    h.check(st == 200 and tb_d.get("active") == "local" and list(bd) == ["local", "docker", "modal", "daytona", "ssh",
                                                                         "labvm"]
            and all(set(r) == {"name", "label", "description", "active", "status", "detail"} for r in bd.values()),
            "terminal backends (default) incl. a plugin backend", f"{st} {tb_d}")
    h.check(bd["local"]["status"] == "ready" and bd["local"]["active"]
            and bd["docker"]["status"] == "needs_setup" and bd["docker"]["detail"].startswith("Docker CLI not found")
            and bd["labvm"]["status"] == "unavailable" and bd["ssh"]["status"] == "needs_setup",
            "ready / needs_setup / unavailable rows", str(bd))
    h.check(st2 == 200 and "labvm" not in bb and bb["ssh"]["status"] == "ready"
            and bb["ssh"]["detail"] == "hermes@homelab.invalid", "bumble: no plugin backend, SSH configured",
            str(bb.get("ssh")))

    st, c = _cfg(h, "file")
    h.check(st == 200 and c == {"name": "file", "has_category": False, "providers": [], "active_provider": None},
            "config of a no-category toolset", f"{st} {c}")
    st, c = _cfg(h, "nope")
    h.check(st == 400 and c == {"detail": "Unknown toolset: nope"}, "config: unknown toolset -> 400", f"{st} {c}")
    st, web = _cfg(h, "web")
    managed = _prov(web, "Nous subscription (managed)")
    h.check(st == 200 and list(web)[:4] == ["name", "has_category", "providers", "active_provider"]
            and web["active_provider"] == "Lantern Search" and web["active_search_backend"] == "lantern"
            and web["active_extract_backend"] == "lantern" and web["search_via_nous"] is False
            and "web.backend" in web.get("selection_keys", []), "web config (default)", f"{st} {str(web)[:300]}")
    h.check(list(managed)[:9] == PROV_KEYS and managed.get("status") == "needs_auth"
            and managed.get("auth_detail") == "not_entitled" and managed.get("requires_nous_auth") is True
            and managed.get("web_backend") == "lantern" and managed.get("capabilities") == ["search", "extract"],
            "managed row: needs_auth / not_entitled, provider key order", str(managed))
    lantern = _prov(web, "Lantern Search")
    h.check(lantern.get("status") == "ready" and lantern.get("is_active") is True
            and lantern["env_vars"][0] == {"key": "LANTERN_API_KEY", "prompt": "Lantern API key",
                                           "url": "https://lantern.invalid/account/keys", "default": None,
                                           "is_set": True}
            and _prov(web, "PageHarbor").get("capabilities") == ["extract"]
            and _prov(web, "PageHarbor").get("status") == "needs_keys"
            and _prov(web, "Quiet search").get("status") == "ready", "web rows: ready / needs_keys / keyless",
            str(lantern))
    st, web_b = _cfg(h, "web", "bumble")
    h.check(st == 200 and web_b["active_provider"] is None and web_b["active_search_backend"] == "quietsearch"
            and web_b["active_extract_backend"] is None
            and _prov(web_b, "Nous subscription (managed)").get("auth_detail") == "signed_out",
            "web config (bumble): auto search, signed out", str(web_b)[:300])
    st, tts = _cfg(h, "tts")
    spark = _prov(tts, "Spark voices")
    h.check(st == 200 and all("tts_provider" in p for p in tts["providers"]) and spark.get("status") == "needs_auth"
            and spark.get("alt_env_vars", [{}])[0].get("key") == "SPARK_API_KEY" and "auth_detail" not in spark
            and _prov(tts, "Nous subscription (managed)").get("status") == "ready"
            and tts["active_provider"] == "Capiz voices", "tts: voice marker, alt_env_vars, managed ready",
            str(tts)[:300])
    st, stt = _cfg(h, "stt")
    st2, stt_b = _cfg(h, "stt", "bumble")
    h.check(st == 200 and stt.get("stt_auto_provider") == "local" and stt["active_provider"] is None
            and all("stt_provider" in p for p in stt["providers"]) and stt_b.get("stt_auto_provider") == "swiftscribe"
            and stt_b["active_provider"] == "Swift transcribe"
            and _prov(stt_b, "Swift transcribe").get("status") == "needs_keys",
            "stt: stt_auto_provider; an active row that needs keys", f"{stt.get('stt_auto_provider')} {stt_b}")
    st, br = _cfg(h, "browser")
    h.check(st == 200 and _prov(br, "Local Chromium").get("status") == "needs_setup"
            and _prov(br, "Light engine").get("status") == "ready" and br["active_provider"] == "Light engine",
            "browser: needs_setup (not installed) and ready rows", str(br)[:300])

    st, m = h.rest("GET", f"{TS}/image_gen/models?profile=default")
    h.check(st == 200 and m.get("has_models") and m.get("provider") == "Pixel Forge" and m.get("plugin") == "pixelforge"
            and m.get("current") == "pf-detail-2" and m.get("default") == "pf-quick-1"
            and set(m["models"][0]) == {"id", "display", "speed", "strengths", "price"}, "image models (default)",
            f"{st} {m}")
    st, m = h.rest("GET", f"{TS}/image_gen/models?profile=bumble", profile="bumble")
    h.check(st == 200 and m == {"name": "image_gen", "has_models": False, "models": [], "current": None,
                                "default": None}, "image models (bumble, nothing active) -> empty shape", f"{st} {m}")
    st, m = h.rest("GET", f"{TS}/video_gen/models?provider=Clipworks&profile=bumble", profile="bumble")
    h.check(st == 200 and m.get("plugin") == "clipworks" and m.get("current") is None and len(m["models"]) == 2,
            "video models of a named, inactive row", f"{st} {m}")
    st, m = h.rest("GET", f"{TS}/web/models")
    h.check(st == 200 and m.get("has_models") is False and m.get("name") == "web", "no catalog -> empty shape", str(m))

    st, cu = h.rest("GET", f"{CU}/status?profile=bumble", profile="bumble")
    h.check(st == 200 and list(cu) == CU_KEYS and cu["platform"] == "darwin" and cu["installed"] is True
            and cu["ready"] is False and cu["can_grant"] is True and cu["accessibility"] is False
            and any(c["status"] == "fail" for c in cu["checks"]), "computer use: installed, not granted (key order)",
            str(cu))

    # 2. a ticket for one profile naming the other -> 403 ----------------------------------------
    st, body = h.rest("GET", f"{TS}?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble -> 403",
            f"{st} {body}")
    st, _ = h.rest("PUT", f"{TS}/web", profile="default", body={"enabled": False, "profile": "bumble"})
    h.check(st == 403, "body profile naming another home -> 403", str(st))
    st, _ = h.rest("GET", f"{TB}/backends", ticket=None)
    h.check(st == 401, "no ticket -> 401", str(st))

    # 3. mutations: change, no event, re-read -------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    st, res = _toggle(h, "browser", True)
    h.check(st == 200 and res == {"ok": True, "name": "browser", "platform": "cli", "enabled": True,
                                  "post_setup_started": "chromium"},
            "enable browser -> install-on-enable starts the Chromium post-setup", f"{st} {res}")
    h.check(_no_event(ws) == [], "no global event after a toolset write (as Hermes)")
    st, act = _poll(h, "tools-post-setup")
    h.check(st == 200 and act.get("exit_code") == 0 and act["lines"][-1] == "Done: chromium is ready.",
            "tools-post-setup action finishes", f"{st} {act}")
    _, br = _cfg(h, "browser")
    _, d2 = _rows(h, "default")
    _, b2 = _rows(h, "bumble")
    h.check(_prov(br, "Local Chromium").get("status") == "ready" and _by(d2)["browser"]["enabled"],
            "re-read: browser on, Chromium ready", str(_prov(br, "Local Chromium")))
    h.check(_by(b2)["browser"]["enabled"] and not _by(b2)["computer_use"]["enabled"], "bumble untouched")
    st, res = _toggle(h, "browser", False)
    st2, res2 = _toggle(h, "browser", True)
    h.check(st == 200 and res["post_setup_started"] is None and res2["post_setup_started"] is None,
            "disable / re-enable with everything installed -> nothing started", f"{res} {res2}")
    st, res = _toggle(h, "stt", False)
    _, d3 = _rows(h, "default")
    h.check(st == 200 and res["post_setup_started"] is None and _by(d3)["stt"]["enabled"] is False,
            "stt toggles its own flag (no install)", f"{st} {res}")
    st, body = _toggle(h, "nope", True)
    h.check(st == 400 and body == {"detail": "Unknown toolset: nope"}, "toggle: unknown toolset -> 400", f"{st} {body}")
    st, body = _toggle(h, "spotify", True, "bumble")
    h.check(st == 400 and body == {"detail": "Unknown toolset: spotify"}, "plugin toolsets are per profile",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/web", body={"enable": True})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "enabled"], "toggle: missing field -> 422", str(body))
    st, body = h.rest("PUT", f"{TS}/web", body={"enabled": "maybe"})
    h.check(st == 422 and body["detail"][0]["type"] == "bool_parsing", "toggle: bad bool -> 422", str(body))
    st, res = h.rest("PUT", f"{TS}/web", body={"enabled": "off"})
    _, d4 = _rows(h, "default")
    h.check(st == 200 and res["enabled"] is False and not _by(d4)["web"]["enabled"], "lax bool 'off' accepted",
            f"{st} {res}")
    _toggle(h, "web", True)

    # provider picks
    st, res = h.rest("PUT", f"{TS}/web/provider", body={"provider": "PageHarbor", "capability": "extract"})
    h.check(st == 200 and res == {"ok": True, "name": "web", "provider": "PageHarbor",
                                  "written": {"web.extract_backend": "pageharbor"}, "capability": "extract"},
            "per-capability pick writes web.extract_backend", f"{st} {res}")
    _, web = _cfg(h, "web")
    h.check(web["active_extract_backend"] == "pageharbor" and web["active_search_backend"] == "lantern",
            "re-read: extract backend changed only", str(web)[:200])
    st, body = h.rest("PUT", f"{TS}/web/provider", body={"provider": "Quiet search", "capability": "extract"})
    h.check(st == 400 and body == {"detail": "Quiet search does not support extract"}, "capability not supported",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/tts/provider", body={"provider": "Breeze voices", "capability": "search"})
    h.check(st == 400 and body == {"detail": "capability selection is only supported for the web toolset"},
            "capability on a non-web toolset", f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/web/provider", body={"provider": "Lantern Search", "capability": "both"})
    h.check(st == 400 and body == {"detail": "Unknown capability: 'both' (expected 'search' or 'extract')"},
            "unknown capability", f"{st} {body}")
    st, res = h.rest("PUT", f"{TS}/web/provider", body={"provider": "Nous subscription (managed)"})
    h.check(st == 200 and res.get("written") == {"web.backend": "nous"} and res.get("needs_nous_auth") is True
            and res.get("feature") == "web", "managed pick without entitlement: needs_nous_auth + feature",
            f"{st} {res}")
    _, web = _cfg(h, "web")
    h.check(web["active_provider"] == "Nous subscription (managed)" and web["search_via_nous"] is True
            and web["active_search_backend"] == "lantern" and web["extract_via_nous"] is False,
            "re-read: managed row active, search rides the Nous gateway", str(web)[:300])
    st, res = h.rest("PUT", f"{TS}/browser/provider", body={"provider": "Cloudtab"})
    h.check(st == 200 and res.get("written") == {"browser.engine": None, "browser.provider": "cloudtab"},
            "written reports removed keys as null", f"{st} {res}")
    st, body = h.rest("PUT", f"{TS}/web/provider", body={"provider": "Nope"})
    h.check(st == 400 and body == {"detail": "Unknown provider 'Nope' for toolset 'web'"}, "unknown provider",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/file/provider", body={"provider": "x"})
    h.check(st == 400 and body == {"detail": "'Toolset has no configurable category: file'"},
            "no category (KeyError text, quotes kept)", f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/web/provider", body={})
    h.check(st == 422 and body["detail"][0]["loc"] == ["body", "provider"], "provider: missing field -> 422", str(body))

    # model picks
    st, res = h.rest("PUT", f"{TS}/image_gen/model", body={"model": "pf-photo-3"})
    _, m = h.rest("GET", f"{TS}/image_gen/models")
    h.check(st == 200 and res == {"ok": True, "name": "image_gen", "model": "pf-photo-3", "plugin": "pixelforge"}
            and m.get("current") == "pf-photo-3", "model pick + re-read", f"{st} {res} {m.get('current')}")
    for body_, detail, label in (
            ({"model": "nope"}, "Unknown model 'nope' for backend 'pixelforge'", "unknown model"),
            ({"model": "  "}, "model is required", "blank model")):
        st, body = h.rest("PUT", f"{TS}/image_gen/model", body=body_)
        h.check(st == 400 and body == {"detail": detail}, f"model: {label} -> 400", f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/web/model", body={"model": "x"})
    h.check(st == 400 and body == {"detail": "Toolset has no model catalog: web"}, "model: no catalog -> 400",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/image_gen/model?profile=bumble", profile="bumble", body={"model": "pf-quick-1"})
    h.check(st == 400 and body == {"detail": "No model-capable backend is active for image_gen"},
            "model: nothing active -> 400", f"{st} {body}")
    st, res = h.rest("PUT", f"{TS}/image_gen/model?profile=bumble", profile="bumble",
                     body={"model": "sketch-watercolor", "provider": "Sketchbook"})
    h.check(st == 200 and res.get("plugin") == "sketchbook", "model of a named row", f"{st} {res}")

    # env keys
    secret = h.secret("lantern-mock-" + "7d1e0c9b44")
    st, res = h.rest("PUT", f"{TS}/web/env?profile=bumble", profile="bumble",
                     body={"env": {"LANTERN_API_KEY": secret, "PAGEHARBOR_API_KEY": "  "}})
    h.check(st == 200 and res.get("saved") == ["LANTERN_API_KEY"] and res.get("skipped") == ["PAGEHARBOR_API_KEY"]
            and res.get("is_set", {}).get("LANTERN_API_KEY") is True
            and res["is_set"].get("PAGEHARBOR_API_KEY") is False and "READER_BASE_URL" in res["is_set"],
            "env save: saved / skipped / is_set", f"{st} {res}")
    _, web_b = _cfg(h, "web", "bumble")
    h.check(_prov(web_b, "Lantern Search").get("status") == "ready"
            and _prov(web_b, "Lantern Search")["env_vars"][0]["is_set"] is True, "re-read: key set, row ready")
    h.check(secret not in str(h.admin("state tools bumble")), "state dump never holds the key")
    st, body = h.rest("PUT", f"{TS}/web/env", body={"env": {"NOT_A_KEY": "x", "ALSO_NOT": "y"}})
    h.check(st == 400 and body == {"detail": "Unknown env var(s) for toolset web: ALSO_NOT, NOT_A_KEY"},
            "env: undeclared keys -> 400", f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/tts/env", body={"env": {"SPARK_API_KEY": "x"}})
    h.check(st == 400 and "SPARK_API_KEY" in body.get("detail", ""), "env: alt_env_vars are not declared keys",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/image_gen/env?profile=bumble", profile="bumble",
                      body={"env": {"PIXELFORGE_API_KEY": "pf-" + "x" * 20}})
    h.check(st == 409 and "managed by your administrator" in body.get("detail", ""), "env: locked key -> 409",
            f"{st} {body}")
    st, body = h.rest("PUT", f"{TS}/browser/env?profile=bumble", profile="bumble", body={"env": "nope"})
    h.check(st == 422 and body["detail"][0]["type"] == "dict_type", "env: not a dict -> 422", str(body))

    # post-setup (direct) and the -p rule
    st, body = h.rest("POST", f"{TS}/tts/post-setup", body={"key": "nope"})
    h.check(st == 400 and body == {"detail": "Unknown post-setup key: nope"}, "post-setup: unknown key -> 400",
            f"{st} {body}")
    st, res = h.rest("POST", f"{TS}/tts/post-setup?profile=bumble", profile="bumble", body={"key": "spark_signin"})
    h.check(st == 200 and res.get("name") == "tools-post-setup" and res.get("key") == "spark_signin"
            and isinstance(res.get("pid"), int), "post-setup spawn answer", f"{st} {res}")
    _poll(h, "tools-post-setup", "bumble")
    _, tts_b = _cfg(h, "tts", "bumble")
    _, tts_d = _cfg(h, "tts")
    h.check(_prov(tts_b, "Spark voices").get("status") == "ready"
            and _prov(tts_d, "Spark voices").get("status") == "needs_auth", "a named profile gets the sign-in (-p)")
    h.admin("reset tools")
    st, res = h.rest("POST", f"{TS}/tts/post-setup", profile="bumble", body={"key": "spark_signin"})
    _poll(h, "tools-post-setup", "bumble")
    _, tts_b = _cfg(h, "tts", "bumble")
    _, tts_d = _cfg(h, "tts")
    h.check(st == 200 and _prov(tts_b, "Spark voices").get("status") == "needs_auth"
            and _prov(tts_d, "Spark voices").get("status") == "ready",
            "no profile named: the child has no -p and signs in the launch profile", f"{st} {res}")
    h.admin("reset tools")

    # terminal backend
    st, res = h.rest("PUT", f"{TB}/backend", body={"backend": " Docker "})
    _, tb = h.rest("GET", f"{TB}/backends")
    h.check(st == 200 and res == {"ok": True, "backend": "docker"} and tb.get("active") == "docker"
            and next(r for r in tb["backends"] if r["name"] == "docker")["active"], "terminal pick + re-read",
            f"{st} {res} {tb.get('active')}")
    st, body = h.rest("PUT", f"{TB}/backend", body={"backend": "Nope"})
    h.check(st == 400 and body == {"detail": "Unknown terminal backend: 'Nope'. Use one of: daytona, docker, labvm, "
                                             "local, modal, ssh"}, "terminal: unknown -> 400", f"{st} {body}")
    st, body = h.rest("PUT", f"{TB}/backend?profile=bumble", profile="bumble", body={"backend": "labvm"})
    h.check(st == 400 and "labvm" not in body.get("detail", "x").split("Use one of:")[1],
            "terminal: plugin backends are per profile", f"{st} {body}")
    _, tb_b = h.rest("GET", f"{TB}/backends?profile=bumble", profile="bumble")
    h.check(tb_b.get("active") == "local", "bumble backend untouched", str(tb_b.get("active")))

    # Computer Use grant
    st, res = h.rest("POST", f"{CU}/permissions/grant")
    h.check(st == 200 and res.get("name") == "computer-use-grant" and res.get("ok") is True, "grant spawn answer",
            f"{st} {res}")
    st, act = _poll(h, "computer-use-grant")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(act.get("exit_code") == 0 and act["lines"][-1] == "Permissions granted." and cu["ready"] is True
            and cu["accessibility"] is True and cu["screen_recording"] is True and cu["source"] is not None,
            "grant finishes -> status ready", f"{act} {cu}")
    ws.close()

    # 4. faults on module routes and verbs ---------------------------------------------------------
    h.admin(f"fail rest GET {TS} 500 times=1 detail=boom")
    st, body = h.rest("GET", TS)
    h.check(st == 500 and body == {"detail": "boom"}, "fail rest on the toolsets route", f"{st} {body}")
    st, _ = h.rest("GET", TS)
    h.check(st == 200, "fault used up", str(st))
    h.admin(f"fail rest PUT {TS}/{{name}} 409 times=1 detail=busy")
    st, body = _toggle(h, "web", False)
    h.check(st == 409 and body == {"detail": "busy"}, "fail rest by template", f"{st} {body}")
    h.admin(f"delay rest {TB}/backends 0.4")
    t0 = time.monotonic()
    st, _ = h.rest("GET", f"{TB}/backends")
    h.check(st == 200 and time.monotonic() - t0 >= 0.35, "delay rest on a module route", f"{time.monotonic() - t0:.2f}")
    h.admin("clear")
    ws = h.ws()
    h.admin("fail rpc tools.list 5031 message=boom")
    e = h.err(ws.request("tools.list", {}))
    h.check(e.get("code") == 5031 and e.get("message") == "boom" and "data" not in e, "fail rpc on a module verb",
            str(e))
    h.admin("clear")

    # 5. admin scenarios ---------------------------------------------------------------------------
    h.admin("tools computer-use unsupported")
    _, cu = h.rest("GET", f"{CU}/status")
    st, body = h.rest("POST", f"{CU}/permissions/grant")
    h.check(cu["platform_supported"] is False and cu["installed"] is False and cu["can_grant"] is False
            and st == 400 and body == {"detail": "Computer Use permission grants are a macOS concept."},
            "computer-use unsupported: card state, grant 400", f"{cu} {st} {body}")
    h.admin("tools computer-use missing")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(cu["platform"] == "darwin" and cu["installed"] is False and cu["ready"] is None and cu["can_grant"] is True
            and cu["checks"] == [], "computer-use missing", str(cu))
    _, cuc = _cfg(h, "computer_use")
    h.check(_prov(cuc, "Helper app on this Mac").get("status") == "needs_setup", "missing helper -> needs_setup row")
    st, res = h.rest("POST", f"{CU}/permissions/grant")
    st2, act = _poll(h, "computer-use-grant")
    h.check(act.get("exit_code") == 2, "grant without the helper exits 2", str(act))
    _toggle(h, "computer_use", False)
    st, res = _toggle(h, "computer_use", True)
    h.check(res.get("post_setup_started") == "cua_driver", "enable computer_use with the helper missing -> install",
            str(res))
    _poll(h, "tools-post-setup")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(cu["installed"] is True and cu["ready"] is False, "after the install: needs grant", str(cu))
    h.admin("tools computer-use error")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(cu["error"] == "cua-driver permissions status timed out" and cu["ready"] is None
            and cu["accessibility"] is None and cu["checks"], "computer-use error", str(cu))
    h.admin("tools computer-use ready")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(cu["ready"] is True and cu["screen_recording_capturable"] is True, "computer-use ready", str(cu))
    h.admin("tools computer-use needs-grant")
    h.admin("tools grant deny")
    h.rest("POST", f"{CU}/permissions/grant")
    st, act = _poll(h, "computer-use-grant")
    _, cu = h.rest("GET", f"{CU}/status")
    h.check(act.get("exit_code") == 1 and cu["ready"] is False, "grant deny: exit 1, still not granted",
            f"{act} {cu.get('ready')}")

    h.admin("tools installed chromium off")
    h.admin("tools post-setup fail")
    _toggle(h, "browser", False)
    st, res = _toggle(h, "browser", True)
    st2, act = _poll(h, "tools-post-setup")
    _, br = _cfg(h, "browser")
    h.check(res.get("post_setup_started") == "chromium" and act.get("exit_code") == 1
            and act["lines"][-1].startswith("error:") and _prov(br, "Local Chromium").get("status") == "needs_setup",
            "post-setup fail: exit 1 with an error line, still not installed", f"{res} {act}")
    h.admin("tools post-setup spawn-fail")
    st, body = h.rest("POST", f"{TS}/browser/post-setup", body={"key": "chromium"})
    h.check(st == 500 and body.get("detail", "").startswith("Failed to run post-setup:"),
            "post-setup spawn-fail: POST -> 500", f"{st} {body}")
    h.admin("tools post-setup spawn-fail")
    _toggle(h, "browser", False)
    st, res = _toggle(h, "browser", True)
    h.check(st == 200 and res.get("post_setup_started") is None and res.get("enabled") is True,
            "spawn failure never fails the toggle", f"{st} {res}")
    h.admin("tools post-setup slow")
    h.rest("POST", f"{TS}/browser/post-setup", body={"key": "chromium"})
    time.sleep(0.6)
    st, mid = h.rest("GET", "/api/actions/tools-post-setup/status")
    st2, act = _poll(h, "tools-post-setup", timeout=20)
    h.check(mid.get("running") is True and act.get("exit_code") == 0, "post-setup slow: still running, then done",
            f"{mid} {act}")
    h.admin("tools post-setup ok")
    h.admin("jobs hold tools-post-setup")
    h.rest("POST", f"{TS}/tts/post-setup", body={"key": "local_voice"})
    st, held = _poll(h, "tools-post-setup", timeout=1.5)
    h.check(held.get("running") is True, "jobs hold keeps a post-setup running (Activity sheet state)", str(held))
    h.admin("jobs release tools-post-setup")
    _poll(h, "tools-post-setup")

    h.admin("tools backend docker unavailable detail=engine-crashed")
    _, tb = h.rest("GET", f"{TB}/backends")
    dk = next(r for r in tb["backends"] if r["name"] == "docker")
    h.check(dk["status"] == "unavailable" and dk["detail"] == "engine-crashed", "backend <id> unavailable", str(dk))
    h.admin("tools backend docker auto")
    _, tb = h.rest("GET", f"{TB}/backends")
    h.check(next(r for r in tb["backends"] if r["name"] == "docker")["status"] == "needs_setup", "backend auto")

    h.admin("tools managed-config on")
    st, body = _toggle(h, "web", False)
    h.check(st == 409 and body.get("detail") == "Cannot save toolset web: this Hermes installation is managed by "
                                                "Homebrew. Use your package manager to upgrade or reinstall Hermes.",
            "managed-config: toggle 409 (message on one line)", f"{st} {body}")
    st, body = h.rest("PUT", f"{TB}/backend", body={"backend": "ssh"})
    st2, body2 = h.rest("PUT", f"{TS}/tts/provider", body={"provider": "Breeze voices"})
    st3, body3 = h.rest("PUT", f"{TS}/image_gen/model", body={"model": "pf-quick-1"})
    st4, body4 = h.rest("PUT", f"{TS}/tts/env", body={"env": {"STUDIOVOICE_API_KEY": "sv-" + "y" * 16}})
    h.check(st == 409 and st2 == 409 and st3 == 409 and st4 == 409 and "\n" in body4.get("detail", "")
            and body4["detail"].startswith("Cannot set STUDIOVOICE_API_KEY: this Hermes installation is managed"),
            "managed-config: terminal, provider, model, env all 409 (env keeps its newline)",
            f"{st} {st2} {st3} {st4} {body4}")
    st, body = h.rest("PUT", f"{TS}/web/model", body={"model": "x"})
    h.check(st == 400, "managed-config: the model route's 400 checks come first", f"{st} {body}")
    h.admin("tools managed-config off")
    st, _ = _toggle(h, "web", True)
    h.check(st == 200, "managed-config off: writes work again", str(st))

    h.admin("tools nous entitled feature=web profile=bumble")
    _, web_b = _cfg(h, "web", "bumble")
    _, rows_b = _rows(h, "bumble")
    h.check(_prov(web_b, "Nous subscription (managed)").get("status") == "ready" and _by(rows_b)["web"]["configured"],
            "nous entitled (bumble, web)", str(_prov(web_b, "Nous subscription (managed)")))
    h.admin("tools nous signed-out")
    _, tts = _cfg(h, "tts")
    h.check(_prov(tts, "Nous subscription (managed)").get("auth_detail") == "signed_out", "nous signed-out (default)")
    h.admin("tools key-lock LANTERN_API_KEY on")
    st, body = h.rest("PUT", f"{TS}/web/env", body={"env": {"LANTERN_API_KEY": "l-" + "z" * 18,
                                                            "PAGEHARBOR_API_KEY": "p-" + "z" * 18}})
    _, web = _cfg(h, "web")
    h.check(st == 409 and _prov(web, "PageHarbor")["env_vars"][0]["is_set"] is False,
            "key-lock: 409 before any key of the batch is written", f"{st} {body}")
    h.admin("tools key-lock LANTERN_API_KEY off")
    h.admin("tools vision off")
    _, d5 = _rows(h, "default")
    h.check(_by(d5)["vision"]["configured"] is False, "vision off -> not configured")
    res = h.admin("tools many 30")
    _, d6 = _rows(h, "default")
    h.check(res.get("rows", {}).get("default") == 58 and len(d6) == 58 and d6[-1]["label"] == "Extra tools 30",
            "many <n>", f"{res} {len(d6)}")
    ex = h.admin("tools exports profile=bumble")
    names = [t["name"] for t in ex["describe_toolsets"]["toolsets"]]
    h.check("web" in ex["enabled_toolsets"] and "code_execution" not in ex["enabled_toolsets"]
            and "x_search" not in names and "code_execution" in names
            and ex["describe_toolsets"]["toolsets"][0]["label"].startswith("🔍"),
            "exports: enabled_toolsets and describe_toolsets (raw labels, default-off left out)", str(ex)[:300])
    bad = h.admin_raw("tools frobnicate")
    h.check(not bad.get("ok") and "computer-use" in bad.get("error", ""), "unknown verb -> ok:false with usage",
            str(bad)[:160])
    h.admin("reset tools")

    # 6. empty mode --------------------------------------------------------------------------------
    h.admin("empty tools on")
    _, d7 = _rows(h, "default")
    _, b7 = _rows(h, "bumble")
    _, tb = h.rest("GET", f"{TB}/backends")
    _, web = _cfg(h, "web")
    h.check(len(d7) == 22 and len(b7) == 22 and not _by(d7)["kanban"]["enabled"] and _by(d7)["web"]["enabled"]
            and not _by(d7)["x_search"]["enabled"] and _by(d7)["stt"]["enabled"],
            "empty: a fresh install (built-ins with Hermes' defaults)", f"{len(d7)} {len(b7)}")
    h.check([r["name"] for r in tb["backends"]] == ["local", "docker", "modal", "daytona", "ssh"]
            and tb["active"] == "local" and web["active_provider"] is None
            and not any(e["is_set"] for p in web["providers"] for e in p["env_vars"]),
            "empty: no plugin backend, nothing picked, no keys", str(tb)[:200])
    h.admin("empty tools off")
    _, d8 = _rows(h, "default")
    h.check(len(d8) == 28, "empty off reseeds", str(len(d8)))

    # 7. RPC contract rules ------------------------------------------------------------------------
    r = ws.call("tools.list", {})
    rows = {t["name"]: t for t in r.get("toolsets", [])}
    names = [t["name"] for t in r.get("toolsets", [])]
    h.check(names == sorted(names) and {"context_engine", "discord", "hermes-cli", "web"} <= set(rows)
            and set(rows["web"]) == {"name", "description", "tool_count", "enabled", "tools"}
            and rows["kanban"]["enabled"] is True and rows["discord"]["enabled"] is False
            and rows["web"]["tool_count"] == 2, "tools.list: every toolset incl. bundles, launch profile's view",
            str(r)[:300])
    r2 = ws.call("toolsets.list", {"session_id": "live_whatever"})
    h.check(all("tools" not in t for t in r2.get("toolsets", [])) and len(r2["toolsets"]) == len(names)
            and {t["name"]: t["enabled"] for t in r2["toolsets"]}["kanban"] is True,
            "toolsets.list: same rows without tools; a session id still reads the launch profile", str(r2)[:200])
    e = h.err(ws.request("tools.list", {"profile": "bumble"}))
    h.check(e.get("code") == 4000 and "data" not in e
            and e.get("message", "").startswith("invalid params for tools.list: profile: Extra inputs are not permitted"),
            "tools.list with profile -> 4000 (profile-less legacy verb)", str(e))
    e = h.err(ws.request("toolsets.list", {"profile": "default"}))
    h.check(e.get("code") == 4000 and "data" not in e, "toolsets.list with profile -> 4000", str(e))
    e = h.err(ws.request("tools.configure", {"action": "enable", "names": ["web"], "bogus": 1}))
    h.check(e.get("code") == 4000 and "data" not in e and "bogus" in e.get("message", ""),
            "legacy unknown key -> 4000 without data", str(e))

    e = h.err(ws.request("tools.show", {"profile": "bumble"}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "invalid_params",
            "tools.show without a session -> invalid_params", str(e))
    e = h.err(ws.request("tools.show", {"session_id": "nope", "profile": "bumble"}))
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "not_found", "tools.show unknown session",
            str(e))
    st, sess = h.rest("GET", "/api/sessions?profile=bumble", profile="bumble")
    sid = (sess.get("sessions") or [{}])[0].get("id")
    e = h.err(ws.request("tools.show", {"session_id": sid, "profile": "bumble", "extra": 1}))
    h.check(e.get("data", {}).get("reason") == "invalid_params", "tools.show extra key -> invalid_params", str(e))
    r = ws.call("tools.show", {"session_id": sid, "profile": "bumble"})
    sec = {s["name"]: s for s in r.get("sections", [])}
    h.check(sid and "web" in sec and "code_execution" not in sec and "stt" not in sec
            and r.get("total") == sum(len(s["tools"]) for s in r["sections"])
            and set(sec["web"]["tools"][0]) == {"name", "description"}, "tools.show routed to bumble's toolsets",
            str(r)[:300])

    e = h.err(ws.request("tools.configure", {"action": "disable", "names": ["memory"], "session_id": "live_x"}))
    h.check(e.get("code") == 4001 and e.get("message") == "session not found" and "data" not in e,
            "tools.configure with a session id -> 4001, no data", str(e))
    e = h.err(ws.request("tools.configure", {"action": "toggle", "names": ["memory"]}))
    h.check(e.get("code") == 4017 and "data" not in e, "tools.configure unknown action -> 4017", str(e))
    e = h.err(ws.request("tools.configure", {"action": "enable", "names": []}))
    h.check(e.get("code") == 4018 and e.get("message") == "names required", "tools.configure no names -> 4018", str(e))
    r = ws.call("tools.configure", {"action": "disable", "names": ["memory", "nope", "srv:tool"], "profile": "bumble"})
    _, d9 = _rows(h, "default")
    _, b9 = _rows(h, "bumble")
    h.check(r.get("changed") == ["memory"] and r.get("unknown") == ["nope"] and r.get("missing_servers") == ["srv"]
            and r.get("reset") is False and r.get("info") is None and "memory" not in r.get("enabled_toolsets", [])
            and not _by(d9)["memory"]["enabled"] and _by(b9)["memory"]["enabled"],
            "tools.configure {profile:bumble} writes the LAUNCH profile (1.0.7 bug reproduced)", str(r)[:300])
    ws.call("tools.configure", {"action": "enable", "names": ["memory"]})
    _, d10 = _rows(h, "default")
    h.check(_by(d10)["memory"]["enabled"], "tools.configure without profile acts on default")
    h.check(_no_event(ws, 0.3) == [], "no global events from tools RPCs")
    ws.close()

    stats = h.admin("stats")["stage2"]
    h.check("tools" in stats["loaded"] and "tools.configure" in stats.get("rpcs", []), "stats list the module",
            str(stats)[:200])
