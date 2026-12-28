#!/usr/bin/env python3
"""Self-test for tools/mock-gateway/mock_gateway.py (stdlib only).

Starts the mock with a throwaway home (data/mock/selftest-home) and its own log
(data/mock/selftest.log), then exercises it the way Capiz's native layer does:
control socket (identify, session-ticket), REST with/without tickets and with an Origin,
/api/ws with the gateway subprotocols through a minimal WebSocket client written here
(independent of the server's framing code), the canonical chat flow and every scripted
scenario, the refusal paths, drain and restart. It always stops the mock and removes the
throwaway home, so no background process is left behind.

It also covers profile routing on the host-scoped socket (a sibling's session needs
params.profile; profile stripped for the _PROFILE_IMPLICIT verbs), active_profile, the voice
routes, subagent.list, the scripted clarify/approval refusal, interrupted history rows, and a
second short-lived mock with --lenient-profiles (throwaway home data/mock/selftest-home-lenient).

Stage 2: a ``stage2`` section (after ``profiles``) checks the module machinery (faults, actions, global
events, plugin gate, runtime profiles, the launch-home guard, a deliberately broken module) and runs every
selected ``stage2/test_<group>.py`` with the harness ``h`` (README "Stage 2 modules").

Usage: python3 tools/mock-gateway/selftest.py [--keep] [--verbose] [--ws-reject-http]
       [--home DIR --log FILE | --tag LABEL] [--only control,rest,ws-refusals,ws-chat,steer,profiles,stage2,
       drain-restart,lenient] [--stage2 all|none|a,b]
  --tag LABEL uses data/mock/s2/LABEL/selftest-home and …/selftest.log, so selftests with different
  labels run at the same time.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import http.client
import json
import os
import secrets
import shutil
import signal
import socket
import struct
import subprocess
import sys
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
MOCK = HERE / "mock_gateway.py"
HOME = PROJECT_ROOT / "data" / "mock" / "selftest-home"      # --home / --tag change these (main)
LOG = PROJECT_ROOT / "data" / "mock" / "selftest.log"
STAGE2_DIR = HERE / "stage2"
SECTIONS = ("control", "rest", "ws-refusals", "ws-chat", "steer", "profiles", "stage2", "drain-restart", "lenient")

VERBOSE = False
RESULTS: list[tuple[bool, str, str]] = []
MINTED: list[str] = []
SECRETS: list[str] = []          # values module tests passed to h.secret(...): must never reach the log
STAGE2_SPEC = "all"


def check(cond, name: str, detail: str = "") -> bool:
    RESULTS.append((bool(cond), name, "" if cond else detail))
    if VERBOSE or not cond:
        print(("  ok   " if cond else "  FAIL ") + name + ("" if cond else f"  -- {detail}"), flush=True)
    return bool(cond)


# ─────────────────────────────────────────────────────────────────────────────
# Control socket
# ─────────────────────────────────────────────────────────────────────────────

def ctl(verb: str, params: dict | None = None, **envelope) -> dict:
    req = {"protocol": 1, "id": 7, "verb": verb, **envelope}
    if params is not None:
        req["params"] = params
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(5)
    s.connect(str(HOME / "gateway.sock"))
    s.sendall(json.dumps(req).encode() + b"\n")
    buf = b""
    while not buf.endswith(b"\n"):
        chunk = s.recv(65536)
        if not chunk:
            break
        buf += chunk
    s.close()
    return json.loads(buf)


IDENT: dict = {}


def identify(refresh=True) -> dict:
    global IDENT
    if refresh or not IDENT:
        IDENT = ctl("identify")["result"]
    return IDENT


def home_of(profile: str) -> str:
    ident = identify(refresh=False)
    for entry in ident["served_profiles"]:
        if profile == "default" and entry["home"] == ident["hermes_home"]:
            return entry["home"]
        if entry["home"].endswith("/profiles/" + profile):
            return entry["home"]
    raise KeyError(profile)


def ticket(purpose: str = "native-http", profile: str = "default", scope: str | None = None) -> str:
    params = {"profile_id": home_of(profile), "instance_id": identify(refresh=False)["instance_id"], "purpose": purpose}
    if scope:
        params["scope"] = scope
    reply = ctl("session-ticket", params)
    if not reply.get("ok"):
        raise RuntimeError(f"ticket refused: {reply}")
    MINTED.append(reply["result"]["ticket"])
    return reply["result"]["ticket"]


def port() -> int:
    return int(identify(refresh=False)["api_origin"].rsplit(":", 1)[1])


# ─────────────────────────────────────────────────────────────────────────────
# REST
# ─────────────────────────────────────────────────────────────────────────────

def rest(method: str, path: str, *, tkt: str | None = None, origin: str | None = None, body=None,
         headers: dict | None = None, port_override: int | None = None):
    conn = http.client.HTTPConnection("127.0.0.1", port_override or port(), timeout=10)
    h = dict(headers or {})
    if tkt:
        h["X-Hermes-Gateway-Ticket"] = tkt
    if origin:
        h["Origin"] = origin
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    conn.request(method, path, body=data, headers=h)
    resp = conn.getresponse()
    raw = resp.read()
    conn.close()
    try:
        return resp.status, json.loads(raw or b"null")
    except ValueError:
        return resp.status, raw.decode(errors="replace")


# ─────────────────────────────────────────────────────────────────────────────
# Minimal WebSocket client (client frames masked, as RFC 6455 requires)
# ─────────────────────────────────────────────────────────────────────────────

class WsClosed(Exception):
    def __init__(self, code, reason=""):
        super().__init__(f"closed {code} {reason}")
        self.code = code
        self.reason = reason


class Ws:
    def __init__(self, protocols: list[str], *, origin: str | None = None, path: str = "/api/ws",
                 port_override: int | None = None, headers: dict | None = None):
        self.sock = socket.create_connection(("127.0.0.1", port_override or port()), timeout=10)
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        lines = [f"GET {path} HTTP/1.1", f"Host: 127.0.0.1:{port_override or port()}", "Upgrade: websocket",
                 "Connection: Upgrade", f"Sec-WebSocket-Key: {key}", "Sec-WebSocket-Version: 13",
                 "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits"]
        if protocols:
            lines.append("Sec-WebSocket-Protocol: " + ", ".join(protocols))
        if origin:
            lines.append(f"Origin: {origin}")
        for k, v in (headers or {}).items():          # Stage 2 plugin sockets: the header ticket
            lines.append(f"{k}: {v}")
        self.sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        self.buf = b""
        while b"\r\n\r\n" not in self.buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("no handshake response")
            self.buf += chunk
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        head_lines = head.decode("latin-1").split("\r\n")
        self.status = int(head_lines[0].split(" ")[1])
        self.headers = {}
        for line in head_lines[1:]:
            k, v = line.split(":", 1)
            self.headers[k.strip().lower()] = v.strip()
        expect = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.accept_ok = self.headers.get("sec-websocket-accept") == expect
        self.protocol = self.headers.get("sec-websocket-protocol")
        self.inbox: list[dict] = []
        self.next_id = 0

    def _read(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise WsClosed(1006, "eof")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send_frame(self, opcode: int, payload: bytes) -> None:
        mask = secrets.token_bytes(4)
        n = len(payload)
        head = bytes([0x80 | opcode])
        if n < 126:
            head += bytes([0x80 | n])
        elif n < 65536:
            head += bytes([0x80 | 126]) + struct.pack("!H", n)
        else:
            head += bytes([0x80 | 127]) + struct.pack("!Q", n)
        body = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(head + mask + body)

    def recv_frame(self, timeout: float) -> tuple[int, bytes]:
        self.sock.settimeout(timeout)
        b1, b2 = self._read(2)
        if b2 & 0x80:
            raise AssertionError("server frames must not be masked")
        n = b2 & 0x7F
        if n == 126:
            n = struct.unpack("!H", self._read(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", self._read(8))[0]
        return b1 & 0x0F, self._read(n)

    def recv_json(self, timeout: float = 10.0) -> dict:
        deadline = time.monotonic() + timeout
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError("no frame")
            op, data = self.recv_frame(left)
            if op == 0x9:
                self.send_frame(0xA, data)
                continue
            if op == 0xA:
                continue
            if op == 0x8:
                code = struct.unpack("!H", data[:2])[0] if len(data) >= 2 else 1005
                with _quiet():
                    self.send_frame(0x8, data[:2])
                raise WsClosed(code, data[2:].decode(errors="replace"))
            return json.loads(data)

    def send(self, obj: dict) -> None:
        self.send_frame(0x1, json.dumps(obj).encode())

    def request(self, method: str, params: dict | None = None, timeout: float = 10.0) -> dict:
        self.next_id += 1
        rid = self.next_id
        msg = {"jsonrpc": "2.0", "id": rid, "method": method}
        if params is not None:
            msg["params"] = params
        self.send(msg)
        deadline = time.monotonic() + timeout
        while True:
            frame = self.recv_json(max(0.05, deadline - time.monotonic()))
            if frame.get("id") == rid and "method" not in frame:
                return frame
            self.inbox.append(frame)

    def call(self, method: str, params: dict | None = None, timeout: float = 10.0) -> dict:
        frame = self.request(method, params, timeout)
        if "error" in frame:
            raise AssertionError(f"{method} failed: {frame['error']}")
        return frame["result"]

    def wait(self, pred, timeout: float = 15.0) -> dict:
        for i, frame in enumerate(self.inbox):
            if pred(frame):
                return self.inbox.pop(i)
        deadline = time.monotonic() + timeout
        while True:
            frame = self.recv_json(max(0.05, deadline - time.monotonic()))
            if pred(frame):
                return frame
            self.inbox.append(frame)

    def events_until(self, session_id: str, end_types=("message.complete",), timeout: float = 30.0) -> list[dict]:
        """Collect this session's events (inbox first) up to and including a terminal type."""
        got: list[dict] = []
        deadline = time.monotonic() + timeout
        while True:
            frame = None
            for i, f in enumerate(self.inbox):
                if f.get("method") == "event" and f["params"].get("session_id") == session_id:
                    frame = self.inbox.pop(i)
                    break
            if frame is None:
                frame = self.recv_json(max(0.05, deadline - time.monotonic()))
                if not (frame.get("method") == "event" and frame["params"].get("session_id") == session_id):
                    self.inbox.append(frame)
                    continue
            got.append(frame["params"])
            if frame["params"]["type"] in end_types:
                return got

    def close(self) -> None:
        with _quiet():
            self.send_frame(0x8, struct.pack("!H", 1000))
            self.sock.settimeout(2)
            while True:
                op, _ = self.recv_frame(2)
                if op == 0x8:
                    break
        with _quiet():
            self.sock.close()


class _quiet:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return True


def is_event(etype: str, session_id: str | None = None):
    return lambda f: f.get("method") == "event" and f["params"].get("type") == etype and (
        session_id is None or f["params"].get("session_id") == session_id)


def open_ws(profile: str = "default") -> Ws:
    ws = Ws(["hermes-gateway-v1", "hermes-gateway-ticket." + ticket("interactive", profile, scope="host")])
    if ws.status != 101:
        raise RuntimeError(f"ws upgrade failed: {ws.status}")
    return ws


WS_REJECT_HTTP = False


def expect_ws_close(protocols, origin=None, name="", code=None) -> None:
    try:
        ws = Ws(protocols, origin=origin)
    except ConnectionError as exc:
        check(False, name, f"connection error {exc}")
        return
    if WS_REJECT_HTTP:
        # --ws-reject http: the refusal is an HTTP 403 before the upgrade (what uvicorn really sends).
        try:
            length = int(ws.headers.get("content-length", "0"))
            body = json.loads(ws._read(length)) if length else {}
            check(ws.status == 403 and body.get("mock_close_code") == code, name + " (HTTP 403)",
                  f"status {ws.status}, body {body}")
        except Exception as exc:
            check(False, name, f"{type(exc).__name__}: {exc} (status {ws.status})")
        finally:
            with _quiet():
                ws.sock.close()
        return
    try:
        frame = ws.recv_json(5)
        check(False, name, f"expected close {code}, got frame {str(frame)[:120]}")
    except WsClosed as exc:
        check(exc.code == code, name, f"close code {exc.code} ({exc.reason}), expected {code}")
    except Exception as exc:
        check(False, name, f"{type(exc).__name__}: {exc}")
    finally:
        with _quiet():
            ws.sock.close()


# ─────────────────────────────────────────────────────────────────────────────
# Test sections
# ─────────────────────────────────────────────────────────────────────────────

def test_control() -> None:
    print("control socket")
    st = os.stat(HOME / "gateway.sock")
    check(oct(st.st_mode & 0o777) == "0o600", "socket mode is 0600", oct(st.st_mode & 0o777))
    check(oct(os.stat(HOME).st_mode & 0o777) == "0o700", "home mode is 0700", oct(os.stat(HOME).st_mode & 0o777))
    reply = ctl("identify")
    r = reply.get("result", {})
    check(reply.get("ok") is True and reply.get("protocol") == 1 and reply.get("id") == 7, "identify envelope", str(reply)[:200])
    for key in ("instance_id", "runtime_protocol", "authority_epoch", "state", "api_origin", "served_profiles",
                "capabilities", "supervisor", "pid", "code_version", "code_sha"):
        check(key in r, f"identify has {key}", str(sorted(r)))
    check(r.get("state") == "ready" and r.get("runtime_protocol") == 1, "identify ready / protocol 1")
    check(r.get("api_origin", "").startswith("http://127.0.0.1:"), "api_origin is numeric loopback", r.get("api_origin"))
    homes = [e["home"] for e in r.get("served_profiles", [])]
    check(len(homes) == 2 and str(HOME) in homes and str(HOME / "profiles" / "bumble") in homes,
          "served_profiles = home + profiles/bumble", str(homes))
    check(all(e["profile_id"] == e["home"] for e in r.get("served_profiles", [])), "profile_id == home path")
    check("session-authority-v1" in r.get("capabilities", []), "capabilities advertise session-authority-v1")
    identify()

    t = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": IDENT["instance_id"], "purpose": "native-http"})
    res = t.get("result", {})
    check(t.get("ok") and res.get("expires_in_seconds") == 30 and res.get("runtime_protocol") == 1
          and res.get("instance_id") == IDENT["instance_id"] and res.get("profile_id") == str(HOME),
          "session-ticket result shape", str(t)[:200])
    MINTED.append(res.get("ticket", ""))
    bad = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": IDENT["instance_id"], "purpose": "native-http",
                                 "scope": "host"})
    check(not bad.get("ok") and bad.get("error") == "PermissionError: bootstrap binding rejected",
          "host scope refused for native-http", str(bad))
    bad = ctl("session-ticket", {"profile_id": "/tmp/not-served", "instance_id": IDENT["instance_id"], "purpose": "interactive"})
    check(not bad.get("ok") and "bootstrap binding rejected" in bad.get("error", ""), "unserved profile refused", str(bad))
    bad = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": "nope", "purpose": "interactive"})
    check(bad.get("error") == "PermissionError: stale runtime instance", "stale instance refused", str(bad))
    bad = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": IDENT["instance_id"], "purpose": "interactive",
                                 "extra": 1})
    check(bad.get("error") == "PermissionError: invalid bootstrap parameters", "unknown ticket param refused", str(bad))
    bad = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": IDENT["instance_id"], "purpose": "superuser"})
    check("bootstrap binding rejected" in bad.get("error", ""), "unknown purpose refused", str(bad))
    check(not ctl("frobnicate").get("ok"), "unknown verb refused")


def test_rest() -> dict:
    print("REST")
    st, body = rest("GET", "/api/health")
    check(st == 200 and body.get("ok") is True, "GET /api/health public", f"{st} {body}")
    st, body = rest("GET", "/api/status")
    check(st == 200 and body.get("version") == "1.0.7" and body.get("gateway_mode") == "multiplex"
          and body.get("profiles") == ["default", "bumble"], "GET /api/status public", f"{st} {str(body)[:200]}")
    st, body = rest("GET", "/api/profiles")
    check(st == 401 and body == {"detail": "Unauthorized"}, "GET /api/profiles without ticket -> 401", f"{st} {body}")
    t = ticket()
    st, body = rest("GET", "/api/profiles", tkt=t)
    check(st == 200 and [p["name"] for p in body.get("profiles", [])] == ["default", "bumble"],
          "GET /api/profiles with ticket", f"{st} {str(body)[:200]}")
    st, body = rest("GET", "/api/profiles", tkt=t)
    check(st == 401, "reused ticket -> 401", f"{st} {body}")
    t = ticket()
    st, body = rest("GET", "/api/profiles", tkt=t, origin="hermes-studio://app")
    check(st == 401 and body == {"detail": "Unauthorized"}, "Origin header -> 401", f"{st} {body}")
    st, body = rest("GET", "/api/status", origin="hermes-studio://app")
    check(st == 401, "Origin header on a public path -> 401", f"{st} {body}")
    st, _ = rest("GET", "/api/profiles", tkt=t)
    check(st == 200, "ticket not consumed by the Origin refusal", str(st))
    ti = ticket("interactive", scope="host")
    st, _ = rest("GET", "/api/profiles", tkt=ti)
    check(st == 401, "interactive ticket on REST -> 401", str(st))
    ws = Ws(["hermes-gateway-v1", "hermes-gateway-ticket." + ti])
    check(ws.status == 101, "wrong-purpose redemption did not consume the ticket (WS accepted it)", str(ws.status))
    with _quiet():
        ws.recv_json(3)
    ws.close()
    st, body = rest("GET", "/api/cron/jobs?profile=default", tkt=ticket())
    check(st == 200 and isinstance(body, list) and body and body[0].get("id") == "job_digest",
          "GET /api/cron/jobs?profile=default", f"{st} {str(body)[:160]}")
    st, body = rest("GET", "/api/cron/jobs", tkt=ticket())
    check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "cron without ?profile -> 403", f"{st} {body}")
    st, _ = rest("GET", "/api/cron/jobs?profile=bumble", tkt=ticket())
    check(st == 403, "default ticket + ?profile=bumble -> 403", str(st))
    st, body = rest("GET", "/api/cron/jobs?profile=bumble", tkt=ticket(profile="bumble"))
    check(st == 200 and body and body[0]["id"] == "job_bins", "bumble ticket + ?profile=bumble", f"{st} {str(body)[:120]}")
    st, body = rest("GET", "/api/profiles/sessions/sidebar?recents_profile=default", tkt=ticket())
    recents = body.get("recents", {}).get("sessions", []) if isinstance(body, dict) else []
    check(st == 200 and len(recents) >= 4 and recents[0].get("pinned") is True
          and {"cron", "messaging", "recents"} <= set(body), "sidebar recents for default", f"{st} {str(body)[:200]}")
    check(any(r["source"] == "cron" for r in body.get("cron", {}).get("sessions", [])), "sidebar cron slice")
    check(not any(r["title"] == "Old experiment" for r in recents), "archived chat left out of recents")
    st, _ = rest("GET", "/api/profiles/sessions/sidebar", tkt=ticket())
    check(st == 403, "sidebar without recents_profile -> 403", str(st))
    st, _ = rest("GET", "/api/profiles/sessions/sidebar?recents_profile=all", tkt=ticket())
    check(st == 403, "sidebar recents_profile=all -> 403 for a native ticket", str(st))
    st, body = rest("GET", "/api/sessions/search?q=lisbon", tkt=ticket())
    results = body.get("results", []) if isinstance(body, dict) else []
    check(st == 200 and results and results[0]["title"] == "Trip planning" and ">>>" in results[0]["snippet"],
          "search finds 'lisbon'", f"{st} {str(body)[:200]}")
    sid = results[0]["id"] if results else ""
    st, body = rest("GET", f"/api/sessions/{sid}", tkt=ticket())
    check(st == 200 and body.get("id") == sid and body.get("message_count") == 4, "GET /api/sessions/{id}", f"{st} {str(body)[:160]}")
    st, body = rest("GET", f"/api/sessions/{sid}/messages", tkt=ticket())
    check(st == 200 and len(body.get("messages", [])) == 4 and body["messages"][0]["role"] == "user"
          and body["pagination"]["order"] == "latest", "GET /api/sessions/{id}/messages", f"{st} {str(body)[:160]}")
    # Fenced REST rename (mutation-snapshot + PATCH), as the app does for a chat that is not open.
    st, snap = rest("GET", f"/api/sessions/{sid}/mutation-snapshot", tkt=ticket())
    check(st == 200 and snap.get("exists") is True and isinstance(snap.get("runtime_revision"), int),
          "GET /api/sessions/{id}/mutation-snapshot", f"{st} {str(snap)[:160]}")
    st, body = rest("PATCH", f"/api/sessions/{sid}", tkt=ticket(), body={"title": "Renamed trip"})
    check(st == 409 and body.get("detail") == "client_upgrade_required", "unfenced PATCH -> 409", f"{st} {body}")
    rev = snap.get("runtime_revision", 0)
    st, body = rest("PATCH", f"/api/sessions/{sid}", tkt=ticket(),
                    body={"title": "Renamed trip", "request_id": "st-rn-1", "expected_revision": rev})
    check(st == 200 and body.get("ok") is True and body.get("title") == "Renamed trip", "fenced PATCH renames", f"{st} {body}")
    st, body = rest("PATCH", f"/api/sessions/{sid}", tkt=ticket(),
                    body={"title": "Other", "request_id": "st-rn-2", "expected_revision": rev})
    check(st == 409 and body.get("detail") == "revision_conflict", "stale PATCH -> 409 revision_conflict", f"{st} {body}")
    st, body = rest("PATCH", f"/api/sessions/{sid}", tkt=ticket(),
                    body={"title": "Trip planning", "request_id": "st-rn-3", "expected_revision": rev + 1})
    check(st == 200 and body.get("title") == "Trip planning", "PATCH renames back", f"{st} {body}")
    # Archive and delete, on a chat that no other check needs.
    ids = lambda more="": [r["id"] for r in rest("GET", f"/api/sessions?limit=100{more}", tkt=ticket())[1]["sessions"]]  # noqa: E731
    old = next(r["id"] for r in rest("GET", "/api/sessions?limit=100", tkt=ticket())[1]["sessions"] if r["title"] == "Server disk check")
    fence = lambda: rest("GET", f"/api/sessions/{old}/mutation-snapshot", tkt=ticket())[1]  # noqa: E731
    for n, on in enumerate((True, False)):
        st, body = rest("PATCH", f"/api/sessions/{old}", tkt=ticket(), body={
            "archived": on, "request_id": f"st-ar-{n}", "expected_revision": fence()["runtime_revision"]})
        check(st == 200 and (old in ids()) is not on and (old in ids("&archived=only")) is on,
              f"PATCH archived={on} moves a chat between the two lists", f"{st} {body}")
    st, body = rest("DELETE", f"/api/sessions/{old}", tkt=ticket())
    check(st == 409 and body.get("detail") == "client_upgrade_required", "unfenced DELETE -> 409", f"{st} {body}")
    now = fence()
    ask = f"/api/sessions/{old}?request_id=st-de-1&expected_generation={now['runtime_generation']}&expected_revision="
    st, body = rest("DELETE", f"{ask}{now['runtime_revision'] + 1}", tkt=ticket())
    check(st == 409 and body.get("detail") == "revision_conflict", "stale DELETE -> 409 revision_conflict", f"{st} {body}")
    st, body = rest("DELETE", f"{ask}{now['runtime_revision']}", tkt=ticket())
    check(st == 200 and body.get("deleted_ids") == [old] and fence().get("exists") is False, "fenced DELETE deletes", f"{st} {body}")
    st, body = rest("DELETE", f"{ask}{now['runtime_revision']}", tkt=ticket())
    check(st == 200 and body.get("already_absent") is True, "DELETE of a chat that is gone is a success", f"{st} {body}")
    st, body = rest("GET", "/api/sessions/nope/messages", tkt=ticket())
    check(st == 404, "unknown session -> 404", str(st))
    for path in ("/api/model/options", "/api/model/info", "/api/skills", "/api/memory", "/api/sessions?limit=3"):
        st, body = rest("GET", path, tkt=ticket())
        check(st == 200, f"GET {path}", f"{st} {str(body)[:120]}")
    st, body = rest("GET", "/api/model/options", tkt=ticket())
    check(body.get("model") == "claude-sonnet-4-5" and body["providers"][0]["slug"] == "anthropic", "model options shape")
    st, body = rest("GET", "/api/nope", tkt=ticket())
    check(st == 404, "unimplemented route -> 404", str(st))
    conn = http.client.HTTPConnection("127.0.0.1", port(), timeout=5)
    conn.putrequest("GET", "/api/profiles", skip_accept_encoding=True)
    conn.putheader("X-Hermes-Gateway-Ticket", ticket())
    conn.putheader("X-Hermes-Gateway-Ticket", ticket())
    conn.endheaders()
    resp = conn.getresponse()
    resp.read()
    conn.close()
    check(resp.status == 401, "two ticket headers -> 401", str(resp.status))
    return {"trip_id": sid}


def test_ws_rejections() -> None:
    print("WebSocket refusals")
    expect_ws_close(["hermes-gateway-v1", "hermes-gateway-ticket." + ticket("interactive", scope="host")],
                    origin="hermes-studio://app", name="WS with Origin -> 4403", code=4403)
    expect_ws_close(["hermes-gateway-v1"], name="WS without ticket subprotocol -> 4401", code=4401)
    expect_ws_close(["hermes-gateway-ticket." + ticket("interactive", scope="host")],
                    name="WS ticket without hermes-gateway-v1 -> 4403", code=4403)
    expect_ws_close(["hermes-gateway-v1", "hermes-gateway-ticket." + ticket()],
                    name="WS with a native-http ticket -> 4401", code=4401)
    t = ticket("interactive", scope="host")
    ws = Ws(["hermes-gateway-v1", "hermes-gateway-ticket." + t])
    with _quiet():
        ws.recv_json(3)
    ws.close()
    expect_ws_close(["hermes-gateway-v1", "hermes-gateway-ticket." + t], name="WS with a reused ticket -> 4401", code=4401)


def collect_turn(ws: Ws, live: str, text: str, gen_expected: int | None = None, timeout: float = 30.0):
    rec = ws.call("prompt.submit", {"session_id": live, "text": text, "submission_id": str(uuid.uuid4())})
    events = ws.events_until(live, timeout=timeout)
    return rec, events


def test_ws_chat(trip_id: str) -> None:
    print("WebSocket chat")
    ws = open_ws()
    check(ws.accept_ok, "Sec-WebSocket-Accept is correct")
    check(ws.protocol == "hermes-gateway-v1", "server echoes only hermes-gateway-v1", str(ws.protocol))
    check("sec-websocket-extensions" not in ws.headers, "no extension negotiated", str(ws.headers))
    ready = ws.recv_json(5)
    p = ready.get("params", {})
    pl = p.get("payload", {})
    check(ready.get("method") == "event" and p.get("type") == "gateway.ready", "first frame is gateway.ready", str(ready)[:200])
    check(pl.get("session_authority") is True and pl.get("resumed_handshake") is True and pl.get("heartbeat") is True
          and pl.get("replay_epoch") and isinstance(pl.get("skin"), dict), "gateway.ready payload", str(pl)[:200])
    hello = ws.call("client.hello", {"capabilities": {"server_requests": True, "client": {"name": "selftest"}}})
    check("secret" in hello["capabilities_result"]["server_requests"] and hello["per_session_replay"] == [],
          "client.hello", str(hello)[:200])
    check(ws.call("gateway.ping", {}) == {"ok": True}, "gateway.ping")
    rd = ws.call("runtime.describe", {})
    check(rd["instance_id"] == IDENT["instance_id"] and "event-replay-v1" in rd["capabilities"]
          and "gui" in rd["session_create"]["sources"], "runtime.describe", str(rd)[:200])
    profs = ws.call("profiles.list", {"include_sessions": True})
    check([x["name"] for x in profs["profiles"]] == ["default", "bumble"] and profs["profiles"][0]["last_session"],
          "profiles.list", str(profs)[:200])
    check(ws.call("model.options", {})["providers"], "model.options")
    check(ws.call("commands.catalog", {})["pairs"], "commands.catalog")
    stored = ws.call("session.list", {"scope": "stored", "limit": 50})
    check(len(stored["sessions"]) >= 5 and stored["scope"] == "stored" and "next_cursor" in stored,
          "session.list stored (default)", str(stored)[:200])
    bumble = ws.call("session.list", {"scope": "stored", "profile": "bumble"})
    check(len(bumble["sessions"]) == 2, "session.list routed to profile bumble", str(bumble)[:200])
    paged = ws.call("session.list", {"scope": "stored", "limit": 2, "picker": True})
    check(len(paged["sessions"]) == 2 and paged["next_cursor"] and "preview" in paged["sessions"][0],
          "session.list picker + cursor", str(paged)[:200])
    page2 = ws.call("session.list", {"scope": "stored", "limit": 2, "cursor": paged["next_cursor"]})
    check(page2["sessions"] and page2["sessions"][0]["id"] not in [r["id"] for r in paged["sessions"]], "cursor page 2")
    err = ws.request("frobnicate.now", {})
    check(err.get("error", {}).get("code") == -32601 and err["error"]["data"] == {"reason": "unknown_method"},
          "unknown method -> -32601", str(err))
    err = ws.request("session.title", {"session_id": "x"})
    check(err.get("error", {}).get("code") == -32601, "blocked legacy session.title -> -32601", str(err))
    err = ws.request("session.list", {"scope": "stored", "bogus": 1})
    check(err.get("error", {}).get("code") == 4001 and err["error"]["data"].get("fields") == ["bogus"],
          "unknown key -> 4001 invalid_params", str(err))

    snap = ws.call("session.create", {"request_id": str(uuid.uuid4()), "source": "gui"})
    live, stored_id = snap["session_id"], snap["stored_session_id"]
    for key in ("session_id", "stored_session_id", "messages", "message_count", "running", "authority_epoch",
                "replay_epoch", "last_sequence", "subscription_id", "revision", "execution_generation", "pending",
                "prompts", "info"):
        check(key in snap, f"snapshot has {key}")
    check(live != stored_id and snap["info"]["desktop_protocol"] == "hermes-gateway-v1", "live and stored ids differ")
    listed = ws.call("session.list", {"scope": "stored"})
    check(stored_id not in [r["id"] for r in listed["sessions"]], "new chat not stored before its first prompt")
    err = ws.request("prompt.submit", {"session_id": live, "text": "hi"})
    check(err.get("error", {}).get("code") == 4001 and "submission_id" in err["error"]["data"].get("fields", []),
          "prompt.submit without submission_id -> 4001", str(err))
    err = ws.request("session.create", {"source": "web"})
    check(err.get("error", {}).get("code") == 4001, "session.create bad source -> 4001", str(err))

    # attachments (1.0.7 methods_prompt.py): file.attach data_url -> @file: ref; image.attach_bytes; image.detach
    note = "data:text/plain;base64," + base64.b64encode(b"Packing list\n- passport\n").decode()
    att = ws.call("file.attach", {"session_id": live, "data_url": note, "name": "packing list.txt"})
    check(att.get("attached") is True and att.get("uploaded") is True and att.get("ref_text", "").startswith("@file:")
          and att.get("name") == "packing list.txt" and att["path"].endswith("attachments/packing list.txt")
          and att["ref_text"] == '@file:`attachments/packing list.txt`', "file.attach data_url -> @file: ref (quoted)", str(att))
    err = ws.request("file.attach", {"session_id": live})
    check(err.get("error", {}).get("code") == 4015, "file.attach without path or data_url -> 4015", str(err))
    err = ws.request("file.attach", {"session_id": live, "data_url": "data:text/plain;base64,@@@"})
    check(err.get("error", {}).get("code") == 4016, "file.attach bad base64 -> 4016", str(err))
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 24).decode()
    img = ws.call("image.attach_bytes", {"session_id": live, "content_base64": png, "filename": "shot.png"})
    check(img.get("attached") is True and img.get("path", "").endswith(".png") and img.get("count") == 1
          and img.get("text", "").startswith("[User attached image:"), "image.attach_bytes -> queued image", str(img))
    det = ws.call("image.detach", {"session_id": live, "path": img.get("path", "")})
    check(det == {"detached": True, "count": 0}, "image.detach removes it", str(det))
    err = ws.request("file.attach", {"session_id": live, "data_url": note, "bogus": 1})
    check(err.get("error", {}).get("code") == 4001, "file.attach unknown key -> 4001", str(err))

    # default markdown stream
    sub = str(uuid.uuid4())
    rec = ws.call("prompt.submit", {"session_id": live, "text": "Show me what you can render", "submission_id": sub})
    check(rec["status"] == "started" and rec["execution_generation"] == 1 and rec["ref"]["session_id"] == live,
          "prompt.submit admission receipt", str(rec))
    again = ws.call("prompt.submit", {"session_id": live, "text": "Show me what you can render", "submission_id": sub})
    check(again["admission_id"] == rec["admission_id"], "same submission_id is idempotent")
    events = ws.events_until(live)
    types = [e["type"] for e in events]
    seqs = [e["seq"] for e in events]
    check(types[0] == "message.start" and "reasoning.delta" in types and types.count("message.delta") >= 5
          and types[-1] == "message.complete", "stream event order", str(types[:12]))
    check(seqs == sorted(seqs) and len(set(seqs)) == len(seqs), "seq strictly increasing", str(seqs[:20]))
    check(all(e.get("replay_epoch") == pl["replay_epoch"] and e["session_id"] == live and e.get("execution_generation") == 1
              for e in events), "events carry replay_epoch, live id and generation")
    complete = events[-1]["payload"]
    deltas = "".join(e["payload"]["text"] for e in events if e["type"] == "message.delta")
    check(complete["status"] == "complete" and complete["text"] == deltas and complete["usage"]["total"] > 0,
          "message.complete text == deltas, usage present", str(complete)[:200])
    check("## " in deltas and "```python" in deltas and "|---|" in deltas and "- **Bold**" in deltas,
          "markdown has heading, list, code block and table")
    title = ws.wait(is_event("session.title", live), 5)
    check(title["params"]["payload"]["session_id"] == stored_id and title["params"]["payload"]["title"],
          "auto title event", str(title)[:200])
    check(stored_id in [r["id"] for r in ws.call("session.list", {"scope": "stored"})["sessions"]],
          "chat stored after its first prompt")

    # tool scenario
    rec, events = collect_turn(ws, live, "use a tool to search the web")
    types = [e["type"] for e in events]
    check(all(t in types for t in ("tool.generating", "tool.start", "tool.progress", "tool.complete", "message.interim"))
          and types.index("tool.start") < types.index("tool.complete") < types.index("message.complete"),
          "tool scenario events", str(types))

    # approval scenario
    rec = ws.call("prompt.submit", {"session_id": live, "text": "please approve this command", "submission_id": str(uuid.uuid4())})
    gen = rec["execution_generation"]
    req = ws.wait(is_event("approval.request", live), 10)["params"]["payload"]
    check(req["kind"] == "approval" and req["choices"] == ["once", "deny", "session", "always"]
          and req["execution_generation"] == gen and req["command"], "approval.request payload", str(req))
    resumed = open_ws()
    with _quiet():
        resumed.recv_json(3)
    rsnap = resumed.call("session.resume", {"session_id": stored_id, "omit_messages": True})
    check(rsnap["running"] and rsnap["prompts"] and rsnap["prompts"][0]["prompt_id"] == req["prompt_id"]
          and rsnap["messages"] == [] and rsnap["messages_omitted"] is True,
          "resume while waiting shows the open prompt", str(rsnap)[:240])
    resumed.close()
    err = ws.request("approval.respond", {"session_id": live, "execution_generation": gen - 1,
                                          "prompt_id": req["prompt_id"], "choice": "once"})
    check(err.get("error", {}).get("message") == "stale_generation", "approval.respond stale generation -> 4001", str(err))
    err = ws.request("approval.respond", {"session_id": live, "execution_generation": gen,
                                          "prompt_id": req["prompt_id"], "choice": "maybe"})
    check(err.get("error", {}).get("message") == "invalid_params", "approval.respond bad choice -> 4001", str(err))
    res = ws.call("approval.respond", {"session_id": live, "execution_generation": gen,
                                       "prompt_id": req["prompt_id"], "choice": "once"})
    check(res == {"status": "resolved", "prompt_id": req["prompt_id"]}, "approval.respond resolved", str(res))
    events = ws.events_until(live)
    types = [e["type"] for e in events]
    check("approval.settled" in types and "tool.complete" in types and events[-1]["payload"]["status"] == "complete"
          and "approved with **once**" in events[-1]["payload"]["text"], "approval continues the turn", str(types))

    # clarify scenario
    rec = ws.call("prompt.submit", {"session_id": live, "text": "clarify the format please", "submission_id": str(uuid.uuid4())})
    req = ws.wait(is_event("clarify.request", live), 10)["params"]["payload"]
    check(req["kind"] == "clarify" and req["choices"] and req["multi_select"] is False, "clarify.request payload", str(req))
    res = ws.call("clarify.respond", {"session_id": live, "execution_generation": rec["execution_generation"],
                                      "prompt_id": req["prompt_id"], "answer": "Bullet list"})
    check(res["status"] == "resolved", "clarify.respond resolved", str(res))
    events = ws.events_until(live)
    check("clarify.settled" in [e["type"] for e in events] and "Bullet list" in events[-1]["payload"]["text"],
          "clarify answer used", str(events[-1])[:200])

    # secret scenario (server -> client request)
    ws.call("prompt.submit", {"session_id": live, "text": "I need to give you a secret", "submission_id": str(uuid.uuid4())})
    srq = ws.wait(lambda f: f.get("method") == "secret", 10)
    check(str(srq.get("id", "")).startswith("srq-") and srq["params"]["env_var"] == "MOCK_SERVICE_TOKEN",
          "secret server request", str(srq)[:200])
    ws.send({"jsonrpc": "2.0", "id": srq["id"], "result": {"value": "abc123"}})
    events = ws.events_until(live)
    check("6 characters" in events[-1]["payload"]["text"], "secret answer acknowledged without echo",
          str(events[-1]["payload"].get("text"))[:160])

    # slow scenario: steer then interrupt; a queued turn then runs
    rec = ws.call("prompt.submit", {"session_id": live, "text": "slow answer please", "submission_id": str(uuid.uuid4())})
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    queued = ws.call("prompt.submit", {"session_id": live, "text": "and then a quick one", "submission_id": str(uuid.uuid4())})
    check(queued["status"] == "queued" and queued["execution_generation"] is None, "second prompt is queued", str(queued))
    err = ws.request("session.steer", {"session_id": live, "text": "be brief"})
    check(err.get("error", {}).get("code") == 4001 and "execution_generation" in err["error"]["data"].get("fields", []),
          "session.steer without execution_generation -> 4001", str(err))
    ack = ws.call("session.steer", {"session_id": live, "execution_generation": gen, "text": "be brief"})
    check(ack["status"] == "queued" and ack["execution_generation"] == gen, "session.steer ack", str(ack))
    # Corrected expectation: Hermes 1.0.7 never reads a steer mid-reply (only after a tool batch), so
    # the old "steer text reaches the stream" check modelled something Hermes does not do.
    time.sleep(0.4)
    err = ws.request("session.interrupt", {"session_id": live, "execution_generation": gen + 5})
    check(err.get("error", {}).get("message") == "stale_generation", "interrupt with a wrong generation -> 4001", str(err))
    handle = ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    check(handle["ref"]["session_id"] == live and handle["execution_generation"] >= gen, "session.interrupt handle", str(handle))
    events = ws.events_until(live)
    check(events[-1]["payload"]["status"] == "interrupted" and events[-1]["payload"].get("partial") is True,
          "interrupted turn completes with status interrupted", str(events[-1])[:200])
    check(not any("be brief" in json.dumps(e) or (e["type"] == "status.update" and e["payload"].get("kind") == "steer")
                  for e in events),
          "slow: a steer is not read mid-reply and no event mentions it")
    events = ws.events_until(live)
    check(events[-1]["payload"]["status"] == "complete" and events[-1].get("execution_generation") == gen + 1,
          "queued turn ran after the interrupt", str(events[-1])[:200])
    err = ws.request("session.steer", {"session_id": live, "execution_generation": gen + 1, "text": "late"})
    check(err.get("error", {}).get("message") == "stale_generation", "steer when idle -> stale_generation", str(err))

    # error scenario
    rec, events = collect_turn(ws, live, "trigger an error")
    types = [e["type"] for e in events]
    check("error" in types and events[-1]["payload"]["status"] == "error" and events[-1]["payload"].get("error"),
          "error scenario", str(types))

    # replay
    since = ws.call("session.events.since", {"session_id": live, "last_sequence": 0})
    check(since["count"] == len(since["events"]) > 10 and since["latest_seq"] == since["events"][-1]["seq"]
          and not since["truncated"], "session.events.since replays everything", str({k: v for k, v in since.items() if k != "events"}))
    since = ws.call("session.events.since", {"session_id": live, "last_sequence": 5, "replay_epoch": "other"})
    check(since["snapshot_required"] is True and since["events"] == [], "epoch change -> snapshot_required")
    hello2 = open_ws()
    with _quiet():
        hello2.recv_json(3)
    hr = hello2.call("client.hello", {"capabilities": {"server_requests": True}, "replay_epoch": pl["replay_epoch"],
                                      "watermarks": {live: 3}})
    check(hr["per_session_replay"] and hr["per_session_replay"][0]["events"][0]["seq"] == 4,
          "client.hello replays from a watermark", str(hr)[:200])
    hello2.close()

    # reads
    hist = ws.call("session.history", {"session_id": live})
    check(hist["count"] == len(hist["messages"]) >= 10 and hist["messages"][0]["role"] == "user", "session.history")
    tr = ws.call("session.transcript", {"session_id": stored_id, "limit": 2, "order": "latest"})
    check(len(tr["rows"]) == 2 and tr["next_cursor"], "session.transcript page", str(tr)[:200])
    check(ws.call("session.stats", {"session_id": live})["api_calls"] >= 6, "session.stats")
    check(ws.call("session.context_breakdown", {"session_id": live})["categories"], "session.context_breakdown")
    check(ws.call("session.active_list", {})["sessions"], "session.active_list")
    check(ws.call("session.info", {"session_id": live})["profile_name"] == "default", "session.info")

    # mutate
    rev = ws.call("session.resume", {"session_id": stored_id, "omit_messages": True})["revision"]
    rid = str(uuid.uuid4())
    m = ws.call("session.mutate", {"session_id": live, "request_id": rid, "expected_revision": rev,
                                   "operation": "rename", "payload": {"title": "Capiz test"}})
    check(m["revision"] == rev + 1 and m["operation"] == "rename", "session.mutate rename", str(m))
    m2 = ws.call("session.mutate", {"session_id": live, "request_id": rid, "expected_revision": rev,
                                    "operation": "rename", "payload": {"title": "Capiz test"}})
    check(m2 == m, "session.mutate retry is idempotent")
    err = ws.request("session.mutate", {"session_id": live, "request_id": str(uuid.uuid4()), "expected_revision": rev,
                                        "operation": "archive", "payload": {"archived": True}})
    check(err.get("error", {}).get("message") == "revision_conflict", "stale expected_revision -> revision_conflict", str(err))
    snap = ws.call("session.resume", {"session_id": stored_id, "omit_messages": True})
    m = ws.call("session.mutate", {"session_id": live, "request_id": str(uuid.uuid4()), "expected_revision": snap["revision"],
                                   "expected_generation": snap["execution_generation"], "operation": "compress", "payload": {}})
    check(m["status"] == "compressed", "session.mutate compress", str(m))
    snap = ws.call("session.resume", {"session_id": stored_id})
    check(snap["messages"][0].get("display_kind") == "compaction", "compaction row first after compress")
    m = ws.call("session.mutate", {"session_id": live, "request_id": str(uuid.uuid4()), "expected_revision": snap["revision"],
                                   "expected_generation": snap["execution_generation"], "operation": "delete", "payload": {}})
    check(m.get("deleted") is True, "session.mutate delete", str(m))
    check(stored_id not in [r["id"] for r in ws.call("session.list", {"scope": "stored"})["sessions"]], "deleted chat gone")

    # resume an existing seeded chat
    snap = ws.call("session.resume", {"session_id": trip_id})
    check(snap["message_count"] == 4 and len(snap["messages"]) == 4 and snap["info"]["title"] == "Trip planning",
          "resume seeded chat with messages", str(snap)[:200])
    err = ws.request("session.resume", {"session_id": "does-not-exist"})
    check(err.get("error", {}).get("message") == "not_found", "resume unknown -> not_found", str(err))

    # a message typed into a scheduled job's session (HA/gateway/session_cron.py 153-156, 331-345)
    st, side = rest("GET", "/api/profiles/sessions/sidebar?recents_profile=default", tkt=ticket())
    cron_id = next((r["id"] for r in side.get("cron", {}).get("sessions", []) if r.get("title") == "Daily digest"), "")
    snap = ws.call("session.resume", {"session_id": cron_id})
    live_c, count0 = snap["session_id"], snap["message_count"]
    rec, events = collect_turn(ws, live_c, "Can you also add the weather?")
    done = events[-1]["payload"] if events else {}
    after = ws.call("session.resume", {"session_id": cron_id, "omit_messages": True})
    check(rec.get("status") == "started" and done.get("status") == "error" and done.get("outcome") == "failed"
          and done.get("error_surface") == {"layer": "gateway", "code": "cron_session_read_only", "retryable": False}
          and "scheduled job" in done.get("text", "") and after["message_count"] == count0,
          "prompt into a cron session: admitted, settles failed with error_surface cron_session_read_only, "
          "nothing stored", f"{rec.get('status')} {done} {after.get('message_count')}/{count0}")
    r = ws.call("prompt.receipt", {"session_id": live_c, "admission_id": rec["admission_id"]})
    check(r.get("status") == "terminal" and r.get("outcome") == "failed", "its receipt is terminal/failed", str(r))
    ws.close()


# ─────────────────────────────────────────────────────────────────────────────
# Steer cases (Hermes 1.0.7 session-authority path; README "Steer")
# ─────────────────────────────────────────────────────────────────────────────

def _new_chat(ws: Ws) -> tuple[str, str]:
    snap = ws.call("session.create", {"request_id": str(uuid.uuid4()), "source": "gui"})
    return snap["session_id"], snap["stored_session_id"]


def _submit(ws: Ws, live: str, text: str) -> tuple[dict, str]:
    sub = str(uuid.uuid4())
    return ws.call("prompt.submit", {"session_id": live, "text": text, "submission_id": sub}), sub


def _steer(ws: Ws, live: str, gen: int, text: str) -> dict:
    return ws.call("session.steer", {"session_id": live, "execution_generation": gen, "text": text})


def _rows(ws: Ws, live: str) -> list[dict]:
    """Raw stored rows (session.resume ``messages``)."""
    return ws.call("session.resume", {"session_id": live})["messages"]


def _rows_after_prompt(rows: list[dict], sub: str) -> list[dict]:
    for i, m in enumerate(rows):
        if m.get("role") == "user" and (m.get("display_metadata") or {}).get("submission_id") == sub:
            return rows[i:]
    return []


def _until_quiet(ws: Ws, live: str, quiet: float = 0.45, limit: float = 30.0) -> list[dict]:
    """Collect this session's events until none arrives for ``quiet`` seconds."""
    got = [f["params"] for f in ws.inbox if f.get("method") == "event" and f["params"].get("session_id") == live]
    ws.inbox = [f for f in ws.inbox if not (f.get("method") == "event" and f["params"].get("session_id") == live)]
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        try:
            frame = ws.recv_json(quiet)
        except TimeoutError:
            return got
        if frame.get("method") == "event" and frame["params"].get("session_id") == live:
            got.append(frame["params"])
        else:
            ws.inbox.append(frame)
    return got


def _no_steer_event(events: list[dict], text: str) -> bool:
    return not any((e["type"] == "status.update" and e["payload"].get("kind") == "steer")
                   or e["type"] == "steer.queued" or text in json.dumps(e["payload"]) and e["type"] != "message.delta"
                   for e in events)


def _seal(e: dict) -> bool:
    return e["type"] == "message.interim" and e["payload"].get("text") == "" and e["payload"].get("already_streamed") is True


def test_steer() -> None:
    print("steer cases (a-f, race, reject, receipt)")
    ws = open_ws()
    with _quiet():
        ws.recv_json(3)

    # session.steer validation
    live, _ = _new_chat(ws)
    rec, _ = _submit(ws, live, "tell a short story")
    gen = rec["execution_generation"]
    err = ws.request("session.steer", {"session_id": live, "execution_generation": gen, "text": "   "})
    check(err.get("error", {}).get("message") == "invalid_params", "steer: blank text -> invalid_params", str(err))
    ws.events_until(live, timeout=30)

    # a) steer read at a tool boundary
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "use a long tool please")
    gen, aid = rec["execution_generation"], rec["admission_id"]
    ws.wait(is_event("tool.start", live), 10)
    ack = _steer(ws, live, gen, "focus on result two")
    check(ack == {"status": "queued", "text": "focus on result two", "execution_generation": gen,
                  "authority_epoch": ack.get("authority_epoch")}, "a: steer ack {status:queued,...}", str(ack))
    events = ws.events_until(live, timeout=30)
    done = events[-1]["payload"]
    rows = _rows_after_prompt(_rows(ws, live), sub)
    shape = [(m["role"], m.get("display_kind"), m.get("finish_reason")) for m in rows]
    check(shape == [("user", None, None), ("assistant", None, "tool_calls"), ("tool", None, None),
                    ("user", "steer", None), ("assistant", None, "stop")],
          "a: rows [prompt, assistant tool_calls, tool, user steer, assistant]", str(shape))
    steer_row = rows[3] if len(rows) > 3 else {}
    check(str(steer_row.get("content")).startswith("[OUT-OF-BAND USER MESSAGE")
          and "\nfocus on result two\n" in str(steer_row.get("content"))
          and str(steer_row.get("content")).endswith("[/OUT-OF-BAND USER MESSAGE]")
          and "display_metadata" not in steer_row, "a: steer row stored inside the out-of-band marker",
          str(steer_row)[:240])
    hist = ws.call("session.history", {"session_id": live})["messages"]
    hrow = [m for m in hist if m.get("display_kind") == "steer"]
    check(len(hrow) == 1 and hrow[0]["text"] == "focus on result two" and hrow[0]["content"] == "focus on result two",
          "a: session.history unwraps the steer row", str(hrow)[:200])
    tr = ws.call("session.transcript", {"session_id": live, "limit": 50})
    check(any(str(r.get("content", "")).startswith("[OUT-OF-BAND") for r in tr["rows"]),
          "a: session.transcript keeps the marker content")
    pt = done.get("persisted_turn") or {}
    check(done["status"] == "complete" and done.get("outcome") == "completed" and done.get("admission_id") == aid
          and pt.get("user_row_ids") == [rows[0]["row_id"], steer_row.get("row_id")]
          and pt.get("submission_id") == sub and pt.get("complete") is True
          and pt.get("final_assistant_row_id") == rows[-1]["row_id"],
          "a: message.complete persisted_turn.user_row_ids = [prompt, steer]", str(done)[:300])
    check(_no_steer_event(events, "focus on result two") and sum(e["type"] == "message.complete" for e in events) == 1,
          "a: no steer event; one message.complete")
    check((rows[0].get("display_metadata") or {}).get("gateway_input_owner")
          and rows[0]["display_metadata"].get("submission_id") == sub, "prompt row carries display_metadata")

    # b) steer unread when the turn finishes normally -> follow-up in the same admission and generation
    for label, prompt in (("story", "tell a short story"), ("slow", "slow answer please")):
        live, _ = _new_chat(ws)
        rec, sub = _submit(ws, live, prompt)
        gen, aid = rec["execution_generation"], rec["admission_id"]
        ws.wait(is_event("message.delta", live), 10)
        _steer(ws, live, gen, "add a cat")
        events = ws.events_until(live, timeout=40)
        types = [e["type"] for e in events]
        seals = [i for i, e in enumerate(events) if _seal(e)]
        done = events[-1]["payload"]
        after = [e for e in events[seals[0]:] if e["type"] == "message.delta"] if seals else []
        check(types.count("message.start") == 1 and types.count("message.complete") == 1 and len(seals) == 1,
              f"b/{label}: one message.start, one seal, one message.complete", str(types[-12:]))
        check(after and all(e["payload"]["segment"] == 1 for e in after) and after[0]["payload"]["offset"] == 0
              and done["text"] == "".join(e["payload"]["text"] for e in after)
              and done["text"].startswith("About your follow-up"),
              f"b/{label}: follow-up deltas are a new segment; complete.text is the follow-up only", done["text"][:120])
        check(all(e.get("execution_generation") == gen and e.get("admission_id") == aid for e in events)
              and done.get("admission_id") == aid and done["status"] == "complete",
              f"b/{label}: same admission and generation throughout")
        rows = _rows_after_prompt(_rows(ws, live), sub)
        shape = [(m["role"], m.get("display_kind"), m.get("finish_reason")) for m in rows]
        plain = rows[2] if len(rows) > 2 else {}
        check(shape == [("user", None, None), ("assistant", None, "stop"), ("user", None, None),
                        ("assistant", None, "stop")] and plain.get("content") == "add a cat"
              and "display_metadata" not in plain,
              f"b/{label}: rows [prompt, reply, plain user steer, follow-up reply]", str(shape))
        pt = done.get("persisted_turn") or {}
        check(pt.get("user_row_id") == plain.get("row_id") and pt.get("user_row_ids") == [plain.get("row_id")]
              and pt.get("submission_id") == sub, f"b/{label}: persisted_turn describes the follow-up turn", str(pt))
        snap = ws.call("session.resume", {"session_id": live, "omit_messages": True})
        check(snap["execution_generation"] == gen and not snap["running"]
              and ws.call("prompt.receipt", {"session_id": live, "admission_id": aid})["outcome"] == "completed",
              f"b/{label}: no new generation or admission", str(snap["execution_generation"]))

    # c) steer unread when the user Stops mid-stream -> dropped, no row, no event
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "mention tea")
    time.sleep(0.3)
    ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = ws.events_until(live)
    done = events[-1]["payload"]
    check(done["status"] == "interrupted" and done.get("outcome") == "cancelled" and done.get("partial") is True
          and not any(_seal(e) for e in events) and _no_steer_event(events, "mention tea"),
          "c: Stop -> interrupted/cancelled, no seal, no steer event", str(done)[:200])
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(not any("mention tea" in str(m.get("content")) for m in rows)
          and [m["role"] for m in rows] == ["user", "assistant"]
          and rows[-1].get("finish_reason") == "interrupted", "c: no steer row; partial reply stored interrupted",
          str([(m["role"], m.get("finish_reason")) for m in rows]))

    # d1) Stop in the finalizer window ("race"): steer dropped, the turn still settles complete
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "tell a story race")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "end with a storm")
    before = _until_quiet(ws, live)  # the reply has finished streaming; the finalizer window is open
    handle = ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = before + ws.events_until(live, timeout=15)
    done = events[-1]["payload"]
    check(handle["execution_state"] == "running", "d1: Stop in the finalizer window answers the handle (running)",
          str(handle))
    check(done["status"] == "complete" and done.get("outcome") == "completed" and not any(_seal(e) for e in events),
          "d1: message.complete status complete, no follow-up", str(done)[:200])
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check([(m["role"], m.get("finish_reason")) for m in rows] == [("user", None), ("assistant", "stop")]
          and "display_metadata" not in rows[-1] and not any("storm" in str(m.get("content")) for m in rows),
          "d1: reply stored finish_reason stop (not interrupted), no steer row", str(rows)[-240:])

    # d1 via mock-admin "stop-race finish" (deterministic, any time during the reply)
    r = ctl("mock-admin", {"action": "stop-race finish"})
    check(r.get("ok") and r["result"]["stop_race"] == "finish", "mock-admin stop-race finish", str(r))
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "end with a storm")
    handle = ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = ws.events_until(live, timeout=15)
    done = events[-1]["payload"]
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(handle["execution_state"] == "running" and done["status"] == "complete" and len(done["text"]) > 1000
          and [m["role"] for m in rows] == ["user", "assistant"] and rows[-1].get("finish_reason") == "stop",
          "d1 (admin): turn finishes normally first, steer dropped", str(done)[:160])
    check(ctl("mock-admin", {"action": "stats"})["result"]["stop_race"] is None, "stop-race is one-shot")

    # d2) Stop in the follow-up-start window ("race"): steer stored as a plain row, unanswered
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "tell a story race")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "end with a storm")
    first = ws.events_until(live, end_types=("message.interim",), timeout=15)
    ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = first + ws.events_until(live, timeout=15)
    done = events[-1]["payload"]
    check(_seal(first[-1]) and done["status"] == "interrupted" and done.get("outcome") == "cancelled"
          and done.get("partial") is True and done["text"] == "",
          "d2: seal, then message.complete interrupted with empty text", str(done)[:200])
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check([(m["role"], m.get("display_kind")) for m in rows] == [("user", None), ("assistant", None), ("user", None)]
          and rows[-1].get("content") == "end with a storm",
          "d2: plain steer row stored, no assistant row after it", str([(m["role"], m.get("content", "")[:20]) for m in rows]))
    pt = done.get("persisted_turn") or {}
    check(pt.get("user_row_id") == rows[-1]["row_id"] and pt.get("complete") is False
          and pt.get("final_assistant_row_id") is None, "d2: persisted_turn names the unanswered follow-up row", str(pt))

    # d2 via mock-admin "stop-race followup"
    ctl("mock-admin", {"action": "stop-race followup"})
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "end with a storm")
    ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = ws.events_until(live, timeout=15)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(any(_seal(e) for e in events) and events[-1]["payload"]["status"] == "interrupted"
          and [m["role"] for m in rows] == ["user", "assistant", "user"] and rows[-1]["content"] == "end with a storm",
          "d2 (admin): steer stored as the follow-up row, then stopped", str([m["role"] for m in rows]))

    # d3 via mock-admin "stop-race late": the chain settles first, the Stop gets stale_generation
    ctl("mock-admin", {"action": "stop-race late"})
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "end with a storm")
    err = ws.request("session.interrupt", {"session_id": live, "execution_generation": gen}, timeout=20)
    events = ws.events_until(live, timeout=15)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(err.get("error", {}).get("message") == "stale_generation" and events[-1]["payload"]["status"] == "complete"
          and [m["role"] for m in rows] == ["user", "assistant", "user", "assistant"],
          "d3 (admin): Stop after settlement -> stale_generation; steer ran as a follow-up", str(err)[:160])

    # mock-admin finalize-window: the window for every turn (no "race" in the prompt)
    r = ctl("mock-admin", {"action": "finalize-window 1.2"})
    check(r.get("ok") and r["result"]["finalize_window"] == 1.2, "mock-admin finalize-window", str(r))
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "lines please")
    gen = rec["execution_generation"]
    before = _until_quiet(ws, live)
    handle = ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = before + ws.events_until(live, timeout=15)
    check(handle["execution_state"] == "running" and events[-1]["payload"]["status"] == "complete",
          "finalize-window: a Stop after the last delta still settles complete", str(events[-1])[:160])
    ctl("mock-admin", {"action": "finalize-window 0"})

    # e) steer, then Stop, then the client's queued prompt (a new admission, generation N+1)
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "mention tea")
    ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    ws.events_until(live)
    rec2, sub2 = _submit(ws, live, "lines please")
    events = ws.events_until(live)
    rows = _rows(ws, live)
    events = [e for e in events if e["type"] != "session.title"]  # the first turn's title arrives late
    check(rec2["execution_generation"] == gen + 1 and events[0]["type"] == "message.start"
          and all(e.get("execution_generation") == gen + 1 for e in events)
          and not any("mention tea" in str(m.get("content")) for m in rows)
          and _rows_after_prompt(rows, sub2)[0]["content"] == "lines please",
          "e: queued prompt runs as generation N+1; the stopped steer is nowhere", str(rec2)[:160])
    # e') gateway-side queue: steer is never merged into a queued admission
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    q, qsub = _submit(ws, live, "lines please")
    _steer(ws, live, gen, "mention coffee")
    ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    ws.events_until(live)
    events = ws.events_until(live)
    rows = _rows(ws, live)
    check(q["status"] == "queued" and events[-1].get("execution_generation") == gen + 1
          and not any("mention coffee" in str(m.get("content")) for m in rows)
          and [m["role"] for m in _rows_after_prompt(rows, qsub)] == ["user", "assistant"],
          "e: gateway-queued prompt runs after the Stop; steer dropped, not merged", str(events[-1])[:160])

    # f) a second socket that only follows the run (session.resume) steers and stops
    live, stored = _new_chat(ws)
    rec, sub = _submit(ws, live, "write a story please")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    att = open_ws()
    with _quiet():
        att.recv_json(3)
    asnap = att.call("session.resume", {"session_id": stored, "omit_messages": True})
    check(asnap["running"] and asnap["execution_generation"] == gen, "f: attach sees the running generation")
    _steer(att, live, gen, "mention tea")
    att.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    aev = att.events_until(live)
    oev = ws.events_until(live)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(aev[-1]["payload"]["status"] == "interrupted" and oev[-1]["payload"]["status"] == "interrupted"
          and not any("mention tea" in str(m.get("content")) for m in rows),
          "f: steer + Stop from the attach socket -> dropped; both sockets see the terminal")
    rec, sub = _submit(ws, live, "tell a short story")
    gen = rec["execution_generation"]
    att.wait(is_event("message.delta", live), 10)
    _steer(att, live, gen, "add a cat")
    aev = att.events_until(live, timeout=30)
    oev = ws.events_until(live, timeout=30)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(sum(_seal(e) for e in aev) == 1 and sum(e["type"] == "message.complete" for e in aev) == 1
          and sum(_seal(e) for e in oev) == 1 and aev[-1]["payload"]["text"].startswith("About your follow-up")
          and [m.get("content") for m in rows][2:3] == ["add a cat"],
          "f: attach steer on a normal finish -> follow-up; both sockets get the seal and one complete")
    att.close()

    # steer-reject: Hermes had no live agent to take it
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "tell a short story steer-reject")
    gen = rec["execution_generation"]
    ws.wait(is_event("message.delta", live), 10)
    ack = _steer(ws, live, gen, "add a cat")
    events = ws.events_until(live, timeout=30)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(ack.get("status") == "rejected" and ack.get("delivered") is False and ack.get("text") == "add a cat"
          and not any(_seal(e) for e in events) and [m["role"] for m in rows] == ["user", "assistant"],
          "steer-reject: {status:rejected, delivered:false}; nothing buffered", str(ack))

    # steer-receipt: the leftover is handed back on the admission's receipt
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "tell a short story steer-receipt")
    gen, aid = rec["execution_generation"], rec["admission_id"]
    ws.wait(is_event("message.delta", live), 10)
    _steer(ws, live, gen, "add a cat")
    events = ws.events_until(live, timeout=30)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    full = ws.call("prompt.receipt", {"session_id": live, "admission_id": aid, "include_result": True})
    bare = ws.call("prompt.receipt", {"session_id": live, "admission_id": aid})
    check(events[-1]["payload"]["status"] == "complete" and not any(_seal(e) for e in events)
          and [m["role"] for m in rows] == ["user", "assistant"]
          and (full.get("result") or {}).get("pending_steer") == "add a cat" and full.get("usage")
          and "result" not in bare, "steer-receipt: receipt.result.pending_steer, no follow-up", str(full)[:240])

    # late steer: after the turn-end settle, before the admission settles (mock-admin post-settle-window).
    # session.steer still answers queued; nothing runs in this turn (no seal, no row), and a Stop then does
    # not drop it. The chat's NEXT turn reads it (here at its tool step, as a display_kind "steer" row).
    r = ctl("mock-admin", {"action": "post-settle-window 1.5"})
    check(r.get("ok") and r["result"]["post_settle_window"] == 1.5, "mock-admin post-settle-window", str(r))
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "hello there")
    gen = rec["execution_generation"]
    before = _until_quiet(ws, live)
    ack = _steer(ws, live, gen, "mention a lighthouse")
    handle = ws.call("session.interrupt", {"session_id": live, "execution_generation": gen})
    events = before + ws.events_until(live, timeout=15)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    check(ack.get("status") == "queued" and handle["execution_state"] == "running"
          and events[-1]["payload"]["status"] == "complete" and not any(_seal(e) for e in events)
          and [m["role"] for m in rows] == ["user", "assistant"],
          "post-settle: steer queued after the settle, Stop keeps it; no follow-up, no row", str([m["role"] for m in rows]))
    ctl("mock-admin", {"action": "post-settle-window 0"})
    rec2, sub2 = _submit(ws, live, "use the search tool")
    events = ws.events_until(live, timeout=20)
    rows = _rows_after_prompt(_rows(ws, live), sub2)
    steer_rows = [m for m in rows if m.get("display_kind") == "steer"]
    check(rec2["execution_generation"] == gen + 1 and len(steer_rows) == 1 and "mention a lighthouse" in steer_rows[0]["content"]
          and events[-1]["payload"]["status"] == "complete",
          "post-settle: the next turn reads the carried steer at its tool step", str([(m["role"], m.get("display_kind")) for m in rows]))

    # follow-up cap: the 4th leftover is requeued as a carry-over turn (plain row, no submission id), not dropped
    ctl("mock-admin", {"action": "finalize-window 0.5"})
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "lines please")
    gen = rec["execution_generation"]
    sent = []
    for i in range(30):
        frame = ws.request("session.steer", {"session_id": live, "execution_generation": gen, "text": f"note {i}"})
        if "error" in frame:
            break
        sent.append(f"note {i}")
        time.sleep(0.3)
    ctl("mock-admin", {"action": "finalize-window 0"})
    chain = ws.events_until(live, timeout=30)           # the chain's one message.complete
    later = ws.events_until(live, timeout=30)           # the carry-over turn's
    rows = _rows(ws, live)
    carry = [m for m in rows if m.get("role") == "user" and not m.get("display_metadata") and m.get("display_kind") is None]
    starts = [len([e for e in part if e["type"] == "message.start"]) for part in (chain, later)]
    check(len(sent) >= 4 and len(carry) == 4 and starts == [1, 1] and sum(_seal(e) for e in chain) == 3
          and later[-1]["payload"]["status"] == "complete"
          and all(any(t in m["content"] for m in carry) for t in sent),
          "follow-up cap: 3 follow-ups, then a carry-over turn; every steer stored", f"sent={len(sent)} carry={len(carry)} starts={len(starts)}")

    # clarify is a tool call: a steer sent while the question is open is read when the tool batch ends
    live, _ = _new_chat(ws)
    rec, sub = _submit(ws, live, "clarify the format please")
    gen = rec["execution_generation"]
    req = ws.wait(is_event("clarify.request", live), 10)["params"]["payload"]
    _steer(ws, live, gen, "keep it brief")
    ws.call("clarify.respond", {"session_id": live, "execution_generation": gen, "prompt_id": req["prompt_id"], "answer": "Bullet list"})
    events = ws.events_until(live, timeout=20)
    rows = _rows_after_prompt(_rows(ws, live), sub)
    shape = [(m["role"], m.get("name") or m.get("display_kind")) for m in rows]
    check(shape[:4] == [("user", None), ("assistant", None), ("tool", "clarify"), ("user", "steer")]
          and "tool.complete" in [e["type"] for e in events] and not any(_seal(e) for e in events),
          "clarify: tool row, then the steer row (no follow-up)", str(shape))
    ws.close()


def err_of(frame: dict) -> dict:
    return frame.get("error") or {}


def is_not_found(frame: dict) -> bool:
    e = err_of(frame)
    return e.get("code") == 4001 and e.get("message") == "not_found" and e.get("data") == {"reason": "not_found"}


def test_profiles() -> None:
    """Host-scoped socket routing like gateway/session_controls.py: the host (default) authority
    answers without params.profile; a sibling (bumble) only with it; profile stripped for the
    _PROFILE_IMPLICIT verbs before the closed key-set check; active_profile; new routes; the
    scripted refusal; interrupted history rows."""
    print("profiles / routing / new routes")
    active = (HOME / "active_profile").read_text().strip() if (HOME / "active_profile").exists() else ""
    check(active == "bumble", "new home gets active_profile = bumble", repr(active))
    st, body = rest("GET", "/api/profiles/active", tkt=ticket())
    check(st == 200 and body == {"active": "bumble", "current": "default"}, "GET /api/profiles/active", f"{st} {body}")

    # new REST routes
    st, body = rest("GET", "/api/audio/voice-config", tkt=ticket())
    check(st == 200 and body.get("ok") is True and body["stt"]["mode"] == "relay" and body["tts"]["mode"] == "relay"
          and body["stt"]["streaming"] is False and body["tts"]["available"] is False,
          "GET /api/audio/voice-config (relay, off)", f"{st} {str(body)[:200]}")
    st, body = rest("GET", "/api/audio/voice-live/status", tkt=ticket())
    check(st == 200 and body.get("ok") is True and body["selected"] == "auto" and body["mode"] == "chained"
          and body["available"] is False and not any(e["available"] for e in body["engines"].values()),
          "GET /api/audio/voice-live/status (nothing live)", f"{st} {str(body)[:200]}")
    st, body = rest("GET", "/api/audio/voice-live/status?profile=bumble", tkt=ticket(profile="bumble"))
    check(st == 200 and body.get("mode") == "chained", "voice-live/status with a bumble ticket", f"{st} {str(body)[:120]}")
    st, _ = rest("GET", "/api/audio/voice-config")
    check(st == 401, "voice-config without ticket -> 401", str(st))

    ws = open_ws()
    with _quiet():
        ws.recv_json(3)
    ws.call("client.hello", {"capabilities": {"server_requests": True}})
    B = {"profile": "bumble"}
    rows = ws.call("session.list", {"scope": "stored", "profile": "bumble"})["sessions"]
    budget = next((r["id"] for r in rows if r["title"] == "Household budget"), "")
    check(bool(budget), "bumble chat listed via profile", str(rows)[:200])
    default_ids = [r["id"] for r in ws.call("session.list", {"scope": "stored"})["sessions"]]
    check(budget not in default_ids, "session.list without profile lists only the host (default)")

    # sibling session without / with profile
    check(is_not_found(ws.request("session.resume", {"session_id": budget})),
          "sibling session.resume without profile -> 4001 not_found")
    snap = ws.call("session.resume", {"session_id": budget, **B})
    check(snap["info"]["profile_name"] == "bumble", "sibling session.resume with profile routes to bumble",
          str(snap.get("info"))[:160])
    stopped = [m for m in snap["messages"] if (m.get("display_metadata") or {}).get("interrupted")]
    check(len(stopped) == 1 and stopped[0]["role"] == "assistant" and stopped[0].get("finish_reason") == "interrupted"
          and stopped[0]["text"].endswith("this morning") and "display_messages" not in snap,
          "resume rows are the raw stored rows (stopped reply keeps finish_reason; no display_messages)", str(stopped)[:240])
    proj = ws.call("session.resume", {"session_id": budget, "display_projection": True, **B})
    shown = [m for m in proj.get("display_messages") or [] if (m.get("display_metadata") or {}).get("interrupted")]
    check(len(shown) == 1 and "finish_reason" not in shown[0]
          and not any(m.get("display_kind") == "hidden" for m in proj["display_messages"]),
          "resume display_projection adds display_messages (no hidden rows, no finish_reason)", str(shown)[:240])
    live_b = snap["session_id"]
    for verb in ("session.info", "session.stats", "session.context_breakdown", "session.history", "subagent.list"):
        check(is_not_found(ws.request(verb, {"session_id": live_b})), f"sibling {verb} without profile -> not_found")
    info = ws.call("session.info", {"session_id": live_b, **B})
    check(info["profile_name"] == "bumble", "session.info with profile (implicit verb: profile stripped)", str(info)[:120])
    check(ws.call("session.stats", {"session_id": live_b, **B})["model"], "session.stats with profile (stripped)")
    check(ws.call("session.context_breakdown", {"session_id": live_b, **B})["categories"],
          "session.context_breakdown with profile (kept, contract allows it)")
    hist = ws.call("session.history", {"session_id": budget, **B})
    check(any((m.get("display_metadata") or {}).get("interrupted") for m in hist["messages"])
          and hist["count"] == len(hist["messages"]), "session.history with profile shows the stopped row")
    sub = ws.call("subagent.list", {"session_id": live_b, **B})
    check(sub == {"subagents": [], "delegations": []}, "subagent.list -> empty", str(sub))
    e = err_of(ws.request("subagent.list", {"session_id": live_b, "bogus": 1}))
    check(e.get("message") == "invalid_params" and e["data"].get("fields") == ["bogus"],
          "subagent.list unknown key -> invalid_params", str(e))
    tr = ws.call("session.transcript", {"session_id": budget, "limit": 2, "order": "latest", **B})
    check(tr["rows"][-1].get("finish_reason") == "interrupted", "session.transcript row keeps finish_reason",
          str(tr["rows"][-1])[:200])
    st, body = rest("GET", f"/api/sessions/{budget}/messages?profile=bumble", tkt=ticket(profile="bumble"))
    last = (body.get("messages") or [{}])[-1] if isinstance(body, dict) else {}
    check(st == 200 and last.get("finish_reason") == "interrupted" and last.get("display_metadata") == {"interrupted": True},
          "REST messages row keeps finish_reason + display_metadata", f"{st} {str(last)[:200]}")

    # closed key sets: profile kept on a verb that does not take it; unknown profile; profile-bound ticket
    e = err_of(ws.request("runtime.describe", {"profile": "default"}))
    check(e.get("code") == 4001 and e.get("message") == "invalid_params" and e["data"].get("fields") == ["profile"],
          "runtime.describe with profile -> invalid_params [profile] (not a _PROFILE_IMPLICIT verb)", str(e))
    e = err_of(ws.request("clarify.respond", {"session_id": live_b, "execution_generation": 0, "prompt_id": "x",
                                              "answer": "y", "profile": "bumble", "extra": 1}))
    check(e.get("message") == "invalid_params" and e["data"].get("fields") == ["extra"],
          "clarify.respond: profile stripped, other unknown keys refused", str(e))
    e = err_of(ws.request("session.info", {"session_id": live_b, "profile": "nobody"}))
    check(e.get("code") == 4001 and e.get("message") == "profile_mismatch", "unknown profile -> profile_mismatch", str(e))
    # Legacy verbs too: 1.0.7's session-authority dispatch refuses an unserved profile before any handler
    # (HA/gateway/session_controls.py 244-270, 404-409), so the legacy wrapper's 4064 is never reached on /api/ws.
    e = err_of(ws.request("profiles.describe", {"name": "default", "profile": "nobody"}))
    check(e.get("code") == 4001 and e.get("message") == "profile_mismatch"
          and e.get("data", {}).get("reason") == "profile_mismatch",
          "unknown profile on a legacy verb -> 4001 profile_mismatch (dispatch first)", str(e))
    bound = Ws(["hermes-gateway-v1", "hermes-gateway-ticket." + ticket("interactive", "default")])
    with _quiet():
        bound.recv_json(3)
    e = err_of(bound.request("session.list", {"scope": "stored", "profile": "bumble"}))
    check(e.get("message") == "profile_mismatch", "profile-bound ticket naming a sibling -> profile_mismatch", str(e))
    check(bound.call("session.list", {"scope": "stored", "profile": "default"})["sessions"],
          "profile-bound ticket naming its own profile works (stripped)")
    bound.close()

    # mutate on the sibling (implicit verb)
    m = ws.call("session.mutate", {"session_id": live_b, "request_id": str(uuid.uuid4()), "expected_revision": snap["revision"],
                                   "operation": "rename", "payload": {"title": "Household budget"}, **B})
    check(m["status"] == "committed", "session.mutate with profile (stripped)", str(m))

    # a new bumble chat: create, submit, clarify-refuse, approve-refuse, stop
    snap = ws.call("session.create", {"request_id": str(uuid.uuid4()), "source": "gui", **B})
    nb, nb_stored = snap["session_id"], snap["stored_session_id"]
    check(snap["info"]["profile_name"] == "bumble", "session.create with profile creates in bumble", str(snap["info"])[:120])
    check(is_not_found(ws.request("prompt.submit", {"session_id": nb, "text": "hi", "submission_id": str(uuid.uuid4())})),
          "prompt.submit to a bumble chat without profile -> not_found")
    rec = ws.call("prompt.submit", {"session_id": nb, "text": "clarify-refuse the format",
                                    "submission_id": str(uuid.uuid4()), **B})
    req = ws.wait(is_event("clarify.request", nb), 10)["params"]["payload"]
    answer = {"session_id": nb, "execution_generation": rec["execution_generation"], "prompt_id": req["prompt_id"],
              "answer": "Bullet list"}
    check(is_not_found(ws.request("clarify.respond", answer)), "clarify.respond without profile -> not_found (sibling)")
    check(is_not_found(ws.request("clarify.respond", {**answer, **B})),
          "clarify-refuse: first clarify.respond with profile -> scripted not_found")
    check(ws.call("session.resume", {"session_id": nb, "omit_messages": True, **B})["prompts"],
          "refused clarify prompt stays open")
    check(ws.call("clarify.respond", {**answer, **B})["status"] == "resolved", "clarify retry with profile resolves")
    events = ws.events_until(nb)
    check("Bullet list" in events[-1]["payload"]["text"], "refused-then-answered clarify completes the turn")
    check(nb_stored in [r["id"] for r in ws.call("session.list", {"scope": "stored", **B})["sessions"]]
          and nb_stored not in [r["id"] for r in ws.call("session.list", {"scope": "stored"})["sessions"]],
          "new bumble chat stored in bumble only")
    rec = ws.call("prompt.submit", {"session_id": nb, "text": "approve-refuse this", "submission_id": str(uuid.uuid4()), **B})
    req = ws.wait(is_event("approval.request", nb), 10)["params"]["payload"]
    answer = {"session_id": nb, "execution_generation": rec["execution_generation"], "prompt_id": req["prompt_id"],
              "choice": "deny", **B}
    check(is_not_found(ws.request("approval.respond", answer)), "approve-refuse: first approval.respond -> not_found")
    check(ws.call("approval.respond", answer)["status"] == "resolved", "approval retry resolves")
    ws.events_until(nb)

    rec = ws.call("prompt.submit", {"session_id": nb, "text": "slow story please", "submission_id": str(uuid.uuid4()), **B})
    ws.wait(is_event("message.delta", nb), 10)
    time.sleep(0.3)
    check(is_not_found(ws.request("session.interrupt", {"session_id": nb, "execution_generation": rec["execution_generation"]})),
          "session.interrupt without profile -> not_found")
    ws.call("session.interrupt", {"session_id": nb, "execution_generation": rec["execution_generation"], **B})
    events = ws.events_until(nb)
    check(events[-1]["payload"]["status"] == "interrupted", "bumble turn stopped", str(events[-1])[:160])
    hist = ws.call("session.history", {"session_id": nb, **B})["messages"]
    last = hist[-1] if hist else {}
    check(last.get("role") == "assistant" and last.get("display_metadata") == {"interrupted": True}
          and "finish_reason" not in last and not last.get("reasoning") and last.get("text"),
          "stopped reply stored as an interrupted row (no reasoning)", str(last)[:240])
    st, body = rest("GET", f"/api/sessions/{nb_stored}/messages?profile=bumble", tkt=ticket(profile="bumble"))
    last = (body.get("messages") or [{}])[-1] if isinstance(body, dict) else {}
    check(last.get("finish_reason") == "interrupted", "REST row of the stopped reply: finish_reason=interrupted",
          str(last)[:200])
    ws.close()


# ─────────────────────────────────────────────────────────────────────────────
# Stage 2: module machinery and module tests (mock-architecture §2.5)
# ─────────────────────────────────────────────────────────────────────────────

class AdminError(RuntimeError):
    pass


_MINT = object()


class Harness:
    """What ``stage2/test_<group>.py`` ``run(h)`` gets. Tests talk only over the wire."""

    speed = 0.2

    def __init__(self, group: str):
        self.group = group

    def check(self, cond, name: str, detail: str = "") -> bool:
        return check(cond, f"[{self.group}] {name}", detail)

    # credentials ------------------------------------------------------------------------------
    def ticket(self, purpose: str = "native-http", profile: str = "default", scope: str | None = None) -> str:
        return ticket(purpose, profile, scope)

    def identify(self) -> dict:
        return identify()

    def home_of(self, name: str) -> str:
        identify()
        return home_of(name)

    def ctl(self, verb: str, params: dict | None = None) -> dict:
        return ctl(verb, params)

    def _ticket_header(self, ticket_arg, profile: str):
        if ticket_arg is None:
            return None
        if ticket_arg is _MINT:
            return self.ticket("native-http", profile)
        if ticket_arg == "profile-create":
            return self.ticket("native-profile-create", profile)
        if isinstance(ticket_arg, str) and ticket_arg.startswith("profile-registry:"):
            return self.ticket("native-profile-registry", ticket_arg.split(":", 1)[1])
        return ticket_arg

    # REST -------------------------------------------------------------------------------------
    def request(self, method: str, path: str, *, profile: str = "default", body=None, data: bytes | None = None,
                content_type: str | None = None, origin: str | None = None, ticket=_MINT,
                headers: dict | None = None):
        """(status, headers, raw bytes). ``ticket``: minted ``native-http`` for *profile* by default; None =
        no header; ``"profile-create"`` / ``"profile-registry:<name>"`` mint those purposes; any other string
        is sent as is."""
        identify()
        conn = http.client.HTTPConnection("127.0.0.1", port(), timeout=20)
        h = dict(headers or {})
        tkt = self._ticket_header(ticket, profile)
        if tkt:
            h["X-Hermes-Gateway-Ticket"] = tkt
        if origin:
            h["Origin"] = origin
        payload = None
        if body is not None:
            payload = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        elif data is not None:
            payload = data
            h["Content-Type"] = content_type or "application/octet-stream"
        conn.request(method, path, body=payload, headers=h)
        resp = conn.getresponse()
        raw = resp.read()
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, hdrs, raw

    def rest(self, method: str, path: str, *, profile: str = "default", body=None, origin: str | None = None,
             ticket=_MINT, **kw):
        """(status, parsed JSON) — or raw bytes for a non-JSON answer."""
        st, hdrs, raw = self.request(method, path, profile=profile, body=body, origin=origin, ticket=ticket, **kw)
        if (hdrs.get("content-type") or "").startswith("application/json"):
            try:
                return st, json.loads(raw or b"null")
            except ValueError:
                return st, raw
        return st, raw

    # sockets ----------------------------------------------------------------------------------
    def ws(self, profile: str | None = None) -> "Ws":
        ws = open_ws(profile or "default")
        with _quiet():
            ws.wait(is_event("gateway.ready"), 3)
        return ws

    def plugin_ws(self, path: str, profile: str = "default", origin: str | None = None, ticket=_MINT) -> "Ws":
        """A plugin socket client: header ticket, no subprotocol. ``.status`` is 101 or the refusal (403)."""
        identify()
        tkt = self._ticket_header(ticket, profile)
        return Ws([], origin=origin, path=path, headers={"X-Hermes-Gateway-Ticket": tkt} if tkt else None)

    # admin and helpers ------------------------------------------------------------------------
    def admin_raw(self, action: str) -> dict:
        return ctl("mock-admin", {"action": action})

    def admin(self, action: str) -> dict:
        reply = ctl("mock-admin", {"action": action})
        if not reply.get("ok"):
            raise AdminError(f"mock-admin {action!r}: {reply.get('error')}")
        return reply.get("result")

    @staticmethod
    def is_event(etype: str, session_id: str | None = None):
        return is_event(etype, session_id)

    @staticmethod
    def err(frame: dict) -> dict:
        return frame.get("error") or {}

    def secret(self, value: str) -> str:
        SECRETS.append(value)
        return value

    def poll_action(self, name: str, profile: str = "default", timeout: float = 15.0) -> dict:
        deadline = time.monotonic() + timeout
        body = {}
        while time.monotonic() < deadline:
            st, body = self.rest("GET", f"/api/actions/{name}/status?profile={profile}", profile=profile)
            if st == 200 and not body.get("running"):
                return body
            time.sleep(0.1)
        return body


def stage2_groups(spec: str) -> list[str]:
    """The module groups a --stage2 spec selects (same rule as the loader)."""
    spec = (spec or "all").strip()
    if spec in ("none", "", "-"):
        return []
    if spec == "all":
        return sorted(f.stem for f in STAGE2_DIR.glob("*.py") if not f.stem.startswith(("_", "test_")))
    return [g.strip() for g in spec.split(",") if g.strip() and g.strip() not in ("all", "none")]


def run_module_tests(spec: str) -> None:
    import importlib.util
    sys.dont_write_bytecode = True
    stats = ctl("mock-admin", {"action": "stats"})["result"]["stage2"]
    loaded = set(stats.get("loaded", []))
    for group in stage2_groups(spec):
        h = Harness(group)
        path = STAGE2_DIR / f"test_{group}.py"
        if not h.check(group in loaded, "module loaded", str(stats.get("failed"))):
            continue
        if not h.check(path.is_file(), "has a test file", str(path)):
            continue
        print(f"stage2 module test: {group}")
        try:
            spec_ = importlib.util.spec_from_file_location(f"stage2_test_{group}", path)
            mod = importlib.util.module_from_spec(spec_)
            spec_.loader.exec_module(mod)
            mod.run(h)
        except Exception as exc:
            import traceback
            traceback.print_exc()
            check(False, f"[{group}] test crashed", f"{type(exc).__name__}: {exc}")
        finally:
            with _quiet():
                h.admin("clear")


def _ws_err(ws, method, params, timeout=5.0):
    frame = ws.request(method, params, timeout)
    return frame.get("error") or {}


def test_stage2_core(proc) -> None:
    """The Step 0 machinery on core routes and verbs (works with --stage2 none)."""
    print("stage2 core machinery")
    h = Harness("s2-core")
    stats = ctl("mock-admin", {"action": "stats"})
    s2 = (stats.get("result") or {}).get("stage2") or {}
    h.check("loaded" in s2 and "failed" in s2 and "faults" in s2 and "jobs" in s2, "mock-admin stats lists stage2",
            str(s2)[:200])
    h.check(not s2.get("failed"), "no module failed to load", str(s2.get("failed")))
    bad = h.admin_raw("frobnicate everything")
    h.check(not bad.get("ok") and "unknown admin action" in bad.get("error", ""), "unknown admin verb refused", str(bad))

    # REST faults on a core route
    h.admin("fail rest GET /api/skills 503 times=1 detail=hub_down")
    st, body = h.rest("GET", "/api/skills")
    h.check(st == 503 and body == {"detail": "hub_down"}, "fail rest reaches a core route", f"{st} {body}")
    st, _ = h.rest("GET", "/api/skills")
    h.check(st == 200, "fault used up after times=1", str(st))
    h.admin("fail rest * /api/model/* 500 times=*")
    st1, _ = h.rest("GET", "/api/model/info")
    st2, _ = h.rest("GET", "/api/model/options")
    h.check(st1 == 500 and st2 == 500, "prefix fault with times=* and any method", f"{st1} {st2}")
    h.admin("clear rest")
    st, _ = h.rest("GET", "/api/model/info")
    h.check(st == 200, "clear rest drops REST faults", str(st))
    h.admin("fail rest GET /api/cron/jobs 500 profile=bumble")
    st_d, _ = h.rest("GET", "/api/cron/jobs?profile=default")
    st_b, _ = h.rest("GET", "/api/cron/jobs?profile=bumble", profile="bumble")
    h.check(st_d == 200 and st_b == 500, "profile= limits a fault to one profile", f"{st_d} {st_b}")
    st, _ = h.rest("GET", "/api/cron/jobs?profile=bumble", profile="default")
    h.check(st == 403, "auth guards run before faults (wrong ticket home -> 403)", str(st))
    h.admin("clear")
    h.admin("delay rest GET /api/health 0.4")
    t0 = time.monotonic()
    st, _ = h.rest("GET", "/api/health", ticket=None)
    h.check(st == 200 and time.monotonic() - t0 >= 0.35, "delay rest waits real seconds",
            f"{st} {time.monotonic() - t0:.2f}s")

    # RPC faults on a core verb
    ws = h.ws()
    h.admin("fail rpc runtime.describe 4090 reason=busy")
    e = _ws_err(ws, "runtime.describe", {})
    h.check(e.get("code") == 4090 and e.get("data", {}).get("reason") == "busy", "fail rpc with reason= (canonical style)",
            str(e))
    h.admin("fail rpc runtime.describe 5026 message=boom")
    e = _ws_err(ws, "runtime.describe", {})
    h.check(e.get("code") == 5026 and e.get("message") == "boom" and "data" not in e,
            "fail rpc without reason= (legacy style, no data)", str(e))
    h.check("instance_id" in ws.call("runtime.describe", {}), "verb answers again after the faults")
    h.admin("delay rpc runtime.describe 0.4")
    t0 = time.monotonic()
    ws.call("runtime.describe", {})
    h.check(time.monotonic() - t0 >= 0.35, "delay rpc", f"{time.monotonic() - t0:.2f}s")
    h.admin("hang rpc runtime.describe")
    try:
        ws.request("runtime.describe", {}, timeout=0.8)
        h.check(False, "hang rpc never answers", "answered")
    except TimeoutError:
        h.check(True, "hang rpc never answers")
    faults = ctl("mock-admin", {"action": "stats"})["result"]["stage2"]["faults"]
    h.check(any(f.get("kind") == "hung-now" for f in faults), "stats show the hung call", str(faults))
    h.admin("clear")
    h.check("instance_id" in ws.call("runtime.describe", {}), "after clear the verb answers")

    # global events carry session_id ""
    h.admin('emit cron.changed {}')
    ev = ws.wait(is_event("cron.changed"), 5)["params"]
    h.check(ev == {"type": "cron.changed", "session_id": "", "payload": {}}, "emit sends a global event (session_id '')",
            str(ev))
    h.admin('emit platforms.changed {"n": 2}')
    ev = ws.wait(is_event("platforms.changed"), 5)["params"]
    h.check(ev.get("payload") == {"n": 2}, "emit passes the JSON payload", str(ev))
    st, snap = h.rest("GET", "/api/sessions/search?q=grocery")
    sid = (snap.get("results") or [{}])[0].get("id", "") if isinstance(snap, dict) else ""
    st, ms = h.rest("GET", f"/api/sessions/{sid}/mutation-snapshot")
    h.rest("PATCH", f"/api/sessions/{sid}", body={"title": "Grocery list", "request_id": "s2-core-rn",
                                                  "expected_revision": ms.get("runtime_revision", 0)})
    ev = ws.wait(is_event("sessions.changed"), 5)["params"]
    h.check(ev.get("session_id") == "" and ev.get("payload", {}).get("profiles") == ["default"],
            "core broadcast (sessions.changed) carries session_id ''", str(ev))
    pl = ev.get("payload", {})
    ch = (pl.get("changes") or [{}])[0]
    h.check(set(pl) == {"profiles", "changes", "broadcast_id"} and len(pl.get("changes") or []) == 1
            and ch.get("profile") == "default" and isinstance(ch.get("seq"), int) and ch["seq"] >= 1
            and ch.get("session_ids") == [sid] and ch.get("full_refresh") is False and "deleted_ids" not in ch
            and str(pl.get("broadcast_id", "")).count(":") == 1,
            "sessions.changed carries 1.0.7's changes[{profile, seq, session_ids, full_refresh, tree_changed}]",
            str(pl))
    h.rest("PATCH", f"/api/sessions/{sid}", body={"title": "Grocery list", "request_id": "s2-core-rn2",
                                                  "expected_revision": ms.get("runtime_revision", 0) + 1})
    ev2 = ((ws.wait(is_event("sessions.changed"), 5) or {}).get("params") or {}).get("payload", {})
    h.check((ev2.get("changes") or [{}])[0].get("seq") == ch.get("seq", 0) + 1
            and ev2.get("broadcast_id") != pl.get("broadcast_id"),
            "seq is monotonic per profile; every broadcast has its own broadcast_id", f"{ch.get('seq')} {ev2}")
    h.admin("event-latency real")
    ws.inbox.clear()
    with _quiet():
        while True:
            ws.recv_json(0.2)
    t0 = time.monotonic()
    h.admin("emit cron.changed {}")
    ws.wait(is_event("cron.changed"), 5)
    h.check(time.monotonic() - t0 >= 0.9, "event-latency real delays cron.changed (~1 s watcher)",
            f"{time.monotonic() - t0:.2f}s")
    h.admin("event-latency instant")
    ws.close()

    # actions
    st, body = h.rest("GET", "/api/actions/doctor/status?lines=5")
    h.check(st == 200 and body == {"name": "doctor", "running": False, "exit_code": None, "pid": None, "lines": []},
            "known action never run", f"{st} {body}")
    st, body = h.rest("GET", "/api/actions/no-such-action/status")
    h.check(st == 404 and body == {"detail": "Unknown action: no-such-action"}, "unknown action -> 404", f"{st} {body}")
    st, body = h.rest("GET", "/api/actions/doctor/status?lines=abc")
    h.check(st == 422 and body["detail"][0]["loc"] == ["query", "lines"], "bad lines= -> 422", f"{st} {body}")
    h.check(isinstance(h.admin("jobs list").get("jobs"), list), "jobs list answers")

    # plugin gate
    h.admin("plugin demo disable")
    st, body = h.rest("GET", "/api/plugins/demo/board")
    h.check(st == 404 and body == {"detail": "Plugin not found"}, "disabled plugin REST -> 404 Plugin not found",
            f"{st} {body}")
    h.admin("plugin demo enable")
    st, body = h.rest("GET", "/api/plugins/demo/board")
    h.check(st == 404 and body.get("mock") == "route not implemented", "enabled plugin: route not implemented",
            f"{st} {body}")

    # launch-home guard (native_http.py 143-162)
    st, body = h.rest("DELETE", "/api/profiles/default", ticket="profile-registry:default")
    h.check(st == 403 and body == {"detail": "profile_scope_mismatch"}, "DELETE of the launch home -> 403", f"{st} {body}")
    st, _ = h.rest("PATCH", "/api/profiles/default", ticket="profile-registry:default", body={"display_name": "Main"})
    h.check(st != 403, "PATCH (rename) of the launch home passes the guard", str(st))

    # runtime profiles (H7)
    res = h.admin("profile add s2tmp model=claude-haiku-4-5")
    homes = [e["home"] for e in identify()["served_profiles"]]
    h.check(res.get("serving") and str(HOME / "profiles" / "s2tmp") in homes, "profile add serves the new home",
            str(homes))
    h.check(oct(os.stat(HOME / "profiles" / "s2tmp").st_mode & 0o777) == "0o700", "new profile home is 0700")
    st, body = h.rest("GET", "/api/profiles", profile="s2tmp")
    h.check(st == 200 and "s2tmp" in [p_["name"] for p_ in body.get("profiles", [])], "new profile mints tickets",
            f"{st} {str(body)[:120]}")
    st, _ = h.rest("DELETE", "/api/profiles/s2tmp?profile=default", ticket="profile-registry:s2tmp")
    h.check(st == 403, "registry ticket: every ?profile= is checked", str(st))
    # fix2 (recheck-1): a chat of the agent, one turn before the rename
    rws = h.ws()
    old_scope, new_scope = {"profile": "s2tmp"}, {"profile": "s2tmp2"}
    snap = rws.call("session.create", {"request_id": str(uuid.uuid4()), "source": "gui", **old_scope})
    live0, stored0 = snap["session_id"], snap["stored_session_id"]
    rec0 = rws.call("prompt.submit", {"session_id": live0, "text": "before the rename", "submission_id": str(uuid.uuid4()),
                                      **old_scope})
    rws.events_until(live0, timeout=20)
    h.admin("profile rename s2tmp s2tmp2")
    homes = [e["home"] for e in identify()["served_profiles"]]
    h.check(str(HOME / "profiles" / "s2tmp2") in homes and str(HOME / "profiles" / "s2tmp") not in homes
            and (HOME / "profiles" / "s2tmp2").is_dir(), "profile rename moves the home", str(homes))
    # 1.0.7 retires the old name's session authority: the live id is gone; the stored chat resumes under the new name
    h.check(is_not_found(rws.request("prompt.submit", {"session_id": live0, "text": "x", "submission_id": str(uuid.uuid4()),
                                                       **new_scope})),
            "rename retires the live id (prompt.submit with the old live id -> not_found)")
    res = rws.call("session.resume", {"session_id": stored0, "omit_messages": True, **new_scope})
    live1 = res.get("session_id")
    h.check(res.get("stored_session_id") == stored0 and live1 and live1 != live0
            and (res.get("info") or {}).get("profile_name") == "s2tmp2",
            "renamed agent's chat resumes under the new name (same stored id, new live id)", str(res)[:200])
    rec1 = rws.call("prompt.submit", {"session_id": live1, "text": "after the rename", "submission_id": str(uuid.uuid4()),
                                      **new_scope})
    rws.events_until(live1, timeout=20)
    h.check(rec1.get("execution_generation") == (rec0.get("execution_generation") or 0) + 1,
            "the follow-up is the same chat's next generation", f"{rec0.get('execution_generation')} -> {rec1.get('execution_generation')}")
    # fix3 (recheck2-1): a rename while a reply runs stops AND joins that turn before the old name's runtime goes
    # (1.0.7 _retire_profile_authority: stop_authority_work, join_authority_work, then unserve), so the client still
    # subscribed gets the turn's interrupted message.complete; only then is the live id retired.
    rws.call("prompt.submit", {"session_id": live1, "text": "a slow reply during a rename",
                               "submission_id": str(uuid.uuid4()), **new_scope})
    try:
        started = rws.events_until(live1, end_types=("message.start", "message.delta", "reasoning.delta"), timeout=10)
    except Exception:  # noqa: BLE001
        started = []
    h.admin("profile rename s2tmp2 s2tmp3")
    try:
        evs = rws.events_until(live1, timeout=10)
    except Exception as exc:  # noqa: BLE001 - a timeout here is the failure being checked
        evs = [{"type": f"no message.complete ({type(exc).__name__})"}]
    final = evs[-1] if evs else {}
    h.check(started and final.get("type") == "message.complete" and (final.get("payload") or {}).get("status") == "interrupted",
            "rename during a running reply: the subscriber gets message.complete status=interrupted",
            f"{final.get('type')} {str(final.get('payload'))[:120]}")
    h.check(is_not_found(rws.request("prompt.submit", {"session_id": live1, "text": "x", "submission_id": str(uuid.uuid4()),
                                                       "profile": "s2tmp3"})),
            "after the mid-reply rename the live id is retired too")
    h.admin("profile rename s2tmp3 s2tmp2")
    rws.close()
    st, _ = h.rest("DELETE", "/api/profiles/s2tmp2", ticket="profile-registry:s2tmp2")
    h.check(st != 403, "DELETE of a sibling passes the guard", str(st))
    if "s2tmp2" in [e["home"].rsplit("/", 1)[-1] for e in identify()["served_profiles"]]:
        h.admin("profile remove s2tmp2")      # no agents module answered the DELETE: remove it by hand
    homes = [e["home"] for e in identify()["served_profiles"]]
    h.check(str(HOME / "profiles" / "s2tmp2") not in homes and not (HOME / "profiles" / "s2tmp2").exists(),
            "profile remove stops serving and deletes the folder", str(homes))
    rem = h.admin_raw("profile remove default")
    h.check(not rem.get("ok"), "the launch home cannot be removed", str(rem))
    h.admin("profile serve-delay 1.2")
    h.admin("profile add s2late")
    homes = [e["home"] for e in identify()["served_profiles"]]
    h.check(str(HOME / "profiles" / "s2late") not in homes, "hot-served profile not in identify yet", str(homes))
    reply = ctl("session-ticket", {"profile_id": str(HOME / "profiles" / "s2late"),
                                   "instance_id": identify()["instance_id"], "purpose": "native-http"})
    h.check(not reply.get("ok") and "bootstrap binding rejected" in reply.get("error", ""),
            "ticket for a profile still starting is refused", str(reply))
    ws = h.ws()
    e = _ws_err(ws, "profiles.describe", {"name": "s2late", "profile": "s2late"})
    h.check(e.get("code") == 4001 and e.get("data", {}).get("reason") == "runtime_draining"
            and e["data"].get("detail") == "the profile is still starting", "RPC naming it -> runtime_draining", str(e))
    time.sleep(1.5)
    homes = [e_["home"] for e_ in identify()["served_profiles"]]
    h.check(str(HOME / "profiles" / "s2late") in homes, "served after the delay", str(homes))
    h.check(ws.call("profiles.describe", {"name": "s2late", "profile": "s2late"}).get("name") == "s2late",
            "RPC routes to it once served")
    ws.close()
    h.admin("profile remove s2late")


def test_stage2_broken_module() -> None:
    """A short extra mock whose --stage2-path holds deliberately broken modules: each is skipped with an
    ERROR line, and the good one (the template) still loads."""
    global HOME, IDENT
    print("stage2 broken modules (extra mock)")
    saved_home, saved_ident = HOME, IDENT
    base = saved_home.parent / (saved_home.name + "-s2")
    mods = base / "modules"
    home = base / "home"
    if base.exists():
        shutil.rmtree(base)
    mods.mkdir(parents=True)
    (mods / "broken_syntax.py").write_text("GROUP = 'broken_syntax'\ndef register(reg)\n    pass\n")
    (mods / "broken_register.py").write_text("GROUP = 'broken_register'\ndef register(reg):\n"
                                              "    raise RuntimeError('deliberately broken')\n")
    (mods / "broken_clash.py").write_text(
        "from _api import Registry\nGROUP = 'broken_clash'\ndef register(reg):\n"
        "    @reg.rest('GET', '/api/skills')\n    def h(ctx, req):\n        return []\n")
    (mods / "broken_seed.py").write_text(
        "GROUP = 'broken_seed'\ndef seed(ctx, profile, *, empty):\n    raise ValueError('bad seed')\n"
        "def register(reg):\n    reg.seed(seed)\n"
        "    @reg.rest('GET', '/api/broken-seed')\n    def h(ctx, req):\n        return {}\n")
    (mods / "wrong_group.py").write_text("GROUP = 'other'\ndef register(reg):\n    pass\n")
    spec = "_template,broken_syntax,broken_register,broken_clash,broken_seed,wrong_group,no_such_module"
    log_start = LOG.stat().st_size if LOG.exists() else 0
    proc, origin = start_mock(home, ["--stage2", spec, "--stage2-path", str(mods)])
    try:
        check(bool(origin), "mock with broken modules starts", "no origin")
        if not origin:
            return
        HOME, IDENT = home, {}
        s2 = ctl("mock-admin", {"action": "stats"})["result"]["stage2"]
        failed = {f["group"]: f["error"] for f in s2.get("failed", [])}
        check(s2.get("loaded") == ["_template"], "good module still loads beside broken ones", str(s2.get("loaded")))
        for g, why in (("broken_syntax", "import"), ("broken_register", "deliberately broken"),
                       ("broken_clash", "core route"), ("broken_seed", "seed"), ("wrong_group", "GROUP must be"),
                       ("no_such_module", "no such module")):
            check(why in failed.get(g, ""), f"{g} listed as failed ({why})", str(failed.get(g)))
        st, _ = rest("GET", "/api/broken-seed", tkt=ticket())
        check(st == 404, "a module that failed to seed has no routes", str(st))
        st, body = rest("GET", "/api/skills", tkt=ticket())
        check(st == 200 and isinstance(body, list), "core route untouched by the clashing module", f"{st}")
        st, _ = rest("GET", "/api/mock-template/items?profile=default", tkt=ticket())
        check(st == 200, "template routes served", str(st))
    finally:
        stop_mock(proc, "broken-modules mock")
        HOME, IDENT = saved_home, saved_ident
    log_text = LOG.read_bytes()[log_start:].decode("utf-8", "replace") if LOG.exists() else ""   # byte offset, not chars
    errors = [ln for ln in log_text.splitlines() if " ERROR " in ln and "failed to load" in ln]
    check(len({g for g in ("broken_syntax", "broken_register", "broken_clash", "broken_seed", "wrong_group",
                           "no_such_module") if any(f"stage2 {g} failed to load" in ln for ln in errors)}) == 6,
          "an ERROR line per broken module in the log", str(errors)[:300])
    if base.exists():
        shutil.rmtree(base)


def test_lenient() -> None:
    """A second mock with --lenient-profiles and --active-profile default (throwaway home)."""
    global HOME, IDENT
    print("lenient profiles (second mock)")
    saved_home, saved_ident = HOME, IDENT
    home = saved_home.parent / (saved_home.name + "-lenient")
    if home.exists():
        shutil.rmtree(home)
    proc, origin = start_mock(home, ["--lenient-profiles", "--active-profile", "default", "--stage2", "none"])
    try:
        check(bool(origin), "lenient mock starts", "no origin")
        if not origin:
            return
        HOME, IDENT = home, {}
        check((home / "active_profile").read_text().strip() == "default", "--active-profile default written")
        ws = open_ws()
        with _quiet():
            ws.recv_json(3)
        rows = ws.call("session.list", {"scope": "stored", "profile": "bumble"})["sessions"]
        bid = rows[0]["id"] if rows else ""
        snap = ws.call("session.resume", {"session_id": bid})
        check(snap["info"]["profile_name"] == "bumble", "lenient: sibling session found without profile")
        check(ws.call("runtime.describe", {"profile": "default"})["instance_id"], "lenient: profile stripped on every verb")
        ws.close()
    finally:
        stop_mock(proc, "lenient mock")
        HOME, IDENT = saved_home, saved_ident
        if home.exists():
            shutil.rmtree(home)
    check(not (home.parent / (home.name + ".pid")).exists(), "lenient mock pid file removed")


def start_mock(home: Path, extra: list[str]):
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    cmd = [sys.executable, "-B", str(MOCK), "--home", str(home), "--log", str(LOG), "--speed", "0.2", "--quiet", *extra]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True)
    started = time.monotonic()
    while time.monotonic() - started < 10:
        line = proc.stdout.readline()
        if not line:
            break
        if line.startswith("MOCK_API_ORIGIN="):
            return proc, line.strip().split("=", 1)[1]
    return proc, None


def stop_mock(proc, label: str = "mock") -> None:
    if proc.poll() is None:
        proc.send_signal(signal.SIGTERM)
        try:
            code = proc.wait(8)
        except subprocess.TimeoutExpired:
            proc.kill()
            code = proc.wait(3)
            check(False, f"{label} stops on SIGTERM", "had to SIGKILL")
        else:
            check(code == 0, f"{label} stops on SIGTERM with exit 0", str(code))
    with _quiet():
        proc.stdout.close()


def test_drain_restart(proc) -> None:
    print("drain / restart")
    ws = open_ws()
    with _quiet():
        ws.recv_json(3)
    reply = ctl("mock-admin", {"action": "drain"})
    check(reply.get("ok") and reply["result"]["state"] == "draining", "admin drain", str(reply))
    try:
        ws.recv_json(5)
        check(False, "open socket closed with 1013 on drain", "no close")
    except WsClosed as exc:
        # An ACCEPTED socket gets a real close frame in both --ws-reject modes.
        check(exc.code == 1013, "open socket closed with 1013 on drain", str(exc.code))
    st, body = rest("GET", "/api/profiles", tkt=ticket())
    check(st == 503 and body.get("error") == "gateway_not_ready", "REST while draining -> 503", f"{st} {body}")
    check(identify()["state"] == "draining", "identify reports draining")
    expect_ws_close(["hermes-gateway-v1", "hermes-gateway-ticket." + ticket("interactive", scope="host")],
                    name="new WS while draining -> 1013", code=1013)
    ctl("mock-admin", {"action": "ready"})
    st, _ = rest("GET", "/api/profiles", tkt=ticket())
    check(st == 200, "REST works again after ready", str(st))

    old = identify()
    stale_ticket = ticket()
    reply = ctl("mock-admin", {"action": "restart"})
    check(reply.get("ok") and reply["result"]["restarting"], "admin restart", str(reply))
    new = old
    for _ in range(50):
        time.sleep(0.1)
        try:
            new = identify()
        except OSError:
            continue
        if new["instance_id"] != old["instance_id"]:
            break
    check(new["instance_id"] != old["instance_id"] and new["authority_epoch"] == old["authority_epoch"] + 1
          and new["api_origin"] != old["api_origin"], "restart: new instance, epoch and port",
          f"{old['api_origin']} -> {new['api_origin']}")
    check(new["start_time"] > old["start_time"] and new["state"] == "ready",
          "restart: a new start_time (a new gateway process) and state ready", f"{old['start_time']} -> {new['start_time']}")
    bad = ctl("session-ticket", {"profile_id": str(HOME), "instance_id": old["instance_id"], "purpose": "native-http"})
    check(bad.get("error") == "PermissionError: stale runtime instance", "old instance id refused after restart", str(bad))
    st, _ = rest("GET", "/api/profiles", tkt=stale_ticket)
    check(st == 401, "ticket minted before the restart -> 401", str(st))
    try:
        rest("GET", "/api/health", port_override=int(old["api_origin"].rsplit(":", 1)[1]))
        check(False, "old port is closed", "old port still answers")
    except OSError:
        check(True, "old port is closed")
    ws = open_ws()
    ready = ws.recv_json(3)
    check(ready["params"]["payload"]["replay_epoch"] != "", "WS works on the new port")
    ws.close()
    stats = ctl("mock-admin", {"action": "stats"})["result"]
    check(stats["tickets"]["minted"] >= 1, "admin stats", str(stats))


# ─────────────────────────────────────────────────────────────────────────────

def _tag_root():
    """``--tag``'s parent folder, the mock's own rule (``mock_gateway.tag_root``): data/mock/s2, or
    HERMES_MOCK_TAG_ROOT, a folder strictly inside the project's data/mock given relative to the project root."""
    base = (PROJECT_ROOT / "data" / "mock").resolve()
    raw = str(os.environ.get("HERMES_MOCK_TAG_ROOT") or "").strip()
    if not raw:
        return base / "s2", None
    cand = (PROJECT_ROOT / raw).resolve()
    if Path(raw).is_absolute() or cand == base or base not in cand.parents:
        return base / "s2", f"HERMES_MOCK_TAG_ROOT must be a folder inside data/mock, relative to {PROJECT_ROOT}"
    return cand, None


def _inside_project(path: Path) -> bool:
    try:
        path.resolve().relative_to(PROJECT_ROOT.resolve())
        return True
    except ValueError:
        return False


def _socket_alive(path: Path) -> bool:
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(0.5)
    try:
        s.connect(str(path))
        return True
    except OSError:
        return False
    finally:
        s.close()


def _safe_reset_home(home: Path) -> str | None:
    """Delete a previous throwaway home: refuse when a gateway still answers there, or when the folder is
    not a mock home (no MOCK_HERMES_HOME.txt marker and not empty). Returns an error text or None."""
    if not home.exists():
        return None
    if (home / "gateway.sock").exists() and _socket_alive(home / "gateway.sock"):
        return f"another gateway already answers on {home / 'gateway.sock'} (is a selftest with this --tag running?)"
    if any(home.iterdir()) and not (home / "MOCK_HERMES_HOME.txt").exists():
        return f"{home} is not a mock home (no MOCK_HERMES_HOME.txt); refusing to delete it"
    shutil.rmtree(home)
    return None


def main() -> int:
    global VERBOSE, WS_REJECT_HTTP, HOME, LOG, STAGE2_SPEC
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", action="store_true", help="keep the throwaway home afterwards")
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--ws-reject-http", action="store_true",
                    help="run the mock with --ws-reject http and expect HTTP 403 for refused upgrades")
    ap.add_argument("--home", type=Path, help="throwaway mock home (inside the project; deleted at start and end)")
    ap.add_argument("--log", type=Path, help="mock log file (inside the project)")
    ap.add_argument("--tag", metavar="LABEL",
                    help="data/mock/s2/LABEL/selftest-home + …/selftest.log, so labelled selftests run side by side "
                         "(env HERMES_MOCK_TAG_ROOT=data/mock/s3 replaces data/mock/s2)")
    ap.add_argument("--only", metavar="SECTIONS", help="comma list of: " + ",".join(SECTIONS))
    ap.add_argument("--stage2", metavar="all|none|a,b", default="all",
                    help="modules the mock loads (passed through) and module tests to run (default all)")
    args = ap.parse_args()
    VERBOSE = args.verbose
    WS_REJECT_HTTP = args.ws_reject_http
    STAGE2_SPEC = args.stage2
    if args.tag is not None:
        import re
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,19}", args.tag):
            print("error: --tag must be 1-20 characters of a-z 0-9 - _", file=sys.stderr)
            return 2
        root, root_error = _tag_root()
        if root_error:
            print(f"error: {root_error}", file=sys.stderr)
            return 2
        HOME = args.home or root / args.tag / "selftest-home"
        LOG = args.log or root / args.tag / "selftest.log"
    else:
        HOME = args.home or HOME
        LOG = args.log or LOG
    HOME = (HOME if HOME.is_absolute() else Path.cwd() / HOME)
    LOG = (LOG if LOG.is_absolute() else Path.cwd() / LOG)
    for label, path in (("--home", HOME), ("--log", LOG)):
        if not _inside_project(path) or path.resolve() == PROJECT_ROOT.resolve():
            print(f"error: {label} must be inside {PROJECT_ROOT} (got {path})", file=sys.stderr)
            return 2
    only = set(SECTIONS)
    if args.only:
        only = {x.strip() for x in args.only.split(",") if x.strip()}
        unknown = only - set(SECTIONS)
        if unknown:
            print(f"error: unknown section(s) {', '.join(sorted(unknown))}; choose from {', '.join(SECTIONS)}",
                  file=sys.stderr)
            return 2
    # One selftest per home: an exclusive lock held for the whole run (also covers <home>-lenient and
    # <home>-s2), so two runs started at the same instant with the same --tag cannot clobber each other.
    import fcntl
    lock_path = HOME.parent / (HOME.name + ".selftest.lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock_fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print(f"error: another selftest is using {HOME} (lock {lock_path.name}); use another --tag", file=sys.stderr)
        os.close(lock_fd)
        return 3
    try:
        return _run(args, only)
    finally:
        with _quiet():
            lock_path.unlink()
        os.close(lock_fd)


def _run(args, only) -> int:
    problem = _safe_reset_home(HOME)
    if problem:
        print(f"error: {problem}", file=sys.stderr)
        return 3
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    LOG.parent.mkdir(parents=True, exist_ok=True)
    log_start = LOG.stat().st_size if LOG.exists() else 0
    cmd = [sys.executable, "-B", str(MOCK), "--home", str(HOME), "--log", str(LOG), "--speed", "0.2", "--quiet",
           "--stage2", STAGE2_SPEC]
    if WS_REJECT_HTTP:
        cmd += ["--ws-reject", "http"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True)
    started = time.monotonic()
    origin = None
    try:
        while time.monotonic() - started < 10:
            line = proc.stdout.readline()
            if not line:
                break
            if line.startswith("MOCK_API_ORIGIN="):
                origin = line.strip().split("=", 1)[1]
                break
            if line.startswith("ERROR stage2"):
                print(line.rstrip())
        if not origin:
            print("mock did not start:", proc.stdout.read() if proc.poll() is not None else "(timeout)")
            return 1
        print(f"mock up at {origin} (pid {proc.pid}; home {HOME}; stage2 {STAGE2_SPEC})")
        ctx: dict = {}
        for name, fn in (("control", test_control), ("rest", test_rest)):
            if name not in only:
                continue
            try:
                out = fn()
                if isinstance(out, dict):
                    ctx.update(out)
            except Exception as exc:
                check(False, f"section {name} crashed", f"{type(exc).__name__}: {exc}")

        def ws_chat():
            trip = ctx.get("trip_id")
            if not trip:   # --only without rest: find the seeded chat the way test_rest does
                _, body = rest("GET", "/api/sessions/search?q=lisbon", tkt=ticket())
                trip = ((body or {}).get("results") or [{}])[0].get("id", "") if isinstance(body, dict) else ""
            test_ws_chat(trip)

        def stage2_section():
            run_module_tests(STAGE2_SPEC)
            test_stage2_core(proc)

        for name, fn in (("ws-refusals", test_ws_rejections), ("ws-chat", ws_chat), ("steer", test_steer),
                         ("profiles", test_profiles), ("stage2", stage2_section),
                         ("drain-restart", lambda: test_drain_restart(proc))):
            if name not in only:
                continue
            try:
                fn()
            except Exception as exc:
                import traceback
                traceback.print_exc()
                check(False, f"section {name} crashed", f"{type(exc).__name__}: {exc}")
    finally:
        if proc.poll() is None:
            proc.send_signal(signal.SIGTERM)
            try:
                code = proc.wait(8)
            except subprocess.TimeoutExpired:
                proc.kill()
                code = proc.wait(3)
                check(False, "mock stops on SIGTERM", "had to SIGKILL")
            else:
                check(code == 0, "mock stops on SIGTERM with exit 0", str(code))
        with _quiet():
            proc.stdout.close()
    check(not (HOME / "gateway.sock").exists(), "control socket removed on exit")
    check(not (HOME.parent / (HOME.name + ".pid")).exists(), "pid file removed on exit")
    log_text = LOG.read_bytes()[log_start:].decode("utf-8", "replace") if LOG.exists() else ""   # byte offset, not chars
    if "rest" in only:
        check("Origin header present" in log_text and "missing X-Hermes-Gateway-Ticket" in log_text
              and "reused" in log_text and "purpose=native-http" in log_text, "log records purposes and refusal reasons")
    leaked = [t for t in MINTED if t and t in log_text]
    check(not leaked, "no ticket value written to the log", f"{len(leaked)} leaked")
    if SECRETS:
        shown = [v for v in SECRETS if v and v in log_text]
        check(not shown, "no module-test secret written to the log", f"{len(shown)} of {len(SECRETS)} found")
    if not args.keep and HOME.exists():
        shutil.rmtree(HOME)
    if "stage2" in only:
        try:
            test_stage2_broken_module()
        except Exception as exc:
            check(False, "section stage2 broken modules crashed", f"{type(exc).__name__}: {exc}")
    if "lenient" in only:
        try:
            test_lenient()
        except Exception as exc:
            check(False, "section lenient crashed", f"{type(exc).__name__}: {exc}")
    passed = sum(1 for ok, _, _ in RESULTS if ok)
    failed = [(n, d) for ok, n, d in RESULTS if not ok]
    print(f"\n{passed}/{len(RESULTS)} checks passed" + (f", {len(failed)} failed:" if failed else ""))
    for n, d in failed:
        print(f"  - {n}: {d}")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
