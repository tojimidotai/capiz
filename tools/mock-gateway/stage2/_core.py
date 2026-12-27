"""Shared Stage 2 machinery (mock-architecture §2.3, §5.1): faults, jobs, actions and
``/api/actions/{name}/status``, the plugin-socket gate, global events and the generic admin verbs.

Owned by Mock Step 0. Modules never edit this file; they reach it through ``Ctx`` (``ctx.jobs``,
``ctx.actions``, ``ctx.emit_global``) and through the admin grammar below.

Admin grammar (``mock-admin`` control verb, ``mock_gateway.py --admin "<action>"``): words separated by
spaces (shell-style quotes allowed), then ``key=value`` pairs, then an optional trailing JSON object.

  fail rest <METHOD|*> <path|template|prefix*> <status> [times=1|N|*] [detail=…] [profile=<name>]
  fail rpc <method> <code> [message=…] [reason=…] [times=1|N|*] [profile=<name>]
  delay rest [<METHOD>] <path|template|prefix*> <seconds> [times=…]     (real seconds, not --speed)
  delay rpc <method> <seconds> [times=…]
  hang rpc <method> [times=…]                    never answers (the client's timeout path)
  clear [rest|rpc|all]                           drop faults (and release hung calls without an answer)
  reset <group|all> / empty <group|all> on|off / state <group> [profile]
  emit <event.type> [json]                       a global event (session_id "") to every /api/ws socket
  event-latency real|instant                     real: emit_global waits the change watcher's interval
  jobs list | jobs manual on|off | jobs step <id|kind|all> [n] | jobs hold <kind> | jobs release <kind>
  jobs fail-next <kind> [exit=1] [at=<step>] [line=…]
  plugin <name> enable|disable                   plugin REST → 404 "Plugin not found", plugin sockets → 403
  profile serve-delay <seconds>                  the next created profile is hot-served after this delay
  profile add <name> [model=…] [provider=…] [description=…] [clone_from=…] / profile remove <name>
  profile rename <old> <new>
  <group> <verb> …                               the module's own admin handler
"""
from __future__ import annotations

import asyncio
import inspect
import json
import re
import shlex
import time

import _api

# HA/tui_gateway/change_watcher.py 919-943 and mock-architecture §6.3: how long a change takes to show.
WATCH_DELAY = {"cron.changed": 1.0, "platforms.changed": 5.0, "pairing.changed": 2.0, "skills.changed": 5.0,
               "sessions.changed": 2.0, "projects.changed": 2.0}
WATCH_DELAY_DEFAULT = 1.0

# HA/hermes_cli/web_server_gateway.py 335-346 (+ web_server.py:775 computer-use-grant).
KNOWN_ACTIONS = ("gateway-restart", "gateway-start", "gateway-stop", "gateway-migrate", "hermes-update", "doctor",
                 "security-audit", "backup", "import", "checkpoints-prune", "skills-install", "skills-uninstall",
                 "skills-update", "curator-run", "prompt-size", "dump", "config-migrate", "tools-post-setup",
                 "computer-use-grant")

_SECRET_KEY = re.compile(r"(api[_-]?key|token|secret|password|passwd|bearer|credential|private[_-]?key)", re.I)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Admin grammar
# ─────────────────────────────────────────────────────────────────────────────────────────────

_KW = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*=")


def parse_action(action: str) -> tuple[list[str], dict, object]:
    """``"fail rest GET /api/x 500 times=2 {…}"`` → (words, kw, json or None)."""
    if not isinstance(action, str) or not action.strip():
        raise ValueError("empty admin action")
    text = action.strip()
    obj = None
    for i, ch in enumerate(text):
        if ch in "{[" and (i == 0 or text[i - 1].isspace()):
            try:
                obj = json.loads(text[i:])
            except ValueError:
                continue
            text = text[:i].strip()
            break
    try:
        tokens = shlex.split(text)
    except ValueError as exc:
        raise ValueError(f"cannot parse admin action: {exc}") from None
    words, kw = [], {}
    for tok in tokens:
        if _KW.match(tok) and not tok.startswith("/"):
            k, v = tok.split("=", 1)
            kw[k] = v
        else:
            words.append(tok)
    return words, kw, obj


def _times(kw: dict) -> int | None:
    raw = kw.get("times", "1")
    if raw in ("*", "inf", "all"):
        return None
    try:
        n = int(raw)
    except ValueError:
        raise ValueError(f"times must be a number or '*', got {raw!r}") from None
    if n < 1:
        raise ValueError("times must be at least 1")
    return n


def masked(value, depth: int = 0):
    """A JSON-safe copy with secret-looking keys masked (for ``state`` dumps)."""
    if depth > 12:
        return "…"
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            key = str(k)
            if _SECRET_KEY.search(key) and isinstance(v, (str, bytes)) and not str(v).startswith("••••") and v:
                out[key] = _api.mask(v)
            else:
                out[key] = masked(v, depth + 1)
        return out
    if isinstance(value, (list, tuple, set, frozenset)):
        items = sorted(value, key=str) if isinstance(value, (set, frozenset)) else value
        return [masked(v, depth + 1) for v in items]
    if isinstance(value, bytes):
        return f"<{len(value)} bytes>"
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if hasattr(value, "to_dict"):
        return masked(value.to_dict(), depth + 1)
    if hasattr(value, "name") and hasattr(value, "profile_id"):
        return f"<profile {value.name}>"
    return repr(value)[:200]


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Faults
# ─────────────────────────────────────────────────────────────────────────────────────────────

class _Fault:
    def __init__(self, kind: str, **fields):
        self.kind = kind
        self.__dict__.update(fields)

    def consume(self) -> bool:
        """True while the fault still applies; counts one use."""
        if self.times is None:
            return True
        if self.times <= 0:
            return False
        self.times -= 1
        return True

    def describe(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if k not in ("template",)}


def _path_matcher(selector: str):
    selector = selector.split("?", 1)[0]
    if selector.endswith("*"):
        prefix = selector[:-1]
        return lambda path: path.startswith(prefix)
    if "{" in selector:
        tpl = _api.Template(selector)
        return lambda path: tpl.match(path) is not None
    exact = selector.rstrip("/") or "/"
    return lambda path: (path.rstrip("/") or "/") == exact


class Faults:
    """``fail`` / ``delay`` / ``hang`` for any REST route or RPC, core ones included. REST faults apply after
    the auth guards (Origin, ticket, profile scope), as a handler error would."""

    def __init__(self, loader):
        self.loader = loader
        self.rest: list[_Fault] = []
        self.rpc: list[_Fault] = []
        self.hung: set[asyncio.Future] = set()

    def _rest_profile(self, req, grant) -> str:
        value = req.q("profile")
        if value and value.strip() and value.strip().lower() not in ("current", "all"):
            return value.strip()
        prof = self.loader.gw.profile_for_home(grant["profile_id"]) if grant else None
        return prof.name if prof else "default"

    async def before_rest(self, req, grant=None) -> None:
        if not self.rest:
            return
        path = req.path
        for f in list(self.rest):
            if f.method not in ("*", req.method) or not f.match(path):
                continue
            if f.profile and f.profile != self._rest_profile(req, grant):
                continue
            if not f.consume():
                self.rest.remove(f)
                continue
            if f.times == 0:
                self.rest.remove(f)
            if f.kind == "delay":
                self.loader.log("FAULT", f"delay {req.method} {req.raw_path} {f.seconds}s")
                await asyncio.sleep(f.seconds)
                continue
            self.loader.log("FAULT", f"fail {req.method} {req.raw_path} -> {f.status}")
            raise self.loader.core.HttpError(f.status, {"detail": f.detail}, f"mock fault ({f.status})")

    async def before_rpc(self, method: str, profile=None) -> None:
        if not self.rpc:
            return
        name = getattr(profile, "name", None)
        for f in list(self.rpc):
            if f.method != method or (f.profile and f.profile != name):
                continue
            if not f.consume():
                self.rpc.remove(f)
                continue
            if f.times == 0:
                self.rpc.remove(f)
            if f.kind == "delay":
                self.loader.log("FAULT", f"delay rpc {method} {f.seconds}s")
                await asyncio.sleep(f.seconds)
                continue
            if f.kind == "hang":
                self.loader.log("FAULT", f"hang rpc {method}")
                fut = asyncio.get_running_loop().create_future()
                self.hung.add(fut)
                try:
                    await fut
                finally:
                    self.hung.discard(fut)
                raise asyncio.CancelledError()
            self.loader.log("FAULT", f"fail rpc {method} -> {f.code}")
            core = self.loader.core
            if f.reason:
                raise core.Refusal(f.code, f.message or f.reason, {"reason": f.reason})
            raise core.Refusal(f.code, f.message or "mock fault", None, legacy=True)

    # admin ---------------------------------------------------------------------------------------
    def admin_fail(self, args: list[str], kw: dict) -> dict:
        if not args or args[0] not in ("rest", "rpc"):
            raise ValueError("fail rest <METHOD> <path> <status> … | fail rpc <method> <code> …")
        times = _times(kw)
        if args[0] == "rest":
            if len(args) != 4:
                raise ValueError("fail rest <METHOD|*> <path|template|prefix*> <status> [times=] [detail=] [profile=]")
            method, selector, status = args[1].upper(), args[2], args[3]
            try:
                status = int(status)
            except ValueError:
                raise ValueError(f"status must be a number, got {status!r}") from None
            reason = self.loader.core.REASONS.get(status, "Mock fault")
            f = _Fault("fail", method=method, selector=selector, match=_path_matcher(selector), status=status,
                       detail=kw.get("detail", reason), times=times, profile=kw.get("profile"))
            self.rest.append(f)
            return {"fault": "rest", "method": method, "selector": selector, "status": status,
                    "times": times if times is not None else "*"}
        if len(args) != 3:
            raise ValueError("fail rpc <method> <code> [message=] [reason=] [times=] [profile=]")
        try:
            code = int(args[2])
        except ValueError:
            raise ValueError(f"code must be a number, got {args[2]!r}") from None
        f = _Fault("fail", method=args[1], code=code, message=kw.get("message"), reason=kw.get("reason"),
                   times=times, profile=kw.get("profile"))
        self.rpc.append(f)
        return {"fault": "rpc", "method": args[1], "code": code, "times": times if times is not None else "*"}

    def admin_delay(self, args: list[str], kw: dict) -> dict:
        if not args or args[0] not in ("rest", "rpc"):
            raise ValueError("delay rest [<METHOD>] <path> <seconds> | delay rpc <method> <seconds>")
        times = _times(kw)
        try:
            seconds = max(0.0, min(600.0, float(args[-1])))
        except ValueError:
            raise ValueError(f"seconds must be a number, got {args[-1]!r}") from None
        if args[0] == "rest":
            if len(args) == 3:
                method, selector = "*", args[1]
            elif len(args) == 4:
                method, selector = args[1].upper(), args[2]
            else:
                raise ValueError("delay rest [<METHOD>] <path|template|prefix*> <seconds> [times=]")
            self.rest.append(_Fault("delay", method=method, selector=selector, match=_path_matcher(selector),
                                    seconds=seconds, times=times, profile=kw.get("profile")))
            return {"delay": "rest", "method": method, "selector": selector, "seconds": seconds}
        if len(args) != 3:
            raise ValueError("delay rpc <method> <seconds> [times=]")
        self.rpc.append(_Fault("delay", method=args[1], seconds=seconds, times=times, profile=kw.get("profile")))
        return {"delay": "rpc", "method": args[1], "seconds": seconds}

    def admin_hang(self, args: list[str], kw: dict) -> dict:
        if len(args) != 2 or args[0] != "rpc":
            raise ValueError("hang rpc <method> [times=]")
        self.rpc.append(_Fault("hang", method=args[1], times=_times(kw), profile=kw.get("profile")))
        return {"hang": "rpc", "method": args[1]}

    def clear(self, which: str = "all") -> dict:
        n = 0
        if which in ("rest", "all"):
            n += len(self.rest)
            self.rest.clear()
        if which in ("rpc", "all"):
            n += len(self.rpc)
            self.rpc.clear()
            for fut in list(self.hung):
                if not fut.done():
                    fut.cancel()
        return {"cleared": n}

    def describe(self) -> list[dict]:
        out = []
        for f in self.rest:
            out.append({"on": "rest", "kind": f.kind, "method": f.method, "selector": f.selector,
                        "times": f.times if f.times is not None else "*"})
        for f in self.rpc:
            out.append({"on": "rpc", "kind": f.kind, "method": f.method,
                        "times": f.times if f.times is not None else "*"})
        if self.hung:
            out.append({"on": "rpc", "kind": "hung-now", "count": len(self.hung)})
        return out


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Jobs (long-running work, stepped by time × speed or by hand)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class Job:
    """``ctx.jobs.start(kind, profile, steps, …)``. Each step is ``(delay_s, op)`` with op one of
    ``{"line": str}``, ``{"progress": 0-100}`` or ``{"set": {…}}`` (merged into ``job.fields``; a ``result``
    key there sets ``job.result``)."""

    TERMINAL = ("done", "failed", "cancelled")

    def __init__(self, engine, jid: str, kind: str, profile: str, steps, result, exit_code: int, on_change):
        self.engine = engine
        self.id = jid
        self.kind = kind
        self.profile = profile
        self.steps = list(steps)
        self.state = "queued"
        self.lines: list[str] = []
        self.progress = 0
        self.exit_code: int | None = None
        self.result = result
        self.fields: dict = {}
        self.started_at: float | None = None
        self.finished_at: float | None = None
        self.step = 0
        self.pid = engine.next_pid()
        self._final_exit = int(exit_code)
        self._on_change = on_change
        self._resume = asyncio.Event()
        self._resume.set()
        self._credits = 0
        self.task: asyncio.Task | None = None

    @property
    def running(self) -> bool:
        return self.state not in self.TERMINAL

    def to_dict(self, lines: int | None = 20) -> dict:
        return {"id": self.id, "kind": self.kind, "profile": self.profile, "state": self.state,
                "progress": self.progress, "step": self.step, "steps": len(self.steps), "exit_code": self.exit_code,
                "pid": self.pid, "result": self.result, "fields": dict(self.fields),
                "lines": self.lines[-lines:] if lines else list(self.lines),
                "started_at": self.started_at, "finished_at": self.finished_at}

    def _notify(self) -> None:
        if self._on_change is None:
            return
        try:
            out = self._on_change(self)
            if inspect.isawaitable(out):
                asyncio.ensure_future(out)
        except Exception as exc:  # a module bug must not kill the job
            self.engine.loader.log("ERROR", f"job {self.id} on_change failed: {type(exc).__name__}: {exc}")

    def cancel(self) -> None:
        if not self.running:
            return
        self.state = "cancelled"
        self.finished_at = time.time()
        if self.task is not None:
            self.task.cancel()
        self._notify()

    def pause(self) -> None:
        if self.state in ("queued", "running"):
            self.state = "paused"
            self._resume.clear()
            self._notify()

    def resume(self) -> None:
        if self.state == "paused":
            self.state = "running"
            self._resume.set()
            self._notify()

    def grant(self, n: int) -> None:
        self._credits += max(0, n)

    async def _wait_step(self, delay: float) -> None:
        engine = self.engine
        if not engine.manual:
            await asyncio.sleep(max(0.0, float(delay)) * engine.loader.gw.speed)
            return
        while engine.manual:
            if self._credits > 0:
                self._credits -= 1
                return
            await asyncio.sleep(0.03)

    async def run(self) -> None:
        engine = self.engine
        self.state = "running"
        self.started_at = time.time()
        plan = engine.fail_plans.pop(self.kind, None)
        self._notify()
        try:
            for i, (delay, op) in enumerate(self.steps):
                if plan is not None and plan["at"] is not None and i >= plan["at"]:
                    break
                if i == len(self.steps) - 1:
                    while self.kind in engine.held:
                        await asyncio.sleep(0.03)
                await self._wait_step(delay)
                await self._resume.wait()
                if not isinstance(op, dict):
                    op = {"line": str(op)}
                if "line" in op:
                    self.lines.append(str(op["line"]))
                if "progress" in op:
                    self.progress = max(0, min(100, int(op["progress"])))
                if "set" in op and isinstance(op["set"], dict):
                    sets = dict(op["set"])
                    if "result" in sets:
                        self.result = sets.pop("result")
                    self.fields.update(sets)
                self.step = i + 1
                self._notify()
            if plan is not None:
                if plan.get("line"):
                    self.lines.append(plan["line"])
                self.exit_code = plan["exit"]
                self.state = "failed"
            else:
                self.exit_code = self._final_exit
                self.state = "done" if self._final_exit == 0 else "failed"
                if self.state == "done" and any(isinstance(op, dict) and "progress" in op for _, op in self.steps):
                    self.progress = 100
        except asyncio.CancelledError:
            if self.state != "cancelled":
                self.state = "cancelled"
        finally:
            self.finished_at = self.finished_at or time.time()
            self._notify()


class JobEngine:
    def __init__(self, loader):
        self.loader = loader
        self.jobs: dict[str, Job] = {}
        self.counters: dict[str, int] = {}
        self.manual = False
        self.held: set[str] = set()
        self.fail_plans: dict[str, dict] = {}
        self._pid = 41000

    def next_pid(self) -> int:
        self._pid += 1
        return self._pid

    def start(self, kind: str, profile, steps, *, result=None, exit_code: int = 0, on_change=None) -> Job:
        name = getattr(profile, "name", profile) or "default"
        n = self.counters.get(kind, 0) + 1
        self.counters[kind] = n
        job = Job(self, f"{kind}-{n}", kind, str(name), steps, result, exit_code, on_change)
        self.jobs[job.id] = job
        job.task = asyncio.ensure_future(job.run())
        if len(self.jobs) > 500:
            for old in [j for j in self.jobs.values() if not j.running][:100]:
                self.jobs.pop(old.id, None)
        return job

    def get(self, job_id: str) -> Job | None:
        return self.jobs.get(job_id)

    def latest(self, kind: str, profile=None) -> Job | None:
        name = getattr(profile, "name", profile)
        for job in reversed(list(self.jobs.values())):
            if job.kind == kind and (name is None or job.profile == name):
                return job
        return None

    def _select(self, which: str) -> list[Job]:
        if which == "all":
            return [j for j in self.jobs.values() if j.running]
        if which in self.jobs:
            return [self.jobs[which]]
        return [j for j in self.jobs.values() if j.kind == which and j.running]

    def admin(self, args: list[str], kw: dict) -> dict:
        if not args or args[0] == "list":
            return {"manual": self.manual, "held": sorted(self.held), "fail_next": sorted(self.fail_plans),
                    "jobs": [j.to_dict(lines=3) for j in self.jobs.values()]}
        verb = args[0]
        if verb == "manual":
            if len(args) != 2 or args[1] not in ("on", "off"):
                raise ValueError("jobs manual on|off")
            self.manual = args[1] == "on"
            return {"manual": self.manual}
        if verb == "step":
            if len(args) < 2:
                raise ValueError("jobs step <id|kind|all> [n]")
            n = int(args[2]) if len(args) > 2 else 1
            jobs = self._select(args[1])
            for j in jobs:
                j.grant(n)
            return {"stepped": [j.id for j in jobs], "n": n}
        if verb in ("hold", "release"):
            if len(args) != 2:
                raise ValueError(f"jobs {verb} <kind>")
            (self.held.add if verb == "hold" else self.held.discard)(args[1])
            return {"held": sorted(self.held)}
        if verb == "fail-next":
            if len(args) != 2:
                raise ValueError("jobs fail-next <kind> [exit=1] [at=<step>] [line=…]")
            at = kw.get("at")
            self.fail_plans[args[1]] = {"exit": int(kw.get("exit", 1)), "at": int(at) if at not in (None, "") else None,
                                        "line": kw.get("line", "")}
            return {"fail_next": args[1], **self.fail_plans[args[1]]}
        if verb in ("cancel", "pause", "resume"):
            jobs = self._select(args[1]) if len(args) > 1 else []
            for j in jobs:
                getattr(j, verb)()
            return {verb: [j.id for j in jobs]}
        raise ValueError("jobs list|manual|step|hold|release|fail-next|cancel|pause|resume")

    def summary(self) -> dict:
        running = [j.id for j in self.jobs.values() if j.running]
        return {"total": len(self.jobs), "running": running, "manual": self.manual, "held": sorted(self.held)}

    def shutdown(self) -> None:
        for job in self.jobs.values():
            if job.task is not None and not job.task.done():
                job.task.cancel()


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Actions (spawned CLI actions polled through /api/actions/{name}/status)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class _UnknownRun:
    """A run this gateway process did not spawn (only its log tail is left on disk)."""

    running = False
    exit_code = None
    pid = None
    state = "unknown"

    def __init__(self, lines):
        self.lines = lines


class Actions:
    """``ctx.actions.spawn(name, profile, lines, …)`` answers like ``spawn_profile_action``
    (``HA/hermes_cli/web_routers/_common.py:162-169``): ``{"ok": True, "pid": <fake>, "name": name}``. The
    status route reads the latest run of that name, as the real one tails one log per name."""

    def __init__(self, loader):
        self.loader = loader
        self.latest: dict[str, Job] = {}
        self.dynamic: set[str] = set()

    def spawn(self, name: str, profile, lines, *, exit_code: int = 0, step_s: float = 0.4, on_change=None) -> dict:
        steps = [(step_s, {"line": str(line)}) for line in lines]
        job = self.loader.jobs.start(name, profile, steps, exit_code=exit_code, on_change=on_change)
        self.latest[name] = job
        self.dynamic.add(name)
        self.loader.log("ACTION", f"spawned {name}", job=job.id, profile=job.profile)
        return {"ok": True, "pid": job.pid, "name": name}

    def spawn_steps(self, name: str, profile, steps, *, exit_code: int = 0, on_change=None) -> dict:
        """Like ``spawn`` with the job engine's own steps ``[(delay_s, {"line": …} | {"progress": n} | {"set":
        {…}})]`` (per-step delays × ``--speed``), for a log whose lines arrive unevenly."""
        job = self.loader.jobs.start(name, profile, list(steps), exit_code=exit_code, on_change=on_change)
        self.latest[name] = job
        self.dynamic.add(name)
        self.loader.log("ACTION", f"spawned {name}", job=job.id, profile=job.profile)
        return {"ok": True, "pid": job.pid, "name": name}

    def forget(self, name: str, *, keep_tail: bool = True) -> None:
        """What a new gateway process knows of *name*: with ``keep_tail`` only the log tail (status reads
        ``{running: false, exit_code: null, pid: null, lines: <tail>}``, HA/hermes_cli/web_routers/actions.py
        809-826); without it nothing (a running job is cancelled). The name stays known."""
        job = self.latest.get(name)
        if job is None:
            return
        if keep_tail:
            self.latest[name] = _UnknownRun(list(getattr(job, "lines", []) or []))
            return
        if getattr(job, "running", False) and hasattr(job, "cancel"):
            job.cancel()
        self.latest.pop(name, None)

    def remember_tail(self, name: str, lines) -> None:
        """Only a log tail for *name* (an older run this process did not spawn): the status route reads it in the
        "unknown" shape. A name not known yet becomes known."""
        self.latest[name] = _UnknownRun([str(x) for x in lines])
        self.dynamic.add(name)

    def known(self, name: str) -> bool:
        return name in KNOWN_ACTIONS or name in self.dynamic

    def status(self, name: str, lines: int = 200) -> dict:
        job = self.latest.get(name)
        if job is None:
            return {"name": name, "running": False, "exit_code": None, "pid": None, "lines": []}
        n = min(max(int(lines), 1), 2000)
        return {"name": name, "running": job.running, "exit_code": None if job.running else job.exit_code,
                "pid": job.pid, "lines": job.lines[-n:]}


def action_status_route(ctx, req):
    """GET /api/actions/{name}/status?lines=&action_id=&profile= (HA/hermes_cli/web_routers/actions.py
    765-826): 404 ``Unknown action: <name>`` for a name the gateway does not know."""
    name = req.params["name"]
    if not ctx.actions.known(name):
        raise ctx.http_error(404, f"Unknown action: {name}")
    lines = req.query_int("lines", 200)
    return ctx.actions.status(name, lines)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Plugin sockets (HA/hermes_cli/dashboard_auth/native_http.py 192-249,
# HA/hermes_cli/web_server_dashboard.py 1120-1180): a refusal is a 403 handshake (closed before accept)
# ─────────────────────────────────────────────────────────────────────────────────────────────

async def serve_plugin_ws(loader, req, reader, writer) -> None:
    core, gw = loader.core, loader.gw
    path = req.path.rstrip("/") or "/"
    match = loader.match_ws(path)
    plugin = path.split("/")[3] if path.count("/") >= 3 else ""
    logf = dict(origin="present" if req.has_header("origin") else None,
                tickets=len(req.header_all(core.TICKET_HEADER)) or None, profile=req.q("profile"))

    async def refuse(status: int, why: str) -> None:
        gw.stats["ws_rejected"] += 1
        gw.log.write("WS", f"upgrade {req.raw_path} refused", code=status, reason=repr(why), **logf)
        writer.write(core.http_response(status, {"detail": why}, keep_alive=False))
        with _api._suppress():
            await writer.drain()
        writer.close()

    key = req.header("sec-websocket-key")
    if match is None:
        return await refuse(404, "Not Found")
    if (req.header("sec-websocket-version") or "") != "13" or not key:
        return await refuse(400, "bad websocket handshake")
    if not gw._host_ok(req):
        return await refuse(403, f"bad Host header {req.header('host')!r}")
    if req.has_header("origin"):
        return await refuse(403, f"Origin header present ({req.header('origin')!r})")
    tickets = req.header_all(core.TICKET_HEADER)
    if len(tickets) != 1:
        return await refuse(403, "need exactly one X-Hermes-Gateway-Ticket header")
    if gw.state != "ready":
        return await refuse(403, "gateway draining")
    try:
        grant = gw.tickets.redeem(tickets[0], purpose="native-http", where=f"WS {req.raw_path}")
    except PermissionError as exc:
        return await refuse(403, f"ticket refused: {exc}")
    for value in req.query.get("profile", []):
        try:
            gw._own_profile(value, grant, True)
        except core.HttpError:
            return await refuse(403, f"profile selector {value!r} does not name the ticket's home")
    if plugin in loader.disabled_plugins:
        return await refuse(403, f"plugin {plugin} is disabled")
    decl, params = match
    rec = loader.records[decl.group]
    profile = gw.profile_for_home(grant["profile_id"]) or gw.profiles["default"]
    if decl.gate is not None:
        # Per-agent plugin switch (reg.ws(..., gate=)): refused before accept, a 403 handshake
        # (HA/hermes_cli/web_server_dashboard.py 1172-1177).
        try:
            allowed = bool(decl.gate(rec.ctx, profile))
        except Exception as exc:
            loader.log("ERROR", f"stage2 {decl.group} socket gate {path} crashed: {type(exc).__name__}: {exc}")
            allowed = False
        if not allowed:
            return await refuse(403, f"plugin {plugin} is disabled for this agent")
    accept = core.ws_accept_key(key)
    writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
    await writer.drain()
    sock = _api.PluginSocket(loader, reader, writer, path, params, dict(req.query), profile, grant)
    gw.stats["ws_opened"] += 1
    gw.log.write("WS", f"upgrade {req.raw_path} accepted (plugin socket)", conn=f"p{sock.id}", purpose="native-http",
                 **{**logf, "profile": grant["profile_id"]})
    loader.plugin_sockets.add(sock)
    read_task = asyncio.ensure_future(sock._read_loop())
    try:
        await decl.handler(rec.ctx, sock)
    except _api.SocketClosed:
        pass
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        loader.log("ERROR", f"stage2 {decl.group} socket {path} crashed: {type(exc).__name__}: {exc}")
        with _api._suppress():
            await sock.close(1011, "internal error")
    finally:
        with _api._suppress():
            await sock.close(1000)
        read_task.cancel()
        loader.plugin_sockets.discard(sock)
        gw.log.write("WS", "plugin socket closed", conn=f"p{sock.id}", code=sock.close_code)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Generic admin verbs
# ─────────────────────────────────────────────────────────────────────────────────────────────

GENERIC = ("fail", "delay", "hang", "clear", "reset", "empty", "state", "emit", "event-latency", "jobs", "plugin",
           "profile")


async def admin(loader, action) -> dict | None:
    """Generic verbs, then ``<group> <verb> …``; None for anything else (the core then refuses it)."""
    if not isinstance(action, str):
        return None
    words, kw, obj = parse_action(action)
    if not words:
        return None
    verb, args = words[0], words[1:]
    if verb not in GENERIC:
        if verb in loader.records:
            rec = loader.records[verb]
            if rec.admin_fn is None:
                raise ValueError(f"stage2 module {verb!r} has no admin verbs")
            loader.log("ADMIN", f"s2 {verb} {' '.join(args)}".rstrip())
            if obj is not None:
                kw = dict(kw, json=obj)
            out = await _api.maybe_await(rec.admin_fn(rec.ctx, args, kw))
            return out if isinstance(out, dict) else {"ok": True, "result": out}
        if verb in loader.failed:
            raise ValueError(f"stage2 module {verb!r} is not loaded ({loader.failed[verb]})")
        return None
    loader.log("ADMIN", f"s2 {action.strip()}")
    faults = loader.faults
    if verb == "fail":
        return faults.admin_fail(args, kw)
    if verb == "delay":
        return faults.admin_delay(args, kw)
    if verb == "hang":
        return faults.admin_hang(args, kw)
    if verb == "clear":
        which = args[0] if args else "all"
        if which not in ("rest", "rpc", "all"):
            raise ValueError("clear [rest|rpc|all]")
        return faults.clear(which)
    if verb in ("reset", "empty", "state"):
        if not args:
            raise ValueError(f"{verb} <group|all> …")
        group = args[0]
        groups = list(loader.records) if group == "all" else [group]
        for g in groups:
            if g not in loader.records:
                raise ValueError(f"no stage2 module {g!r} is loaded"
                                 + (f" ({loader.failed[g]})" if g in loader.failed else ""))
        if verb == "reset":
            for g in groups:
                loader.reseed(g)
            return {"reset": groups}
        if verb == "empty":
            if len(args) != 2 or args[1] not in ("on", "off"):
                raise ValueError("empty <group|all> on|off")
            for g in groups:
                loader.empty_flags[g] = args[1] == "on"
                loader.reseed(g)
            return {"empty": {g: loader.empty_flags[g] for g in groups}}
        if group == "all":
            raise ValueError("state <group> [profile]")
        return loader.state_dump(group, args[1] if len(args) > 1 else None)
    if verb == "emit":
        if len(args) != 1:
            raise ValueError("emit <event.type> [json]")
        loader.emit_global(args[0], obj if obj is not None else {})
        return {"emitted": args[0], "sockets": len(loader.gw.connections)}
    if verb == "event-latency":
        if len(args) != 1 or args[0] not in ("real", "instant"):
            raise ValueError("event-latency real|instant")
        loader.event_latency = args[0]
        return {"event_latency": loader.event_latency}
    if verb == "jobs":
        return loader.jobs.admin(args, kw)
    if verb == "plugin":
        if len(args) != 2 or args[1] not in ("enable", "disable"):
            raise ValueError("plugin <name> enable|disable")
        (loader.disabled_plugins.discard if args[1] == "enable" else loader.disabled_plugins.add)(args[0])
        if args[1] == "disable":
            for sock in list(loader.plugin_sockets):
                if sock.path.split("/")[3:4] == [args[0]]:
                    await sock.close(1008, "plugin disabled")
        return {"disabled_plugins": sorted(loader.disabled_plugins)}
    if verb == "profile":
        return await _admin_profile(loader, args, kw)
    return None


async def _admin_profile(loader, args: list[str], kw: dict) -> dict:
    gw = loader.gw
    if not args:
        raise ValueError("profile serve-delay <s> | profile add <name> | profile remove <name> | profile rename <old> <new>")
    if args[0] == "serve-delay":
        if len(args) != 2:
            raise ValueError("profile serve-delay <seconds>")
        loader.next_serve_delay = max(0.0, min(120.0, float(args[1])))
        return {"next_serve_delay": loader.next_serve_delay}
    if args[0] == "add" and len(args) == 2:
        prof = await gw.add_profile(args[1], model=kw.get("model", "claude-sonnet-4-5"),
                                    provider=kw.get("provider", "anthropic"),
                                    description=kw.get("description", ""), clone_from=kw.get("clone_from"))
        return {"added": prof.name, "home": prof.profile_id, "serving": prof.name in gw.profiles}
    if args[0] == "remove" and len(args) == 2:
        await gw.remove_profile(args[1])
        return {"removed": args[1]}
    if args[0] == "rename" and len(args) == 3:
        prof = await gw.rename_profile(args[1], args[2])
        return {"renamed": args[1], "to": prof.name, "home": prof.profile_id}
    raise ValueError("profile serve-delay <s> | profile add <name> | profile remove <name> | profile rename <old> <new>")
