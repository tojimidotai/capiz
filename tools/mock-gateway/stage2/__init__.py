"""Stage 2 module loader for the mock gateway (mock-architecture §2.1-2.3).

``mock_gateway.py`` calls ``stage2.load(gw, spec, extra_path)`` once (hook H2). The loader:

1. makes ``_contracts``, ``_api`` and ``_core`` importable by those top-level names (modules write
   ``from _api import Registry, Ctx, Req, Call, Raw``), bound to the running mock's own classes;
2. finds ``stage2/<group>.py`` files (``--stage2 all`` skips names starting with ``_`` or ``test_``; an
   explicit list such as ``--stage2 _template,routines`` loads exactly those), imports each one under a private
   name, calls ``register(reg)`` and commits its declarations, refusing clashes with core routes (unless
   ``override=True``) and with other modules;
3. seeds global then per-profile state once every module has registered;
4. isolates failures: a module that raises while importing, registering or seeding is skipped with
   ``ERROR stage2 <group> failed to load: …`` in the log (and on stderr) and listed under
   ``mock-admin stats`` → ``stage2.failed``. One broken module never takes the mock down.

The returned ``Stage2`` object is what the hooks call: ``faults``, ``route_rest``, ``rpc_entry``,
``has_ws``/``serve_plugin_ws``, ``admin``, ``stats``, ``is_public``, ``is_starting``, ``seed_profile``,
``profile_removed``/``profile_renamed``, ``on_restart`` and ``shutdown``. When this package itself cannot
be imported, ``mock_gateway.py`` uses its own no-op ``_NoStage2`` instead.
"""
from __future__ import annotations

import asyncio
import importlib.util
import inspect
import sys
import time
import traceback
from pathlib import Path

sys.dont_write_bytecode = True
_HERE = Path(__file__).resolve().parent


def _load_private(name: str):
    """Load ``stage2/<name>.py`` as the top-level module ``name`` (once)."""
    have = sys.modules.get(name)
    if have is not None and Path(getattr(have, "__file__", "") or "").resolve() == (_HERE / f"{name}.py"):
        return have
    spec = importlib.util.spec_from_file_location(name, _HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


_contracts = _load_private("_contracts")
_api = _load_private("_api")
_core = _load_private("_core")
if str(_HERE) not in sys.path:
    sys.path.append(str(_HERE))  # lets a module file be imported by hand too (after the stdlib, never before)

# Core REST routes (mock_gateway.py route_rest). A module that registers the same method and template needs
# override=True; the more specific core route always wins over a broader module template.
CORE_REST = (
    ("GET", "/health"), ("GET", "/api/health"), ("GET", "/api/status"), ("GET", "/api/model/info"),
    ("GET", "/api/model/options"), ("GET", "/api/profiles"), ("GET", "/api/profiles/active"),
    ("GET", "/api/profiles/sessions/sidebar"), ("GET", "/api/sessions"), ("GET", "/api/sessions/search"),
    ("GET", "/api/sessions/{id}/mutation-snapshot"), ("PATCH", "/api/sessions/{id}"), ("GET", "/api/sessions/{id}"),
    ("GET", "/api/sessions/{id}/messages"), ("GET", "/api/cron/jobs"), ("GET", "/api/skills"), ("GET", "/api/memory"),
    ("POST", "/api/audio/transcribe"), ("GET", "/api/audio/voice-config"), ("GET", "/api/audio/voice-live/status"),
)
_CORE_TEMPLATES = [(m, _api.Template(t)) for m, t in CORE_REST]


class ModuleRecord:
    def __init__(self, group: str, path: Path):
        self.group = group
        self.path = path
        self.module = None
        self.reg: _api.Registry | None = None
        self.ctx: _api.Ctx | None = None
        self.admin_fn = None
        self.loaded_at = None


class RpcEntry:
    """A committed RPC verb: contract check by kind, faults, then the module handler (hook H6)."""

    def __init__(self, loader, decl: _api.RpcDecl, rec: ModuleRecord):
        self.loader = loader
        self.decl = decl
        self.rec = rec
        self.method = decl.name
        self.kind = decl.kind

    def problems(self, params: dict) -> None:
        d, core = self.decl, self.loader.core
        if d.open_params:
            return
        allowed = d.required | d.optional
        if d.kind == "canonical":
            unknown = sorted(k for k in params if k not in allowed)
            missing = [] if d.shared else sorted(k for k in d.required if k not in params)
            if unknown or missing:
                raise core.Refusal(4001, "invalid_params", {"reason": "invalid_params", "fields": unknown + missing})
        elif d.kind == "legacy":
            for key in params:
                if key not in allowed:
                    raise core.Refusal(4000, _api.LEGACY_EXTRA_MSG.format(method=d.name, key=key), None, legacy=True)

    async def invoke(self, conn, profile, params: dict):
        self.problems(params)
        await self.loader.faults.before_rpc(self.method, profile)
        call = _api.Call(self.method, params, profile, conn, self.loader.gw)
        try:
            return await _api.maybe_await(self.decl.handler(self.rec.ctx, call))
        except self.loader.core.Refusal:
            raise
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.loader.log("ERROR", f"stage2 {self.rec.group} rpc {self.method} crashed: {type(exc).__name__}: {exc}")
            raise


class Stage2:
    def __init__(self, gw, core_module):
        self.gw = gw
        self.core = core_module
        self.records: dict[str, ModuleRecord] = {}      # loaded modules, in load order
        self.failed: dict[str, str] = {}               # group -> reason
        self.routes: list[_api.RouteDecl] = []
        self.route_owner: dict[tuple[str, str], str] = {}
        self.rpcs: dict[str, RpcEntry] = {}
        self.sockets: list[_api.WsDecl] = []
        self.exports: dict[str, tuple] = {}
        self.global_states: dict[str, object] = {}
        self.empty_flags: dict[str, bool] = {}
        self.disabled_plugins: set[str] = set()
        self.starting: dict[str, object] = {}         # profile name -> Profile being hot-served
        self.next_serve_delay = 0.0
        self.event_latency = "instant"
        self.plugin_sockets: set = set()
        self.jobs = _core.JobEngine(self)
        self.actions = _core.Actions(self)
        self.faults = _core.Faults(self)
        self._timers: set[asyncio.TimerHandle] = set()
        # Core-owned registry route (mock-architecture §2.3.7 "Actions").
        core_rec = ModuleRecord("_core", Path(_core.__file__))
        core_rec.ctx = _api.Ctx("_core", self)
        self._core_rec = core_rec
        self.routes.append(_api.RouteDecl("_core", "GET", _api.Template("/api/actions/{name}/status"),
                                          _core.action_status_route, False, False, False))
        self.route_owner[("GET", "/api/actions/{}/status")] = "_core"

    # ── logging ────────────────────────────────────────────────────────────────────────────────
    def log(self, kind: str, msg: str, **fields) -> None:
        self.gw.log.write(kind, msg, **fields)

    def _fail(self, group: str, exc: BaseException, stage: str) -> None:
        reason = f"{type(exc).__name__}: {exc}" if not isinstance(exc, _api.LoadError) else str(exc)
        self.failed[group] = f"{stage}: {reason}"
        self.log("ERROR", f"stage2 {group} failed to load: {stage}: {reason}")
        tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__, limit=-3)).strip()
        if not isinstance(exc, _api.LoadError):
            for line in tb.splitlines()[-6:]:
                self.log("ERROR", f"stage2 {group}   {line}")
        print(f"ERROR stage2 {group} failed to load: {stage}: {reason}", file=sys.stderr, flush=True)

    # ── discovery and loading ──────────────────────────────────────────────────────────────────
    @staticmethod
    def _dirs(extra) -> list[Path]:
        dirs = [_HERE]
        for p in (extra or []):
            path = Path(p)
            if path.is_dir() and path.resolve() != _HERE:
                dirs.append(path.resolve())
        return dirs

    def discover(self, spec: str, extra) -> list[tuple[str, Path]]:
        spec = (spec or "all").strip()
        dirs = self._dirs(extra)
        if spec in ("none", "", "-"):
            return []
        if spec == "all":
            found: dict[str, Path] = {}
            for d in dirs:
                for f in sorted(d.glob("*.py")):
                    if f.stem.startswith(("_", "test_")) or f.stem in found:
                        continue
                    found[f.stem] = f
            return sorted(found.items())
        out = []
        for name in [s.strip() for s in spec.split(",") if s.strip()]:
            if name in ("all", "none"):
                continue
            if name.startswith("test_") or name in ("_api", "_core", "_contracts", "__init__"):
                self.failed[name] = "not a module (tests and the loader's own files cannot be loaded)"
                continue
            path = next((d / f"{name}.py" for d in dirs if (d / f"{name}.py").is_file()), None)
            if path is None:
                self.failed[name] = "no such module"
                self.log("ERROR", f"stage2 {name} failed to load: no such module (stage2/{name}.py)")
                print(f"ERROR stage2 {name} failed to load: no such module", file=sys.stderr, flush=True)
                continue
            if name not in [n for n, _ in out]:
                out.append((name, path))
        return out

    def load_all(self, spec: str, extra=None) -> None:
        for group, path in self.discover(spec, extra):
            self._load_one(group, path)
        for group in list(self.records):
            self._seed_module(group)
        loaded = ", ".join(self.records) or "-"
        self.log("STAGE2", f"modules loaded: {loaded}", failed=",".join(sorted(self.failed)) or None,
                 routes=len(self.routes) - 1, rpcs=len(self.rpcs), sockets=len(self.sockets))

    def _load_one(self, group: str, path: Path) -> None:
        rec = ModuleRecord(group, path)
        modname = f"hs_stage2_{group}"
        try:
            spec = importlib.util.spec_from_file_location(modname, path)
            mod = importlib.util.module_from_spec(spec)
            sys.modules[modname] = mod
            spec.loader.exec_module(mod)
        except BaseException as exc:  # SyntaxError, ImportError, anything at import time
            sys.modules.pop(modname, None)
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                raise
            return self._fail(group, exc, "import")
        rec.module = mod
        try:
            declared = getattr(mod, "GROUP", None)
            if declared != group:
                raise _api.LoadError(f"GROUP must be {group!r} (the file name), got {declared!r}")
            register = getattr(mod, "register", None)
            if not callable(register):
                raise _api.LoadError("no register(reg) function")
            reg = _api.Registry(group)
            register(reg)
            rec.reg = reg
            rec.ctx = _api.Ctx(group, self)
            rec.admin_fn = reg.admin_fn
            self._commit(rec)
        except Exception as exc:
            sys.modules.pop(modname, None)
            return self._fail(group, exc, "register")
        rec.loaded_at = time.time()
        self.records[group] = rec
        self.empty_flags.setdefault(group, False)

    def _commit(self, rec: ModuleRecord) -> None:
        reg, errors = rec.reg, []
        mine: dict[tuple[str, str], str] = {}
        for d in reg.routes:
            key = (d.method, d.template.norm)
            other = self.route_owner.get(key) or (rec.group if key in mine else None)
            if other:
                errors.append(f"REST {d.method} {d.template.text} is also registered by {other}")
            core = next((t.text for m, t in _CORE_TEMPLATES if m == d.method and t.norm == d.template.norm), None)
            if core and not d.override:
                errors.append(f"REST {d.method} {d.template.text} is a core route ({d.method} {core}); "
                              "pass override=True to take it over")
            if d.override and not core:
                errors.append(f"REST {d.method} {d.template.text}: override=True but no core route has that path")
            mine[key] = rec.group
        names = set()
        for d in reg.rpcs:
            if d.name in names:
                errors.append(f"RPC {d.name} declared twice")
            names.add(d.name)
            if d.name in self.rpcs:
                errors.append(f"RPC {d.name} is also registered by {self.rpcs[d.name].rec.group}")
            if d.name in self.core.BLOCKED or d.name == "gateway.ping":
                errors.append(f"RPC {d.name} is refused on the native socket (core BLOCKED)")
            is_core = (callable(getattr(self.gw, "m_" + d.name.replace(".", "_"), None))
                       and (d.name in self.core.CANONICAL or d.name in self.core.LEGACY))
            if is_core and not d.override:
                errors.append(f"RPC {d.name} is a core method; pass override=True to take it over")
            if d.override and not is_core:
                errors.append(f"RPC {d.name}: override=True but the core does not serve it")
        ws_seen = {s.template.norm: g for g in self.records for s in self.records[g].reg.sockets}
        for d in reg.sockets:
            if d.template.norm in ws_seen:
                errors.append(f"socket {d.template.text} is also registered by {ws_seen[d.template.norm]}")
            ws_seen[d.template.norm] = rec.group
        if errors:
            raise _api.LoadError("; ".join(errors))
        for d in reg.routes:
            self.routes.append(d)
            self.route_owner[(d.method, d.template.norm)] = rec.group
        self.routes.sort(key=lambda r: r.template.specificity, reverse=True)
        for d in reg.rpcs:
            self.rpcs[d.name] = RpcEntry(self, d, rec)
        self.sockets.extend(reg.sockets)
        self.sockets.sort(key=lambda s: s.template.specificity, reverse=True)
        for name, fn in reg.exports.items():
            self.exports[f"{rec.group}.{name}"] = (rec.ctx, fn)

    def _uncommit(self, group: str) -> None:
        self.routes = [r for r in self.routes if r.group != group]
        self.route_owner = {k: v for k, v in self.route_owner.items() if v != group}
        self.rpcs = {k: v for k, v in self.rpcs.items() if v.rec.group != group}
        self.sockets = [s for s in self.sockets if s.group != group]
        self.exports = {k: v for k, v in self.exports.items() if not k.startswith(group + ".")}
        self.records.pop(group, None)
        self.global_states.pop(group, None)
        for prof in self.gw.profiles.values():
            prof.ext.pop(group, None)
        sys.modules.pop(f"hs_stage2_{group}", None)

    # ── state ──────────────────────────────────────────────────────────────────────────────────
    def profile_seeded_groups(self) -> list[str]:
        return [g for g, r in self.records.items() if "profile" in r.reg.seeds]

    def _seed_module(self, group: str) -> None:
        rec = self.records[group]
        empty = self.empty_flags.get(group, False)
        try:
            if "global" in rec.reg.seeds:
                self.global_states[group] = rec.reg.seeds["global"](rec.ctx, empty=empty)
            if "profile" in rec.reg.seeds:
                for prof in self.gw.profiles.values():
                    prof.ext[group] = rec.reg.seeds["profile"](rec.ctx, prof, empty=empty)
        except Exception as exc:
            self._uncommit(group)
            self._fail(group, exc, "seed")

    def seed_one(self, group: str, prof) -> None:
        rec = self.records.get(group)
        if rec is None or "profile" not in rec.reg.seeds:
            return
        try:
            prof.ext[group] = rec.reg.seeds["profile"](rec.ctx, prof, empty=self.empty_flags.get(group, False))
        except Exception as exc:
            prof.ext[group] = {}
            self.log("ERROR", f"stage2 {group} seed for profile {prof.name} failed: {type(exc).__name__}: {exc}")

    def seed_profile(self, prof) -> None:
        """Seed every loaded group for a profile created at runtime (H7 add_profile)."""
        for group in self.profile_seeded_groups():
            self.seed_one(group, prof)

    def reseed(self, group: str) -> None:
        rec = self.records[group]
        empty = self.empty_flags.get(group, False)
        if "global" in rec.reg.seeds:
            self.global_states[group] = rec.reg.seeds["global"](rec.ctx, empty=empty)
        for prof in self.gw.profiles.values():
            self.seed_one(group, prof)

    def state_dump(self, group: str, profile: str | None) -> dict:
        out = {"group": group, "empty": self.empty_flags.get(group, False)}
        if group in self.global_states:
            out["global"] = _core.masked(self.global_states[group])
        profs = self.gw.profiles
        if profile is not None:
            if profile not in profs:
                raise ValueError(f"unknown profile {profile!r}")
            profs = {profile: profs[profile]}
        out["profiles"] = {name: _core.masked(p.ext.get(group)) for name, p in profs.items()}
        return out

    def profile_removed(self, prof) -> None:
        for group, rec in self.records.items():
            for fn in rec.reg.removed_hooks:
                try:
                    out = fn(rec.ctx, prof)
                    if inspect.isawaitable(out):
                        asyncio.ensure_future(out)
                except Exception as exc:
                    self.log("ERROR", f"stage2 {group} on_profile_removed failed: {type(exc).__name__}: {exc}")

    def profile_renamed(self, prof, old: str) -> None:
        for group, rec in self.records.items():
            for fn in rec.reg.renamed_hooks:
                try:
                    out = fn(rec.ctx, prof, old)
                    if inspect.isawaitable(out):
                        asyncio.ensure_future(out)
                except Exception as exc:
                    self.log("ERROR", f"stage2 {group} on_profile_renamed failed: {type(exc).__name__}: {exc}")

    def after_restart(self) -> None:
        """Hook H5b: run every module's ``reg.on_restart(fn)`` once the restarted gateway is up (new boot_id)."""
        for group, rec in self.records.items():
            for fn in rec.reg.restart_hooks:
                try:
                    out = fn(rec.ctx)
                    if inspect.isawaitable(out):
                        asyncio.ensure_future(out)
                except Exception as exc:
                    self.log("ERROR", f"stage2 {group} on_restart failed: {type(exc).__name__}: {exc}")

    def call_optional(self, name: str, *args, default=None, **kwargs):
        """For the core: a module export when that module is loaded, else *default* (never raises)."""
        target = self.exports.get(name)
        if target is None:
            return default
        ctx, fn = target
        try:
            return fn(ctx, *args, **kwargs)
        except Exception as exc:
            self.log("ERROR", f"stage2 export {name} failed for the core: {type(exc).__name__}: {exc}")
            return default

    def is_starting(self, name) -> bool:
        return isinstance(name, str) and name.strip() in self.starting

    def take_serve_delay(self) -> float:
        delay, self.next_serve_delay = self.next_serve_delay, 0.0
        return delay

    # ── events ─────────────────────────────────────────────────────────────────────────────────
    def emit_global(self, etype: str, payload=None, *, delay: float = 0.0) -> None:
        if self.event_latency == "real":
            delay = max(delay, _core.WATCH_DELAY.get(etype, _core.WATCH_DELAY_DEFAULT))

        def send(handle_box=[]) -> None:  # noqa: B006 - the box carries this call's own timer handle
            for handle in handle_box:
                self._timers.discard(handle)
            env = {"type": etype, "session_id": ""}
            if payload is not None:
                env["payload"] = payload
            for conn in list(self.gw.connections):
                conn.send_event(env)
            self.log("EVENT", f"global {etype}", sockets=len(self.gw.connections))

        if delay and delay > 0:
            box: list = []
            handle = asyncio.get_running_loop().call_later(delay, send, box)
            box.append(handle)
            self._timers.add(handle)
        else:
            send([])

    # ── REST (hook H3) ─────────────────────────────────────────────────────────────────────────
    def _core_match(self, method: str, path: str):
        best = None
        for m, tpl in _CORE_TEMPLATES:
            if m == method and tpl.match(path) is not None:
                if best is None or tpl.specificity > best.specificity:
                    best = tpl
        return best

    def is_public(self, req) -> bool:
        if req.method not in ("GET", "HEAD"):
            return False
        path = req.path.rstrip("/") or "/"
        if path.startswith("/mock/"):
            return True
        return any(r.public and r.template.match(path) is not None for r in self.routes)

    async def route_rest(self, req, grant):
        """``(status, body)`` for a registry route, or None to let the core chain answer."""
        path = req.path.rstrip("/") or "/"
        method = req.method
        if path.startswith("/api/plugins/"):
            plugin = path.split("/")[3] if path.count("/") >= 3 else ""
            if plugin in self.disabled_plugins:
                raise self.core.HttpError(404, {"detail": "Plugin not found"}, f"plugin {plugin} disabled (mock-admin)")
        want = "GET" if method == "HEAD" else method
        hit, other_method = None, False
        for r in self.routes:
            params = r.template.match(path)
            if params is None:
                continue
            if r.method == want and (method != "HEAD" or r.head):
                hit = (r, params)
                break
            other_method = True
        if hit is None:
            if other_method and self._core_match(want, path) is None:
                raise self.core.HttpError(405, {"detail": "Method Not Allowed"}, "method not allowed (stage2 route)")
            return None
        route, params = hit
        core = self._core_match(want, path)
        if core is not None and (core.specificity > route.template.specificity
                                 or (core.norm == route.template.norm and not route.override)):
            return None
        rec = self.records.get(route.group) or self._core_rec
        rq = _api.Req(req, grant, params, rec.ctx)
        try:
            out = await _api.maybe_await(route.handler(rec.ctx, rq))
        except self.core.HttpError:
            raise
        except Exception as exc:
            self.log("ERROR", f"stage2 {route.group} {method} {route.template.text} crashed: {type(exc).__name__}: {exc}")
            raise
        if isinstance(out, self.core.HttpError):
            raise out
        if getattr(out, "is_raw", False):
            return out.status, out
        if isinstance(out, tuple) and len(out) == 2 and isinstance(out[0], int):
            status, body = out
            if getattr(body, "is_raw", False):
                body.status = status
            return status, body
        return 200, out

    # ── RPC (hook H6) ──────────────────────────────────────────────────────────────────────────
    def rpc_entry(self, method: str):
        return self.rpcs.get(method)

    # ── plugin sockets (hook H5) ───────────────────────────────────────────────────────────────
    def match_ws(self, path: str):
        path = path.rstrip("/") or "/"
        for s in self.sockets:
            params = s.template.match(path)
            if params is not None:
                return s, params
        return None

    def has_ws(self, path: str) -> bool:
        return self.match_ws(path) is not None

    async def serve_plugin_ws(self, req, reader, writer) -> None:
        await _core.serve_plugin_ws(self, req, reader, writer)

    # ── admin (hook H7) and stats ──────────────────────────────────────────────────────────────
    async def admin(self, action):
        return await _core.admin(self, action)

    def stats(self) -> dict:
        return {"loaded": list(self.records), "failed": [{"group": g, "error": e} for g, e in sorted(self.failed.items())],
                "faults": self.faults.describe(), "jobs": self.jobs.summary(),
                "routes": len(self.routes), "rpcs": sorted(self.rpcs), "sockets": [s.template.text for s in self.sockets],
                "empty": {g: v for g, v in self.empty_flags.items() if v}, "event_latency": self.event_latency,
                "disabled_plugins": sorted(self.disabled_plugins), "starting_profiles": sorted(self.starting),
                "plugin_sockets": len(self.plugin_sockets)}

    # ── lifecycle ──────────────────────────────────────────────────────────────────────────────
    async def on_restart(self) -> None:
        for sock in list(self.plugin_sockets):
            await sock.close(1012, "service restart")

    async def shutdown(self) -> None:
        for handle in list(self._timers):
            handle.cancel()
        for sock in list(self.plugin_sockets):
            await sock.close(1001, "gateway shutting down")
        self.jobs.shutdown()


def load(gw, spec: str = "all", extra=None) -> Stage2:
    """Hook H2: bind the API to the running mock, then import, register and seed the selected modules."""
    core_module = sys.modules[type(gw).__module__]
    _api._bind(core_module)
    s2 = Stage2(gw, core_module)
    if isinstance(extra, (str, Path)):
        extra = [extra]
    s2.load_all(spec, extra)
    return s2
