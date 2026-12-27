"""Test for ``system.py``: ``run(h)`` talks only over the wire (mock-architecture §2.5).

Run it: ``selftest.py --tag m-system --only control,rest,profiles,stage2 --stage2 system`` (and ``--stage2 all``).
Covers the seven points: both profiles (status, logs, analytics, checkpoints differ); a ticket for one profile
naming the other → 403; mutations with their events and a re-read (a platform override + ``platforms.changed``,
``system state`` + ``platforms.changed``, a backup that writes a real zip which then downloads, a gateway restart
that closes the socket 1012 and moves ``boot_id``); faults on a route and a verb; every admin scenario of
BUILD-PLAN §6 (state, logs, doctor fail, audit findings, backup fail|slow, config-file-tooling off, usage days,
restart) and the extra levers; empty mode (and a profile created later, which has no usage: null totals); RPC
contract rules (unknown key → 4000 without data). Every verb of this group carries ``profile`` in its contract,
so the "profile-less legacy verb given profile → 4000" point has no verb here; the test instead proves
``profile`` routes ``insights.get`` and ``usage.bars``. The restart runs near the end; the test reconnects.
"""
from __future__ import annotations

import base64
import io
import os
import time
import zipfile
from pathlib import Path
from urllib.parse import quote


def _drain(ws, quiet: float = 0.2) -> None:
    ws.inbox.clear()
    try:
        while True:
            ws.recv_json(quiet)
    except TimeoutError:
        pass


def _status(h, profile="default", **kw):
    return h.rest("GET", f"/api/status?profile={profile}", profile=profile, **kw)


def _logs(h, profile="default", query=""):
    return h.rest("GET", f"/api/logs?profile={profile}{query}", profile=profile)


def _usage(h, profile="default", days=30):
    return h.rest("GET", f"/api/analytics/usage?days={days}&profile={profile}", profile=profile)


def _run_action(h, path, name, profile="default", body=None):
    st, out = h.rest("POST", f"{path}?profile={profile}", profile=profile, body=body)
    fin = h.poll_action(name, profile=profile) if st == 200 else {}
    return st, out, fin


def _last_header(lines, name):
    idx = [i for i, line in enumerate(lines) if line.startswith(f"=== {name} started ")]
    return idx[-1] if idx else -1


def _parked_expected(h) -> bool:
    """1.0.7 (run_startup.py _serving_state): a boot with any served profile's chat app failed non-retryably (the
    ``fatal`` platform state) serves as ``degraded``."""
    for prof in ("default", "bumble"):
        _, body = _status(h, prof)
        if any(v.get("state") == "fatal" for v in (body or {}).get("gateway_platforms", {}).values()):
            return True
    return False


def _retry(fn, timeout=8.0):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        try:
            return fn()
        except Exception as exc:   # the listener is moving (restart)
            last = exc
            time.sleep(0.15)
    raise last if last else TimeoutError("retry")


def _wait_instance(h, old, timeout=8.0):
    deadline = time.monotonic() + timeout
    new = old
    while time.monotonic() < deadline and new == old:
        time.sleep(0.15)
        try:
            new = h.identify()["instance_id"]
        except Exception:
            pass
    return new


def run(h):
    h.admin("reset system")
    h.admin("clear")
    try:
        _run(h)
    finally:
        h.admin("clear")
        h.admin("empty system off")
        h.admin("event-latency instant")
        h.admin("reset system")
        st, body = h.rest("GET", "/api/actions/doctor/status?lines=5")
        h.check(st == 200 and body.get("pid") is None and body.get("lines") == [],
                "reset system forgets this module's actions", f"{st} {body}")


def _run(h):
    loaded = h.admin("stats")["stage2"]["loaded"]

    # 1. both profiles, different fixtures ------------------------------------------------------------------------
    st, sd = _status(h, "default")
    st2, sb = _status(h, "bumble")
    h.check(st == 200 and sd.get("version") == "1.0.7" and sd.get("gateway_mode") == "multiplex"
            and {"default", "bumble"} <= set(sd.get("profiles", []))
            and sd.get("gateway_state") == ("degraded" if _parked_expected(h) else "running")
            and sd.get("gateway_running") is True, "status: full body for default (degraded iff a chat app is parked)",
            str(sd)[:300])
    h.check(st2 == 200 and sb["hermes_home"] != sd["hermes_home"] and sb["hermes_home"].endswith("/profiles/bumble"),
            "status per profile (hermes_home differs)", f"{sd.get('hermes_home')} / {sb.get('hermes_home')}")
    h.check(sb["memory"]["boot_id"] is None and sb.get("boot_id") is None,
            "status: a sibling home has no lifecycle sentinel (memory.boot_id null, per home as 1.0.7)", str(sb.get("memory")))
    h.check(sd["memory"]["boot_id"] and sd["memory"]["boot_id"] == sd.get("boot_id")
            and sd["disk"]["pressure"] == "ok" and sd["config_file_tooling"] is True
            and set(sd["components"]) == {"gateway", "dashboard", "storage", "platforms"}
            and sd["overall"] == ("ok" if all(c["status"] == "ok" for c in sd["components"].values()) else "degraded")
            and sd["config_unset"] == ["personalities", "agent.personalities"],
            "status: memory.boot_id, disk, components/overall, verified keys", str(sd)[:300])
    st, pub = h.rest("GET", "/api/status", ticket=None)
    h.check(st == 200 and "config_file_tooling" not in pub and pub.get("version") == "1.0.7"
            and all("error_message" not in v for v in pub.get("gateway_platforms", {}).values()),
            "status without a ticket: public body (no verified keys, public platform entries)", str(pub)[:200])
    if "connections" in loaded:
        _, cards = h.rest("GET", "/api/messaging/platforms?profile=default")
        connected = {c["id"] for c in (cards or {}).get("platforms", []) if c.get("state") == "connected"}
        h.check(connected and connected <= set(sd["gateway_platforms"]),
                "gateway_platforms follows the Messaging cards (connections loaded)",
                f"{connected} / {list(sd['gateway_platforms'])}")
    else:
        h.check(set(sd["gateway_platforms"]) == {"api_server", "telegram"}
                and set(sb["gateway_platforms"]) == {"api_server", "wechat"}
                and sd["gateway_platforms"]["api_server"]["listener_base"].startswith("http://127.0.0.1:")
                and sd["overall"] == "ok", "gateway_platforms fixtures per profile (all healthy)",
                f"{sd['gateway_platforms']} / {sb['gateway_platforms']}")
    st, stats = h.rest("GET", "/api/system/stats")
    h.check(st == 200 and stats.get("psutil") is True and stats.get("cpu_count") == 12 and stats["os"] == "Darwin"
            and isinstance(stats["process"]["pid"], int) and stats["memory"]["total"] > 0,
            "system stats (psutil)", str(stats)[:200])
    st, ld = _logs(h, "default")
    st2, lb = _logs(h, "bumble")
    h.check(st == 200 and ld["file"] == "agent" and len(ld["lines"]) == 100 and all(x.endswith("\n") for x in ld["lines"])
            and st2 == 200 and len(lb["lines"]) == 100 and ld["lines"] != lb["lines"],
            "logs: agent, 100 lines by default, trailing newline, differ per profile", f"{len(ld.get('lines', []))}")
    _, dd = _logs(h, "default", "&file=desktop")
    _, db = _logs(h, "bumble", "&file=desktop")
    h.check(len(dd["lines"]) == 30 and db == {"file": "desktop", "lines": []},
            "desktop log only for default; a missing file -> lines []", f"{len(dd['lines'])} {db}")
    st, ud = _usage(h, "default")
    st2, ub = _usage(h, "bumble")
    md = {m["model"] for m in ud.get("by_model", [])}
    mb = {m["model"] for m in ub.get("by_model", [])}
    h.check(st == 200 and st2 == 200 and ud["period_days"] == 30 and ud["totals"]["total_sessions"] > 0
            and ub["totals"]["total_sessions"] > 0 and "claude-sonnet-4-5" in md and "qwen3-8b-instruct" in mb
            and md != mb, "analytics: both profiles, different models", f"{md} / {mb}")
    days = [d["day"] for d in ud["daily"]]
    h.check(days == sorted(set(days)) and sum(d["sessions"] for d in ud["daily"]) == ud["totals"]["total_sessions"]
            and sum(d["input_tokens"] for d in ud["daily"]) == ud["totals"]["total_input"],
            "daily: sorted, one row per day, sums match totals", str(days[:5]))
    h.check(any(m.get("aux_tasks") for m in ud["by_model"]) and {t["task"] for t in ud["by_task"]}
            <= {"compression", "title_generation", "vision"} and ud["by_task"]
            and ud["skills"]["summary"]["distinct_skills_used"] == len(ud["skills"]["top_skills"])
            and ud["tools"] and abs(sum(t["percentage"] for t in ud["tools"]) - 100) < 0.01,
            "by_model aux_tasks, by_task, skills summary, tools percentages", str(ud["by_task"])[:200])
    vols = [m["input_tokens"] + m["output_tokens"] for m in ud["by_model"]]
    h.check(vols == sorted(vols, reverse=True), "by_model sorted by tokens", str(vols))
    st, mods = h.rest("GET", "/api/analytics/models?days=30&profile=bumble", profile="bumble")
    caps = {m["model"]: m["capabilities"] for m in mods.get("models", [])}
    h.check(st == 200 and caps.get("qwen3-8b-instruct") == {} and caps.get("claude-haiku-4-5", {}).get(
        "context_window") == 200000 and mods["totals"]["distinct_models"] == len(mods["models"])
            and all({"model", "provider", "sessions", "avg_tokens_per_session", "tool_calls", "last_used_at"}
                    <= set(m) for m in mods["models"]), "analytics/models: cards, capabilities ({} when unknown)",
            str(mods)[:300])
    st, cd = h.rest("GET", "/api/ops/checkpoints?profile=default")
    _, cb = h.rest("GET", "/api/ops/checkpoints?profile=bumble", profile="bumble")
    h.check(st == 200 and len(cd["sessions"]) == 3 and len(cb["sessions"]) == 1
            and cd["total_bytes"] == sum(s["bytes"] for s in cd["sessions"]), "checkpoints per profile",
            f"{cd} {cb}")

    # 2. a ticket for one profile naming the other -> 403 ----------------------------------------------------------
    for method, path in (("GET", "/api/logs?profile=bumble"), ("GET", "/api/analytics/usage?profile=bumble"),
                         ("POST", "/api/ops/doctor?profile=bumble"), ("POST", "/api/gateway/restart?profile=bumble")):
        st, body = h.rest(method, path, profile="default")
        h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, f"{method} {path.split('?')[0]} -> 403",
                f"{st} {body}")

    # logs filters ---------------------------------------------------------------------------------------------------
    st, body = _logs(h, "default", "&file=nope")
    h.check(st == 400 and body == {"detail": "Unknown log file: nope"}, "unknown log file -> 400", f"{st} {body}")
    st, body = _logs(h, "default", "&component=nope")
    h.check(st == 400 and body["detail"].startswith("Unknown component: nope. Available: agent, cli, cron, gateway"),
            "unknown component -> 400 with the list", f"{st} {body}")
    _, w = _logs(h, "default", "&level=WARNING&lines=500")
    lv = [x.split(" ")[2] for x in w["lines"] if x[:4].isdigit()]
    h.check(w["lines"] and set(lv) <= {"WARNING", "ERROR", "CRITICAL"}, "level=WARNING keeps WARNING and up",
            str(set(lv)))
    _, lw = _logs(h, "default", "&level=warning&lines=500")
    _, al = _logs(h, "default", "&lines=500")
    h.check(lw["lines"] == al["lines"], "lowercase level filters nothing (1.0.7 compares as given)",
            f"{len(lw['lines'])} {len(al['lines'])}")
    _, gw = _logs(h, "default", "&file=gateway&component=gateway&lines=500")
    names = {x.split(": ", 1)[0].split(" ")[-1] for x in gw["lines"]}
    h.check(gw["lines"] and all(n.startswith(("gateway", "plugins.platforms")) for n in names),
            "component=gateway keeps gateway loggers", str(names))
    _, s1 = _logs(h, "default", "&search=TICK&lines=500")
    h.check(s1["lines"] and all("tick" in x.lower() for x in s1["lines"]), "search is case-insensitive",
            str(len(s1["lines"])))
    _, er = _logs(h, "default", "&file=errors&level=ERROR&lines=500")
    _, cr = _logs(h, "default", "&file=errors&level=CRITICAL&lines=500")
    h.check("Traceback (most recent call last):\n" in er["lines"] and cr["lines"] == [],
            "traceback lines follow the record above (kept with ERROR, dropped with CRITICAL)",
            f"{len(er['lines'])} {cr['lines'][:2]}")
    _, whole = _logs(h, "default", "&file=errors&lines=0")
    h.check(len(whole["lines"]) == 44, "lines=0 returns the whole file (Python [-0:])", str(len(whole["lines"])))
    res = h.admin("system logs INFO 600")
    _, many = _logs(h, "default", "&lines=1000")
    h.check(res.get("lines") == 820 and len(many["lines"]) == 500, "admin logs + the 500-line cap",
            f"{res} {len(many['lines'])}")
    h.admin("system logs WARNING 3 file=gateway profile=bumble")
    _, tail = _logs(h, "bumble", "&file=gateway&lines=3")
    h.check([x.split(" ")[2] for x in tail["lines"]] == ["WARNING"] * 3, "admin logs <LEVEL> <n> file= profile=",
            str(tail["lines"]))

    # analytics validation, nulls --------------------------------------------------------------------------------------
    for bad, typ in (("0", "greater_than_equal"), ("366", "less_than_equal"), ("abc", "int_parsing")):
        st, body = _usage(h, "default", bad)
        h.check(st == 422 and body["detail"][0]["type"] == typ and body["detail"][0]["loc"] == ["query", "days"],
                f"days={bad} -> 422", f"{st} {body}")
    _, u7 = _usage(h, "default", 7)
    h.check(u7["totals"]["total_sessions"] <= ud["totals"]["total_sessions"] and u7["period_days"] == 7,
            "a shorter window holds fewer chats", f"{u7['totals']} / {ud['totals']}")
    h.admin("system usage days 90 profile=default")
    _, u90 = _usage(h, "default", 90)
    oldest = time.mktime(time.strptime(u90["daily"][0]["day"], "%Y-%m-%d"))
    h.check(time.time() - oldest > 60 * 86400, "admin usage days 90 -> history reaches past 60 days",
            u90["daily"][0]["day"])
    h.admin("system usage days 45 profile=default")

    # 3. mutations with events and re-reads ---------------------------------------------------------------------------
    ws = h.ws()
    _drain(ws)
    res = h.admin("system platform telegram retrying profile=default")
    ev = ws.wait(h.is_event("platforms.changed"), 5)["params"]
    _, s3 = _status(h, "default")
    tg = s3["gateway_platforms"].get("telegram", {})
    h.check(ev.get("session_id") == "" and tg.get("state") == "retrying" and tg.get("needs_attention") is True
            and tg.get("retrying_since") and s3["components"]["platforms"]["status"] == "degraded"
            and s3["overall"] == "degraded", "platform override -> platforms.changed -> status shows it",
            f"{res} {tg} {s3['components']['platforms']}")
    h.admin("system platform telegram clear profile=default")
    _, s4 = _status(h, "default")
    h.check(s4["gateway_platforms"].get("telegram", {}).get("state") != "retrying", "platform clear",
            str(s4["gateway_platforms"].get("telegram")))

    # admin: gateway states (each + platforms.changed)
    _drain(ws)
    h.admin("system state stopped")
    ws.wait(h.is_event("platforms.changed"), 5)
    _, s5 = _status(h, "default")
    st, p5 = h.rest("GET", "/api/status", ticket=None)
    h.check(s5["gateway_running"] is False and s5["gateway_state"] == "stopped" and s5["gateway_exit_reason"]
            and s5["components"]["gateway"]["status"] == "degraded" and s5["overall"] == "degraded"
            and s5["gateway_platforms"] == {} and p5.get("gateway_exit_reason") == "planned_stop",
            "state stopped (+ coded exit reason for an unverified caller)", str(s5)[:200])
    h.admin("system state startup_failed")
    _, s6 = _status(h, "bumble")
    _, p6 = h.rest("GET", "/api/status", ticket=None)
    h.check(s6["gateway_state"] == "startup_failed" and s6["gateway_running"] is False
            and "8642" in (s6["gateway_exit_reason"] or "") and p6.get("gateway_exit_reason") == "startup_failed",
            "state startup_failed", str(s6.get("gateway_exit_reason")))
    h.admin("system state heartbeat-stale")
    _, s7 = _status(h, "default")
    h.check(s7["gateway_running"] is True and s7["gateway_state"] == "running"
            and isinstance(s7["gateway_heartbeat_stale_s"], int) and s7["gateway_heartbeat_stale_s"] >= 75,
            "state heartbeat-stale", str(s7.get("gateway_heartbeat_stale_s")))
    h.admin("system state degraded")
    _, s9 = _status(h, "bumble")
    h.check(s9["gateway_running"] is True and s9["gateway_state"] == "degraded" and s9["gateway_drainable"] is True
            and s9["components"]["gateway"]["status"] == "degraded", "state degraded: running, serving (drainable)",
            str({k: s9.get(k) for k in ("gateway_state", "gateway_running", "gateway_drainable")}))
    h.admin("system state running")
    _, s8 = _status(h, "default")
    h.check(s8["gateway_state"] == "running" and s8["gateway_heartbeat_stale_s"] is None, "state running",
            str(s8.get("gateway_state")))
    # per-home lifecycle sentinel: a stale one on a sibling stays put, the launch home's is the gateway's
    stale = h.admin("system sentinel stale profile=bumble")
    _, sbs = _status(h, "bumble")
    _, sds = _status(h, "default")
    h.check(stale.get("boot_id") and sbs["memory"]["boot_id"] == stale["boot_id"] != sds["memory"]["boot_id"],
            "sentinel stale: the sibling's memory.boot_id is its own stale started_at", str(sbs["memory"]["boot_id"]))
    try:
        h.admin("system sentinel stale profile=default")
        launch_refused = False
    except Exception:
        launch_refused = True
    h.check(launch_refused, "sentinel: the launch home's follows the gateway (refused)", "")

    # doctor: fail, then a clean run whose tail starts with the previous run
    h.admin("system doctor fail")
    st, out, fin = _run_action(h, "/api/ops/doctor", "doctor", "bumble")
    hd = _last_header(fin.get("lines", []), "doctor")
    h.check(st == 200 and out.get("name") == "doctor" and isinstance(out.get("pid"), int) and fin.get("exit_code") == 1
            and hd >= 1 and fin["lines"][hd - 1] == "" and any("Found 2 issue(s)" in x for x in fin["lines"])
            and any("hindsight" in x for x in fin["lines"]), "doctor fail -> exit 1, header line, bumble checks",
            str(fin)[:300])
    st, out, fin2 = _run_action(h, "/api/ops/doctor", "doctor", "default")
    hd2 = _last_header(fin2.get("lines", []), "doctor")
    h.check(fin2.get("exit_code") == 0 and fin2["lines"][-1].strip() == "All checks passed!" and hd2 >= 2
            and fin2["lines"][hd2 - 2] == fin["lines"][-1] and not any("hindsight" in x for x in fin2["lines"][hd2:]),
            "doctor ok -> exit 0; the tail holds the previous run before the new header", str(fin2["lines"][:8]))
    # audit
    for n, code, needle in ((0, 0, "No known vulnerabilities"), (2, 0, "Found 2 known vulnerability"),
                            (4, 1, "CRITICAL")):
        h.admin(f"system audit findings {n}")
        st, out, fin = _run_action(h, "/api/ops/security-audit", "security-audit")
        h.check(st == 200 and fin.get("exit_code") == code and any(needle in x for x in fin.get("lines", [])),
                f"audit findings {n} -> exit {code}", str(fin.get("lines", [])[-4:]))
    h.admin("system audit findings 0")
    for path, name in (("/api/ops/prompt-size", "prompt-size"), ("/api/ops/dump", "dump"),
                       ("/api/ops/config-migrate", "config-migrate")):
        st, out, fin = _run_action(h, path, name)
        h.check(st == 200 and out.get("name") == name and fin.get("exit_code") == 0, f"{name} action", str(fin)[:120])

    # backup: create -> zip on disk -> download -> chunk
    st, body = h.rest("POST", "/api/ops/backup?profile=bumble", profile="bumble")
    h.check(st == 422, "backup without a JSON body -> 422", f"{st} {body}")
    st, out, fin = _run_action(h, "/api/ops/backup", "backup", "bumble", body={})
    archive = out.get("archive", "")
    h.check(st == 200 and out.get("name") == "backup" and archive.startswith(h.home_of("bumble") + "/backups/hermes-backup-")
            and archive.endswith(".zip") and fin.get("exit_code") == 0 and f"Backup complete: {archive}" in fin["lines"],
            "backup -> archive under <bumble home>/backups, exit 0", f"{out} {fin.get('lines', [])[-3:]}")
    for _ in range(30):
        if Path(archive).is_file():
            break
        time.sleep(0.1)
    h.check(Path(archive).is_file() and oct(os.stat(archive).st_mode & 0o777) == "0o600", "the zip is written (0600)",
            archive)
    st, hdrs, raw = h.request("GET", f"/api/ops/backup/download?archive={quote(archive)}&profile=bumble", profile="bumble")
    names = zipfile.ZipFile(io.BytesIO(raw)).namelist() if st == 200 else []
    h.check(st == 200 and hdrs.get("content-type", "").startswith("application/zip")
            and Path(archive).name in hdrs.get("content-disposition", "") and "MOCK-README.txt" in names
            and raw == Path(archive).read_bytes(), "download serves the real zip as an attachment", f"{st} {names}")
    st, ch = h.rest("GET", f"/api/ops/backup/chunk?archive={quote(archive)}&offset=0&length=100&profile=bumble",
                    profile="bumble")
    st2, ch2 = h.rest("GET", f"/api/ops/backup/chunk?archive={quote(archive)}&offset=100&profile=bumble", profile="bumble")
    h.check(st == 200 and ch["size"] == len(raw) and ch["done"] is False and base64.b64decode(ch["data"]) == raw[:100]
            and st2 == 200 and ch2["done"] is True and base64.b64decode(ch2["data"]) == raw[100:],
            "chunks reassemble the zip", f"{ch.get('size')} {ch2.get('done')}")
    for q, code, detail in ((f"archive={quote(archive)}&offset=-1", 400, "offset/length out of range"),
                            (f"archive={quote(archive)}&length=0", 400, "offset/length out of range")):
        st, body = h.rest("GET", f"/api/ops/backup/chunk?{q}&profile=bumble", profile="bumble")
        h.check(st == code and body == {"detail": detail}, f"chunk {q.split('&', 1)[1]} -> {code}", f"{st} {body}")
    gone = h.home_of("bumble") + "/backups/hermes-backup-nope.zip"
    outside = h.home_of("default") + "/gateway_state.json"
    for arc, prof, code, detail in ((gone, "bumble", 404, "Backup not found"),
                                    (outside, "default", 403, "Backup is outside the dashboard backup directory"),
                                    (archive, "default", 403, "Backup is outside the dashboard backup directory")):
        st, body = h.rest("GET", f"/api/ops/backup/download?archive={quote(arc)}&profile={prof}", profile=prof)
        h.check(st == code and body == {"detail": detail}, f"download {Path(arc).name} as {prof} -> {code}",
                f"{st} {body}")
    st, body = h.rest("GET", "/api/ops/backup/download?profile=bumble", profile="bumble")
    h.check(st == 422 and body["detail"][0]["loc"] == ["query", "archive"], "download without archive -> 422",
            f"{st} {body}")
    st, out = h.rest("POST", "/api/ops/backup?profile=default", body={"output": "/nowhere/never-written.zip"})
    fin = h.poll_action("backup")
    h.check(st == 200 and "archive" not in out and fin.get("exit_code") == 0 and not Path("/nowhere").exists(),
            "an output path is accepted but never written", f"{out}")
    # backup fail / slow / concurrent / spawn-fail / seed
    h.admin("system backup fail")
    st, out, fin = _run_action(h, "/api/ops/backup", "backup", "default", body={})
    h.check(st == 200 and fin.get("exit_code") == 1 and "Error:" in fin["lines"][-1]
            and not Path(out.get("archive", "/x")).exists(), "backup fail -> exit 1, no zip", str(fin["lines"][-1:]))
    h.admin("system backup slow")
    st, slow = h.rest("POST", "/api/ops/backup?profile=default", body={})
    time.sleep(0.4)
    st2, mid = h.rest("GET", "/api/actions/backup/status?profile=default")
    st3, second = h.rest("POST", "/api/ops/backup?profile=default", body={})
    fin = h.poll_action("backup")
    h.check(mid.get("running") is True and fin.get("exit_code") == 2 and "already running" in fin["lines"][-1]
            and second.get("pid") != slow.get("pid"), "backup slow keeps running; a second backup exits 2",
            f"{mid.get('running')} {fin.get('lines', [])[-1:]}")
    for _ in range(80):
        if Path(slow.get("archive", "/x")).is_file():
            break
        time.sleep(0.1)
    h.check(Path(slow.get("archive", "/x")).is_file(), "the slow backup still finishes and writes its zip",
            slow.get("archive"))
    h.admin("system backup spawn-fail")
    st, body = h.rest("POST", "/api/ops/backup?profile=default", body={})
    h.check(st == 500 and body["detail"].startswith("Failed to run backup"), "backup spawn-fail -> 500",
            f"{st} {body}")
    h.admin("system backup ok")
    res = h.admin("system backup seed 2 profile=bumble")
    seeded = res.get("written", [])
    h.check(len(seeded) == 2 and all(Path(p).is_file() and time.time() - os.stat(p).st_mtime > 86000 for p in seeded),
            "backup seed writes older zips", str(seeded))
    # config-file-tooling off
    h.admin("system config-file-tooling off")
    _, s9 = _status(h, "default")
    st, body = h.rest("POST", "/api/ops/backup?profile=default", body={})
    st2, body2 = h.rest("POST", "/api/ops/import?profile=bumble", profile="bumble", body={"archive": seeded[0]})
    h.check(s9["config_file_tooling"] is False and st == 409 and body["detail"].startswith("Backup copies the local")
            and st2 == 409 and body2["detail"].startswith("Restore copies"), "config-file-tooling off -> 409s",
            f"{st} {body} {st2}")
    h.admin("system config-file-tooling on")
    # import
    st, body = h.rest("POST", "/api/ops/import", profile="bumble", body={"archive": seeded[0]})
    h.check(st == 400 and "requires an explicit profile" in body["detail"], "import without ?profile= -> 400",
            f"{st} {body}")
    for b, code in (({}, 422), ({"archive": ""}, 400), ({"archive": seeded[0] + ".missing"}, 404)):
        st, body = h.rest("POST", "/api/ops/import?profile=bumble", profile="bumble", body=b)
        h.check(st == code, f"import {b} -> {code}", f"{st} {body}")
    st, imp = h.rest("POST", "/api/ops/import?profile=bumble", profile="bumble",
                     body={"archive": seeded[0], "force": True, "request_key": "s2-system-1"})
    st2, rep = h.rest("POST", "/api/ops/import?profile=bumble", profile="bumble",
                      body={"archive": seeded[0], "request_key": "s2-system-1"})
    fin = h.poll_action("import", profile="bumble")
    h.check(st == 200 and len(imp.get("action_id", "")) == 32 and rep.get("replayed") is True
            and rep.get("pid") == imp.get("pid") and fin.get("exit_code") == 0
            and any(imp["action_id"] in x for x in fin["lines"]), "import starts (mock), a repeated key replays",
            f"{imp} {rep}")
    boundary = "hssystemboundary"

    def upload(data: bytes, name="file"):
        payload = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"b.zip\"\r\n"
                   f"Content-Type: application/zip\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
        return h.rest("POST", "/api/ops/import-upload?profile=bumble", profile="bumble", data=payload,
                      content_type=f"multipart/form-data; boundary={boundary}")
    st, body = upload(b"not a zip")
    h.check(st == 400 and body == {"detail": "Uploaded archive is not a valid zip file"}, "upload not a zip -> 400",
            f"{st} {body}")
    st, body = upload(b"x", name="other")
    h.check(st == 422 and body == {"detail": "Missing archive file"}, "upload without file -> 422", f"{st} {body}")
    zipped = Path(seeded[0]).read_bytes()
    st, body = upload(zipped)
    h.poll_action("import", profile="bumble")
    h.check(st == 200 and body.get("name") == "import" and body.get("uploaded_bytes") == len(zipped)
            and "/backups/dashboard-import-" in body.get("archive", "") and not Path(body["archive"]).exists(),
            "upload starts an import; the staged name is never written", str(body))
    # checkpoints prune
    st, body = h.rest("POST", "/api/ops/checkpoints/prune", profile="default")
    h.check(st == 400, "prune without ?profile= -> 400", f"{st} {body}")
    st, out, fin = _run_action(h, "/api/ops/checkpoints/prune", "checkpoints-prune", "default")
    _, cd2 = h.rest("GET", "/api/ops/checkpoints?profile=default")
    _, cb2 = h.rest("GET", "/api/ops/checkpoints?profile=bumble", profile="bumble")
    h.check(fin.get("exit_code") == 0 and cd2 == {"sessions": [], "total_bytes": 0} and len(cb2["sessions"]) == 1,
            "prune empties that profile's checkpoints only", f"{cd2} {cb2}")
    # debug share
    st, body = h.rest("POST", "/api/ops/debug-share?profile=default")
    h.check(st == 400 and "nous_consent" in body["detail"], "debug share without consent -> 400", f"{st} {body}")
    st, body = h.rest("POST", "/api/ops/debug-share?profile=default", body={"consent": True})
    h.check(st == 400, "legacy consent:true is not accepted", f"{st}")
    st, body = h.rest("POST", "/api/ops/debug-share?profile=default", body={"nous_consent": True, "lines": "x"})
    h.check(st == 422, "debug share lines not an int -> 422", f"{st} {body}")
    st, body = h.rest("POST", "/api/ops/debug-share?profile=default", body={"nous_consent": True, "lines": 200})
    h.check(st == 200 and body.get("destination") == "nous" and ".invalid/" in body.get("view_url", "")
            and body.get("redacted") is True and body.get("upload_id"), "debug share (mock link)", str(body))
    h.admin("system share fail")
    st, body = h.rest("POST", "/api/ops/debug-share?profile=default", body={"nous_consent": True})
    h.check(st == 502 and body["detail"].startswith("Upload failed:"), "share fail -> 502", f"{st} {body}")
    h.admin("system share ok")

    # 4. faults ----------------------------------------------------------------------------------------------------------
    h.admin("fail rest GET /api/logs 500 times=1 detail=disk_gone")
    st, body = _logs(h, "default")
    st2, _ = _logs(h, "default")
    h.check(st == 500 and body == {"detail": "disk_gone"} and st2 == 200, "fail rest on /api/logs (used up)",
            f"{st} {body} {st2}")
    h.admin("delay rest GET /api/analytics/usage 0.4")
    t0 = time.monotonic()
    _usage(h, "default")
    h.check(time.monotonic() - t0 >= 0.35, "delay rest on /api/analytics/usage", f"{time.monotonic() - t0:.2f}s")
    h.admin("clear")
    h.admin("fail rpc usage.bars 5026 message=boom")
    e = h.err(ws.request("usage.bars", {}))
    h.check(e.get("code") == 5026 and e.get("message") == "boom" and "data" not in e, "fail rpc on usage.bars", str(e))
    h.admin("clear")

    # 5. the other admin levers --------------------------------------------------------------------------------------------
    h.admin("system store corrupt profile=bumble")
    st, body = _usage(h, "bumble")
    e = h.err(ws.request("insights.get", {"profile": "bumble"}))
    _, sc = _status(h, "bumble")
    h.check(st == 503 and body["detail"]["error"] == "state_db_corrupt" and body["detail"]["path"].endswith("state.db")
            and e.get("code") == 5017 and sc["components"]["storage"] == {"status": "degraded", "reason": "corrupt"},
            "store corrupt -> 503, insights 5017, storage degraded", f"{st} {body} {e}")
    h.admin("system store ok profile=bumble")
    st, _ = _usage(h, "bumble")
    h.check(st == 200, "store ok", str(st))
    h.check(ws.call("usage.bars", {"profile": "bumble"}) == {"ok": True, "available": False}, "usage.bars: no plan")
    h.admin("system plan healthy profile=bumble")
    r = ws.call("usage.bars", {"profile": "bumble"})
    h.check(r.get("available") is True and r["status"] == "healthy" and r["plan_bar"]["pct_used"] == 30
            and abs(r["plan_bar"]["fill_fraction"] - 0.7) < 1e-9 and r["topup_bar"] is None
            and r["subscription_remaining_display"] == "$14.00" and r["renews_display"] == "Jul 1, 2026",
            "plan healthy (routed to bumble)", str(r))
    h.check(ws.call("usage.bars", {}) == {"ok": True, "available": False}, "usage.bars without profile: the host")
    h.admin("system plan topup profile=bumble")
    r = ws.call("usage.bars", {"profile": "bumble"})
    h.check(r["has_topup"] is True and r["topup_bar"]["kind"] == "topup" and r["total_spendable_display"] == "$26.00",
            "plan topup", str(r))
    h.admin("system plan free profile=bumble")
    r = ws.call("usage.bars", {"profile": "bumble"})
    h.check(r["status"] == "free" and r["plan_name"] is None and r["plan_bar"] is None, "plan free", str(r))
    h.admin("system plan off profile=bumble")
    h.admin("system stats psutil off")
    _, s0 = h.rest("GET", "/api/system/stats")
    h.check(s0.get("psutil") is False and "memory" not in s0 and "process" not in s0, "stats psutil off", str(s0)[:120])
    h.admin("system stats psutil on")
    h.admin("system pressure memory critical")
    h.admin("system pressure disk elevated")
    _, sp = _status(h, "default")
    h.check(sp["memory"]["pressure"] == "critical" and sp["disk"]["pressure"] == "elevated"
            and sp["overall"] == s4["overall"], "pressure is advisory (overall unchanged)",
            f"{sp['memory']['pressure']} {sp['disk']}")
    h.admin("system pressure memory ok")
    h.admin("system pressure disk ok")
    h.admin("system fts 400 1000")
    _, sf = _status(h, "default")
    h.admin("system fts off")
    _, sg = _status(h, "default")
    h.check(sf.get("fts_rebuild") == {"pending": True, "total": 1000, "indexed": 400, "percent": 40}
            and "fts_rebuild" not in sg, "fts rebuild on/off", str(sf.get("fts_rebuild")))
    h.check(ws.call("system.battery", {}) == {"available": False, "percent": None, "plugged": None, "category": "dim"},
            "battery: none")
    h.admin("system battery 15")
    b1 = ws.call("system.battery", {"profile": "bumble"})
    h.admin("system battery 15 plugged=on")
    b2 = ws.call("system.battery", {})
    h.admin("system battery none")
    h.check(b1 == {"available": True, "percent": 15, "plugged": False, "category": "bad"}
            and b2["category"] == "good", "battery levels", f"{b1} {b2}")
    h.admin("system history on")
    st, hist = h.rest("GET", "/api/actions/security-audit/status?lines=50")
    h.check(hist.get("running") is False and hist.get("exit_code") is None and hist.get("pid") is None
            and _last_header(hist.get("lines", []), "security-audit") >= 0, "history on: unknown with an older tail",
            str(hist)[:200])
    h.admin("system history off")
    st, hist = h.rest("GET", "/api/actions/security-audit/status?lines=50")
    h.check(hist.get("lines") == [] and hist.get("pid") is None, "history off", str(hist)[:120])
    bad = h.admin_raw("system frobnicate")
    h.check(not bad.get("ok") and "system state" in bad.get("error", ""), "unknown verb -> ok:false with usage",
            str(bad)[:160])

    # 6. empty mode, and a profile created later -------------------------------------------------------------------------
    h.admin("empty system on")
    _, le = _logs(h, "default")
    st, ue = _usage(h, "bumble")
    _, ce = h.rest("GET", "/api/ops/checkpoints?profile=bumble", profile="bumble")
    st2, se = _status(h, "default")
    nulls = ue["totals"]["total_sessions"] > 0 or (ue["totals"]["total_input"] is None and ue["daily"] == []
                                                   and ue["totals"]["total_api_calls"] is None
                                                   and ue["totals"]["total_estimated_cost"] == 0)
    h.check(le == {"file": "agent", "lines": []} and st == 200 and nulls and ce == {"sessions": [], "total_bytes": 0}
            and st2 == 200 and se.get("version") == "1.0.7", "empty mode: no logs, no usage, no checkpoints",
            f"{le} {ue['totals']} {ce}")
    h.admin("empty system off")
    _, lf = _logs(h, "default")
    h.check(len(lf["lines"]) == 100, "empty off reseeds", str(len(lf["lines"])))
    h.admin("profile add s2sys")
    try:
        st, uf = _usage(h, "s2sys")
        _, lfresh = _logs(h, "s2sys")
        _, sfresh = _status(h, "s2sys")
        h.check(st == 200 and uf["totals"] == {"total_input": None, "total_output": None, "total_cache_read": None,
                                               "total_reasoning": None, "total_estimated_cost": 0,
                                               "total_actual_cost": 0, "total_sessions": 0, "total_api_calls": None}
                and uf["daily"] == [] and uf["by_model"] == [] and len(lfresh["lines"]) == 6
                and "s2sys" in sfresh.get("profiles", []), "a profile created later: null totals, a short log",
                f"{uf.get('totals')} {len(lfresh.get('lines', []))}")
    finally:
        h.admin("profile remove s2sys")

    # 7. RPC contract rules ------------------------------------------------------------------------------------------------
    rd = ws.call("insights.get", {"days": 30})
    rb = ws.call("insights.get", {"days": 30, "profile": "bumble"})
    r7 = ws.call("insights.get", {"days": 7, "profile": "bumble"})
    h.check(rd["days"] == 30 and rd["sessions"] == ud["totals"]["total_sessions"]
            and rb["sessions"] == ub["totals"]["total_sessions"] and rb != rd
            and r7["sessions"] <= rb["sessions"] and rb["messages"] > 0, "insights.get: same rows as analytics, routed",
            f"{rd} {rb} {r7}")
    for method, params in (("insights.get", {"bogus": 1}), ("usage.bars", {"bogus": 1}),
                           ("system.battery", {"profile": "bumble", "bogus": 1})):
        e = h.err(ws.request(method, params))
        h.check(e.get("code") == 4000 and "data" not in e
                and e.get("message", "").startswith(f"invalid params for {method}: bogus: Extra inputs are not permitted"),
                f"{method} unknown key -> 4000, no data", str(e))
    e = h.err(ws.request("insights.get", {"days": "abc"}))
    h.check(e.get("code") == 5017 and "unsupported operand" in e.get("message", ""),
            "insights.get days not a number -> 5017 (the handler's TypeError)", str(e))
    e = h.err(ws.request("insights.get", {"profile": "nobody"}))
    h.check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch",
            str(e))

    # restart: POST (coalesced), drain, socket 1012, new boot_id, actions unknown, then an outside restart ---------------
    h.admin("system restart-fail on")
    st, body = h.rest("POST", "/api/gateway/restart?profile=default")
    h.check(st == 500 and body["detail"].startswith("Failed to restart gateway"), "restart-fail -> 500", f"{st} {body}")
    h.admin("system restart-fail off")
    _run_action(h, "/api/ops/doctor", "doctor")          # a run this gateway process knows, before the restart
    h.admin("system restart-gap 5")
    stale = h.admin("system sentinel stale profile=bumble")   # (re-armed: the empty-mode checks above reseeded)
    old = h.identify()["instance_id"]
    boot = sd["memory"]["boot_id"]
    _, stats0 = h.rest("GET", "/api/system/stats")
    start0 = h.identify()["start_time"]
    _drain(ws)
    st, r1 = h.rest("POST", "/api/gateway/restart?profile=bumble", profile="bumble")
    st2, r2 = h.rest("POST", "/api/gateway/restart?profile=default")
    _, sdr = _status(h, "default")
    h.check(st == 200 and r1.get("name") == "gateway-restart" and isinstance(r1.get("pid"), int)
            and r2.get("pid") == r1.get("pid") and sdr["gateway_state"] == "draining"
            and sdr["gateway_running"] is True, "restart: coalesced second call, status draining in the gap",
            f"{r1} {r2} {sdr.get('gateway_state')}")
    closed = None
    try:
        ws.wait(lambda f: False, 6)
    except Exception as exc:
        closed = getattr(exc, "code", None)
    new = _wait_instance(h, old)
    # before any system route: the reg.on_restart hook already forgot this module's runs (no lazy boot_id check)
    _, dfirst = _retry(lambda: h.rest("GET", "/api/actions/doctor/status?lines=5"))
    _, stats1 = _retry(lambda: h.rest("GET", "/api/system/stats"))
    h.check(dfirst.get("running") is False and dfirst.get("pid") is None and dfirst.get("exit_code") is None,
            "restart hook: the doctor run reads unknown at once", str(dfirst)[:160])
    h.check(h.identify()["start_time"] > start0
            and stats1["process"]["create_time"] > stats0["process"]["create_time"],
            "restart: control-socket start_time and /api/system/stats create_time move (a new process)",
            f"{start0} {stats0['process']['create_time']} -> {stats1['process']['create_time']}")
    _, sn = _retry(lambda: _status(h, "default"))
    parked = _parked_expected(h)
    h.check(closed == 1012 and new != old and sn["memory"]["boot_id"] != boot
            and sn["gateway_state"] == ("degraded" if parked else "running") and sn["gateway_running"] is True,
            "restart: socket closed 1012, new instance and boot_id, serving (degraded iff a chat app is parked)",
            f"{closed} {old}->{new} {sn.get('gateway_state')} parked={parked}")
    _, sbn = _status(h, "bumble")
    h.check(sbn["memory"]["boot_id"] == stale["boot_id"],
            "restart: a sibling's stale sentinel does not move (only the launch home's is stamped)",
            str(sbn["memory"]["boot_id"]))
    h.admin("system sentinel none profile=bumble")
    fin = h.poll_action("gateway-restart")
    _, dstat = h.rest("GET", "/api/actions/doctor/status?lines=200")
    h.check(fin.get("exit_code") == 0 and fin.get("pid") == r1.get("pid") and fin["lines"][-1] == "Gateway restarted",
            "gateway-restart status after the restart: exit 0", str(fin)[:200])
    h.check(dstat.get("running") is False and dstat.get("exit_code") is None and dstat.get("pid") is None
            and _last_header(dstat.get("lines", []), "doctor") >= 0, "after a restart the doctor run reads unknown "
            "(its tail stays)", str(dstat)[:200])
    # a parked chat app makes the next boot degraded; without one it is running (decided per process)
    if "connections" not in loaded:
        h.admin("system platform telegram fatal profile=default")
    h.admin("system restart-gap 0.5")
    res = h.admin("system restart")
    new2 = _wait_instance(h, new)
    _, sn2 = _retry(lambda: _status(h, "default"))
    h.check(res.get("restarting") is True and res.get("pid") != r1.get("pid") and new2 != new
            and sn2["memory"]["boot_id"] != sn["memory"]["boot_id"],
            "admin restart (outside restart, not coalesced) -> another new instance", f"{res} {new}->{new2}")
    h.check(sn2["gateway_state"] == "degraded" and sn2["gateway_running"] is True and sn2["gateway_drainable"] is True,
            "a boot with a parked (fatal) chat app serves as degraded (1.0.7 _serving_state)", str(sn2.get("gateway_state")))
    h.poll_action("gateway-restart")
    if "connections" not in loaded:
        h.admin("system platform telegram clear profile=default")

    stats = h.admin("stats")["stage2"]
    h.check("system" in stats["loaded"] and {"insights.get", "usage.bars", "system.battery"} <= set(stats["rpcs"]),
            "stats list the module", str(stats)[:200])
