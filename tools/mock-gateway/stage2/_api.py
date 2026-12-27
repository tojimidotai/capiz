"""The API Stage 2 mock modules are written against (mock-architecture §2.3).

A module is one file ``stage2/<group>.py`` that exports ``GROUP = "<group>"`` and ``register(reg)``:

    from _api import Registry, Ctx, Req, Call, Raw      # stage2/ is importable through the loader

    GROUP = "routines"

    def register(reg: Registry) -> None:
        reg.seed(seed)                          # per-profile state: fn(ctx, profile, *, empty) -> state
        reg.admin(admin)                        # "routines <verb> …": fn(ctx, args, kw) -> dict

        @reg.rest("GET", "/api/cron/jobs/{job_id}/runs")
        def runs(ctx: Ctx, req: Req):
            return {"runs": ctx.state(req.profile)["runs"].get(req.params["job_id"], [])}

        @reg.rpc("cron.manage")                 # kind and key sets come from _contracts.py
        async def cron_manage(ctx: Ctx, call: Call):
            ...

``register`` only declares. It never reads or writes state, so load order never matters; seeds run once
every module has registered. See ``_template.py`` for a complete, copyable example and the README section
"Stage 2 modules" for the rules (cite ``HA/`` file:line, invented fixtures, deterministic, per-profile
seeds that differ between ``default`` and ``bumble``, empty mode, masked secrets).

Handler signatures:
  REST     ``handler(ctx, req)``   returns ``body`` (200), ``(status, body)``, ``Raw(...)``, or raises
           ``ctx.http_error(status, detail)`` / ``ctx.http_422(loc, msg)``.
  RPC      ``handler(ctx, call)``  returns the result dict, or raises ``ctx.refusal(...)`` (canonical style,
           ``data:{reason}``), ``ctx.rpc_error(code, message)`` (legacy style, no ``data``) or
           ``ctx.unknown_method(name)``.
  socket   ``async handler(ctx, sock)`` for ``/api/plugins/<plugin>/…`` WebSockets (PluginSocket).
Handlers may be plain functions or ``async``. Exports are called as ``fn(ctx, *args, **kwargs)`` with the
exporting module's own ``ctx``; ``on_profile_removed(fn)`` hooks as ``fn(ctx, profile)``.

Nothing here imports ``mock_gateway`` (it runs as ``__main__``; a second import would duplicate every
class): the loader binds the running mock's module with ``_bind`` before any module loads.
"""
from __future__ import annotations

import asyncio
import inspect
import json
import random
import re
import time
from email.parser import BytesParser
from email.policy import HTTP as _HTTP_POLICY

import _contracts

_core = None  # the running mock_gateway module (bound by stage2/__init__.py)


def _bind(core_module) -> None:
    global _core
    _core = core_module


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Errors, codes, raw bodies
# ─────────────────────────────────────────────────────────────────────────────────────────────

class LoadError(Exception):
    """A module declaration the loader refuses (the module is skipped with an ERROR line)."""


class SocketClosed(Exception):
    """The peer closed a plugin WebSocket (``PluginSocket.recv_json`` / ``send_json``)."""


# Legacy handler codes seen in the 1.0.7 sources (mock-architecture §6.4). Canonical refusals use 4001
# with ``data.reason``; legacy errors carry no ``data`` unless the handler adds it.
CODES = {
    "invalid_params": 4000,      # HA/tui_gateway/rpc_dispatch.py:52-56 (legacy unknown key)
    "refused": 4001,             # canonical refusal (data.reason)
    "unknown_cron_action": 4016,  # HA/tui_gateway/methods_tools.py:1369
    "missing_argument": 4019,    # HA/tui_gateway/methods_tools.py:1762
    "plugin_not_found": 4020,    # HA/tui_gateway/methods_tools.py:1858
    "not_found": 4064,           # MCP server not found (methods_tools.py:125, 1606); profile_unavailable
    "conflict": 4090,            # MCP server already exists (methods_tools.py:1531)
    "internal": 5000,
    "plugin_install_failed": 5026,  # HA/tui_gateway/methods_tools.py:1768-1769
    "unknown_method": -32601,
}

LEGACY_EXTRA_MSG = ("invalid params for {method}: {key}: Extra inputs are not permitted — the client and the "
                    "Hermes backend are out of sync (different versions); run `hermes update` and restart both")


class Raw:
    """A non-JSON REST answer: bytes with their own content type (downloads, images, zips, HTML)."""

    is_raw = True

    def __init__(self, status: int = 200, data: bytes | str = b"", content_type: str = "application/octet-stream",
                 headers: dict | None = None):
        self.status = int(status)
        self.data = data.encode("utf-8") if isinstance(data, str) else bytes(data)
        self.content_type = content_type
        self.headers = dict(headers or {})

    def __repr__(self) -> str:
        return f"Raw({self.status}, {len(self.data)} bytes, {self.content_type!r})"


def mask(value) -> str:
    """How modules store and show a secret: never the value, only its length."""
    return f"•••• (len {len(value) if isinstance(value, (str, bytes)) else 0})"


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Path templates ({name} = one segment, {name:path} = any run of characters, '/' included)
# ─────────────────────────────────────────────────────────────────────────────────────────────

_PARAM = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)(:path)?\}")


class Template:
    """A FastAPI-style path template, matched against the percent-decoded path (as Starlette does), so
    captures arrive URL-decoded. Trailing slashes are ignored, as in the core router (``mg:1640``)."""

    def __init__(self, text: str):
        if not isinstance(text, str) or not text.startswith("/"):
            raise LoadError(f"path template must start with '/': {text!r}")
        text = text.rstrip("/") or "/"
        self.text = text
        pattern, norm, pos = "", "", 0
        self.names: list[str] = []
        literal_chars = 0
        segments = 0
        paths = 0
        for m in _PARAM.finditer(text):
            lit = text[pos:m.start()]
            if "{" in lit or "}" in lit:
                raise LoadError(f"bad path template {text!r}")
            pattern += re.escape(lit)
            norm += lit
            literal_chars += len(lit.replace("/", ""))
            name, is_path = m.group(1), bool(m.group(2))
            if name in self.names:
                raise LoadError(f"duplicate parameter {name!r} in {text!r}")
            self.names.append(name)
            pattern += f"(?P<{name}>.+)" if is_path else f"(?P<{name}>[^/]+)"
            norm += "{*}" if is_path else "{}"
            paths += is_path
            segments += 1
            pos = m.end()
        tail = text[pos:]
        if "{" in tail or "}" in tail:
            raise LoadError(f"bad path template {text!r}")
        pattern += re.escape(tail)
        norm += tail
        literal_chars += len(tail.replace("/", ""))
        self.norm = norm
        self.regex = re.compile("^" + pattern + "$")
        lit_segments = sum(1 for seg in text.split("/") if seg and not _PARAM.search(seg))
        # More literal segments first, then fewer {x:path} captures, then longer literals.
        self.specificity = (lit_segments, -paths, literal_chars, -segments)

    def match(self, path: str) -> dict | None:
        path = path.rstrip("/") or "/"
        m = self.regex.match(path)
        return None if m is None else dict(m.groupdict())

    def __repr__(self) -> str:
        return f"Template({self.text!r})"


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Registry (one per module; the loader commits it after register() returns)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class RouteDecl:
    def __init__(self, group, method, template, handler, override, public, head):
        self.group, self.method, self.template, self.handler = group, method, template, handler
        self.override, self.public, self.head = override, public, head


class RpcDecl:
    def __init__(self, group, name, kind, required, optional, handler, override, open_params, shared):
        self.group, self.name, self.kind, self.handler, self.override = group, name, kind, handler, override
        self.required, self.optional = frozenset(required), frozenset(optional)
        self.open_params, self.shared = open_params, shared


class WsDecl:
    def __init__(self, group, template, handler, gate=None):
        self.group, self.template, self.handler, self.gate = group, template, handler, gate


def _parse_params(spec: str) -> tuple[frozenset, frozenset]:
    """``"req1 req2 | opt1 opt2"`` → (required, optional)."""
    if not isinstance(spec, str):
        raise LoadError(f"params must be a string like 'req1 req2 | opt1 opt2', got {spec!r}")
    req, _, opt = spec.partition("|")
    return frozenset(req.split()), frozenset(opt.split())


class Registry:
    """What ``register(reg)`` may declare (mock-architecture §2.3.2)."""

    KINDS = ("canonical", "legacy", "authority")

    def __init__(self, group: str):
        self.group = group
        self.routes: list[RouteDecl] = []
        self.rpcs: list[RpcDecl] = []
        self.sockets: list[WsDecl] = []
        self.seeds: dict[str, object] = {}
        self.admin_fn = None
        self.exports: dict[str, object] = {}
        self.removed_hooks: list = []
        self.renamed_hooks: list = []
        self.restart_hooks: list = []

    # REST -------------------------------------------------------------------------------------
    def rest(self, method: str, template: str, *, override: bool = False, public: bool = False, head: bool = False):
        """Decorate ``handler(ctx, req)`` for ``METHOD /path/{param}/{rest:path}``. Taking a core route needs
        ``override=True``; ``public=True`` (GET only) needs no ticket; ``head=True`` also answers HEAD.
        GET routes under ``/mock/`` are public automatically (mock-only pages such as an OAuth consent)."""
        method = str(method).upper()
        if method not in ("GET", "POST", "PUT", "PATCH", "DELETE"):
            raise LoadError(f"unsupported REST method {method!r}")
        tpl = Template(template)
        if tpl.text.startswith("/mock/") and method != "GET":
            raise LoadError(f"/mock/ routes are GET only: {method} {tpl.text}")
        if (public or head) and method != "GET":
            raise LoadError(f"public=/head= need a GET route: {method} {tpl.text}")
        if not (tpl.text.startswith("/api/") or tpl.text.startswith("/mock/")):
            raise LoadError(f"module routes live under /api/ or /mock/: {tpl.text}")

        def deco(fn):
            self.routes.append(RouteDecl(self.group, method, tpl, fn, bool(override),
                                         bool(public) or tpl.text.startswith("/mock/"), bool(head)))
            return fn
        return deco

    # RPC --------------------------------------------------------------------------------------
    def rpc(self, name: str, *, kind: str | None = None, params: str | None = None, override: bool = False):
        """Decorate ``handler(ctx, call)``. ``kind`` (canonical | legacy | authority) and ``params``
        (``"req1 req2 | opt1 opt2"``) default to the ``_contracts.py`` entry; loading fails when one is left
        out and the name is not listed there."""
        if not isinstance(name, str) or not name:
            raise LoadError(f"bad RPC name {name!r}")
        entry = _contracts.contract(name)
        if (kind is None or params is None) and entry is None:
            raise LoadError(f"RPC {name!r} is not in _contracts.py: pass kind= and params= with a cited reason")
        if kind is None:
            kind = entry[0]
        if kind == "blocked":
            raise LoadError(f"RPC {name!r} is blocked on the native socket ({_contracts.SOURCES.get(name, '?')})")
        if kind not in self.KINDS:
            raise LoadError(f"RPC {name!r}: kind must be one of {self.KINDS}, got {kind!r}")
        if params is None:
            required, optional = entry[1], entry[2]
            open_params = name in _contracts.OPEN_PARAMS
        else:
            required, optional = _parse_params(params)
            open_params = False
        shared = name in _contracts.SHARED_CANONICAL and params is None

        def deco(fn):
            self.rpcs.append(RpcDecl(self.group, name, kind, required, optional, fn, bool(override),
                                     open_params, shared))
            return fn
        return deco

    # plugin sockets ---------------------------------------------------------------------------
    def ws(self, template: str, *, gate=None):
        """Decorate ``async handler(ctx, sock)`` for a plugin WebSocket under ``/api/plugins/<plugin>/…``.
        ``gate(ctx, profile) -> bool`` (optional) is asked before the 101: False answers a 403 handshake, as
        Hermes refuses a plugin socket for an agent whose plugin is off before accept
        (HA/hermes_cli/web_server_dashboard.py 1172-1177: ``_plugin_api_request_refused`` → close before accept)."""
        tpl = Template(template)
        if gate is not None and not callable(gate):
            raise LoadError(f"socket gate for {tpl.text} must be callable")
        parts = tpl.text.split("/")
        if not tpl.text.startswith("/api/plugins/") or len(parts) < 5 or "{" in parts[3]:
            raise LoadError(f"plugin sockets live under /api/plugins/<plugin>/…: {tpl.text}")

        def deco(fn):
            if not inspect.iscoroutinefunction(fn):
                raise LoadError(f"socket handler for {tpl.text} must be async")
            self.sockets.append(WsDecl(self.group, tpl, fn, gate))
            return fn
        return deco

    # state, admin, exports, hooks ------------------------------------------------------------
    def seed(self, fn, *, scope: str = "profile"):
        """``fn(ctx, profile, *, empty) -> state`` (scope ``profile``) or ``fn(ctx, *, empty) -> state``
        (scope ``global``). Called at startup, on ``reset``/``empty`` and, for profile scope, for every
        profile created later."""
        if scope not in ("profile", "global"):
            raise LoadError(f"seed scope must be 'profile' or 'global', got {scope!r}")
        if scope in self.seeds:
            raise LoadError(f"{self.group}: more than one {scope} seed")
        self.seeds[scope] = fn
        return fn

    def admin(self, fn):
        """``fn(ctx, args: list[str], kw: dict) -> dict`` for ``mock-admin "<group> …"`` (group word removed;
        a trailing JSON object arrives as ``kw["json"]``)."""
        if self.admin_fn is not None:
            raise LoadError(f"{self.group}: more than one admin handler")
        self.admin_fn = fn
        return fn

    def export(self, name: str, fn):
        """Publish ``ctx.call("<group>.<name>", …)``; called as ``fn(own_ctx, *args, **kwargs)``. The only
        allowed way for another module to change this group's state."""
        if not isinstance(name, str) or not name or "." in name:
            raise LoadError(f"bad export name {name!r}")
        if name in self.exports:
            raise LoadError(f"{self.group}: export {name!r} declared twice")
        self.exports[name] = fn
        return fn

    def on_profile_removed(self, fn):
        """``fn(ctx, profile)``: drop or move references to a removed profile."""
        self.removed_hooks.append(fn)
        return fn

    def on_restart(self, fn):
        """``fn(ctx)`` after a core restart (``--admin restart``, ``ctx.gateway_restart``, a system restart): the new
        process has a new ``boot_id`` and start time; drop what lived in the old process's memory here."""
        self.restart_hooks.append(fn)
        return fn

    def on_profile_renamed(self, fn):
        """``fn(ctx, profile, old_name)``: per-profile state follows the Profile object by itself; use this
        for global state keyed by name (kanban assignees, for example)."""
        self.renamed_hooks.append(fn)
        return fn


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Req (REST)
# ─────────────────────────────────────────────────────────────────────────────────────────────

_TRUE = {"1", "true", "on", "yes", "t", "y"}
_FALSE = {"0", "false", "off", "no", "f", "n"}


class Req:
    """One REST request as a module sees it (mock-architecture §2.3.4)."""

    def __init__(self, raw, grant: dict | None, params: dict, ctx: "Ctx"):
        self.raw = raw
        self.method = raw.method
        self.path = raw.path
        self.params = params
        self.grant = grant
        self.purpose = (grant or {}).get("purpose")
        self.body = raw.body
        self._ctx = ctx
        self._profile = None
        self._json_cache = ...

    def header(self, name: str):
        return self.raw.header(name)

    def query(self, name: str, default=None):
        return self.raw.q(name, default)

    def query_all(self, name: str) -> list[str]:
        return list(self.raw.query.get(name, []))

    def _q422(self, name, value, type_, msg):
        raise _core.HttpError(422, {"detail": [{"type": type_, "loc": ["query", name], "msg": msg, "input": value}]},
                              f"422 query {name}")

    def query_int(self, name: str, default=None, lo: int | None = None, hi: int | None = None, *, clamp: bool = False):
        value = self.raw.q(name)
        if value is None or value == "":
            return default
        try:
            n = int(value.strip())
        except (ValueError, AttributeError):
            self._q422(name, value, "int_parsing", "Input should be a valid integer, unable to parse string as an integer")
        if lo is not None and n < lo:
            if clamp:
                return lo
            self._q422(name, value, "greater_than_equal", f"Input should be greater than or equal to {lo}")
        if hi is not None and n > hi:
            if clamp:
                return hi
            self._q422(name, value, "less_than_equal", f"Input should be less than or equal to {hi}")
        return n

    def query_bool(self, name: str, default=None):
        value = self.raw.q(name)
        if value is None or value == "":
            return default
        low = value.strip().lower()
        if low in _TRUE:
            return True
        if low in _FALSE:
            return False
        self._q422(name, value, "bool_parsing", "Input should be a valid boolean, unable to interpret input")

    def json(self):
        if self._json_cache is ...:
            self._json_cache = self.raw.json()
        return self._json_cache

    def require_json(self, type_=dict):
        body = self.json()
        if body is None:
            raise _core.HttpError(422, {"detail": [{"type": "missing", "loc": ["body"], "msg": "Field required"}]},
                                  "422 body missing")
        if not isinstance(body, type_):
            name = {dict: "dictionary", list: "list"}.get(type_, getattr(type_, "__name__", "value"))
            raise _core.HttpError(422, {"detail": [{"type": f"{getattr(type_, '__name__', 'value')}_type",
                                                    "loc": ["body"], "msg": f"Input should be a valid {name}"}]},
                                  "422 body type")
        return body

    def form(self) -> dict:
        """``multipart/form-data`` → ``{field: str | {"filename", "content_type", "data"}}`` (stdlib email
        parser). An ``application/x-www-form-urlencoded`` body is parsed too."""
        ctype = self.raw.header("content-type") or ""
        out: dict = {}
        if ctype.lower().startswith("application/x-www-form-urlencoded"):
            from urllib.parse import parse_qs
            for k, v in parse_qs(self.body.decode("utf-8", "replace"), keep_blank_values=True).items():
                out[k] = v[0] if v else ""
            return out
        if not ctype.lower().startswith("multipart/form-data"):
            raise _core.HttpError(422, {"detail": [{"type": "missing", "loc": ["body"],
                                                    "msg": "Expected multipart/form-data"}]}, "422 not multipart")
        msg = BytesParser(policy=_HTTP_POLICY).parsebytes(
            b"Content-Type: " + ctype.encode("latin-1") + b"\r\nMIME-Version: 1.0\r\n\r\n" + self.body)
        if not msg.is_multipart():
            raise _core.HttpError(422, {"detail": [{"type": "missing", "loc": ["body"],
                                                    "msg": "Malformed multipart body"}]}, "422 multipart")
        for part in msg.iter_parts():
            name = part.get_param("name", header="content-disposition")
            if not name:
                continue
            data = part.get_payload(decode=True) or b""
            filename = part.get_filename()
            if filename is not None:
                out[name] = {"filename": filename, "content_type": part.get_content_type(), "data": data}
            else:
                out[name] = data.decode(part.get_content_charset() or "utf-8", "replace")
        return out

    @property
    def profile(self):
        """The query ``profile``, else the body ``profile``, else the ticket's home. Blank, ``current`` or
        ``all`` mean the ticket's home (the core guard already proved any named value is that home)."""
        if self._profile is None:
            gw = self._ctx.gw
            value = self.raw.q("profile")
            if not (isinstance(value, str) and value.strip()):
                body = self.json()
                value = body.get("profile") if isinstance(body, dict) else None
            prof = None
            if isinstance(value, str) and value.strip() and value.strip().lower() not in ("current", "all"):
                prof = gw.resolve_profile_name(value)
                if prof is None:
                    raise _core.HttpError(404, {"detail": "Profile not found"}, f"unknown profile {value!r}")
            if prof is None:
                prof = (gw.profile_for_home(self.grant["profile_id"]) if self.grant else None) or gw.profiles["default"]
            self._profile = prof
        return self._profile

    @property
    def path_profile(self):
        """For ``/api/profiles/{name}/…``: the Profile the path names (404 ``Profile not found``)."""
        parts = self.path.split("/")
        name = parts[3] if len(parts) > 3 and self.path.startswith("/api/profiles/") else ""
        prof = self._ctx.gw.resolve_profile_name(name) if name else None
        if prof is None:
            raise _core.HttpError(404, {"detail": "Profile not found"}, f"unknown profile {name!r}")
        return prof


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Call (RPC)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class Call:
    """One RPC as a module sees it (mock-architecture §2.3.5). ``profile`` is the routed profile (the one
    ``params.profile`` names, else the socket's home: ``default`` on Capiz's host-scoped socket)."""

    def __init__(self, method: str, params: dict, profile, conn, gw):
        self.method = method
        self.params = params
        self.profile = profile
        self.conn = conn
        self._gw = gw

    def session(self, required: bool = True):
        sid = self.params.get("session_id")
        if not isinstance(sid, str) or not sid:
            if required:
                raise _core.refusal("not_found")
            return None
        return self._gw.find_session(self.profile, sid)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# PluginSocket (REST plugin WebSockets such as Kanban's events stream)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class PluginSocket:
    """An accepted plugin WebSocket (no subprotocol; the core gate already redeemed the header ticket)."""

    _counter = 0

    def __init__(self, loader, reader, writer, path: str, params: dict, query: dict, profile, grant: dict):
        PluginSocket._counter += 1
        self.id = PluginSocket._counter
        self._loader = loader
        self._reader = reader
        self._writer = writer
        self.path = path
        self.params = params
        self._query = query
        self.profile = profile
        self.grant = grant
        self.closed = False
        self._close_sent = False
        self._inbox: asyncio.Queue = asyncio.Queue()
        self._peer_closed = asyncio.Event()
        self._lock = asyncio.Lock()
        self.close_code: int | None = None

    def query(self, name: str, default=None):
        vals = self._query.get(name)
        return vals[0] if vals else default

    async def _read_loop(self) -> None:
        fragments: list[bytes] = []
        frag_op = 0
        try:
            while not self.closed:
                try:
                    fin, op, data = await _core.ws_read_frame(self._reader)
                except _core.WsProtocolError as exc:
                    await self.close(exc.code, exc.reason)
                    break
                if op == 0x8:
                    self.close_code = int.from_bytes(data[:2], "big") if len(data) >= 2 else 1005
                    self._peer_closed.set()
                    if not self._close_sent:
                        self._close_sent = True
                        await self._write(_core.ws_encode(0x8, data[:2] if len(data) >= 2 else b""))
                    break
                if op == 0x9:
                    await self._write(_core.ws_encode(0xA, data))
                    continue
                if op == 0xA:
                    continue
                if op == 0x0:
                    fragments.append(data)
                    if not fin:
                        continue
                    data, op, fragments = b"".join(fragments), frag_op, []
                elif not fin:
                    fragments, frag_op = [data], op
                    continue
                if op == 0x2:
                    await self.close(1003, "binary frames are not supported")
                    break
                try:
                    self._inbox.put_nowait(json.loads(data.decode("utf-8")))
                except (ValueError, UnicodeError):
                    self._loader.log("WS", f"plugin socket {self.path}: ignored a non-JSON text frame", conn=self.id)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            self.closed = True
            self._peer_closed.set()
            self._inbox.put_nowait(SocketClosed)

    async def _write(self, frame: bytes) -> None:
        async with self._lock:
            self._writer.write(frame)
            await self._writer.drain()

    async def send_json(self, obj) -> None:
        if self.closed or self._close_sent:
            raise SocketClosed("socket closed")
        try:
            await self._write(_core.ws_encode(0x1, json.dumps(obj, ensure_ascii=False).encode("utf-8")))
        except (ConnectionError, RuntimeError) as exc:
            self.closed = True
            raise SocketClosed(str(exc)) from None

    async def recv_json(self, timeout: float | None = None):
        """The next JSON message, or None after *timeout* seconds; raises SocketClosed once the peer closed."""
        try:
            item = await asyncio.wait_for(self._inbox.get(), timeout)
        except asyncio.TimeoutError:
            return None
        if item is SocketClosed:
            self._inbox.put_nowait(SocketClosed)
            raise SocketClosed("peer closed")
        return item

    async def close(self, code: int = 1000, reason: str = "") -> None:
        if self._close_sent:
            self.closed = True
            return
        self._close_sent = True
        self.close_code = code
        self._loader.log("WS", f"plugin socket {self.path}: server close", conn=self.id, code=code,
                         reason=repr(reason) if reason else None)
        with _suppress():
            await self._write(_core.ws_encode(0x8, _core.ws_close_payload(code, reason)))
            await asyncio.wait_for(self._peer_closed.wait(), 2.0)
        self.closed = True
        with _suppress():
            self._writer.close()


class _suppress:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return exc[0] is not None and not issubclass(exc[0], (asyncio.CancelledError, KeyboardInterrupt))

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return self.__exit__(*exc)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Ctx (one per module; core state underneath)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class Ctx:
    """Everything a module may touch (mock-architecture §2.3.7)."""

    def __init__(self, group: str, loader):
        self.group = group
        self._loader = loader
        self.gw = loader.gw                      # escape hatch: read only
        self.t0 = loader.gw.started_at
        self.jobs = loader.jobs
        self.actions = loader.actions

    # basics ------------------------------------------------------------------------------------
    def log(self, kind: str, msg: str, **fields) -> None:
        """A mock.log line ``<KIND> s2 <group> <msg> k=v``. Never pass ticket or secret values (log lengths)."""
        self.gw.log.write(kind, f"s2 {self.group} {msg}", **fields)

    def now(self) -> float:
        return time.time()

    async def sleep(self, seconds: float) -> None:
        """Sleep, multiplied by the mock's ``--speed`` (like ``mg:1114-1115``)."""
        await asyncio.sleep(max(0.0, float(seconds)) * self.gw.speed)

    def rng(self, *keys) -> random.Random:
        """A deterministic ``random.Random("<group>/<keys>")``."""
        return random.Random("/".join([self.group, *map(str, keys)]))

    mask = staticmethod(mask)

    # profiles ----------------------------------------------------------------------------------
    def profiles(self) -> dict:
        return dict(self.gw.profiles)

    def profile(self, name):
        if name is not None and not isinstance(name, str):
            return name
        return self.gw.resolve_profile_name(name)

    @property
    def host(self):
        return self.gw.profiles["default"]

    async def add_profile(self, name: str, *, model: str = "claude-sonnet-4-5", provider: str = "anthropic",
                          description: str = "", clone_from: str | None = None, serve_delay: float = 0.0):
        return await self.gw.add_profile(name, model=model, provider=provider, description=description,
                                         clone_from=clone_from, serve_delay=serve_delay)

    async def remove_profile(self, name: str):
        return await self.gw.remove_profile(name)

    async def rename_profile(self, old: str, new: str):
        return await self.gw.rename_profile(old, new)

    # state -------------------------------------------------------------------------------------
    def _prof(self, profile):
        prof = self.profile(profile) if isinstance(profile, str) else profile
        if prof is None:
            raise LookupError(f"unknown profile {profile!r}")
        return prof

    def state(self, profile, group: str | None = None):
        """This group's per-profile state, or (read only, by convention) another group's; None when that
        group is not loaded."""
        prof = self._prof(profile)
        group = group or self.group
        if group not in prof.ext and group == self.group and group in self._loader.profile_seeded_groups():
            self._loader.seed_one(group, prof)
        return prof.ext.get(group)

    def global_state(self, group: str | None = None):
        return self._loader.global_states.get(group or self.group)

    def empty(self, group: str | None = None) -> bool:
        return bool(self._loader.empty_flags.get(group or self.group, False))

    # errors ------------------------------------------------------------------------------------
    def http_error(self, status: int, detail="") -> Exception:
        """``raise ctx.http_error(404, "Job not found")`` → ``{"detail": "Job not found"}`` (FastAPI)."""
        return _core.HttpError(int(status), {"detail": detail}, f"{self.group}: {status} {str(detail)[:80]}")

    def http_422(self, loc, msg: str, type: str = "value_error") -> Exception:
        loc = [loc] if isinstance(loc, str) else list(loc)
        return _core.HttpError(422, {"detail": [{"type": type, "loc": loc, "msg": msg}]}, f"{self.group}: 422 {msg[:80]}")

    def refusal(self, reason: str, *, code: int = 4001, **data) -> Exception:
        """Canonical style: ``{code, message: reason, data: {reason, **data}}``."""
        return _core.Refusal(code, reason, {"reason": reason, **data})

    def rpc_error(self, code: int, message: str, data: dict | None = None) -> Exception:
        """Legacy style (``_err`` in ``HA/tui_gateway/server.py:756-758``): no ``data`` unless given."""
        return _core.Refusal(code, message, data, legacy=True)

    def unknown_method(self, name: str) -> Exception:
        return _core.Refusal(-32601, f"unknown method: {name} — not available on this Hermes backend",
                             {"reason": "unknown_method"})

    # events ------------------------------------------------------------------------------------
    def emit_global(self, type: str, payload=None, *, delay: float = 0.0) -> None:
        """``{"jsonrpc":"2.0","method":"event","params":{"type":t,"session_id":"","payload":p}}`` to every
        ``/api/ws`` socket (``HA/tui_gateway/server.py:579-582, 624-641``); ``payload=None`` leaves the key out.
        ``delay`` (real seconds) imitates the change watcher; ``event-latency real`` raises it to the
        watcher interval for that type."""
        self._loader.emit_global(type, payload, delay=delay)

    def emit_session(self, session, type: str, payload: dict, *, admission_id=None, generation=None) -> dict:
        return self.gw.publish(session, type, payload, admission_id=admission_id, generation=generation)

    def sessions_changed(self, profile, session_ids=None, *, deleted_ids=None, tree_changed: bool = False,
                         delay: float = 0.0) -> None:
        """``sessions.changed`` in the 1.0.7 shape (``{profiles, changes: [{profile, seq, full_refresh,
        tree_changed, session_ids?, deleted_ids?}], broadcast_id}``, ``mg sessions_change_payload``), with the
        per-profile ``seq`` the core shares: the chats in *session_ids* / *deleted_ids*, else a full refresh of
        that profile. Sent like ``emit_global`` (``event-latency real`` waits the 2 s sessions watcher)."""
        name = profile if isinstance(profile, str) else self._prof(profile).name
        payload = self.gw.sessions_change_payload([{"profile": name, "session_ids": list(session_ids or ()),
                                                    "deleted_ids": list(deleted_ids or ()),
                                                    "tree_changed": tree_changed}])
        self._loader.emit_global("sessions.changed", payload, delay=delay)

    # sessions ----------------------------------------------------------------------------------
    def new_session(self, profile, title: str, source: str = "desktop", turns=(), *, stored_id: str | None = None,
                    ago_h: float = 0, persisted: bool = True, **attrs):
        """A core chat session (``mg:264-329``) with ``turns`` = ``[(role, text[, extra])]`` as in
        ``seed_profiles``; ``stored_id`` gives a deterministic id."""
        prof = self._prof(profile)
        s = _core.Session(prof, title=title, source=source, started_at=time.time() - ago_h * 3600 - 600,
                          persisted=persisted)
        if stored_id:
            s.stored_id = stored_id
        at = s.started_at
        for turn in turns:
            role, text, extra = (tuple(turn) + ({},))[:3]
            at += 40
            s.add_message(role, text, at=at, **(extra or {}))
        for key, value in attrs.items():
            setattr(s, key, value)
        prof.sessions[s.stored_id] = s
        return s

    def find_session(self, profile, sid: str):
        """The session with that live or stored id in *profile*, or None."""
        prof = self._prof(profile)
        for s in prof.sessions.values():
            if sid in (s.live_id, s.stored_id):
                return s
        return None

    # cross-module ------------------------------------------------------------------------------
    def call(self, name: str, *args, **kwargs):
        """Call another module's export ``"<group>.<name>"``; raises LookupError when it is not loaded."""
        target = self._loader.exports.get(name)
        if target is None:
            raise LookupError(f"export {name!r} is not loaded")
        ctx, fn = target
        return fn(ctx, *args, **kwargs)

    def call_optional(self, name: str, *args, default=None, **kwargs):
        target = self._loader.exports.get(name)
        if target is None:
            return default
        ctx, fn = target
        return fn(ctx, *args, **kwargs)

    # gateway -----------------------------------------------------------------------------------
    async def gateway_restart(self, delay: float = 0.5) -> None:
        """The core restart (``mg:1409-1430``: new instance, epoch + 1, new port) after *delay* × speed."""
        loop = asyncio.get_running_loop()
        loop.call_later(max(0.0, delay) * self.gw.speed, lambda: asyncio.ensure_future(self.gw.restart()))

    def gateway_state(self) -> dict:
        gw = self.gw
        return {"state": gw.state, "instance_id": gw.instance_id, "authority_epoch": gw.authority_epoch,
                "api_origin": gw.api_origin, "port": gw.port, "boot_id": gw.boot_id, "started_at": gw.started_at}


async def maybe_await(value):
    if inspect.isawaitable(value):
        return await value
    return value
