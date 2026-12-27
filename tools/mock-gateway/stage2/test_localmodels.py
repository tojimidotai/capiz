"""Test for ``localmodels.py`` (Stage 2 Local models page mock): ``run(h)`` talks only over the wire.

Run: ``selftest.py --tag m-localmodels --only control,rest,profiles,stage2 --stage2 localmodels``.
Covers the seven points of mock-architecture §2.5: both profiles (machine-wide engine/models/catalog/jobs, per-agent
``enabled`` / ``active_model_id``); a ticket for one profile naming the other → 403; mutations with a re-read
(download with byte progress, pause/resume, activate, eject, server stop/start, delete, sideload, browsed download,
engine install, quickstart) and the absence of any global event (Hermes has none for local models); faults on
module routes; every admin verb of BUILD-PLAN §6 (hardware unsupported|low-memory, runtime missing|installing|ready,
download <model> slow|fail|pause-at, status-error on|off) plus the extra ones (search, managed, server, load/unload,
update-available, many, sideload) and the generic job verbs on local-model jobs; empty mode; RPC: the group has no
verbs (1.0.7 has none), so a probe answers -32601. Last, a gateway restart forgets every job.
"""
from __future__ import annotations

import re
import time

LM = "/api/local-models"
GIB = 1 << 30
PIN = "b12940"
STATUS_KEYS = ["enabled", "tag", "configured_tag", "update_available", "runtime_installed", "runtime_backend",
               "server_running", "server_base_url", "active_model_id", "loaded_models", "loading", "placement",
               "models", "models_dir"]
HW_KEYS = ["uma", "vram_total_bytes", "vram_usable_bytes", "ram_total_bytes", "ram_available_bytes", "vram_label",
           "gpu_name", "gpu_util_percent", "vram_used_bytes"]
ROW_ALWAYS = {"id", "display_name", "description", "native_context", "native_context_label", "recommended",
              "recommended_reason", "downloaded", "downloaded_model_id", "downloaded_quant", "mtp", "vision",
              "needs_engine", "min_engine", "fits", "size_bytes", "size_label", "fit_summary"}
ROW_FITS = {"model_id", "quant", "quant_validated", "variant_count", "quant_reason", "start_window",
            "start_window_label", "spilled"}
JOB_BASE = ["job_id", "kind", "target", "model_id", "status", "phase", "detail", "total_bytes", "done_bytes",
            "started_at", "error"]
JOB_DERIVED = {"pause_requested", "can_pause", "can_resume"}
OTHER_EVENTS = {"sessions.changed", "cron.changed", "skills.changed", "platforms.changed", "pairing.changed",
                "connection.update", "model_catalog.changed", "gateway.ready", "projects.changed"}
MANAGED = "Cannot {}: this Hermes installation is managed by"


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _no_event(ws, wait: float = 0.4) -> list:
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


def _q(path: str, profile: str) -> str:
    return f"{LM}{path}{'&' if '?' in path else '?'}profile={profile}"


def _get(h, path, profile="default"):
    return h.rest("GET", _q(path, profile), profile=profile)


def _post(h, path, body, profile="default"):
    return h.rest("POST", _q(path, profile), profile=profile, body=body)


def _job(h, jid, profile="default"):
    st, body = _get(h, f"/jobs/{jid}", profile)
    return body if st == 200 else {"_status": st, **(body if isinstance(body, dict) else {})}


def _poll(h, jid, until, timeout=12.0, profile="default"):
    """Poll a job until ``until(view)``; returns (last view, every view seen)."""
    seen = []
    deadline = time.monotonic() + timeout
    view = {}
    while time.monotonic() < deadline:
        view = _job(h, jid, profile)
        seen.append(view)
        if until(view):
            break
        time.sleep(0.04)
    return view, seen


def _ended(v):
    return v.get("status") in ("done", "error") or "_status" in v


def _status(h, profile="default"):
    return _get(h, "/status", profile)[1]


def _models(h, profile="default"):
    return [m["id"] for m in _status(h, profile).get("models", [])]


def _rows(h, profile="default"):
    st, body = _get(h, "/catalog", profile)
    return {r["id"]: r for r in (body or {}).get("models", [])} if st == 200 else {}


def run(h):
    h.admin("reset localmodels")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty localmodels off")
        h.admin("jobs manual off")
        h.admin("jobs release model-download")
        h.admin("reset localmodels")
        if "agents" in set(h.admin("stats")["stage2"]["loaded"]):
            h.admin("reset agents")              # activate moved default's model through agents.set_model


def _run(h):
    # 1. both profiles ---------------------------------------------------------------------------------
    st_d, sd = _get(h, "/status", "default")
    st_b, sb = _get(h, "/status", "bumble")
    h.check(st_d == 200 and list(sd) == STATUS_KEYS, "status: keys in Hermes' order", f"{st_d} {list(sd or {})}")
    h.check(sd.get("enabled") is False and sd.get("active_model_id") is None, "default: local runtime off, no local "
            "default", str({k: sd.get(k) for k in ("enabled", "active_model_id")}))
    h.check(st_b == 200 and sb.get("enabled") is True and sb.get("active_model_id") == "Kestrel-14B-Q6_K",
            "bumble: local runtime on, Kestrel is its default", str({k: sb.get(k) for k in ("enabled", "active_model_id")}))
    h.check(sd.get("runtime_installed") is True and sd.get("runtime_backend") == "metal" and sd.get("tag") == PIN
            and sd.get("configured_tag") == PIN and sd.get("update_available") is False, "engine installed at the pin",
            str({k: sd.get(k) for k in STATUS_KEYS[:6]}))
    h.check(sd.get("models") == sb.get("models") and [m["id"] for m in sd["models"]] ==
            ["Garden-Notes-3B-Q8_0", "Heron-12B-Vision-Q5_K_M", "Kestrel-14B-Q6_K"]
            and sd["models"][2] == {"id": "Kestrel-14B-Q6_K", "size_bytes": 12_120_000_000, "size_label": "11.3 GB"},
            "staged models are machine-wide, sorted, sized", str(sd.get("models")))
    h.check(sd.get("server_running") is True and sd.get("server_base_url", "").startswith("http://")
            and ".invalid" in sd.get("server_base_url", "") and sd.get("loaded_models") == {"Kestrel-14B-Q6_K": "loaded"}
            and sd["placement"]["Kestrel-14B-Q6_K"]["granted_window_label"] == "128K", "server running, Kestrel loaded",
            str({k: sd.get(k) for k in ("server_running", "server_base_url", "loaded_models", "placement")}))
    h.check(sd.get("models_dir", "").endswith("/models") and "/data/mock/" in sd.get("models_dir", ""),
            "models_dir is inside the mock home", sd.get("models_dir", ""))
    st, hw = _get(h, "/hardware", "bumble")
    h.check(st == 200 and list(hw) == HW_KEYS and hw["uma"] is True and hw["ram_total_bytes"] == 32 * GIB
            and hw["vram_label"] == "32.0 GB" and hw["gpu_name"] is None and hw["gpu_util_percent"] is None
            and 0 < hw["vram_usable_bytes"] < 0.8 * 32 * GIB, "hardware: Apple-silicon UMA budget", f"{st} {hw}")
    rows = _rows(h)
    h.check(list(rows) == ["tern-4b", "kestrel-14b", "heron-12b-vision", "basalt-32b", "osprey-30b-a3b", "condor-70b",
                           "petrel-9b"], "catalog: 7 families", str(list(rows)))
    h.check(all(ROW_ALWAYS <= set(r) for r in rows.values())
            and all(ROW_FITS <= set(r) and "fit_detail" not in r for r in rows.values() if r["fits"])
            and all("fit_detail" in r and not (ROW_FITS & set(r)) for r in rows.values() if not r["fits"]),
            "catalog rows carry Hermes' keys (fitting vs not)", str([sorted(r) for r in rows.values()][:2]))
    recs = [r["id"] for r in rows.values() if r["recommended"]]
    h.check(recs == ["osprey-30b-a3b"] and rows["osprey-30b-a3b"]["recommended_reason"] == "speed-gated-quality"
            and all(r["recommended_reason"] is None for r in rows.values() if not r["recommended"]),
            "one recommendation with its reason key", f"{recs} {rows['osprey-30b-a3b'].get('recommended_reason')}")
    h.check(rows["condor-70b"]["fits"] is False and rows["condor-70b"]["fit_summary"] ==
            "Needs more memory than this machine has" and "IQ2_M" in rows["condor-70b"]["fit_detail"],
            "a model that does not fit says why", str(rows["condor-70b"]))
    h.check(rows["petrel-9b"]["needs_engine"] is True and rows["petrel-9b"]["min_engine"] == "b13020",
            "a model that needs a newer engine", str(rows["petrel-9b"]))
    h.check(rows["basalt-32b"]["fit_summary"] == "starts at 64K and grows toward 128K as you use it"
            and rows["tern-4b"]["fit_summary"] == "runs at its full 128K context"
            and rows["osprey-30b-a3b"]["quant_reason"].startswith("Recommended build (UD-Q4_K_XL)"),
            "fit summaries and quant reasons", f"{rows['basalt-32b']['fit_summary']} / {rows['tern-4b']['fit_summary']}")
    h.check(rows["kestrel-14b"]["downloaded"] is True and rows["kestrel-14b"]["downloaded_model_id"] == "Kestrel-14B-Q6_K"
            and rows["heron-12b-vision"]["downloaded"] is True and rows["heron-12b-vision"]["vision"] is True
            and rows["tern-4b"]["downloaded"] is False, "downloaded flags follow the staged models",
            str({k: r["downloaded"] for k, r in rows.items()}))
    st, jobs = _get(h, "/jobs")
    js = jobs.get("jobs", []) if st == 200 else []
    h.check([j["status"] for j in js] == ["paused", "error", "done"] and js[0]["percent"] == 41
            and js[0]["can_resume"] is True and js[0]["can_pause"] is False and "bytes_per_sec" not in js[0]
            and js[1]["error"].endswith("connection reset by peer") and js[2]["kind"] == "runtime-install",
            "seeded jobs: paused download first, then recent error and done", str(js)[:400])
    h.check(all(list(j)[:11] == JOB_BASE and JOB_DERIVED <= set(j) and re.fullmatch(r"[0-9a-f]{12}", j["job_id"])
                for j in js), "job views: Hermes keys, 12-hex ids", str([list(j) for j in js][:1]))
    st, body = _get(h, "/jobs/000000000000")
    h.check(st == 404 and body == {"detail": "job not found"}, "unknown job → 404", f"{st} {body}")

    # 2. profile scope ------------------------------------------------------------------------------------
    st, body = h.rest("GET", f"{LM}/status?profile=bumble", profile="default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "default ticket + ?profile=bumble → 403",
            f"{st} {body}")
    st, _ = h.rest("POST", f"{LM}/eject", profile="default", body={"model_id": "x", "profile": "bumble"})
    h.check(st == 403, "body profile naming another home → 403", str(st))
    st, _ = h.rest("GET", f"{LM}/status", ticket=None)
    h.check(st == 401, "no ticket → 401", str(st))

    # 3. mutations: change, no event, re-read ------------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    st, res = _post(h, "/download", {"model_id": "tern-4b"})
    jid = res.get("job_id", "") if st == 200 else ""
    h.check(st == 200 and re.fullmatch(r"[0-9a-f]{12}", jid or "") and res.get("model_id") == "Tern-4B-Q8_0",
            "download a family → this Mac's build", f"{st} {res}")
    first = _job(h, jid)
    h.check(first.get("kind") == "model-download" and first.get("target") == "Tern 4B (Q8_0)"
            and first.get("model_id") == "tern-4b" and first.get("status") == "running" and first.get("can_pause") is True,
            "a new download job is running and pausable", str(first))
    end, seen = _poll(h, jid, _ended)
    h.check(end.get("status") == "done" and end.get("phase") == "done" and end.get("detail") == "Tern 4B ready"
            and end.get("percent") == 100 and "bytes_per_sec" not in end and end.get("error") is None,
            "download finishes", str(end))
    rated = [v for v in seen if v.get("bytes_per_sec")]
    h.check(any(v.get("phase") == "downloading" and 0 < v.get("percent", 0) < 100 for v in seen)
            and rated and all(v["status"] == "running" and v.get("eta_seconds", -1) >= 0 for v in rated),
            "byte progress with rate and ETA while running only",
            f"{len(seen)} views, {len(rated)} with a rate")
    h.check(_no_event(ws) == [], "no global event after a download (as Hermes)")
    sd = _status(h)
    h.check("Tern-4B-Q8_0" in [m["id"] for m in sd["models"]] and sd["loaded_models"] == {},
            "re-read: staged, and the running router bounced (nothing loaded)", str(sd.get("loaded_models")))
    h.check(_rows(h)["tern-4b"]["downloaded"] is True, "catalog shows it downloaded")
    st, res = _post(h, "/download", {"model_id": "tern-4b"})
    h.check(st == 200 and res == {"job_id": None, "already_downloaded": True, "model_id": "Tern-4B-Q8_0"},
            "already downloaded → no job", f"{st} {res}")

    # pause / resume (the seeded Basalt download)
    paused_id = js[0]["job_id"]
    st, res = _post(h, "/download/resume", {"job_id": paused_id})
    h.check(st == 200 and res == {"ok": True, "resumed": True}, "resume a paused download", f"{st} {res}")
    v = _job(h, paused_id)
    h.check(v.get("status") == "running" and v.get("can_resume") is False and v.get("done_bytes", 0) >= 0.41 * 19_850_000_000,
            "resumed from the bytes it had", str(v))
    time.sleep(0.12)
    st, res = _post(h, "/download/pause", {"job_id": paused_id})
    v = _job(h, paused_id)
    h.check(st == 200 and res == {"ok": True, "paused": True} and (v.get("pause_requested") is True
                                                                  or v.get("status") == "paused"),
            "pause → requested, then parked", f"{st} {res} {v.get('status')} {v.get('pause_requested')}")
    v, _ = _poll(h, paused_id, lambda x: x.get("status") == "paused", timeout=3)
    time.sleep(0.25)
    v2 = _job(h, paused_id)
    h.check(v.get("status") == "paused" and v.get("can_resume") is True and v.get("can_pause") is False
            and "bytes_per_sec" not in v and v2.get("done_bytes") == v.get("done_bytes") and 41 <= v.get("percent", 0) < 100,
            "paused job holds still, no rate", f"{v} → {v2.get('done_bytes')}")
    st, res = _post(h, "/download/pause", {"job_id": paused_id})
    h.check(st == 200 and res == {"ok": True, "paused": False}, "pausing a paused job → paused:false", f"{st} {res}")
    st, res = _post(h, "/download/resume", {"job_id": paused_id})
    end, _ = _poll(h, paused_id, _ended)
    h.check(res.get("resumed") is True and end.get("status") == "done" and "Basalt-32B-Q4_K_M" in _models(h),
            "resume again → finishes and stages the model", f"{res} {end.get('status')}")
    st, res = _post(h, "/download/resume", {"job_id": paused_id})
    h.check(st == 200 and res == {"ok": True, "resumed": False}, "resume a finished job → resumed:false", f"{st} {res}")
    st, res = _post(h, "/download/pause", {"job_id": "nope"})
    h.check(st == 404 and res == {"detail": "unknown download job"}, "pause unknown job → 404", f"{st} {res}")
    st, res = _post(h, "/download/pause", {})
    h.check(st == 422 and res["detail"][0]["loc"] == ["body", "job_id"], "pause without job_id → 422", f"{st} {res}")

    # activate for default (bumble keeps its own default)
    st, res = _post(h, "/activate", {"model_id": "Heron-12B-Vision-Q5_K_M"}, "default")
    aid = res.get("job_id") if st == 200 else None
    v = _job(h, aid) if aid else {}
    h.check(st == 200 and list(res) == ["job_id"] and v.get("kind") == "model-activate" and v.get("can_pause") is False,
            "activate → a job that cannot pause", f"{st} {res} {v}")
    end, seen = _poll(h, aid, _ended)
    h.check(end.get("status") == "done" and end.get("phase") == "done" and end.get("total_bytes") is None
            and end.get("detail") == "Heron-12B-Vision-Q5_K_M is the default for new chats", "activate finishes",
            f"{end} {[x.get('phase') for x in seen]}")
    sd, sb = _status(h, "default"), _status(h, "bumble")
    h.check(sd["enabled"] is True and sd["active_model_id"] == "Heron-12B-Vision-Q5_K_M"
            and sb["active_model_id"] == "Kestrel-14B-Q6_K", "re-read: default's default changed, bumble's did not",
            f"{sd['active_model_id']} / {sb['active_model_id']}")
    if "agents" in set(h.admin("stats")["stage2"]["loaded"]):
        mws = h.ws()
        try:
            mo = mws.call("model.options", {})
            local = next((r for r in mo.get("providers", []) if r.get("slug") == "llamacpp"), {})
            st, info = h.rest("GET", "/api/model/info")
            h.check(mo.get("model") == "Heron-12B-Vision-Q5_K_M" and mo.get("provider") == "llamacpp"
                    and local.get("is_current") is True and local.get("name") == "Local"
                    and "Heron-12B-Vision-Q5_K_M" in local.get("models", []) and local.get("source") == "local-runtime"
                    and (info.get("model"), info.get("provider")) == ("Heron-12B-Vision-Q5_K_M", "llamacpp"),
                    "Use for default: model.options (Local row current) and /api/model/info follow (agents.set_model)",
                    f"{mo.get('model')} {mo.get('provider')} {local} {info}")
        finally:
            mws.close()
    st, res = _post(h, "/activate", {"model_id": "Nope-1B"}, "default")
    h.check(st == 404 and res == {"detail": "Nope-1B is not downloaded"}, "activate a model not on disk → 404",
            f"{st} {res}")

    # eject, server stop/start
    h.admin("localmodels load Heron-12B-Vision-Q5_K_M")
    st, res = _post(h, "/eject", {"model_id": "Heron-12B-Vision-Q5_K_M"})
    h.check(st == 200 and res == {"ok": True} and "Heron-12B-Vision-Q5_K_M" not in _status(h)["loaded_models"],
            "eject unloads it", f"{st} {res}")
    st, res = _post(h, "/server", {"action": "stop"}, "bumble")
    sb, sd = _status(h, "bumble"), _status(h, "default")
    h.check(st == 200 and res == {"ok": True, "action": "stop"} and sb["server_running"] is False
            and sb["enabled"] is False and sb["server_base_url"] is None and sb["loaded_models"] == {}
            and sd["enabled"] is True, "server stop: off for everyone, bumble's auto-start off, default's untouched",
            f"{st} {res} {sb['enabled']} {sd['enabled']}")
    st, res = _post(h, "/eject", {"model_id": "Kestrel-14B-Q6_K"})
    h.check(st == 409 and res == {"detail": "local server is not running"}, "eject with the server off → 409",
            f"{st} {res}")
    st, res = _post(h, "/server", {"action": "start"}, "bumble")
    sb = _status(h, "bumble")
    h.check(st == 200 and res == {"ok": True, "action": "start"} and sb["server_running"] and sb["enabled"],
            "server start", f"{st} {res}")
    st, res = _post(h, "/server", {"action": "reboot"})
    h.check(st == 400 and res == {"detail": "action must be 'stop' or 'start'"}, "server: unknown action → 400",
            f"{st} {res}")

    # delete, sideload
    st, res = h.rest("DELETE", _q("/models/Garden-Notes-3B-Q8_0", "default"))
    h.check(st == 200 and res == {"ok": True} and "Garden-Notes-3B-Q8_0" not in _models(h), "delete a model",
            f"{st} {res}")
    st, res = h.rest("DELETE", _q("/models/Garden-Notes-3B-Q8_0", "default"))
    h.check(st == 404 and res == {"detail": "model not found"}, "delete it again → 404", f"{st} {res}")
    st, res = _post(h, "/sideload", {"path": "/Volumes/Models/owl-2b-q8.gguf"})
    h.check(st == 200 and res == {"ok": True, "model_id": "owl-2b-q8"} and "owl-2b-q8" in _models(h, "bumble"),
            "sideload a .gguf (shared by every agent)", f"{st} {res}")
    st, res = _post(h, "/sideload", {"path": "/Volumes/Models/owl-2b-q8.gguf"})
    h.check(st == 200 and res.get("already_present") is True, "sideload it again → already_present", f"{st} {res}")
    for bad in ("relative/model.gguf", "/Volumes/Models/notes.txt"):
        st, res = _post(h, "/sideload", {"path": bad})
        h.check(st == 422 and res == {"detail": "Pick a .gguf model file"}, f"sideload {bad!r} → 422", f"{st} {res}")

    # Hugging Face browser and a browsed download
    st, res = _get(h, "/search?q=kestrel")
    hits = res.get("hits", []) if st == 200 else []
    h.check([x["repo"] for x in hits] == ["mockhub/Kestrel-14B-GGUF", "openhouse/Kestrel-14B-Abliterated-GGUF"]
            and list(hits[0]) == ["repo", "downloads", "likes", "updated", "gated"], "search: hits, most downloaded first",
            f"{st} {res}")
    st, res = _get(h, "/search?q=%20")
    h.check(st == 200 and res == {"hits": []}, "blank search → no hits", f"{st} {res}")
    st, res = _get(h, "/search")
    h.check(st == 422 and res["detail"][0]["loc"] == ["query", "q"], "search without q → 422", f"{st} {res}")
    st, res = _get(h, "/search?q=gguf&limit=2")
    h.check(st == 200 and len(res["hits"]) == 2 and res["hits"][0]["repo"] == "mockhub/Tern-4B-GGUF", "search limit",
            f"{st} {res}")
    st, res = _get(h, "/search?q=x&limit=abc")
    h.check(st == 422 and res["detail"][0]["type"] == "int_parsing", "search limit=abc → 422", f"{st} {res}")
    st, res = _get(h, "/search/files?repo=quietquant/Basalt-32B-GGUF")
    files = res.get("files", []) if st == 200 else []
    h.check([(f["label"], len(f["paths"]), f["fit"]) for f in files] == [("Q8_0", 2, "too-big"), ("Q4_K_M", 1, "fits-gpu"),
                                                                         ("IQ3_XXS", 1, "fits-gpu")]
            and files[0]["total_bytes"] == 34_800_000_000 and list(files[0]) == ["label", "paths", "total_bytes", "fit"],
            "repo files: split parts grouped, draft left out, largest first, fit pills", f"{st} {files}")
    st, res = _get(h, "/search/files?repo=nobody/none")
    h.check(st == 502 and res == {"detail": "Could not list nobody/none: HTTP Error 404: Not Found"},
            "unknown repo → 502", f"{st} {res}")
    st, res = _get(h, "/search/files")
    h.check(st == 422, "files without repo → 422", f"{st} {res}")
    st, res = _post(h, "/download-browsed", {"repo": "fieldlab/Wren-7B-Instruct-GGUF",
                                             "paths": ["Wren-7B-Instruct-Q4_K_M.gguf"]})
    bid = res.get("job_id") if st == 200 else None
    end, _ = _poll(h, bid, _ended) if bid else ({}, [])
    h.check(st == 200 and res.get("model_id") == "Wren-7B-Instruct-Q4_K_M" and end.get("status") == "done"
            and end.get("target") == "Wren-7B-Instruct-Q4_K_M (from fieldlab/Wren-7B-Instruct-GGUF)"
            and end.get("detail") == "Wren-7B-Instruct-Q4_K_M ready" and "Wren-7B-Instruct-Q4_K_M" in _models(h),
            "browsed download lands as a staged model", f"{st} {res} {end}")
    st, res = _post(h, "/download-browsed", {"repo": "fieldlab/Wren-7B-Instruct-GGUF",
                                             "paths": ["Wren-7B-Instruct-Q4_K_M.gguf"]})
    h.check(st == 200 and res == {"job_id": None, "already_downloaded": True, "model_id": "Wren-7B-Instruct-Q4_K_M"},
            "browsed again → already downloaded", f"{st} {res}")
    st, res = _post(h, "/download-browsed", {"repo": "openhouse/Lark-1B-GGUF", "paths": ["README.md"]})
    h.check(st == 422 and res == {"detail": "no .gguf files given"}, "no .gguf in paths → 422", f"{st} {res}")
    st, res = _post(h, "/download-browsed", {"repo": "openhouse/Lark-1B-GGUF", "paths": ["Lark-1B-Q2_K.gguf"]})
    end, _ = _poll(h, res.get("job_id"), _ended) if st == 200 else ({}, [])
    h.check(end.get("status") == "error" and "HTTP Error 404" in (end.get("error") or "")
            and "Lark-1B-Q2_K" not in _models(h), "a path the repo lacks fails inside the job", str(end))

    # engine install (already at the pin), download refusals
    st, res = _post(h, "/runtime/install", {})
    end, _ = _poll(h, res.get("job_id"), _ended) if st == 200 else ({}, [])
    h.check(st == 200 and list(res) == ["job_id", "backend", "tag"] and res["backend"] == "metal" and res["tag"] == PIN
            and end.get("status") == "done" and end.get("detail") == f"llama.cpp {PIN} ready (metal)"
            and end.get("target") == f"llama.cpp {PIN} (metal)", "engine install at the pin → quick job",
            f"{st} {res} {end}")
    for backend, detail in (("cuda", "llamacpp-cuda is not pinned for darwin-arm64"), ("foo", "unknown backend foo")):
        st, res = _post(h, "/runtime/install", {"backend": backend})
        h.check(st == 400 and res == {"detail": detail}, f"engine install backend={backend} → 400", f"{st} {res}")
    for mid, code, detail in (("nope", 404, "unknown model nope"),
                              ("petrel-9b", 409, "Petrel 9B needs llama.cpp b13020 or newer — update the engine first"),
                              ("condor-70b", 409, "no variant of condor-70b fits this machine")):
        st, res = _post(h, "/download", {"model_id": mid})
        h.check(st == code and res == {"detail": detail}, f"download {mid} → {code}", f"{st} {res}")
    st, res = _post(h, "/download", {})
    h.check(st == 422 and res["detail"][0]["loc"] == ["body", "model_id"], "download without model_id → 422",
            f"{st} {res}")
    h.check(_no_event(ws, 0.3) == [], "no global events from local-model routes")

    # 4. faults ---------------------------------------------------------------------------------------------
    h.admin(f"fail rest GET {LM}/status 500 times=1 detail=boom")
    st, body = _get(h, "/status")
    h.check(st == 500 and body == {"detail": "boom"}, "fail rest on /status", f"{st} {body}")
    st, _ = _get(h, "/status")
    h.check(st == 200, "fault used up", str(st))
    h.admin(f"delay rest {LM}/catalog 0.4")
    t0 = time.monotonic()
    _get(h, "/catalog")
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on /catalog", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")

    # 5. admin scenarios ---------------------------------------------------------------------------------
    _admin(h)

    # 6. empty mode + quickstart from nothing -------------------------------------------------------------
    h.admin("empty localmodels on")
    sd, sb = _status(h, "default"), _status(h, "bumble")
    st, jobs = _get(h, "/jobs")
    rows = _rows(h)
    h.check(sd["runtime_installed"] is False and sd["runtime_backend"] is None and sd["tag"] == PIN
            and sd["configured_tag"] == PIN and sd["models"] == [] and sd["server_running"] is False
            and sd["loaded_models"] == {} and not sd["enabled"] and not sb["enabled"] and sb["active_model_id"] is None,
            "empty: no engine, no models, nothing enabled", str(sd))
    h.check(jobs == {"jobs": []} and len(rows) == 7 and not any(r["downloaded"] for r in rows.values())
            and _get(h, "/hardware")[1]["ram_total_bytes"] == 32 * GIB
            and _get(h, "/search?q=wren")[1]["hits"], "empty: catalog, hardware and the hub browser stay",
            f"{jobs} {len(rows)}")
    st, qs = _post(h, "/quickstart", {}, "default")
    h.check(st == 200 and qs.get("model_id") == "osprey-30b-a3b" and qs.get("display_name") == "Osprey 30B-A3B"
            and qs.get("needs_runtime") is True and qs.get("needs_download") is True
            and qs.get("download_bytes") == 18_120_000_000 + 639_000_000
            and list(qs) == ["job_id", "model_id", "display_name", "needs_runtime", "needs_download", "download_bytes"],
            "quickstart: the recommended model, engine and download needed", f"{st} {qs}")
    st, res = _post(h, "/quickstart", {}, "bumble")
    h.check(st == 409 and res == {"detail": "Setup is already running"}, "a second quickstart → 409", f"{st} {res}")
    end, seen = _poll(h, qs.get("job_id"), _ended, timeout=15)
    phases = []
    for x in seen:
        if x.get("phase") and (not phases or phases[-1] != x["phase"]):
            phases.append(x["phase"])
    h.check(end.get("status") == "done" and end.get("kind") == "quickstart"
            and end.get("detail") == "Osprey 30B-A3B is ready — new chats use it"
            and "downloading" in phases and end.get("total_bytes") == 639_000_000, "quickstart runs every leg (the "
            "draft model last)", f"{end} {phases}")
    sd, sb = _status(h, "default"), _status(h, "bumble")
    h.check(sd["runtime_installed"] and sd["server_running"] and sd["enabled"]
            and sd["active_model_id"] == "Osprey-30B-A3B-UD-Q4_K_XL" and sd["models"][0]["id"] == "Osprey-30B-A3B-UD-Q4_K_XL"
            and sd["models"][0]["size_bytes"] == 18_120_000_000 and not sb["enabled"] and sb["active_model_id"] is None,
            "re-read: engine, model, server and default's config; bumble untouched", str(sd))
    h.check(_rows(h)["osprey-30b-a3b"]["downloaded"] is True, "catalog: quickstart's model downloaded")
    st, res = _post(h, "/quickstart", {"model_id": "nope"})
    h.check(st == 404 and res == {"detail": "unknown model nope"}, "quickstart unknown model → 404", f"{st} {res}")
    st, res = _post(h, "/quickstart", {"model_id": "condor-70b"})
    h.check(st == 409 and res["detail"].startswith("no catalog model fits this machine"),
            "quickstart a model that does not fit → 409", f"{st} {res}")
    h.admin("empty localmodels off")
    h.check(len(_models(h)) == 3, "empty off reseeds")

    # 7. RPC: none in this group ----------------------------------------------------------------------------
    e = h.err(ws.request("local_models.status", {}))
    h.check(e.get("code") == -32601, "no local-model RPC verbs (1.0.7 has none) → -32601", str(e))
    ws.close()

    # 8. a gateway restart forgets every job -----------------------------------------------------------------
    h.admin("reset localmodels")
    h.admin("localmodels download Heron-12B-Vision-Q4_K_M slow")
    st, res = _post(h, "/download", {"model_id": "Heron-12B-Vision-Q4_K_M"})
    live = res.get("job_id")
    old = h.identify()
    h.check(h.admin("restart").get("restarting") is True, "admin restart")
    new = old
    for _ in range(60):
        time.sleep(0.1)
        try:
            new = h.identify()
        except OSError:
            continue
        if new["instance_id"] != old["instance_id"]:
            break
    time.sleep(0.2)
    st, jobs = _get(h, "/jobs")
    sd = _status(h)
    h.check(new["instance_id"] != old["instance_id"] and jobs == {"jobs": []} and _job(h, live).get("_status") == 404,
            "after a restart /jobs is empty and the old ids are gone", f"{st} {jobs}")
    h.check(len(sd["models"]) == 3 and sd["runtime_installed"] and sd["server_running"] and sd["loaded_models"] == {},
            "a restart keeps engine and models, unloads the router", str(sd))
    st, res = _post(h, "/quickstart", {"model_id": "tern-4b"})
    h.check(st == 200 and res.get("job_id"), "the quickstart lock is free after a restart", f"{st} {res}")
    _poll(h, res.get("job_id"), _ended)


def _admin(h):
    # hardware ---------------------------------------------------------------------------------------------
    h.admin("localmodels hardware low-memory")
    rows = _rows(h)
    fits = [k for k, r in rows.items() if r["fits"]]
    h.check(fits == ["tern-4b"] and rows["tern-4b"]["quant"] == "Q4_K_M" and rows["tern-4b"]["recommended"]
            and rows["tern-4b"]["recommended_reason"] == "best-quality-resident"
            and _get(h, "/hardware")[1]["ram_total_bytes"] == 8 * GIB, "hardware low-memory: only Tern 4B fits",
            f"{fits} {rows['tern-4b'].get('quant')}")
    st, res = _post(h, "/download", {"model_id": "kestrel-14b"})
    h.check(st == 409 and res == {"detail": "no variant of kestrel-14b fits this machine"},
            "low-memory: a family that does not fit → 409", f"{st} {res}")
    h.admin("localmodels hardware unsupported")
    rows = _rows(h)
    hw = _get(h, "/hardware")[1]
    h.check(not any(r["fits"] or r["recommended"] for r in rows.values()) and hw["vram_total_bytes"] == 0
            and hw["ram_total_bytes"] == 0, "hardware unsupported: zero budget, nothing fits", str(hw))
    st, res = _post(h, "/runtime/install", {})
    h.check(st == 400 and res["detail"].startswith("llamacpp-metal is not pinned for darwin-x86_64"),
            "unsupported: engine install → 400", f"{st} {res}")
    st, res = _post(h, "/quickstart", {})
    h.check(st == 409 and res["detail"].startswith("No automatic recommendation for this machine"),
            "unsupported: quickstart → 409 no recommendation", f"{st} {res}")
    h.admin("localmodels runtime missing")
    st_s, res_s = _get(h, "/status")
    st_c, _ = _get(h, "/catalog")
    h.check(st_s == 400 and res_s["detail"].startswith("llamacpp-metal is not pinned") and st_c == 400,
            "unsupported without an engine: /status and /catalog → 400", f"{st_s} {res_s} {st_c}")
    h.admin("localmodels hardware normal")

    # runtime missing | installing | ready -------------------------------------------------------------------
    sd = _status(h)
    h.check(sd["runtime_installed"] is False and sd["runtime_backend"] is None and sd["tag"] == PIN
            and sd["server_running"] is False and sd["loaded_models"] == {}, "runtime missing: no engine, server off",
            str(sd))
    st, res = _post(h, "/activate", {"model_id": "Kestrel-14B-Q6_K"}, "bumble")
    end, _ = _poll(h, res.get("job_id"), _ended, profile="bumble") if st == 200 else ({}, [])
    h.check(end.get("status") == "error" and end.get("error", "").startswith("The local server could not start"),
            "activate without an engine → job error", str(end))
    st0, _ = _post(h, "/server", {"action": "stop"}, "bumble")
    off = _status(h, "bumble")["enabled"]
    st, res = _post(h, "/server", {"action": "start"}, "bumble")
    h.check(st0 == 200 and off is False and st == 502 and res["detail"].startswith("The local server could not start")
            and _status(h, "bumble")["enabled"] is True,
            "server start without an engine → 502 (auto-start written first)", f"{st0} {off} {st} {res}")
    res = h.admin("localmodels runtime installing")
    iid = res.get("job_id")
    v, _ = _poll(h, iid, lambda x: x.get("phase") == "verifying-runtime", timeout=5)
    time.sleep(0.4)
    v = _job(h, iid)
    h.check(v.get("kind") == "runtime-install" and v.get("status") == "running" and v.get("phase") == "verifying-runtime"
            and v.get("total_bytes") and _status(h)["runtime_installed"] is False,
            "runtime installing: the install job stays in verifying", str(v))
    res = h.admin("localmodels runtime ready")
    v = _job(h, iid)
    h.check(iid in res.get("finished", []) and v.get("status") == "done" and _status(h)["runtime_installed"] is True,
            "runtime ready: the engine is installed, the job done", f"{res} {v}")
    h.admin("localmodels runtime missing")
    st, res = _post(h, "/runtime/install", {}, "default")
    end, seen = _poll(h, res.get("job_id"), _ended)
    phases = []
    for x in seen + [end]:
        if x.get("phase") and (not phases or phases[-1] != x["phase"]):
            phases.append(x["phase"])
    h.check(end.get("status") == "done" and _status(h)["runtime_installed"] is True and phases[-1] == "done"
            and end.get("total_bytes") == end.get("done_bytes") == 41_943_040 and end.get("percent") == 100,
            "engine install from nothing: phases with byte progress", f"{phases} {end}")
    h.admin("localmodels server on")

    # download slow | fail | pause-at, and the generic job verbs ----------------------------------------
    h.admin("localmodels download Heron-12B-Vision-Q4_K_M slow")
    st, res = _post(h, "/download", {"model_id": "Heron-12B-Vision-Q4_K_M"})
    sid = res.get("job_id")
    time.sleep(1.0)
    v = _job(h, sid)
    h.check(v.get("status") == "running" and 0 < v.get("percent", 0) < 60 and 2e6 < v.get("bytes_per_sec", 0) < 5e6
            and v.get("eta_seconds", 0) > 60, "download slow: still running, a slow rate and a long ETA", str(v))
    h.admin("jobs cancel model-download")
    v = _job(h, sid)
    h.check(v.get("status") == "error" and v.get("error") == "cancelled", "generic jobs cancel → error 'cancelled'",
            str(v))
    h.admin('localmodels download Kestrel-14B-Q4_K_M fail error="the hub hung up"')
    st, res = _post(h, "/download", {"model_id": "Kestrel-14B-Q4_K_M"})
    end, _ = _poll(h, res.get("job_id"), _ended)
    h.check(end.get("status") == "error" and end.get("error") == "the hub hung up"
            and 0 < end.get("done_bytes", 0) < end.get("total_bytes", 0) and "Kestrel-14B-Q4_K_M" not in _models(h),
            "download fail: error at ~35%, nothing staged", str(end))
    h.admin("localmodels download osprey-30b-a3b pause-at 40")
    st, res = _post(h, "/download", {"model_id": "osprey-30b-a3b"})
    oid = res.get("job_id")
    v, _ = _poll(h, oid, lambda x: x.get("status") in ("paused", "done", "error"), timeout=6)
    h.check(st == 200 and res.get("model_id") == "Osprey-30B-A3B-UD-Q4_K_XL" and v.get("status") == "paused"
            and 40 <= v.get("percent", 0) < 70 and v.get("can_resume") is True, "download pause-at 40: parks itself",
            str(v))
    _post(h, "/download/resume", {"job_id": oid})
    end, seen = _poll(h, oid, _ended)
    h.check(end.get("status") == "done" and any("draft model" in (x.get("detail") or "") for x in seen)
            and "Osprey-30B-A3B-UD-Q4_K_XL" in _models(h) and _rows(h)["osprey-30b-a3b"]["downloaded"],
            "resume: required files, then the optional draft, then done", str(end))
    h.admin("localmodels download Basalt-32B-IQ3_XXS slow")
    st, res = _post(h, "/download", {"model_id": "Basalt-32B-IQ3_XXS"})
    lid = res.get("job_id")
    time.sleep(0.3)
    applied = h.admin("localmodels download Basalt-32B-IQ3_XXS pause-at 20")
    v, _ = _poll(h, lid, lambda x: x.get("status") != "running", timeout=6)
    h.check(applied.get("applied_to") == lid and v.get("status") == "paused" and v.get("percent", 0) >= 20,
            "pause-at applies to a running download at once", f"{applied} {v}")
    h.admin("jobs resume model-download")
    v = _job(h, lid)
    h.check(v.get("status") == "running", "generic jobs resume → running again", str(v))
    h.admin("jobs pause model-download")
    v = _job(h, lid)
    h.check(v.get("status") == "paused", "generic jobs pause → paused", str(v))
    h.admin("jobs cancel model-download")
    h.admin('jobs fail-next model-download at=4 line="the mirror went away"')
    st, res = _post(h, "/download", {"model_id": "Basalt-32B-IQ3_XXS"})
    end, _ = _poll(h, res.get("job_id"), _ended)
    h.check(end.get("status") == "error" and end.get("error") == "the mirror went away"
            and "Basalt-32B-IQ3_XXS" not in _models(h), "generic jobs fail-next → error with that line", str(end))
    h.admin("localmodels download any normal")

    # status-error, search, managed --------------------------------------------------------------------------
    h.admin("localmodels status-error on")
    st, res = _get(h, "/status")
    st2, res2 = _post(h, "/runtime/install", {})
    st3, _ = _post(h, "/quickstart", {})
    h.check(st == 400 and res == {"detail": "llama.cpp metal has no PM version pin"} and st2 == 400 and st3 == 400,
            "status-error on: /status, engine install and quickstart → 400", f"{st} {res} {st2} {res2} {st3}")
    h.admin("localmodels status-error off")
    h.check(_get(h, "/status")[0] == 200, "status-error off")
    h.admin("localmodels search down")
    st, res = _get(h, "/search?q=wren")
    st2, res2 = _get(h, "/search/files?repo=fieldlab/Wren-7B-Base-GGUF")
    h.check(st == 502 and res["detail"].startswith("Hugging Face search unavailable: ") and st2 == 502
            and res2["detail"].startswith("Could not list fieldlab/Wren-7B-Base-GGUF: "), "search down → 502",
            f"{st} {res} {st2}")
    h.admin("localmodels search ok")
    h.admin("localmodels managed on")
    st, res = _post(h, "/activate", {"model_id": "Kestrel-14B-Q6_K"})
    st2, res2 = _post(h, "/quickstart", {})
    st3, res3 = _post(h, "/server", {"action": "stop"})
    st4, _ = _post(h, "/runtime/install", {})
    h.check(st == 409 and res["detail"].startswith(MANAGED.format("activate a local model"))
            and st2 == 409 and res2["detail"].startswith(MANAGED.format("set up the local model"))
            and st3 == 409 and res3["detail"].startswith(MANAGED.format("change the local server state"))
            and st4 == 200, "managed on: config writes → 409, engine install still allowed",
            f"{st} {res} {st2} {st3} {st4}")
    h.admin("localmodels managed off")

    # server foreign/own, load/unload, update-available, many, sideload missing -------------------------
    h.admin("localmodels server foreign")
    st, res = _post(h, "/server", {"action": "stop"})
    h.check(st == 409 and res["detail"].startswith("Another Hermes process owns this server"),
            "server foreign: stop → 409", f"{st} {res}")
    h.admin("localmodels server own")
    h.admin("localmodels load Kestrel-14B-Q6_K 40")
    sd = _status(h)
    h.check(sd["loaded_models"].get("Kestrel-14B-Q6_K") == "loading"
            and sd["loading"].get("Kestrel-14B-Q6_K") == {"stage": "load", "value": 0.4, "percent": 40},
            "load <model> 40: loading progress", str(sd["loading"]))
    h.admin("localmodels load Kestrel-14B-Q6_K")
    sd = _status(h)
    hw = _get(h, "/hardware")[1]
    h.check(sd["loaded_models"] == {"Kestrel-14B-Q6_K": "loaded"} and sd["loading"] == {}
            and hw["ram_available_bytes"] < 21_904_333_619, "load <model>: resident, memory taken", str(sd["loaded_models"]))
    h.admin("localmodels unload all")
    h.check(_status(h)["loaded_models"] == {}, "unload all")
    h.admin("localmodels update-available on")
    h.admin("localmodels load Kestrel-14B-Q6_K")
    sb = _status(h, "bumble")
    h.check(sb["update_available"] is True and sb["tag"] != sb["configured_tag"], "update-available on (bumble is on)",
            str({k: sb[k] for k in ("tag", "configured_tag", "update_available")}))
    st, res = _post(h, "/runtime/install", {}, "bumble")
    end, seen = _poll(h, res.get("job_id"), _ended, profile="bumble")
    sb = _status(h, "bumble")
    h.check(end.get("status") == "done" and sb["update_available"] is False and sb["tag"] == PIN
            and sb["loaded_models"] == {}, "engine update restarts the running server (nothing stays loaded)",
            f"{[x.get('phase') for x in seen][-6:]} {sb['loaded_models']}")
    before = len(_models(h))
    h.admin("localmodels many 30")
    h.check(len(_models(h)) == before + 30, "many 30: more staged models")
    h.admin("localmodels many 0")
    h.check(len(_models(h)) == before, "many 0: back")
    h.admin("localmodels sideload missing")
    st, res = _post(h, "/sideload", {"path": "/Volumes/Models/finch-1b.gguf"})
    st2, _ = _post(h, "/sideload", {"path": "/Volumes/Models/finch-1b.gguf"})
    h.check(st == 422 and res == {"detail": "Pick a .gguf model file"} and st2 == 200, "sideload missing: once",
            f"{st} {res} {st2}")
    bad = h.admin_raw("localmodels frobnicate")
    h.check(not bad.get("ok") and "localmodels hardware" in bad.get("error", ""), "unknown verb → usage", str(bad))
    state = h.admin("state localmodels")
    h.check(state.get("group") == "localmodels" and "global" in state, "state dump", str(state)[:120])
