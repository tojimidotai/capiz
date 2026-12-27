"""Inbox and Library for the Stage 2 Inbox and Library pages: the canonical ``inbox.list`` / ``inbox.read`` RPCs, the
per-profile session list, transcript pages with images, files and links in them, and the gateway's local file and
media reads. Shapes: analysis/stage2/memory-graph-inbox-library.md §4-5, each checked against the 1.0.7 source
(``HA/`` = /Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent, read as text).

The core guards run first (no Origin, one native-http ticket, every ``?profile=`` / body ``profile`` must name the
ticket's home; ``/api/profiles/sessions`` REQUIRES ``?profile=`` and refuses ``all``: HA/hermes_cli/dashboard_auth/
native_http.py 46-104). So a page fans out per served profile and merges the answers itself.

An Inbox item IS a routine's run session (a core chat, source "cron") with a ``cron_inbox`` marker (job id, job name,
delivery time, a 280-character preview of the final reply) and the session's own unread watermark
(HA/cron/inbox.py 24-27, 98-113; HA/gateway/session_inbox.py 1-8). The mock keeps the markers in this module's state,
keyed by the session id, and uses the core ``Session.unread`` flag as the shared watermark, so the chat list's
``unread`` and the Inbox always agree. A marker whose session is gone is no item (and is dropped).

Routes (REST)
  GET  /api/profiles/sessions?profile=&limit=&offset=&min_messages=&archived=&order=&source=&sources=&exclude_sources=
       &full=&search=&active_before=&max_messages=&exclude_pinned=
       {"sessions":[row…],"total","profile_totals":{p:n},"limit","offset","errors":[],"storage":{},"search"?}; rows are
       the core list rows tagged with profile / is_default_profile / is_active (ended_at None and active < 300 s);
       full=1 adds system_prompt and model_config (the cron_inbox marker). Content ETag + Cache-Control: no-cache, a
       matching If-None-Match → 304 with no body. 400 for a bad archived/order; 422 for bad ints (limit 0..500).
  GET  /api/sessions/{id}/messages?profile=&limit=&offset=&order=&include_compacted=&inline_images=&tool_preview_chars=
       override of the core route with the same paging (default: the latest 500; explicit limit/offset → oldest-first
       pages; pagination {limit≤500, offset, order, returned[, has_more, next_cursor]}) plus: rows behind a compaction
       are left out unless include_compacted=true; inline_images=false turns content parts into text with "[image]"
       for each image part; tool_preview_chars=N slices long generic tool outputs (content_truncated, content_bytes,
       content_chars). 404 {"detail":"Session not found"}; 400 for a bad order; 422 for bad ints.
  GET  /api/fs/read-data-url?path=&profile=&session_id=   {"dataUrl":"data:<mime>;base64,…"} + ETag / Cache-Control:
       private, no-cache (If-None-Match → 304); 404 File not found, 400 directory, 403 sensitive, 413 over 16 MB,
       404 Session not found for a session_id the profile does not own. file:// URLs and ~/ are resolved.
  GET  /api/files/download?path=                          the bytes as an attachment (Content-Disposition); 404, 400
       "Path is not a file", 403 sensitive, 413 "File is too large" over 100 MB.
  GET|HEAD /api/fs/download?path=&profile=&session_id=    the bytes as an attachment (HEAD: headers only).
  GET  /api/media?path=                                   {"data_url":…} for an image under the profile's images/,
       screenshots/ or cache/ folder; 415 non-image, 403 "Path outside media roots", 404, 413 over 25 MB.
  GET  /api/media/proxy?url=                              {"data_url":…}; 400 not http(s), 403 host not on the
       allowlist, 415 non-image extension. The mock NEVER fetches anything: an allowed URL gets a generated PNG.
RPC
  inbox.list  canonical {profile?, limit? (1..200, default 50)} → {"items":[{session_id, job_id, job_name,
              delivered_at, preview, unread, running}], "unread_count"} newest delivery first; unread_count counts
              the newest 200 items; a bad limit → 4001 invalid_params {field:"limit", detail:"must be an integer
              1..200"}; unknown key → 4001 invalid_params {fields}.
  inbox.read  canonical {profile?, session_id, read? (default true)} → {"session_id","unread"}; not an Inbox item →
              4001 not_found; a non-string id or non-bool read → 4001 invalid_params. Writes the shared watermark.
Events
  sessions.changed {"profiles":[p],"changes":[{"profile","seq","session_ids":[id],"full_refresh":false,
                   "tree_changed":false}],"broadcast_id"} when an item is filed, read/unread, finishes running, or a
                   chat changes (HA/tui_gateway/contracts/events.py 931-967); ``seq`` is the core's per-profile
                   counter (ctx.sessions_changed). There is no inbox-specific event.
Admin (``mock-admin "inbox_library <verb> …"``)
  deliver [profile] [n]                  n new unread Inbox items (default: default, 1). With the routines module
                                         loaded, each is a real run through ``routines.run_now`` (cycling over that
                                         profile's agent routines that deliver to the Inbox); otherwise this module's
                                         own run session. Never filed twice.
  running [<session|job_id>|new] [profile=] [for=<s>|hold]
                                         a running item: a new run session still working (preview empty), or an
                                         existing item made running again; it finishes after <s> REAL seconds
                                         (default 8; hold = until `finish`) with its reply, preview and unread again.
  finish <session|job_id> [profile=]     finish a running item now.
  media many <n> [profile=]              n more Library items (images, files, links; 30 per new chat).
  media broken <id|path|url>             that file now answers 404 "File not found" on every local read (and a remote
                                         image URL 502 on /api/media/proxy); `media ok <id|path|url|all>` undoes it.
  media add <session|new> [profile=] [kind=image|file|link]
                                         a new assistant turn with one more item in that chat (or a new chat) and a
                                         sessions.changed naming it (incremental re-index).
  unsupported on|off                     inbox.list / inbox.read answer -32601 (a Hermes without the Inbox).
Exports
  inbox_library.deliver(profile, session, job_view=None) → the item; files a run session (idempotent: a session that
      is already an item keeps its marker). routines calls it when a run delivering to "inbox" succeeds.
  inbox_library.items(profile) → that profile's items, newest first (as inbox.list returns them, no limit).
Fixtures (deterministic, invented; times relative to the seed instant; texts avoid the core test words)
  default: 6 Inbox items, 3 unread (Daily digest; Inbox sweep still RUNNING; Price watch, whose routine was since
    deleted) and 3 read (Inbox sweep; the core "Daily digest" chat; a long Weekly review) + 4 Library chats: "Kitchen
    layout sketches" (generated images: a tool saved_to, a plain path, a file:// Markdown image, a remote Markdown
    image and link, a file that no longer exists), "Household report" (PDF, CSV, Markdown under ~/Documents/Hermes),
    "Bird photo ID" (a user photo as an inline image part, a screenshot tool result with an image part, a MEDIA: line,
    a bare link) and "Garden planning notes" (230 rows: 3 pages of 100; 60 rows behind a compaction; an SVG, an audio
    file, a 120 KB terminal log, a sensitive .env path → 403, a 150 MB archive → 413).
  bumble: no Inbox items and no extra chats at start (the core tests count bumble's two chats);
    `deliver bumble <n>`, `running new profile=bumble` and `media many <n> profile=bumble` fill it.
  Files are virtual (generated on request, never read from or written to disk): images are small generated PNGs or
  an SVG, the PDF is a valid one-page document, the MP3 is a placeholder. Remote links use hosts under .invalid.
  Empty mode: no items, no Library chats, no files. Profiles created later start empty.
Mock-only simplifications (see NOTES): prompt.submit into an Inbox run is not refused (that is the core chat path);
running state is the module's own (the core turn machinery is not involved); /api/fs/download refuses files over
32 MB instead of streaming them; routines' seeded run chats are not filed (only new runs are); this module's own run
chats link their routine as ``inbox_job_id`` (not ``cron_job_id``), so the Routines run history (owned by the
routines module) does not list them.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import posixpath
import random
import struct
import zlib
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "inbox_library"

LIST_LIMIT, LIST_MAX = 50, 200                  # HA/gateway/session_inbox.py:33
PREVIEW_CHARS = 280                             # HA/cron/inbox.py:27
SESSION_NOT_FOUND = "Session not found"         # HA/hermes_cli/web_routers/sessions.py:57
MEDIA_TYPES = {                                 # HA/hermes_cli/web_routers/files.py:76-79
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".ico": "image/x-icon",
}
MEDIA_MAX_BYTES = 25 * 1024 * 1024              # files.py:80
FS_DATA_URL_MAX_BYTES = 16 * 1024 * 1024        # HA/hermes_constants.py:29 via HA/hermes_cli/web_server.py:684
MANAGED_FILE_MAX_BYTES = 100 * 1024 * 1024      # HA/hermes_cli/web_server.py:683
MOCK_STREAM_MAX = 32 * 1024 * 1024              # mock-only: /api/fs/download does not stream bigger files
PROXY_HOSTS = ("fal.media", "fal.run", "v3.fal.media", "storage.googleapis.com", "*.fal.media", "*.fal.run")  # files.py:610-613
GENERIC_TOOLS = ("terminal", "execute_code", "read_file", "search_files", "list_files")  # HA/persistence/conversation/messages.py:113-118
# files.py:95-150 (basenames and credential directories the file routes never serve; a representative subset)
SENSITIVE_NAMES = frozenset({"auth.json", "auth.lock", "credentials", "config.yaml", ".anthropic_oauth.json",
                             "google_token.json", "vault.key", "vault.json.enc", ".netrc", ".npmrc",
                             ".git-credentials"})
SENSITIVE_DIRS = ((".ssh",), (".aws",), (".config", "gh"), (".gnupg",), ("mcp-tokens",))
MIME = {".png": "image/png", ".svg": "image/svg+xml", ".gif": "image/gif", ".jpg": "image/jpeg",
        ".pdf": "application/pdf", ".csv": "text/csv", ".md": "text/markdown", ".txt": "text/plain",
        ".mp3": "audio/mpeg", ".zip": "application/zip", ".json": "application/json", ".env": "text/plain"}
DEFAULT_RUN_FOR_S = 8.0

_TIMERS: dict = {}          # (profile name, session id) -> asyncio task finishing a running item
_BYTES: dict = {}           # small cache of generated file bytes, keyed by (path, seed)


# ── small helpers ─────────────────────────────────────────────────────────────────────────────

def _hex(*keys, n: int = 64) -> str:
    return hashlib.sha256("/".join(map(str, (GROUP, *keys))).encode()).hexdigest()[:n]


def _sid(*keys) -> str:
    """A run/chat session id shaped like Hermes' local ids (``local-<sha256>``)."""
    return "local-" + _hex("session", *keys)


def _prof(ctx: Ctx, value):
    prof = ctx.profile(value) if isinstance(value, str) else value
    if prof is None:
        raise ValueError(f"unknown profile {value!r}")
    return prof


def _st(ctx: Ctx, prof) -> dict:
    return ctx.state(prof)


def _session(prof, sid):
    if not isinstance(sid, str) or not sid:
        return None
    s = prof.sessions.get(sid)
    if s is None:
        s = next((x for x in prof.sessions.values() if x.live_id == sid), None)
    return s


def _preview(text) -> str:
    """HA/cron/inbox.py:105: whitespace collapsed, first 280 characters."""
    return " ".join(str(text or "").split())[:PREVIEW_CHARS]


def _final_reply(s) -> str:
    for m in reversed(s.messages):
        if m.get("role") == "assistant" and m.get("display_kind") != "compaction":
            text = m.get("text") if isinstance(m.get("text"), str) else m.get("content")
            if isinstance(text, str) and text.strip():
                return text
    return ""


def _sessions_changed(ctx: Ctx, prof, session_ids) -> None:
    """``sessions.changed`` with the per-profile delta (HA/tui_gateway/contracts/events.py:929-967), through the
    core's builder so ``seq`` is shared with every other writer of that profile's chats."""
    ctx.sessions_changed(prof, list(session_ids))


# ── generated file bytes (no disk I/O) ────────────────────────────────────────────────────────

def _png(w: int, h: int, seed: str) -> bytes:
    """A small landscape-like PNG (sky gradient, a sun, a ground band), deterministic per seed."""
    rng = random.Random(seed)
    sky1 = (rng.randrange(60, 140), rng.randrange(110, 190), rng.randrange(170, 240))
    sky2 = (rng.randrange(190, 250), rng.randrange(170, 230), rng.randrange(120, 200))
    ground = (rng.randrange(40, 110), rng.randrange(90, 160), rng.randrange(40, 90))
    sun = (250, rng.randrange(170, 230), rng.randrange(60, 120))
    cx, cy, r = rng.randrange(w // 5, 4 * w // 5), rng.randrange(h // 6, h // 2), max(4, min(w, h) // rng.randrange(5, 8))
    horizon = int(h * rng.uniform(0.58, 0.78))
    rows = []
    for y in range(h):
        row = bytearray([0])
        t = y / max(1, h - 1)
        base = ground if y >= horizon else tuple(int(a + (b - a) * t) for a, b in zip(sky1, sky2))
        for x in range(w):
            if y < horizon and (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                row += bytes(sun)
            elif y >= horizon and (x + y) % 9 == 0:
                row += bytes(max(0, c - 18) for c in base)
            else:
                row += bytes(base)
        rows.append(bytes(row))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b""))


def _pdf(title: str) -> bytes:
    """A valid one-page PDF with one line of text."""
    text = title.replace("\\", "").replace("(", "").replace(")", "")[:60]
    stream = f"BT /F1 16 Tf 24 80 Td ({text}) Tj ET".encode("latin-1", "replace")
    objs = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 160]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
            b"<</Length " + str(len(stream)).encode() + b">>stream\n" + stream + b"\nendstream",
            b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj".encode() + body + b"endobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer<</Size {len(objs) + 1}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def _svg(seed: str) -> bytes:
    rng = random.Random(seed)
    beds = "".join(f'<rect x="{12 + i * 52}" y="{24 + (i % 2) * 8}" width="40" height="{60 + rng.randrange(0, 30)}" '
                   f'rx="4" fill="#{rng.randrange(0x4a7a3a, 0x8fbf6f):06x}"/>' for i in range(5))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="280" height="140" viewBox="0 0 280 140">'
            f'<rect width="280" height="140" fill="#f3efe4"/>{beds}'
            f'<text x="12" y="132" font-family="Helvetica" font-size="11" fill="#555">Garden beds (mock)</text>'
            f'</svg>').encode()


def _file_bytes(meta: dict) -> bytes:
    key = (meta["path"], meta.get("seed"))
    if key in _BYTES:
        return _BYTES[key]
    ext = posixpath.splitext(meta["path"])[1].lower()
    seed = meta.get("seed") or meta["path"]
    if ext == ".png":
        w, h = meta.get("dims") or (160, 120)
        data = _png(w, h, seed)
    elif ext == ".svg":
        data = _svg(seed)
    elif ext == ".pdf":
        data = _pdf(meta.get("title") or posixpath.basename(meta["path"]))
    elif ext == ".mp3":
        data = b"ID3\x03\x00\x00\x00\x00\x00\x0a" + b"\x00" * 10 + b"mock audio placeholder\n"
    elif ext == ".env":
        data = b"MOCK_KEY=mock-redacted\n"
    else:
        data = (meta.get("text") or f"{posixpath.basename(meta['path'])} (mock file)\n").encode()
    if len(_BYTES) > 400:
        _BYTES.clear()
    _BYTES[key] = data
    return data


def _size(meta: dict) -> int:
    return int(meta["virtual_size"]) if meta.get("virtual_size") else len(_file_bytes(meta))


def _mime(path: str) -> str:
    return MIME.get(posixpath.splitext(path)[1].lower(), "application/octet-stream")


# ── paths and the virtual file table ──────────────────────────────────────────────────────────

def _canon(path: str, *, file_urls: bool = True) -> str | None:
    """A host path as the gateway resolves it: ``file://`` URLs decoded once, ``~`` expanded, normalised. Relative
    paths resolve to nothing (the mock has no working directory to read)."""
    p = str(path or "").strip()
    if file_urls and p.lower().startswith("file://"):
        p = unquote(p[7:])
        if p.lower().startswith("localhost/"):
            p = p[9:]
    if p.startswith("~/") or p == "~":
        p = str(Path.home()) + p[1:]
    if not p.startswith("/"):
        return None
    return posixpath.normpath(p)


def _all_files(ctx: Ctx) -> dict:
    out = {}
    for prof in ctx.profiles().values():
        st = ctx.state(prof) or {}
        out.update(st.get("files") or {})
    return out


def _broken(ctx: Ctx, meta_or_key) -> bool:
    g = ctx.global_state()
    if isinstance(meta_or_key, dict):
        return meta_or_key.get("id") in g["broken"] or meta_or_key.get("canon") in g["broken"]
    return meta_or_key in g["broken"]


def _lookup(ctx: Ctx, raw_path: str, *, file_urls: bool = True):
    """(canonical path, meta | None, is_directory)."""
    canon = _canon(raw_path, file_urls=file_urls)
    if canon is None:
        return None, None, False
    files = _all_files(ctx)
    meta = files.get(canon)
    if meta is None and "%" in canon:            # the decode fallback of HA/hermes_cli/web_routers/files.py:1584-1604
        alt = posixpath.normpath(unquote(canon))
        meta, canon = files.get(alt), (alt if files.get(alt) else canon)
    if meta is not None and _broken(ctx, meta):
        return canon, None, False
    is_dir = meta is None and any(k.startswith(canon.rstrip("/") + "/") for k in files)
    return canon, meta, is_dir


def _sensitive(canon: str) -> bool:
    """HA/hermes_cli/web_routers/files.py:126-150 ``_is_sensitive_filename`` / ``_is_sensitive_path``."""
    name = posixpath.basename(canon).lower()
    if name == ".env" or name.startswith(".env.") or name == ".envrc" or name in SENSITIVE_NAMES:
        return True
    parts = tuple(x.lower() for x in canon.split("/") if x)
    return any(parts[i:i + len(seq)] == seq for seq in SENSITIVE_DIRS for i in range(len(parts) - len(seq) + 1))


def _stamp(meta: dict) -> str:
    return hashlib.sha256(f"{meta['canon']}\0{_size(meta)}\0{meta.get('seed')}".encode()).hexdigest()[:32]


def _if_none_match(req: Req, etag: str) -> bool:
    """RFC 9110 weak comparison (HA/hermes_cli/web_routers/sessions.py:191-205)."""
    header = req.header("if-none-match")
    if not header:
        return False
    if header.strip() == "*":
        return True
    tags = [t.strip() for t in header.split(",")]
    return any((t[2:] if t.startswith("W/") else t) == etag for t in tags)


def _json_raw(req: Req, payload: dict, extra_headers: dict | None = None, etag_of=None) -> Raw:
    body = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    etag = etag_of if etag_of is not None else f'"{hashlib.sha256(body).hexdigest()}"'
    headers = {"ETag": etag, **(extra_headers or {"Cache-Control": "no-cache"})}
    if _if_none_match(req, etag):
        return Raw(304, b"", "application/json", headers)
    return Raw(200, body, "application/json", headers)


def _attachment(name: str) -> str:
    """Starlette FileResponse's Content-Disposition."""
    quoted = quote(name)
    if quoted != name:
        return f"attachment; filename*=utf-8''{quoted}"
    return f'attachment; filename="{name}"'


def _fs_profile_session(ctx: Ctx, req: Req):
    """HA/hermes_cli/web_routers/files.py:1608-1620 ``_fs_owned_session``: a blank id or one the profile does not own
    is 404 Session not found."""
    sid = req.query("session_id")
    if sid is None:
        return None
    s = _session(req.profile, sid.strip())
    if s is None or not s.persisted:
        raise ctx.http_error(404, SESSION_NOT_FOUND)
    return s


def _require_query(ctx: Ctx, req: Req, name: str) -> str:
    value = req.query(name)
    if value is None:
        raise ctx.http_422(("query", name), "Field required", type="missing")
    return value


def _regular_file(ctx: Ctx, raw_path: str, *, dir_detail: str, too_big: str, cap: int | None):
    """Existence, directory, sensitive path, size: the order of HA/hermes_cli/web_routers/files.py:312-330 and
    :938-966."""
    canon, meta, is_dir = _lookup(ctx, raw_path)
    if meta is None:
        if is_dir:
            raise ctx.http_error(400, dir_detail)
        raise ctx.http_error(404, "File not found")
    if _sensitive(canon):
        raise ctx.http_error(403, "Access to sensitive files is not allowed")
    if cap is not None and _size(meta) > cap:
        raise ctx.http_error(413, too_big)
    return canon, meta


# ── content projections (the transcript route) ────────────────────────────────────────────────

def _part_text(part: dict, image_urls: bool) -> str:
    """HA/tui_gateway/session_history.py:144-157 ``_history_dict_text``."""
    kind = part.get("type")
    if kind in ("text", "input_text", "output_text"):
        return str(part.get("text") or part.get("content") or "")
    if kind in ("image_url", "input_image", "image"):
        url = part.get("image_url")
        url = url.get("url") if isinstance(url, dict) else url
        return (str(url) if image_urls and url else "") or "[image]"
    if kind in ("input_audio", "audio"):
        return "[audio]"
    if kind:
        return f"[{kind}]"
    if "text" in part:
        return str(part.get("text") or "")
    return "[structured content]"


def _coerce(content, image_urls: bool = False) -> str:
    """HA/tui_gateway/session_history.py:168-185 ``_coerce_message_text`` (the inline_images=false read)."""
    if isinstance(content, list):
        chunks = []
        for part in content:
            if isinstance(part, str) or (isinstance(part, dict) and isinstance(part.get("text"), str)):
                chunks.append(part if isinstance(part, str) else part["text"])
            elif isinstance(part, dict) and part.get("type"):
                rendered = _part_text(part, image_urls)
                chunks.append(rendered if part["type"] in ("text", "input_text", "output_text") else f"\n{rendered}")
        return "".join(chunks)
    if isinstance(content, dict):
        return _part_text(content, image_urls)
    return "" if content is None else str(content)


# ── items ─────────────────────────────────────────────────────────────────────────────────────

def _is_running(s, marker: dict) -> bool:
    """``record.ended_at is None`` (HA/gateway/session_inbox.py:73): the module's own run chats keep it as
    ``cron_ended_at`` (routines' run chats too); an admin override in the marker wins."""
    if "running" in marker:
        return bool(marker["running"])
    return getattr(s, "cron_ended_at", 0) is None


def _item_view(prof, sid: str, marker: dict):
    """HA/gateway/session_inbox.py:60-73 ``_item``: unread is the session's watermark; running = not ended yet."""
    s = _session(prof, sid)
    if s is None or not s.persisted:
        return None
    continued = bool(marker.get("continued"))
    return {"session_id": str(s.stored_id), "job_id": str(marker.get("job_id") or ""),
            "job_name": str(marker.get("job_name") or marker.get("job_id") or ""),
            "delivered_at": float(marker.get("delivered_at") or 0), "preview": str(marker.get("preview") or ""),
            "unread": bool(s.unread), "running": _is_running(s, marker) and not continued}


def _list(ctx: Ctx, prof, limit: int | None = None) -> dict:
    """HA/gateway/session_inbox.py:76-85 ``_list``: the newest 200 marked sessions, sorted by delivery time; the
    badge counts that window."""
    st = _st(ctx, prof)
    items, gone = [], []
    for sid, marker in st["items"].items():
        view = _item_view(prof, sid, marker)
        if view is None:
            gone.append(sid)
        else:
            items.append(view)
    for sid in gone:
        st["items"].pop(sid, None)
    items.sort(key=lambda it: it["delivered_at"], reverse=True)
    items = items[:LIST_MAX]
    return {"items": items if limit is None else items[:limit], "unread_count": sum(1 for it in items if it["unread"])}


def _file_item(ctx: Ctx, prof, s, job_id: str, job_name: str, *, at: float | None = None, preview=None,
               unread: bool = True) -> dict:
    """HA/cron/inbox.py:98-113 ``file_run``: stamp the marker, mark the row unread."""
    st = _st(ctx, prof)
    st["items"][s.stored_id] = {"job_id": job_id, "job_name": job_name or job_id,
                                "delivered_at": float(at if at is not None else ctx.now()),
                                "preview": _preview(_final_reply(s) if preview is None else preview),
                                "continued": False}
    s.unread = bool(unread)
    return st["items"][s.stored_id]


# ── fixture builder ───────────────────────────────────────────────────────────────────────────

class _Fx:
    def __init__(self, ctx: Ctx, prof, st: dict, now: float):
        self.ctx, self.prof, self.st, self.now = ctx, prof, st, now
        self.home = str(prof.home)

    # files
    def file(self, path: str, fid: str, *, kind: str = "file", **meta) -> str:
        canon = _canon(path)
        self.st["files"][canon] = {"id": fid, "path": path, "canon": canon, "kind": kind,
                                   "profile": self.prof.name, "seed": meta.pop("seed", fid), **meta}
        return path

    def img(self, rel: str, fid: str, dims=(160, 120)) -> str:
        return self.file(f"{self.home}/{rel}", fid, kind="image", dims=list(dims))

    # sessions
    def chat(self, key, title: str, source: str, ago_h: float, *, step_s: float = 45.0, **attrs):
        start = self.now - ago_h * 3600
        s = self.ctx.new_session(self.prof, title, source, (), stored_id=_sid(self.prof.name, key),
                                 _inboxlib=True, started_at=start, last_active=start, **attrs)
        s._fx_at = start
        s._fx_step = step_s
        self.st["own"].append(s.stored_id)
        return s

    @staticmethod
    def say(s, role: str, text: str = "", **extra):
        s._fx_at += s._fx_step
        content = extra.pop("content", None)
        row = s.add_message(role, text, at=s._fx_at, **extra)
        if content is not None:
            row["content"] = content
        return row

    def tool(self, s, name: str, args: dict, result, *, call_id: str):
        self.say(s, "assistant", "", tool_calls=[{"id": call_id, "type": "function",
                                                  "function": {"name": name, "arguments": json.dumps(args)}}])
        if isinstance(result, list):
            text = _coerce(result, image_urls=False)
            self.say(s, "tool", text, content=result, name=name, tool_call_id=call_id)
        else:
            self.say(s, "tool", result if isinstance(result, str) else json.dumps(result), name=name,
                     tool_call_id=call_id)

    def run(self, key, job_id: str, job_name: str, ago_h: float, prompt: str, reply: str | None, *,
            unread: bool, running: bool = False):
        """A filed run chat. Its job link is ``inbox_job_id``, not ``cron_job_id``: the routines module lists every
        cron chat with a matching ``cron_job_id`` as a run of that routine, and its fixtures (and tests) own those."""
        s = self.chat(key, job_name, "cron", ago_h, step_s=40.0, inbox_job_id=job_id, cron_ended_at=None)
        self.say(s, "user", prompt)
        if reply is not None and not running:
            self.say(s, "assistant", reply)
            s.cron_ended_at = s._fx_at
        _file_item(self.ctx, self.prof, s, job_id, job_name, at=s._fx_at + (0 if running else 3),
                   preview="" if running else None, unread=unread)
        return s


def _png_data_url(seed: str, w: int = 48, h: int = 36) -> str:
    return "data:image/png;base64," + base64.b64encode(_png(w, h, seed)).decode("ascii")


def _seed_default(ctx: Ctx, prof, st: dict, now: float) -> None:
    fx = _Fx(ctx, prof, st, now)
    home = fx.home
    # ── Inbox items (newest first by delivery) ──
    fx.run("digest-today", "job_digest", "Daily digest", 1.25, "Summarize what is on my calendar today.",
           "Three things today:\n\n- **10:00** boiler service visit\n- **13:30** call with the bank about the "
           "savings account\n- The library books are due on Friday\n\nRain is likely after 15:00, so a walk is "
           "better before lunch.", unread=True)
    fx.run("sweep-running", "job_inbox_sweep", "Inbox sweep", 1.3,
           "Look through new mail and list anything that needs a reply today.", None, unread=True, running=True)
    fx.run("price-watch", "job_price_watch", "Price watch", 2.5,
           "Check the price of the arc desk lamp I am watching and tell me if it drops.",
           "The arc desk lamp dropped from €89 to €64 at the hardware shop. The offer ends on Sunday.\n\n"
           "Product page: https://shop.example.invalid/lamps/arc-desk-lamp", unread=True)
    fx.run("sweep-morning", "job_inbox_sweep", "Inbox sweep", 5.0,
           "Look through new mail and list anything that needs a reply today.",
           "Two emails need a reply today: the landlord about the boiler visit and the school about Friday's "
           "trip form. Everything else can wait.", unread=False)
    core = next((s for s in prof.sessions.values() if s.source == "cron" and s.title == "Daily digest"
                 and not getattr(s, "_inboxlib", False) and not getattr(s, "_routines", False)
                 and getattr(s, "cron_job_id", None) == "job_digest"), None)
    if core is not None:                       # the core "Daily digest" chat (mock_gateway.py seed): a read item
        _file_item(ctx, prof, core, "job_digest", "Daily digest", at=core.last_active + 3, unread=False)
    review_doc = fx.file("~/Documents/Hermes/weekly-review-2026-12-13.md", "doc_weekly_review",
                         text="# Weekly review\n\n- Done: tax letter, shed order\n- Next: passport\n")
    fx.run("weekly-review", "job_weekly_review", "Weekly review", 72.0,
           "Review my week: what got done, what slipped, and what is next.",
           "## Done\n\n- Sent the tax letter\n- Ordered the garden shed (delivery on the 19th)\n\n## Slipped\n\n"
           "- Booking the car service (twice now)\n\n## Next\n\n1. Renew the passport: the form is at "
           "[the renewal page](https://gov.example.invalid/passport/renew)\n2. Book the car service before the "
           "holidays\n\n| Area | Status |\n|---|---|\n| Home | on track |\n| Admin | one late item |\n\n"
           f"I saved this review as {review_doc}", unread=False)

    # ── Library chats ──
    v1 = fx.img("images/kitchen-layout-v1.png", "img_kitchen_v1")
    v2 = fx.img("images/kitchen-layout-v2.png", "img_kitchen_v2")
    s = fx.chat("kitchen", "Kitchen layout sketches", "desktop", 3.0)
    fx.say(s, "user", "Can you sketch a simple layout for a galley kitchen, about 2.4 m wide?")
    fx.tool(s, "image_generate", {"prompt": "top-down galley kitchen layout, 2.4 m wide"},
            {"success": True, "saved_to": v1, "width": 160, "height": 120}, call_id="call_kitchen_1")
    fx.say(s, "assistant", "Here is a first sketch: sink under the window, hob opposite, fridge at the far end.\n\n"
                           f"Saved it to {v1}\n\nFor comparison, this is a common galley arrangement:\n\n"
                           "![Galley kitchen example](https://ideas.example.invalid/kitchens/galley-example.png)\n\n"
                           "More layouts: [Kitchen planning basics](https://ideas.example.invalid/kitchens/planning)")
    fx.say(s, "user", "Move the fridge next to the door and try again.")
    fx.tool(s, "image_generate", {"prompt": "galley kitchen, fridge by the door"},
            {"success": True, "saved_to": v2, "width": 160, "height": 120}, call_id="call_kitchen_2")
    fx.say(s, "assistant", "Done. The fridge now sits by the door, which keeps the work triangle short.\n\n"
                           f"![Kitchen layout, version 2](file://{quote(v2)})\n\n"
                           "The chart from last week (~/Desktop/old-kitchen-chart.png) is no longer on your Desktop, "
                           "so I left it out.")

    fx.file("~/Documents/Hermes/q3-household-report.pdf", "doc_q3_report", title="Q3 household report (mock)")
    fx.file("~/Documents/Hermes/q3-spending.csv", "doc_q3_csv",
            text="category,amount_eur\nfood,612\nutilities,188\ntransport,96\nhome,240\n")
    fx.file("~/Documents/Hermes/q3-summary.md", "doc_q3_md",
            text="# Q3 summary\n\nSpending stayed under target in three of four areas.\n")
    s = fx.chat("report", "Household report", "desktop", 20.0)
    fx.say(s, "user", "Turn this quarter's spending notes into a short report I can print.")
    fx.tool(s, "write_file", {"path": "~/Documents/Hermes/q3-household-report.pdf"},
            {"ok": True, "output_path": "~/Documents/Hermes/q3-household-report.pdf", "bytes": 912},
            call_id="call_report_1")
    fx.say(s, "assistant", "The report is ready: ~/Documents/Hermes/q3-household-report.pdf\n\n"
                           "I also put the raw numbers in ~/Documents/Hermes/q3-spending.csv so you can sort them.\n\n"
                           "For next quarter, [these saving tips](https://money.example.invalid/saving-tips) are a "
                           "good start.")
    fx.say(s, "user", "Can you add a one-page summary as Markdown?")
    fx.say(s, "assistant", "Added ~/Documents/Hermes/q3-summary.md (one page, a heading for each category).")

    shot = fx.img("screenshots/field-guide-robin.png", "img_field_guide", dims=(200, 140))
    s = fx.chat("bird", "Bird photo ID", "desktop", 30.0)
    photo = [{"type": "text", "text": "What bird is this? I took it this morning."},
             {"type": "image_url", "image_url": {"url": _png_data_url("robin-photo")}}]
    fx.say(s, "user", "What bird is this? I took it this morning.", content=photo)
    fx.say(s, "assistant", "That looks like a European robin: orange-red face and breast, olive-brown back.\n"
                           "More about it: https://birds.example.invalid/species/european-robin")
    fx.say(s, "user", "Can you check the field guide page for it?")
    fx.tool(s, "browser_screenshot", {"url": "https://birds.example.invalid/guide/robin"},
            [{"type": "text", "text": f"Screenshot saved to {shot}"},
             {"type": "image_url", "image_url": {"url": _png_data_url("field-guide-thumb", 64, 44)}}],
            call_id="call_bird_1")
    fx.say(s, "assistant", "Here is the field guide page.\n\n"
                           f"MEDIA:{shot}\n\nThe guide says robins sing through the winter, which fits a December "
                           "sighting.")

    old_bed = fx.img("images/garden-bed-old.png", "img_garden_old")
    plan = fx.file(f"{home}/images/garden-bed-plan.svg", "img_garden_plan", kind="image")
    audio = fx.file(f"{home}/cache/audio/garden-summary.mp3", "aud_garden_summary", kind="audio")
    seeds = fx.file("~/Documents/Hermes/seed-order.csv", "doc_seed_order",
                    text="seed,packets\ncarrot,2\nbeetroot,1\nlettuce,3\nradish,2\n")
    envf = fx.file(f"{home}/.env", "env_profile", kind="text")
    archive = fx.file(f"{home}/cache/exports/garden-archive.zip", "zip_garden_archive", kind="archive",
                      virtual_size=150 * 1024 * 1024)
    s = fx.chat("garden", "Garden planning notes", "desktop", 50.0, step_s=30.0)
    topics = ["bed sizes", "soil mix", "watering", "seed order", "crop rotation", "frost dates", "compost",
              "paths between beds"]
    for i in range(60):                       # behind the compaction: only with include_compacted=true
        if i == 20:
            fx.say(s, "assistant", f"An early sketch of the beds is at {old_bed}", _compacted=True)
            continue
        role = "user" if i % 2 == 0 else "assistant"
        topic = topics[i % len(topics)]
        fx.say(s, role, (f"Earlier question about {topic} (#{i + 1})." if role == "user"
                         else f"Earlier answer about {topic} (#{i + 1})."), _compacted=True)
    fx.say(s, "assistant", "[Context summary] 60 earlier messages about bed sizes, soil and watering were "
                           "compressed.", display_kind="compaction")
    big_log = "\n".join(f"2026-12-{1 + (k // 24) % 28:02d} {k % 24:02d}:00 bed-{k % 5 + 1} moisture {38 + k % 17}% "
                        f"temperature {4 + k % 9} C" for k in range(2600))
    i = 0
    while len(s.messages) < 230:
        i += 1
        topic = topics[i % len(topics)]
        if i == 7:
            fx.tool(s, "terminal", {"command": "cat ~/garden/sensor-log.txt"}, big_log, call_id="call_garden_log")
        elif i == 15:
            fx.say(s, "assistant", f"Here is the bed plan as a drawing: {plan}")
        elif i == 31:
            fx.tool(s, "text_to_speech", {"text": "garden summary"}, {"generated": audio, "seconds": 41},
                    call_id="call_garden_tts")
        elif i == 44:
            fx.say(s, "assistant", f"The seed order is in {seeds} (four kinds, eight packets).")
        elif i == 58:
            fx.say(s, "assistant", f"I did not open {envf} because it holds keys.")
        elif i == 71:
            fx.say(s, "assistant", f"Exported every note and photo to {archive}")
        elif i % 25 == 0:
            fx.say(s, "assistant", f"A good reference on {topic}: https://garden.example.invalid/notes/{i}")
        elif i % 2:
            fx.say(s, "user", f"What about {topic}? (#{i})")
        else:
            fx.say(s, "assistant", f"For {topic}, keep it simple this year (#{i}).")


def _seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per-profile items, files and the chats this module owns (removed and rebuilt on every reseed)."""
    for key in [k for k in list(_TIMERS) if k[0] == profile.name]:
        task = _TIMERS.pop(key)
        if not task.done():
            task.cancel()
    old = profile.ext.get(GROUP) or {}
    for sid in list((old.get("items") or {})):
        s = profile.sessions.get(sid)
        if s is not None and not getattr(s, "_inboxlib", False):
            s.unread = False                  # a foreign run chat this module had filed
    for sid in [k for k, s in profile.sessions.items() if getattr(s, "_inboxlib", False)]:
        profile.sessions.pop(sid, None)
    st = {"items": {}, "files": {}, "own": [], "n": 0}
    if not empty and profile.name == "default":
        profile.ext[GROUP] = st               # the fixture helpers read it through ctx.state
        _seed_default(ctx, profile, st, ctx.now())
    return st


def _seed_global(ctx: Ctx, *, empty: bool):
    return {"unsupported": False, "broken": [], "n": 0}


# ── deliveries, running items, Library additions ──────────────────────────────────────────────

FALLBACK_JOBS = {
    "default": [("job_digest", "Daily digest", "Summarize what is on my calendar today.",
                 "Today: the plumber at 09:00, lunch with Ana at 12:30 and the school play at 18:00."),
                ("job_inbox_sweep", "Inbox sweep", "Look through new mail and list anything that needs a reply today.",
                 "One email needs a reply: the bank asks you to confirm the new address."),
                ("job_price_watch", "Price watch", "Check the price of the arc desk lamp I am watching.",
                 "No change: the arc desk lamp is still €64.")],
    "bumble": [("job_shopping", "Weekly shopping list", "Make this week's shopping list from the meal plan.",
                "Shopping list for the week: oats, pears, spinach, rice, coffee, dish soap."),
               ("job_bins", "Bin reminder", "Remind me which bins go out tonight.",
                "Tonight: the green bin and the paper bin go out."),
               ("job_plants", "Water the plants", "Remind me to water the balcony plants.",
                "Time to water the balcony plants; the basil looked dry yesterday.")],
}


def _own_run(ctx: Ctx, prof, idx: int, *, running: bool = False):
    """This module's own run session (when the routines module is not loaded)."""
    st, g = _st(ctx, prof), ctx.global_state()
    jobs = FALLBACK_JOBS.get(prof.name) or [("job_check_in", "Check-in", "Tell me if anything needs my attention.",
                                             "Nothing needs your attention right now.")]
    job_id, name, prompt, reply = jobs[idx % len(jobs)]
    g["n"] += 1
    at = ctx.now()
    s = ctx.new_session(prof, name, "cron", (), stored_id=_sid(prof.name, "run", g["n"], int(at)),
                        _inboxlib=True, inbox_job_id=job_id, cron_ended_at=None, started_at=at - 40,
                        last_active=at - 40)
    st["own"].append(s.stored_id)
    s.add_message("user", prompt, at=at - 39)
    if not running:
        s.add_message("assistant", reply, at=at)
        s.cron_ended_at = at
    return s, job_id, name, reply


def _inbox_jobs(ctx: Ctx, prof) -> list:
    rows = ctx.call_optional("routines.jobs", prof, default=None) or []
    return [j for j in rows if isinstance(j, dict) and j.get("id") and not j.get("no_agent")
            and "inbox" in [t.strip().lower() for t in str(j.get("deliver") or "").split(",")]]


def _deliver_one(ctx: Ctx, prof, idx: int) -> dict:
    jobs = _inbox_jobs(ctx, prof)
    res = None
    for k in range(len(jobs)):
        job = jobs[(idx + k) % len(jobs)]
        try:
            res = ctx.call("routines.run_now", prof, job["id"], file_inbox=True)
            break
        except Exception as exc:              # e.g. that routine is running right now: try the next one
            ctx.log("NOTE", f"routines.run_now refused: {type(exc).__name__}", job=job["id"])
    if res is not None:
        s = _session(prof, res.get("session_id"))
        if s is not None and s.stored_id not in _st(ctx, prof)["items"] and res.get("status") == "completed":
            deliver(ctx, prof, s, job)        # idempotent fallback; routines normally filed it already
        if s is not None and s.stored_id in _st(ctx, prof)["items"]:
            return {"session_id": s.stored_id, "job_id": job["id"], "via": "routines"}
        return {"session_id": res.get("session_id"), "job_id": job["id"], "via": "routines", "filed": False}
    s, job_id, name, _ = _own_run(ctx, prof, idx)
    _file_item(ctx, prof, s, job_id, name)
    _sessions_changed(ctx, prof, [s.stored_id])
    return {"session_id": s.stored_id, "job_id": job_id, "via": "inbox_library"}


def _find_item_session(ctx: Ctx, prof, ref: str):
    st = _st(ctx, prof)
    if ref in st["items"]:
        return _session(prof, ref)
    s = _session(prof, ref)
    if s is not None and s.stored_id in st["items"]:
        return s
    by_job = [(m["delivered_at"], sid) for sid, m in st["items"].items() if m.get("job_id") == ref]
    if by_job:
        return _session(prof, max(by_job)[1])
    return None


def _set_running(s, marker: dict, running: bool, at: float) -> None:
    """Running state: the module's own run chats carry it as ``cron_ended_at`` (None = still running, like the row's
    ``ended_at``); a chat another module owns (a routines run) only gets an override in the marker."""
    if getattr(s, "_inboxlib", False):
        s.cron_ended_at = None if running else at
        marker.pop("running", None)
    else:
        marker["running"] = running


def _finish(ctx: Ctx, prof, s, reply: str | None = None) -> None:
    st = _st(ctx, prof)
    marker = st["items"].get(s.stored_id)
    if marker is None or not _is_running(s, marker):
        return
    if getattr(s, "_inboxlib", False) and (not _final_reply(s) or reply):
        job_id = marker.get("job_id") or ""
        jobs = FALLBACK_JOBS.get(prof.name) or []
        default_reply = next((j[3] for j in jobs if j[0] == job_id), "Finished. Nothing needs your attention.")
        s.add_message("assistant", reply or default_reply, at=ctx.now())
    _set_running(s, marker, False, ctx.now())
    s.unread = True                            # new activity after the last read
    marker["preview"] = _preview(_final_reply(s))
    _sessions_changed(ctx, prof, [s.stored_id])


def _schedule_finish(ctx: Ctx, prof, s, seconds: float) -> None:
    key = (prof.name, s.stored_id)
    old = _TIMERS.pop(key, None)
    if old is not None and not old.done():
        old.cancel()

    async def later():
        try:
            await asyncio.sleep(max(0.0, seconds))
            if _session(prof, s.stored_id) is s:
                _finish(ctx, prof, s)
        finally:
            if _TIMERS.get(key) is task:
                _TIMERS.pop(key, None)
    task = asyncio.ensure_future(later())
    _TIMERS[key] = task


ITEM_KINDS = ("image", "file", "link")


def _add_media_turn(ctx: Ctx, prof, s, kind: str, n: int, *, at: float | None = None) -> dict:
    """One assistant row naming one new item (a virtual image or file, or a link); ``at`` defaults to now."""
    st = _st(ctx, prof)
    home = str(prof.home)
    if kind == "image":
        path = f"{home}/images/batch/photo-{n:04d}.png"
        canon = _canon(path)
        st["files"][canon] = {"id": f"img_batch_{prof.name}_{n:04d}", "path": path, "canon": canon, "kind": "image",
                              "profile": prof.name, "seed": f"{prof.name}-batch-{n}", "dims": [120, 90]}
        text = f"Made picture {n}: {path}"
    elif kind == "file":
        ext = (".pdf", ".csv", ".md")[n % 3]
        path = f"~/Documents/Hermes/batch/note-{n:04d}{ext}"
        canon = _canon(path)
        st["files"][canon] = {"id": f"doc_batch_{prof.name}_{n:04d}", "path": path, "canon": canon, "kind": "file",
                              "profile": prof.name, "seed": f"{prof.name}-doc-{n}", "title": f"Batch note {n}",
                              "text": f"Batch note {n} (mock)\n"}
        text = f"Saved note {n} to {path}"
    elif kind == "link":
        text = f"Reference {n}: https://media.example.invalid/batch/{prof.name}/{n}"
    else:
        raise ValueError("kind must be image, file or link")
    row = s.add_message("assistant", text, at=at if at is not None else max(ctx.now(), s.last_active + 1))
    return {"kind": kind, "row_id": row["row_id"]}


def _new_library_chat(ctx: Ctx, prof, title: str, ago_h: float):
    st, g = _st(ctx, prof), ctx.global_state()
    g["n"] += 1
    at = ctx.now() - ago_h * 3600
    s = ctx.new_session(prof, title, "desktop", (), stored_id=_sid(prof.name, "chat", g["n"], int(at)),
                        _inboxlib=True, started_at=at, last_active=at)
    st["own"].append(s.stored_id)
    s.add_message("user", f"{title}: please collect what you make in this chat.", at=at + 1)
    return s


# ── exports and admin ─────────────────────────────────────────────────────────────────────────

def deliver(ctx: Ctx, profile, session, job_view=None) -> dict:
    """Export ``inbox_library.deliver``: file one run session into the profile's Inbox (HA/cron/inbox.py:98-113).
    Idempotent: a session that is already an item keeps its marker, so a run is never filed twice."""
    prof = _prof(ctx, profile)
    s = session if not isinstance(session, str) else _session(prof, session)
    if s is None:
        raise LookupError("no such session")
    st = _st(ctx, prof)
    if s.stored_id in st["items"]:
        return _item_view(prof, s.stored_id, st["items"][s.stored_id])
    job = job_view if isinstance(job_view, dict) else {}
    job_id = str(job.get("id") or getattr(s, "cron_job_id", None) or getattr(s, "inbox_job_id", None) or "")
    _file_item(ctx, prof, s, job_id, str(job.get("name") or job_id or s.title or ""))
    _sessions_changed(ctx, prof, [s.stored_id])
    ctx.log("NOTE", "inbox item filed", profile=prof.name, job=job_id)
    return _item_view(prof, s.stored_id, st["items"][s.stored_id])


def items_export(ctx: Ctx, profile) -> list:
    """Export ``inbox_library.items``: that profile's items, newest first."""
    return _list(ctx, _prof(ctx, profile))["items"]


def _kwprof(ctx: Ctx, kw: dict, default: str = "default"):
    return _prof(ctx, kw.get("profile", default))


USAGE = ("inbox_library deliver [profile] [n] | running [<session|job_id>|new] [profile=] [for=<s>|hold] | "
         "finish <session|job_id> [profile=] | media many <n> [profile=] | media broken|ok <id|path|url|all> | "
         "media add <session|new> [profile=] [kind=image|file|link] | unsupported on|off")


def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = ctx.global_state()
    verb = args[0] if args else ""
    if verb == "deliver":
        prof_name, n = kw.get("profile", "default"), 1
        for a in args[1:]:
            if a.isdigit():
                n = int(a)
            else:
                prof_name = a
        prof = _prof(ctx, prof_name)
        n = max(1, min(200, n))
        out = [_deliver_one(ctx, prof, i) for i in range(n)]
        return {"profile": prof.name, "delivered": out, "unread_count": _list(ctx, prof)["unread_count"]}
    if verb == "running":
        prof = _kwprof(ctx, kw)
        hold = kw.get("for") == "hold" or "hold" in args[1:]
        rest = [a for a in args[1:] if a != "hold"]
        ref = rest[0] if rest else "new"
        seconds = 0.0 if hold else max(0.0, float(kw.get("for", DEFAULT_RUN_FOR_S)))
        if ref == "new":
            idx = len(_st(ctx, prof)["items"])
            s, job_id, name, _ = _own_run(ctx, prof, idx, running=True)
            _file_item(ctx, prof, s, job_id, name, preview="")
        else:
            s = _find_item_session(ctx, prof, ref)
            if s is None:
                raise ValueError(f"no Inbox item {ref!r} in profile {prof.name}")
            _set_running(s, _st(ctx, prof)["items"][s.stored_id], True, ctx.now())
        _sessions_changed(ctx, prof, [s.stored_id])
        if not hold:
            _schedule_finish(ctx, prof, s, seconds)
        return {"profile": prof.name, "session_id": s.stored_id, "running": True,
                "finishes_in": None if hold else seconds}
    if verb == "finish" and len(args) == 2:
        prof = _kwprof(ctx, kw)
        s = _find_item_session(ctx, prof, args[1])
        if s is None:
            raise ValueError(f"no Inbox item {args[1]!r} in profile {prof.name}")
        task = _TIMERS.pop((prof.name, s.stored_id), None)
        if task is not None and not task.done():
            task.cancel()
        _finish(ctx, prof, s)
        return {"profile": prof.name, "session_id": s.stored_id, "running": False}
    if verb == "media" and len(args) >= 2:
        sub = args[1]
        if sub == "many" and len(args) == 3:
            prof = _kwprof(ctx, kw)
            n = max(0, min(5000, int(args[2])))
            st = _st(ctx, prof)
            chats, done = [], 0
            while done < n:
                s = _new_library_chat(ctx, prof, f"Media batch {len(chats) + 1}", 2.0 + len(chats) * 6.0)
                for _ in range(min(30, n - done)):
                    st["n"] += 1
                    _add_media_turn(ctx, prof, s, ITEM_KINDS[st["n"] % 3], st["n"], at=s.last_active + 60)
                    done += 1
                chats.append(s.stored_id)
            if chats:
                _sessions_changed(ctx, prof, chats)
            return {"profile": prof.name, "items": n, "chats": chats}
        if sub in ("broken", "ok") and len(args) == 3:
            ref = args[2]
            if sub == "ok" and ref == "all":
                g["broken"] = []
                return {"broken": []}
            files = _all_files(ctx)
            meta = next((m for m in files.values() if m.get("id") == ref), None) or files.get(_canon(ref) or "")
            if meta is not None:
                key = meta["canon"]
            elif ref.startswith(("/", "~", "file:")):
                key = _canon(ref)
            elif ref.startswith(("http://", "https://")):
                key = ref
            else:
                raise ValueError(f"unknown media {ref!r} (use a file id from `state inbox_library`, a path or a URL)")
            if sub == "ok":
                g["broken"] = [b for b in g["broken"] if b != key]
            elif key not in g["broken"]:
                g["broken"].append(key)
            return {"broken": list(g["broken"]), "id": (meta or {}).get("id"), "key": key}
        if sub == "add" and len(args) == 3:
            prof = _kwprof(ctx, kw)
            kind = kw.get("kind", "image")
            st = _st(ctx, prof)
            if args[2] == "new":
                s = _new_library_chat(ctx, prof, "New media chat", 0.0)
            else:
                s = _session(prof, args[2])
                if s is None:
                    raise ValueError(f"no chat {args[2]!r} in profile {prof.name}")
            st["n"] += 1
            res = _add_media_turn(ctx, prof, s, kind, st["n"])
            _sessions_changed(ctx, prof, [s.stored_id])
            return {"profile": prof.name, "session_id": s.stored_id, **res}
    if verb == "unsupported" and len(args) == 2 and args[1] in ("on", "off"):
        g["unsupported"] = args[1] == "on"
        return {"unsupported": g["unsupported"]}
    raise ValueError(USAGE)


def _renamed(ctx: Ctx, profile, old: str) -> None:
    for key in [k for k in list(_TIMERS) if k[0] == old]:
        _TIMERS[(profile.name, key[1])] = _TIMERS.pop(key)


def _removed(ctx: Ctx, profile) -> None:
    for key in [k for k in list(_TIMERS) if k[0] == profile.name]:
        task = _TIMERS.pop(key)
        if not task.done():
            task.cancel()


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(_seed_global, scope="global")
    reg.seed(_seed_profile)
    reg.admin(admin)
    reg.export("deliver", deliver)
    reg.export("items", items_export)
    reg.on_profile_removed(_removed)
    reg.on_profile_renamed(_renamed)

    # ── Inbox (canonical, HA/tui_gateway/contracts/canonical.py:545-584) ──

    @reg.rpc("inbox.list")
    def inbox_list(ctx: Ctx, call: Call):
        """HA/gateway/session_inbox.py:88-94 ``list_items`` (contract canonical.py:548-570): limit must be an int
        1..200 (default 50)."""
        if ctx.global_state()["unsupported"]:
            raise ctx.unknown_method("inbox.list")
        limit = call.params.get("limit", LIST_LIMIT)
        if type(limit) is not int or not 1 <= limit <= LIST_MAX:
            raise ctx.refusal("invalid_params", field="limit", detail=f"must be an integer 1..{LIST_MAX}")
        return _list(ctx, call.profile, limit)

    @reg.rpc("inbox.read")
    def inbox_read(ctx: Ctx, call: Call):
        """HA/gateway/session_inbox.py:97-110 ``mark_read`` (contract canonical.py:573-584): the shared watermark
        (HA/persistence/conversation/sessions.py:1055-1057); not an item → not_found."""
        if ctx.global_state()["unsupported"]:
            raise ctx.unknown_method("inbox.read")
        read = call.params.get("read", True)
        sid = call.params.get("session_id")
        if not isinstance(sid, str) or type(read) is not bool:
            raise ctx.refusal("invalid_params")
        prof = call.profile
        s = _session(prof, sid)
        if s is None or s.stored_id not in _st(ctx, prof)["items"] or not s.persisted:
            raise ctx.refusal("not_found")
        s.unread = not read
        _sessions_changed(ctx, prof, [s.stored_id])
        return {"session_id": sid, "unread": not read}

    # ── Library: session list and transcripts ──

    @reg.rest("GET", "/api/profiles/sessions")
    def profiles_sessions(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/profiles.py:577-667 ``get_profiles_sessions`` (rows tagged as ``_tag_rows``
        :189-200, the pinned back-fill of ``_pinned_window`` :203-210, the content ETag of
        HA/hermes_cli/web_routers/sessions.py:165-188). The core guard already required ``?profile=`` naming the
        ticket's home (native_http.py:90-104)."""
        limit = req.query_int("limit", 20, lo=0, hi=500)
        offset = req.query_int("offset", 0, lo=0)
        min_messages = max(0, req.query_int("min_messages", 0) or 0)
        archived = req.query("archived", "exclude")
        order = req.query("order", "recent")
        if archived not in ("exclude", "only", "include"):
            raise ctx.http_error(400, "archived must be one of: exclude, only, include")
        if order not in ("created", "recent"):
            raise ctx.http_error(400, "order must be one of: created, recent")
        csv = lambda name: [x.strip() for x in (req.query(name) or "").split(",") if x.strip()]  # noqa: E731
        source, sources, exclude = req.query("source") or None, csv("sources"), csv("exclude_sources")
        full = bool(req.query_bool("full", False))
        search = (req.query("search") or "").strip().casefold()
        active_before = req.query("active_before")
        try:
            active_before = float(active_before) if active_before not in (None, "") else None
        except ValueError:
            raise ctx.http_422(("query", "active_before"), "Input should be a valid number", type="float_parsing")
        max_messages = req.query_int("max_messages", None, lo=0)
        exclude_pinned = bool(req.query_bool("exclude_pinned", False))
        prof, now = req.profile, ctx.now()
        st = _st(ctx, prof) or {"items": {}}
        rows = []
        for s in prof.sessions.values():
            if not s.persisted or s.hidden or s.message_count < min_messages:
                continue
            if archived != "include" and bool(s.archived) != (archived == "only"):
                continue
            if source and s.source != source or sources and s.source not in sources or exclude and s.source in exclude:
                continue
            row = ctx.gw.list_row(s)
            ended = getattr(s, "cron_ended_at", None)
            row["ended_at"] = ended
            row["profile"] = prof.name
            row["is_default_profile"] = prof.name == "default"
            row["is_active"] = ended is None and (now - (row.get("last_active") or row.get("started_at") or 0)) < 300
            row["archived"], row["pinned"] = bool(row.get("archived")), bool(row.get("pinned"))
            if search and search not in f"{row.get('title') or ''}\n{row.get('preview') or ''}\n{row['id']}".casefold():
                continue
            last = row.get("last_active") or row.get("started_at") or 0
            if active_before is not None and not 0 < last < active_before:
                continue
            if max_messages is not None and (row.get("message_count") or 0) > max_messages:
                continue
            if exclude_pinned and row["pinned"]:
                continue
            if full:
                marker = st["items"].get(s.stored_id)
                row["system_prompt"] = None
                row["model_config"] = {"cron_inbox": {k: marker[k] for k in ("job_id", "job_name", "delivered_at",
                                                                             "preview")}} if marker else {}
            rows.append(row)
        key = "last_active" if order == "recent" else "started_at"
        rows.sort(key=lambda r: r.get(key) or r.get("started_at") or 0, reverse=True)
        if archived == "only":
            arch = [r for r in rows if r["archived"]]
            window = arch[offset:offset + limit]
            window.extend(r for r in rows if r["pinned"] and not r["archived"])
        else:
            window = rows[offset:offset + limit]
            if len(rows) > offset + limit:
                window.extend(r for r in rows[offset + limit:] if r["pinned"])
        payload = {"sessions": window, "total": len(rows), "profile_totals": {prof.name: len(rows)},
                   "limit": limit, "offset": offset, "errors": [], "storage": {}}
        if search:
            payload["search"] = search
        return _json_raw(req, payload)

    @reg.rest("GET", "/api/sessions/{session_id}/messages", override=True)
    def messages(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/sessions.py:991-1053 ``get_session_messages`` (the core route's paging, plus
        the compaction view, ``inline_images=false`` from ``_project_for_display`` :854-890 and the
        ``tool_preview_chars`` slice of HA/persistence/sqlite/conversation/_store/messages.py:1285-1305)."""
        limit = req.query_int("limit", None, lo=0)
        offset = req.query_int("offset", 0, lo=0)
        order = req.query("order")
        if order not in (None, "oldest", "latest"):
            raise ctx.http_error(400, "order must be one of: oldest, latest")
        include_compacted = bool(req.query_bool("include_compacted", False))
        inline_images = req.query_bool("inline_images", True) is not False
        preview_chars = req.query_int("tool_preview_chars", None, lo=1, hi=65536)
        prof = req.profile
        s = _session(prof, req.params["session_id"])
        if s is None or not s.persisted:
            raise ctx.http_error(404, SESSION_NOT_FOUND)
        rows = []
        for m in s.messages:
            if m.get("_compacted") and not include_compacted:
                continue
            row = dict(ctx.gw.project_message(m), id=m["row_id"], session_id=s.stored_id)
            row.pop("_compacted", None)
            rows.append(row)
        latest = order == "latest" or (order is None and limit is None)
        lim = 500 if limit is None else min(limit, 500)
        if latest:
            end = max(0, len(rows) - offset)
            page = rows[max(0, end - lim):end]
            has_more = end - lim > 0
        else:
            page = rows[offset:offset + lim]
            has_more = offset + lim < len(rows)
        for row in page:
            if not inline_images and isinstance(row.get("content"), (list, dict)):
                row["content"] = _coerce(row["content"], image_urls=False)
            if (preview_chars is not None and row.get("role") == "tool" and row.get("name") in GENERIC_TOOLS
                    and isinstance(row.get("content"), str) and len(row["content"]) > preview_chars):
                full_text = row["content"]
                row["content"] = full_text[:preview_chars]
                if isinstance(row.get("text"), str):
                    row["text"] = row["text"][:preview_chars]
                row.update(content_truncated=True, content_bytes=len(full_text.encode("utf-8")),
                           content_chars=len(full_text))
        pagination = {"limit": lim, "offset": offset, "order": order or ("latest" if latest else "oldest"),
                      "returned": len(page)}
        if latest:
            pagination["has_more"] = has_more
            pagination["next_cursor"] = None
        return {"session_id": s.stored_id, "profile": prof.name, "messages": page, "pagination": pagination}

    # ── local files and media ──

    @reg.rest("GET", "/api/fs/read-data-url")
    def fs_read_data_url(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/files.py:1647-1688 ``fs_read_data_url``: ``{"dataUrl"}`` with a change ETag
        (304 on If-None-Match); 16 MB cap (HA/hermes_constants.py:29)."""
        path = _require_query(ctx, req, "path")
        _fs_profile_session(ctx, req)
        canon, meta = _regular_file(ctx, path, dir_detail="Path points to a directory", too_big="File too large",
                                    cap=FS_DATA_URL_MAX_BYTES)
        headers = {"Cache-Control": "private, no-cache"}
        etag = f'"{_stamp(meta)}"'
        data = _file_bytes(meta)
        payload = {"dataUrl": f"data:{_mime(canon)};base64,{base64.b64encode(data).decode('ascii')}"}
        return _json_raw(req, payload, headers, etag_of=etag)

    @reg.rest("GET", "/api/files/download")
    def files_download(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/files.py:1109-1126 ``download_managed_file`` (managed-file rules :938-966; cap
        HA/hermes_cli/web_server.py:683): the bytes as an attachment."""
        path = _require_query(ctx, req, "path")
        canon, meta = _regular_file(ctx, path, dir_detail="Path is not a file", too_big="File is too large",
                                    cap=MANAGED_FILE_MAX_BYTES)
        if _size(meta) > MOCK_STREAM_MAX:
            raise ctx.http_error(413, "File is too large")
        name = posixpath.basename(canon)
        return Raw(200, _file_bytes(meta), _mime(canon), {"Content-Disposition": _attachment(name),
                                                          "Accept-Ranges": "bytes", "ETag": f'"{_stamp(meta)}"'})

    @reg.rest("GET", "/api/fs/download", head=True)
    def fs_download(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/files.py:1934-1958 ``fs_download`` (GET and HEAD): a host file as an
        attachment. The mock refuses files over 32 MB instead of streaming them."""
        path = _require_query(ctx, req, "path")
        _fs_profile_session(ctx, req)
        canon, meta = _regular_file(ctx, path, dir_detail="Path points to a directory", too_big="File too large",
                                    cap=MOCK_STREAM_MAX)
        name = posixpath.basename(canon)
        return Raw(200, _file_bytes(meta), _mime(canon), {"Content-Disposition": _attachment(name),
                                                          "Accept-Ranges": "bytes"})

    @reg.rest("GET", "/api/media")
    def media(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/files.py:581-602 ``get_media``: an image under the bound home's images/,
        screenshots/ or cache/ (``_media_serve_roots`` :559-570) as ``{"data_url"}``."""
        path = _require_query(ctx, req, "path")
        canon = _canon(path, file_urls=False)
        ext = posixpath.splitext(canon or path.strip())[1].lower()
        if ext not in MEDIA_TYPES:
            raise ctx.http_error(415, "Unsupported media type")
        home = posixpath.normpath(str(req.profile.home))
        roots = [f"{home}/images", f"{home}/screenshots", f"{home}/cache"]
        if canon is None or not any(canon == r or canon.startswith(r + "/") for r in roots):
            raise ctx.http_error(403, "Path outside media roots")
        _, meta, _ = _lookup(ctx, canon, file_urls=False)
        if meta is None:
            raise ctx.http_error(404, "File not found")
        if _size(meta) > MEDIA_MAX_BYTES:
            raise ctx.http_error(413, "File too large")
        data = _file_bytes(meta)
        return {"data_url": f"data:{MEDIA_TYPES[ext]};base64,{base64.b64encode(data).decode('ascii')}"}

    @reg.rest("GET", "/api/media/proxy")
    def media_proxy(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/files.py:669-697 ``proxy_remote_media`` (allowlist :610-626). The mock never
        fetches: an allowed URL answers a generated PNG; a URL marked broken answers what a CDN 404 gives."""
        url = _require_query(ctx, req, "url").strip()
        try:
            parsed = urlparse(url)
        except ValueError:
            raise ctx.http_error(400, "A remote image URL is required")
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ctx.http_error(400, "A remote image URL is required")
        host = parsed.hostname.lower().rstrip(".")
        if not any(host == a.lstrip("*.") or (a.startswith("*.") and host.endswith(a[1:])) for a in PROXY_HOSTS):
            raise ctx.http_error(403, "Image host not allowed")
        ext = posixpath.splitext(parsed.path)[1].lower()
        if ext and ext not in MEDIA_TYPES:
            raise ctx.http_error(415, "Unsupported media type")
        if _broken(ctx, url):
            raise ctx.http_error(502, "Image fetch returned HTTP 404")
        data = _png(96, 72, "proxy:" + url)
        return {"data_url": "data:image/png;base64," + base64.b64encode(data).decode("ascii")}
