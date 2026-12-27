"""Hosted rooms ("Group Chats") for Stage 3 (group ``rooms``, unit M1 ``s3-mock``): the ``groups.*`` verbs Capiz's
rooms, room bar and Room details use, with a small in-memory room driver that answers as the members.

Modelled on the Hermes 1.0.7 session-authority path (``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/
agent-payload/hermes-agent``, read as text only): Capiz's native socket is a session authority, so every ``groups.*``
call goes through ``HA/gateway/session_group_controls.py`` ``dispatch_group_control`` (16-112): the capability check,
then a **closed key set per verb** (``_FIELDS`` 39-60, plus ``profile``) where any other key answers
``4001 invalid_params`` with ``data {reason}`` only (no ``fields``), then ``_group`` (183-340) and
``_execution_control`` (386-432). Room rows, events and log pages have the shapes of
``HA/persistence/sqlite/gateway/hosted_rooms.py`` (``_room_from_row`` 108-118, ``_event_from_row`` 121-127,
``read_events_page`` 350-397); validation follows ``HA/gateway/hosted_rooms.py`` (identifiers, names, limits) and
``HA/gateway/hosted_room_discussion.py`` (``validate_roster`` 312-342, ``validate_user_payload`` 239-252). Rooms live
per profile (``placement='profile'``: each agent's own state.db), in memory, reset per launch. Everything is invented.

Errors (all ``code 4001``; ``HA/gateway/session_controls.py`` 514-519 and ``_refusal_data`` 34-50):
  a room error with a reason (``room_membership_conflict``, ``room_membership_busy``, ``room_history_expired``)
  → ``message`` = the error text, ``data {reason}``; any other room error, ``ValueError`` or ``TypeError``
  (a missing keyword, a bad identifier, an unknown room) → ``message "invalid_params"``, ``data {reason}``;
  a roster refused by ``validate_roster`` → ``data {reason: invalid_params, field: "members", detail}``;
  ``groups.send`` refused before its event committed → ``data`` also carries ``admitted: false``.

RPC (kind ``authority``: the handler checks the key set itself, as the real dispatcher does)
  groups.capabilities   {}                       {protocol_version: 2, driver, persistent_process: true,
                                                 authority_gateway_id, room_link: {enabled: false, reason}, features,
                                                 methods (all 21, wire order of GROUP_METHODS), max_log_limit: 500,
                                                 seatable_profiles (host-scoped socket: every served name;
                                                 a profile-bound one: its own profile, as member_roster)}
  groups.list           {limit?, offset?, include_disbanded?}   {rooms: [Room], next_offset}; newest change first
  groups.list_all       same; host-scoped socket only (else permission_denied)   {rooms: [Room + profile],
                                                 next_offset, unread_profiles: []}
  groups.create         {room_id, name, members}  {room: Room}; idempotent for the same name + roster; 2-6 local
                                                 members {member_id, profile, handle, display_name?, target?};
                                                 a disbanded id or a different room under the same id → invalid_params
  groups.state          {room_id, include_disbanded?}   {room, change_events: true, context, driver_status}
                                                 (context and driver_status only for a live room)
  groups.log            {room_id, since_seq?, limit? (1-500), include_disbanded?}   {events, cursor, latest_seq,
                                                 has_more, authority: {gateway_id, epoch}}
  groups.send           {room_id, event_id, payload: {text, thread_id[, attachments]}}   {event, client_event_id,
                                                 accepted: true, driver_started: true}; event_id → "user:<sha256>";
                                                 the same event_id + payload replays (idempotent: true)
  groups.rename         {room_id, event_id, name}   {room: Room + event}
  groups.members.update {room_id, event_id, expected_revision, members}   {room}; room_membership_conflict on a stale
                                                 revision, room_membership_busy while a turn runs or waits
  groups.context        {room_id, event_id, purpose, notes, routing?, lead_member_id?}   {context, event}
  groups.disband        {room_id, cancel_id?}     {tombstone: {room_id, disbanded_at, idempotent, event}}; stops the
                                                 room first; a second call replays
  groups.stop           {room_id, cancel_id?}     {cancelled: n}; appends room.stop_requested + turn.cancelled
  groups.retry          {room_id, member_id, task_id, execution_generation}   {retried: true, task: receipt} for a
                                                 deferred (Try again) turn; anything else → invalid_params
  groups.discard        same keys                {discarded: true, task: receipt}
  groups.continue       {room_id, discussion_event_id}   invalid_params (the mock never pauses a discussion)
  groups.approve        {… choice once|deny, request_id}   4001 "room approval is no longer pending" (none pend here)
  groups.attachment.upload / .download, groups.peer.register   4001 runtime_coordination_required (mock: rooms are
                                                 text only; Capiz sends no room files in Stage 3)
  groups.peer.invite / .revoke                   4001 permission_denied (needs session:operator, which an
                                                 interactive ticket never carries)
  With ``rooms driver off``: capabilities say driver false; send → runtime_coordination_required + admitted false;
  stop/retry/discard/continue/approve/members.update → runtime_coordination_required.
  With ``rooms none``: every groups.* verb → -32601 unknown method (a Hermes without hosted rooms).

Room driver (mock): a send queues one turn per addressed member (``@handle``, the profile name, ``@hermes`` for
default; ``@all``/``@everyone`` or no mention = everyone), run one at a time per room: queued (0.4 s) → running
(``rooms pace``, default 1.6 s; both × ``--speed``) → ``message.member`` + ``turn.settled`` (or the armed outcome),
then ``room.activity {status: settled, reason_code: silent_round}`` once every turn of that message ended. While a turn
waits or runs, ``groups.state.driver_status.member_activity`` lists it; a deferred turn is offered as
``pending_actions [{kind: retry, member_id, task_id, execution_generation}]``. Every appended event broadcasts
``groups.changed {room_ids: [id], broadcast_id}`` (``HA/tui_gateway/change_watcher.py`` 870-877).

Admin (``mock-admin "rooms <verb> …"``; ``profile=`` = the hosting agent, default ``default``)
  answering <room_id> [on|off]     hold every turn at "answering" (running) until ``off``; with no turn waiting,
                                   ``on`` posts an invented message so the whole room starts answering
  fail <room_id> <agent> [hard]    that member's next turn is deferred (Try again → groups.retry) or, with ``hard``,
                                   fails for good (turn.failed)
  pass <room_id> <agent>           that member's next turn passes (turn.settled passed: true, no message)
  sync-pending <room_id> [off]     the room is not saved in Hermes: its entry leaves the owner's
                                   ``ui_meta['hermes-bots-groups']`` projection and projection writes are refused
                                   (``applied.ui_meta: false``) until ``off`` (needs agents; calls its exports)
  none [off]                       groups.* answer -32601 (the fallback path) / back
  driver off|on                    no room driver / back
  pace <seconds>                   how long a member's turn runs (0-30, default 1.6, × --speed)
  state                            every room per profile with its latest_seq and turn statuses (for tests)
Exports: ``seed_team(profile, rooms)`` (agents' ``agents team`` fixture: rooms with an invented settled history) →
  [{room_id, name, members, log: [{kind, member, text, at}]}]; ``clear_team(profile)``; ``rooms(profile)`` (rows).
Mock logs carry ids, kinds, counts and lengths only, never message text or names.
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import re
import uuid

import _api
from _api import Call, Ctx, Registry

GROUP = "rooms"

# ── constants from the 1.0.7 sources ──────────────────────────────────────────────────────────
PROTOCOL_VERSION = 2                                   # HA/gateway/hosted_rooms.py:30
MAX_ID_CHARS = 128                                     # hosted_rooms.py:31-32, 35 (room, event, actor ids)
MAX_ROOM_NAME_CHARS = 200                              # hosted_rooms.py:33
MAX_ACTOR_LABEL_CHARS = 200                            # hosted_rooms.py:36
MAX_LOG_LIMIT = 500                                    # hosted_rooms.py:40
MAX_ROOM_LIST_LIMIT = 500                              # hosted_rooms.py:42
MAX_ACTIVE_ROOMS = 256                                 # hosted_rooms.py:43
IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]*$")   # HA/gateway/hosted_rooms_common.py:17
MIN_MEMBERS, MAX_MEMBERS = 2, 6                        # HA/gateway/hosted_room_discussion.py:30-31
MAX_USER_TEXT_BYTES = 64 * 1024                        # hosted_room_discussion.py:35
MAX_ROUNDS, MAX_CONTINUES = 3, 5                       # hosted_room_discussion.py:32, hosted_room_router.py:29
MENTION_RE = re.compile(r"@([A-Za-z0-9][A-Za-z0-9._:-]*)", re.IGNORECASE)   # hosted_room_discussion.py:50
TARGET_FIELDS = {"local": frozenset({"kind", "profile"}),
                 "peer": frozenset({"kind", "peer_id", "installation_id", "profile", "capability_digest"})}  # :73-75
REMOTE_MEMBER_FIELDS = frozenset({                     # hosted_room_discussion.py:76-78
    "connectionId", "connectionKind", "connectionLabel", "connection_id", "connection_kind", "connection_label",
    "remoteSource", "route", "sourceMissing", "sourceReachable", "sourceScoped", "targetProfile", "target_profile"})
ROUTING_MODES = ("everyone", "lead", "auto")           # HA/session_rules/hosted_rooms.py:296
EMPTY_CONTEXT = {"purpose": "", "notes": "", "routing": "everyone", "lead_member_id": ""}   # :297
MAX_PURPOSE_CHARS, MAX_NOTES_BYTES = 500, 4 * 1024     # :294-295
FEATURES = ["room_identity", "monotonic_log", "replayable_disband", "peer_renewal_horizon"]  # session_group_controls:296
LIVE = ("queued", "running", "stopping")               # HA/tui_gateway/hosted_room_service.py:49
RETRYABLE = ("indeterminate", "deferred")              # hosted_room_service.py:51
GATEWAY_ID = "mock-install"                            # local_authority_gateway_id(); agents' install_id

# HA/gateway/session_group_controls.py:16-38 (capability per verb, wire order) and 39-60 (closed key sets).
GROUP_METHODS = {
    "groups.capabilities": "session:read", "groups.list": "session:read", "groups.list_all": "session:read",
    "groups.state": "session:read", "groups.log": "session:read", "groups.create": "session:control",
    "groups.rename": "session:control", "groups.members.update": "session:control",
    "groups.context": "session:control", "groups.disband": "session:control", "groups.send": "session:submit",
    "groups.attachment.upload": "session:submit", "groups.attachment.download": "session:read",
    "groups.stop": "session:control", "groups.continue": "session:control", "groups.retry": "session:control",
    "groups.discard": "session:control", "groups.approve": "session:approve",
    "groups.peer.register": "session:control", "groups.peer.invite": "session:operator",
    "groups.peer.revoke": "session:operator",
}
FIELDS = {
    "groups.capabilities": set(),
    "groups.list": {"limit", "offset", "include_disbanded"},
    "groups.list_all": {"limit", "offset", "include_disbanded"},
    "groups.state": {"room_id", "include_disbanded"},
    "groups.log": {"room_id", "since_seq", "limit", "include_disbanded"},
    "groups.create": {"room_id", "name", "members"},
    "groups.rename": {"room_id", "event_id", "name"},
    "groups.members.update": {"room_id", "event_id", "expected_revision", "members"},
    "groups.context": {"room_id", "event_id", "purpose", "notes", "routing", "lead_member_id"},
    "groups.disband": {"room_id", "cancel_id"},
    "groups.send": {"room_id", "event_id", "payload"},
    "groups.attachment.upload": {"room_id", "upload_id", "kind", "name", "mime", "data_base64"},
    "groups.attachment.download": {"room_id", "event_id", "attachment_id"},
    "groups.stop": {"room_id", "cancel_id"},
    "groups.continue": {"room_id", "discussion_event_id"},
    "groups.retry": {"room_id", "member_id", "task_id", "execution_generation"},
    "groups.discard": {"room_id", "member_id", "task_id", "execution_generation"},
    "groups.approve": {"room_id", "member_id", "task_id", "execution_generation", "choice", "request_id"},
    "groups.peer.register": {"room_id", "member_id", "target_url", "target_profile", "grant", "catalog"},
    "groups.peer.invite": {"room_id", "home_install_id", "authority_gateway_id", "authority_epoch", "member_id",
                           "ttl_seconds", "status_ttl_seconds"},
    "groups.peer.revoke": {"grant"},
}
EXECUTION = {"groups.send", "groups.stop", "groups.continue", "groups.retry", "groups.discard", "groups.approve"}

QUEUE_S = 0.4
REPLIES = (
    "I can take the first part. I'll have a short list ready by this afternoon.",
    "Agreed. One thing to check first: the delivery window moved to Thursday.",
    "I looked at the calendar: Saturday morning is free for everyone.",
    "Here's a simpler plan: two steps today, the rest after the weekend.",
    "Noted. I'll keep the notes in one place so nothing gets lost.",
    "That works for me. I'd add a reminder the evening before.",
)


class RoomError(Exception):
    """A refusal on the wire: ``reason`` None = invalid_params (message "invalid_params"), else the reason with the
    error text as the message. ``field``/``detail`` and ``admitted`` ride along as error data."""

    def __init__(self, message: str = "", *, reason: str | None = None, field: str | None = None,
                 detail: str | None = None, admitted: bool | None = None):
        super().__init__(message)
        self.reason, self.field, self.detail, self.admitted = reason, field, detail, admitted


def _wire(exc: RoomError) -> Exception:
    reason = exc.reason or "invalid_params"
    data = {"reason": reason}
    if exc.field:
        data["field"] = exc.field
    if exc.detail:
        data["detail"] = exc.detail
    if exc.admitted is False:
        data["admitted"] = False
    return _api._core.Refusal(4001, str(exc) if exc.reason else reason, data)


# ── validation (HA/gateway/hosted_rooms_common.py identifier / bounded_int) ───────────────────

def _ident(value, label: str, max_chars: int = MAX_ID_CHARS, pattern=IDENTIFIER_RE, invalid: str | None = None) -> str:
    if not isinstance(value, str):
        raise RoomError(f"{label} must be a string")
    value = value.strip()
    if not value or len(value) > max_chars or (pattern is not None and not pattern.fullmatch(value)):
        raise RoomError(invalid or f"invalid {label}")
    return value


def _bounded(value, message: str, low: int = 0, high: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < low or (high is not None and value > high):
        raise RoomError(message)
    return value


def _flag(value) -> bool:
    """``include_disbanded`` reaches SQL as ``int(value)``: a bool or an int works, anything else is refused."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return bool(value)
    raise RoomError("include_disbanded must be a boolean")


def user_event_id(client_event_id) -> str:
    """HA/gateway/hosted_rooms.py:100-102."""
    return f"user:{hashlib.sha256(_ident(client_event_id, 'event_id').encode('utf-8')).hexdigest()}"


def _require(params: dict, *names: str) -> None:
    """A keyword the real handler passes through ``**params`` but the callee requires → TypeError → invalid_params."""
    missing = [n for n in names if n not in params]
    if missing:
        raise RoomError(f"missing required argument: {missing[0]}")


def _exact(value, label: str, required: frozenset, optional: frozenset = frozenset()) -> dict:
    if not isinstance(value, dict):
        raise _roster_error(f"{label} must be an object")
    missing = sorted(required - set(value))
    unknown = sorted(set(value) - required - optional)
    if missing:
        raise _roster_error(f"{label} is missing fields: {', '.join(missing)}")
    if unknown:
        raise _roster_error(f"{label} has unknown fields: {', '.join(unknown)}")
    return value


def _roster_error(text: str) -> RoomError:
    return RoomError("invalid_params", field="members", detail=text)


def validate_roster(value, local_profiles) -> list[dict]:
    """HA/gateway/hosted_room_discussion.py:262-342 (local targets only; a peer target needs a RoomLink the mock
    does not offer, so it is refused as not local)."""
    if not isinstance(value, list):
        raise _roster_error("members must be a list")
    if not MIN_MEMBERS <= len(value) <= MAX_MEMBERS:
        raise _roster_error(f"members must contain between {MIN_MEMBERS} and {MAX_MEMBERS} entries")
    known = set(local_profiles)
    out, profiles, handles, ids = [], set(), {"all", "everyone"}, set()
    for index, raw in enumerate(value):
        if not isinstance(raw, dict):
            raise _roster_error(f"member {index} must be an object")
        remote = sorted(set(raw) & REMOTE_MEMBER_FIELDS)
        if remote:
            raise _roster_error(f"member {index} contains cross-gateway fields: {', '.join(remote)}")
        member = _exact(raw, f"member {index}", frozenset({"member_id", "profile", "handle"}),
                        frozenset({"display_name", "target"}))
        try:
            member_id = _ident(member["member_id"], f"member {index} id")
            profile = _ident(member["profile"], f"member {index} profile")
            handle = _ident(member["handle"], f"member {index} handle")
        except RoomError as exc:
            raise _roster_error(str(exc)) from None
        target = member.get("target")
        if target is not None:
            if not isinstance(target, dict):
                raise _roster_error(f"member {index} target must be an object")
            kind = target.get("kind")
            if kind not in TARGET_FIELDS:
                raise _roster_error(f"member {index} target kind must be local or peer")
            _exact(target, f"member {index} {kind} target", TARGET_FIELDS[kind])
            if target.get("profile") != profile:
                raise _roster_error(f"member {index} {kind} target profile does not match member profile")
            if kind == "peer":
                raise _roster_error(f"member {index} profile '{profile}' is not local to this gateway")
        if profile not in known:
            raise _roster_error(f"member {index} profile '{profile}' is not local to this gateway")
        display = member.get("display_name", "")
        if not isinstance(display, str):
            raise _roster_error(f"member {index} display_name must be a string")
        display = display.strip()
        if len(display) > MAX_ACTOR_LABEL_CHARS:
            raise _roster_error(f"member {index} display_name is too long")
        for key, seen, message in ((profile.casefold(), profiles, "member profiles must be unique"),
                                   (handle.casefold(), handles,
                                    "member handles must be unique and cannot reserve @all or @everyone"),
                                   (member_id.casefold(), ids, "member ids must be unique")):
            if key in seen:
                raise _roster_error(message)
            seen.add(key)
        out.append({"member_id": member_id, "profile": profile, "handle": handle,
                    "target": {"kind": "local", "profile": profile}, **({"display_name": display} if display else {})})
    return out


def validate_user_payload(value) -> dict:
    """HA/gateway/hosted_room_discussion.py:239-252 (``attachments`` would name uploads; the mock has none)."""
    if not isinstance(value, dict):
        raise RoomError("user payload must be an object", admitted=False)
    missing = sorted({"text", "thread_id"} - set(value))
    unknown = sorted(set(value) - {"text", "thread_id", "attachments"})
    if missing:
        raise RoomError(f"user payload is missing fields: {', '.join(missing)}", admitted=False)
    if unknown:
        raise RoomError(f"user payload has unknown fields: {', '.join(unknown)}", admitted=False)
    try:
        thread = _ident(value["thread_id"], "thread_id")
    except RoomError as exc:
        raise RoomError(str(exc), admitted=False) from None
    if "attachments" in value and value["attachments"] != []:
        raise RoomError("attachment is not available for this room", admitted=False)
    text = value["text"]
    if not isinstance(text, str) or len(text.encode("utf-8")) > MAX_USER_TEXT_BYTES:
        raise RoomError("user payload text must be a bounded string", admitted=False)
    if not text.strip():
        raise RoomError("user payload must contain text or attachments", admitted=False)
    return {"thread_id": thread, **({"attachments": []} if "attachments" in value else {}), "text": text.strip()}


def _validate_context(purpose, notes, routing, lead) -> dict:
    """HA/session_rules/hosted_rooms.py:300-316."""
    if not all(isinstance(v, str) for v in (purpose, notes, routing, lead)):
        raise RoomError("purpose, notes, routing and lead_member_id must be strings")
    purpose, notes = " ".join(purpose.split()), notes.strip()
    if len(purpose) > MAX_PURPOSE_CHARS:
        raise RoomError(f"purpose must be at most {MAX_PURPOSE_CHARS} characters")
    if len(notes.encode("utf-8")) > MAX_NOTES_BYTES:
        raise RoomError(f"notes must be at most {MAX_NOTES_BYTES} bytes")
    if routing not in ROUTING_MODES:
        raise RoomError("routing must be 'everyone', 'lead' or 'auto'")
    if routing == "lead" and not lead.strip():
        raise RoomError("lead routing needs a lead_member_id")
    return {"purpose": purpose, "notes": notes, "routing": routing,
            "lead_member_id": lead.strip() if routing == "lead" else ""}


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    return {"none": False, "driver": True, "pace": 1.6, "broadcast": 0, "driving": set(), "posts": 0}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """No rooms until a client creates some (or ``agents team`` seeds two); every room is per profile."""
    return {"rooms": {}, "events": {}, "index": {}, "tasks": {}, "flags": {}, "context": {}}


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(profile)


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _room_view(room: dict, *, idempotent: bool = False, with_seq: bool = True) -> dict:
    """``_room_from_row`` (HA/persistence/sqlite/gateway/hosted_rooms.py:108-118)."""
    out = {"room_id": room["room_id"], "name": room["name"], "members": copy.deepcopy(room["members"]),
           "authority_gateway_id": room["authority_gateway_id"], "authority_epoch": room["authority_epoch"],
           "revision": room["revision"], "created_at": room["created_at"], "updated_at": room["updated_at"],
           "idempotent": idempotent}
    if room.get("disbanded_at") is not None:
        out["disbanded_at"] = room["disbanded_at"]
    if with_seq:
        out["latest_seq"] = room["next_seq"] - 1
    return out


def _event_view(ev: dict, *, idempotent: bool = False) -> dict:
    out = copy.deepcopy(ev)
    out["idempotent"] = idempotent
    return out


def _room(ctx: Ctx, prof, room_id, *, include_disbanded: bool = False) -> dict:
    """``_room_row``: a missing (or, unless asked, disbanded) room → RoomNotFoundError → invalid_params."""
    room_id = _ident(room_id, "room_id")
    room = _st(ctx, prof)["rooms"].get(room_id)
    if room is None or (room.get("disbanded_at") is not None and not include_disbanded):
        raise RoomError("hosted room not found")
    return room


def _changed(ctx: Ctx, room_ids) -> None:
    g = _g(ctx)
    g["broadcast"] += 1
    ctx.emit_global("groups.changed", {"room_ids": sorted(set(room_ids)), "broadcast_id": f"mock:{g['broadcast']}"})


def _append(ctx: Ctx, prof, room: dict, event_id: str, kind: str, actor: dict, payload: dict) -> dict:
    """``append_event``: the next per-room seq; the same event id with the same content replays (idempotent),
    different content → EventConflictError (invalid_params)."""
    st = _st(ctx, prof)
    rid = room["room_id"]
    index = st["index"].setdefault(rid, {})
    events = st["events"].setdefault(rid, [])
    if event_id in index:
        have = events[index[event_id]]
        if have["kind"] != kind or have["actor"] != actor or have["payload"] != payload:
            raise RoomError("event_id already exists with different immutable content")
        return _event_view(have, idempotent=True)
    now = ctx.now()
    ev = {"room_id": rid, "seq": room["next_seq"], "event_id": event_id, "kind": kind, "actor": copy.deepcopy(actor),
          "authority_epoch": room["authority_epoch"], "payload": copy.deepcopy(payload), "created_at": now,
          "idempotent": False}
    room["next_seq"] += 1
    room["updated_at"] = now
    index[event_id] = len(events)
    events.append(ev)
    _changed(ctx, [rid])
    return _event_view(ev)


def _gateway_actor() -> dict:
    return {"kind": "gateway", "id": GATEWAY_ID}


def _system_actor() -> dict:
    return {"kind": "system", "id": "room-control"}


def _seatable(ctx: Ctx, call: Call) -> list:
    """``member_roster(authority, siblings=host_scope)`` (HA/gateway/session_hosted_members.py): a host-scoped socket
    (Capiz's) seats every served profile; a profile-bound one only its own profile."""
    if getattr(call.conn, "host_scope", False):
        return sorted(ctx.profiles())
    return [call.profile.name]


def _new_room(ctx: Ctx, prof, room_id: str, name: str, members: list, *, at: float | None = None) -> dict:
    st = _st(ctx, prof)
    now = ctx.now() if at is None else at
    room = {"room_id": room_id, "name": name, "members": members, "authority_gateway_id": GATEWAY_ID,
            "authority_epoch": 1, "revision": 1, "created_at": now, "updated_at": now, "disbanded_at": None,
            "next_seq": 1}
    st["rooms"][room_id] = room
    st["events"][room_id], st["index"][room_id], st["tasks"][room_id] = [], {}, []
    st["flags"][room_id] = {"hold": False, "outcome": {}}
    return room


# ── turns (the mock's room driver) ────────────────────────────────────────────────────────────

def _member_digest(m: dict) -> str:
    """HA/gateway/hosted_room_discussion.py:595-597."""
    target = json.dumps(m.get("target") or {"kind": "local", "profile": m["profile"]}, separators=(",", ":"),
                        sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(f"{m['member_id']}\0{m['profile']}\0{m['handle']}\0{target}".encode()).hexdigest()[:24]


def _respondents(text: str, members: list) -> list:
    """``resolve_mentions(..., default_all=True)``: handles and profile names (``hermes`` = default when no profile
    is called hermes), case-insensitive; @all / @everyone or no match → every member, in roster order."""
    found = {m.casefold() for m in MENTION_RE.findall(text)}
    if found & {"all", "everyone"}:
        return list(members)
    has_hermes = any(m["profile"].casefold() == "hermes" for m in members)

    def named(m):
        aliases = {m["handle"].casefold(), m["profile"].casefold()}
        if m["profile"].casefold() == "default" and not has_hermes:
            aliases.add("hermes")
        return bool(aliases & found)
    picked = [m for m in members if named(m)]
    return picked or list(members)


def _queue_discussion(ctx: Ctx, prof, room: dict, event: dict) -> int:
    """One task per addressed member, round 0 (HA/gateway/hosted_room_discussion.py:694-715 for the ids)."""
    st = _st(ctx, prof)
    payload = event["payload"]
    members = room["members"]
    chosen = _respondents(payload["text"], members)
    tasks = st["tasks"].setdefault(room["room_id"], [])
    for m in chosen:
        index = members.index(m)
        seed = json.dumps({"discussion_event_id": event["event_id"], "member_id": m["member_id"], "member_index": index,
                           "room_id": room["room_id"], "round_index": 0, "seen_through_seq": event["seq"],
                           "source_event_seq": event["seq"], "thread_id": payload["thread_id"]},
                          separators=(",", ":"), sort_keys=True)
        tasks.append({"task_id": f"dtask:{hashlib.sha256(seed.encode()).hexdigest()[:48]}",
                      "turn_id": f"d{event['seq']}.r0.p{index}.s{event['seq']}.m{_member_digest(m)}",
                      "member_id": m["member_id"], "member_index": index, "round_index": 0,
                      "thread_id": payload["thread_id"], "discussion_event_id": event["event_id"],
                      "seen_through_seq": event["seq"], "status": "queued", "execution_generation": 1,
                      "cancel_generation": 0, "started_at": None, "stopped": False})
    return len(chosen)


def _coords(task: dict) -> dict:
    return {k: task[k] for k in ("discussion_event_id", "member_id", "member_index", "round_index", "task_id",
                                 "thread_id", "turn_id")}


def _member(room: dict, member_id: str) -> dict:
    return next((m for m in room["members"] if m["member_id"] == member_id), {"member_id": member_id,
                                                                              "profile": member_id})


def _reply_text(room: dict, task: dict) -> str:
    """Deterministic, and different for each member of one message (up to six)."""
    h = int(hashlib.sha256(f"{room['room_id']}|{task['discussion_event_id']}".encode()).hexdigest()[:8], 16)
    return REPLIES[(h + task["member_index"] + task["execution_generation"] - 1) % len(REPLIES)]


def _finish(ctx: Ctx, prof, room: dict, task: dict) -> None:
    """End one running turn with the armed outcome (``rooms fail|pass``) or a reply (+ turn.settled)."""
    st = _st(ctx, prof)
    outcome = st["flags"][room["room_id"]]["outcome"].pop(task["member_id"], None)
    coords = _coords(task)
    seen = room["next_seq"] - 1
    gen = task["execution_generation"]
    if outcome == "deferred":
        task["status"] = "deferred"
        _append(ctx, prof, room, f"dterminal:{task['task_id']}:{gen}", "turn.deferred", _gateway_actor(),
                {**coords, "seen_through_seq": seen, "execution_generation": gen, "reason": "member_unconfirmed"})
    elif outcome == "failed":
        task["status"] = "failed"
        _append(ctx, prof, room, f"dterminal:{task['task_id']}:{gen}", "turn.failed", _gateway_actor(),
                {**coords, "seen_through_seq": seen, "error": "The model provider did not answer in time.",
                 "reason_code": "provider_server_error"})
    elif outcome == "passed":
        task["status"] = "settled"
        _append(ctx, prof, room, f"dterminal:{task['task_id']}:{gen}", "turn.settled", _gateway_actor(),
                {**coords, "seen_through_seq": seen, "message_event_id": "", "passed": True})
    else:
        m = _member(room, task["member_id"])
        actor = {"kind": "member", "id": m["member_id"], "profile": m["profile"],
                 **({"display_name": m["display_name"]} if m.get("display_name") else {})}
        reply = _append(ctx, prof, room, f"dreply:{task['task_id']}:{gen}", "message.member", actor,
                        {**coords, "text": _reply_text(room, task)})
        task["status"] = "settled"
        _append(ctx, prof, room, f"dterminal:{task['task_id']}:{gen}", "turn.settled", _gateway_actor(),
                {**coords, "seen_through_seq": reply["seq"], "message_event_id": reply["event_id"], "passed": False})
    ctx.log("NOTE", "room turn ended", room=room["room_id"], status=task["status"])
    _maybe_settle(ctx, prof, room, task["discussion_event_id"])


def _maybe_settle(ctx: Ctx, prof, room: dict, discussion_event_id: str) -> None:
    """``room.activity {settled, silent_round}`` once every turn of the message ended (a deferred one counts: Try
    again follows its own task), never after a Stop (the stop fence ends it)."""
    st = _st(ctx, prof)
    tasks = [t for t in st["tasks"][room["room_id"]] if t["discussion_event_id"] == discussion_event_id]
    if not tasks or any(t["status"] in LIVE for t in tasks) or any(t["stopped"] for t in tasks):
        return
    event_id = f"dactivity:{discussion_event_id}:silent_round"
    if event_id in st["index"].get(room["room_id"], {}):
        return
    thread = tasks[0]["thread_id"]
    _append(ctx, prof, room, event_id, "room.activity", _gateway_actor(),
            {"status": "settled", "reason_code": "silent_round", "thread_id": thread,
             "discussion_event_id": discussion_event_id})


def _kick(ctx: Ctx, prof, room_id: str) -> None:
    key = (prof.name, room_id)
    if key in _g(ctx)["driving"]:
        return
    asyncio.get_running_loop().create_task(_drive(ctx, prof.name, room_id))


async def _drive(ctx: Ctx, prof_name: str, room_id: str) -> None:
    """Run the room's queued turns one at a time (the mock's stand-in for the hosted room driver)."""
    g = _g(ctx)
    key = (prof_name, room_id)
    if key in g["driving"]:
        return
    g["driving"].add(key)
    try:
        while True:
            prof = ctx.profile(prof_name)
            if prof is None or not g["driver"]:
                return
            st = _st(ctx, prof)
            room = st["rooms"].get(room_id)
            if room is None or room.get("disbanded_at") is not None:
                return
            task = next((t for t in st["tasks"].get(room_id, []) if t["status"] == "queued"), None)
            if task is None:
                return
            await ctx.sleep(QUEUE_S)
            if task["status"] != "queued":
                continue
            task["status"], task["started_at"] = "running", ctx.now()
            _changed(ctx, [room_id])
            await ctx.sleep(g["pace"])
            while st["flags"][room_id]["hold"] and task["status"] == "running" and room.get("disbanded_at") is None:
                await asyncio.sleep(0.1)
            if task["status"] != "running" or room.get("disbanded_at") is not None:
                continue
            _finish(ctx, prof, room, task)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # a mock bug must not kill the loop silently
        ctx.log("ERROR", f"room driver crashed: {type(exc).__name__}", room=room_id)
    finally:
        g["driving"].discard(key)


def _status(ctx: Ctx, prof, room: dict) -> dict:
    """``HostedRoomService.status(room_id)`` (HA/tui_gateway/hosted_room_service.py:1282-1323)."""
    g = _g(ctx)
    tasks = _st(ctx, prof)["tasks"].get(room["room_id"], [])
    counts: dict = {}
    for t in tasks:
        counts[t["status"]] = counts.get(t["status"], 0) + 1
    activity = []
    for t in tasks:
        if t["status"] in LIVE:
            row = {"member_id": t["member_id"], "status": t["status"], "thread_id": t["thread_id"],
                   "round_index": t["round_index"]}
            if t["started_at"] is not None:
                row["started_at"] = t["started_at"]
            activity.append(row)
    actions = [{"kind": "retry", "member_id": t["member_id"], "task_id": t["task_id"],
                "execution_generation": t["execution_generation"]} for t in tasks if t["status"] in RETRYABLE]
    return {"running": bool(g["driver"]), "working": bool(activity),
            "blocked": bool(counts.get("indeterminate") or counts.get("stopping")), "counts": counts,
            "pending_actions": actions, "member_activity": activity, "last_error": None, "max_rounds": MAX_ROUNDS,
            "max_continues": MAX_CONTINUES, "routing_modes": list(ROUTING_MODES), "peer_routes": []}


def _stop(ctx: Ctx, prof, room_id, cancel_id) -> int:
    """``stop_room`` (hosted_room_service.py:1058-1075) + ``request_room_stop`` (hosted_rooms.py:473-482)."""
    room = _room(ctx, prof, room_id)
    cancel_id = _ident(cancel_id, "cancel_id")
    _append(ctx, prof, room, f"room-stop:{hashlib.sha256(cancel_id.encode()).hexdigest()[:32]}",
            "room.stop_requested", _gateway_actor(), {"cancel_id": cancel_id})
    count = 0
    for t in _st(ctx, prof)["tasks"].get(room["room_id"], []):
        if t["status"] in LIVE + RETRYABLE:
            t["status"], t["stopped"] = "cancelled", True
            t["cancel_generation"] += 1
            _append(ctx, prof, room, f"dterminal:{t['task_id']}:{t['execution_generation']}:c", "turn.cancelled",
                    _gateway_actor(), {**_coords(t), "seen_through_seq": room["next_seq"] - 1,
                                       "reason": "stop_requested"})
            count += 1
    ctx.log("NOTE", "room stopped", room=room["room_id"], cancelled=count)
    return count


def _receipt(room_id: str, t: dict) -> dict:
    return {"room_id": room_id, "task_id": t["task_id"], "thread_id": t["thread_id"], "turn_id": t["turn_id"],
            "status": t["status"], "execution_generation": t["execution_generation"],
            "cancel_generation": t["cancel_generation"]}


def _attempt(ctx: Ctx, prof, method: str, p: dict) -> dict:
    """``_execution_control.attempt_control`` (session_group_controls.py:395-406)."""
    if (type(p.get("execution_generation")) is not int or p["execution_generation"] < 1
            or not p.get("member_id") or not p.get("task_id")):
        raise RoomError("invalid_params")
    room_id = str(p.get("room_id") or "")
    tasks = _st(ctx, prof)["tasks"].get(room_id, [])
    task = next((t for t in tasks if t["status"] in RETRYABLE and t["task_id"] == p["task_id"]
                 and t["member_id"] == p["member_id"] and t["execution_generation"] == p["execution_generation"]),
                None)
    if task is None:
        raise RoomError("no retryable room task matches task_id")
    room = _st(ctx, prof)["rooms"][room_id]
    if method == "groups.discard":
        task["status"] = "cancelled"
        _append(ctx, prof, room, f"dterminal:{task['task_id']}:{task['execution_generation']}:d", "turn.cancelled",
                _gateway_actor(), {**_coords(task), "seen_through_seq": room["next_seq"] - 1, "reason": "discarded"})
        return {"discarded": True, "task": _receipt(room_id, task)}
    task["execution_generation"] += 1
    task["status"], task["started_at"] = "queued", None
    _changed(ctx, [room_id])
    _kick(ctx, prof, room_id)
    ctx.log("NOTE", "room turn retried", room=room_id, generation=task["execution_generation"])
    return {"retried": True, "task": _receipt(room_id, task)}


# ── verbs ─────────────────────────────────────────────────────────────────────────────────────

def _list_rows(ctx: Ctx, prof, include_disbanded: bool) -> list:
    rows = [r for r in _st(ctx, prof)["rooms"].values() if include_disbanded or r.get("disbanded_at") is None]
    rows.sort(key=lambda r: (-r["updated_at"], r["room_id"]))
    return rows


def _page_args(p: dict) -> tuple[int, int, bool]:
    try:
        limit_raw = p.get("limit", MAX_ROOM_LIST_LIMIT)
        offset_raw = p.get("offset", 0)
        int(limit_raw), int(offset_raw)        # listing() does int() first: a string word is a ValueError
    except (TypeError, ValueError):
        raise RoomError("limit and offset must be integers") from None
    limit = _bounded(limit_raw, f"limit must be between 1 and {MAX_ROOM_LIST_LIMIT}", 1, MAX_ROOM_LIST_LIMIT)
    offset = _bounded(offset_raw, "offset must be a non-negative integer")
    return limit, offset, _flag(p.get("include_disbanded", False))


def _capabilities(ctx: Ctx, call: Call) -> dict:
    return {"protocol_version": PROTOCOL_VERSION, "driver": bool(_g(ctx)["driver"]), "persistent_process": True,
            "authority_gateway_id": GATEWAY_ID,
            "room_link": {"enabled": False, "reason": "gateway_roomlink_secret_unavailable"},
            "features": list(FEATURES), "methods": list(GROUP_METHODS), "max_log_limit": MAX_LOG_LIMIT,
            "seatable_profiles": _seatable(ctx, call)}


def _create(ctx: Ctx, call: Call, p: dict) -> dict:
    """``create`` (session_group_controls.py:288-315) + the store's ``create_room`` (sqlite hosted_rooms.py:646-690)."""
    prof = call.profile
    members = validate_roster(p.get("members"), _seatable(ctx, call))
    _require(p, "room_id", "name", "members")
    room_id = _ident(p["room_id"], "room_id")
    name = _ident(p["name"], "name", MAX_ROOM_NAME_CHARS, pattern=None, invalid="invalid room name")
    st = _st(ctx, prof)
    have = st["rooms"].get(room_id)
    if have is not None:
        if have.get("disbanded_at") is not None:
            raise RoomError("room_id belongs to a disbanded room")
        if have["name"] != name or have["members"] != members:
            raise RoomError("room_id already exists with different state")
        return {"room": _room_view(have, idempotent=True)}
    if sum(1 for r in st["rooms"].values() if r.get("disbanded_at") is None) >= MAX_ACTIVE_ROOMS:
        raise RoomError("This host has too many active Group Chats. Delete one and try again.")
    room = _new_room(ctx, prof, room_id, name, members)
    ctx.log("NOTE", "room created", room=room_id, members=len(members))
    _changed(ctx, [room_id])
    return {"room": _room_view(room, with_seq=False)}


def _send(ctx: Ctx, prof, p: dict) -> dict:
    """``_execution_control.send`` (session_group_controls.py:387-393) + ``HostedRoomService.send`` (1018-1031)."""
    event_id = user_event_id(p.get("event_id"))
    payload = validate_user_payload(p.get("payload"))
    try:
        room = _room(ctx, prof, p.get("room_id"))
    except RoomError as exc:
        raise RoomError(str(exc), admitted=False) from None
    event = _append(ctx, prof, room, event_id, "message.user", {"kind": "user", "id": "desktop"}, payload)
    queued = 0
    if not event["idempotent"]:
        queued = _queue_discussion(ctx, prof, room, event)
        _kick(ctx, prof, room["room_id"])
    ctx.log("NOTE", "room message", room=room["room_id"], length=len(payload["text"]), turns=queued,
            replay=event["idempotent"])
    return {"event": event, "client_event_id": p.get("event_id"), "accepted": True, "driver_started": True}


def _rename(ctx: Ctx, prof, p: dict) -> dict:
    """``rename_room`` (HA/gateway/hosted_rooms.py:408-416; sqlite hosted_rooms.py:692-720)."""
    _require(p, "room_id", "event_id", "name")
    room_id = _ident(p["room_id"], "room_id")
    event_id = _ident(p["event_id"], "event_id")
    name = _ident(p["name"], "name", MAX_ROOM_NAME_CHARS, pattern=None, invalid="invalid room name")
    room = _room(ctx, prof, room_id)
    st = _st(ctx, prof)
    if event_id in st["index"][room_id]:
        ev = _append(ctx, prof, room, event_id, "room.renamed", _system_actor(), {"name": name})
        return {"room": {**_room_view(room, idempotent=True), "event": ev}}
    room["name"] = name
    room["revision"] += 1
    ev = _append(ctx, prof, room, event_id, "room.renamed", _system_actor(), {"name": name})
    return {"room": {**_room_view(room), "event": ev}}


def _members_update(ctx: Ctx, call: Call, p: dict) -> dict:
    """``HostedRoomService.replace_members`` (hosted_room_service.py:971-1009) + the store (sqlite 722-766)."""
    _require(p, "room_id", "event_id", "expected_revision", "members")
    room_id = _ident(p["room_id"], "room_id")
    event_id = f"members:{_ident(p['event_id'], 'event_id')}"
    _ident(event_id, "event_id")
    expected = _bounded(p["expected_revision"], "expected_revision must be a non-negative integer")
    prof = call.profile
    room = _room(ctx, prof, room_id)
    known = {m["profile"] for m in room["members"]}
    members = validate_roster(p["members"], set(_seatable(ctx, call)) | known)
    st = _st(ctx, prof)
    if event_id in st["index"][room_id]:
        have = st["events"][room_id][st["index"][room_id][event_id]]
        if have["kind"] != "room.members_changed" or have["payload"].get("members") != members or \
                have["payload"].get("expected_revision") != expected:
            raise RoomError("event_id already exists with different immutable content")
        return {"room": _room_view(room, idempotent=True)}
    if room["revision"] != expected:
        raise RoomError("This Group Chat changed. Reopen Manage members and try again.",
                        reason="room_membership_conflict")
    if room["members"] == members:
        return {"room": _room_view(room)}
    if any(t["status"] in LIVE + RETRYABLE for t in st["tasks"].get(room_id, [])):
        raise RoomError("Finish the current Group Chat work before editing members.", reason="room_membership_busy")
    previous = room["members"]
    _append(ctx, prof, room, event_id, "room.members_changed", _system_actor(),
            {"previous_members": previous, "members": members, "expected_revision": expected})
    room["members"] = members
    room["revision"] += 1
    return {"room": _room_view(room)}


def _context(ctx: Ctx, prof, p: dict) -> dict:
    """``set_room_context`` (HA/gateway/hosted_room_context.py:62-77; sqlite save_room_settings 781-810)."""
    _require(p, "room_id", "event_id", "purpose", "notes")
    room = _room(ctx, prof, p["room_id"])
    event_id = _ident(p["event_id"], "event_id")
    st = _st(ctx, prof)
    current = st["context"].get(room["room_id"], dict(EMPTY_CONTEXT))
    routing = current["routing"] if p.get("routing") is None else p["routing"]
    lead = current["lead_member_id"] if p.get("lead_member_id") is None else p["lead_member_id"]
    context = _validate_context(p["purpose"], p["notes"], routing, lead)
    if context["routing"] == "lead" and context["lead_member_id"] not in {m["member_id"] for m in room["members"]}:
        raise RoomError("the lead must be a member of this Group Chat")
    ev = _append(ctx, prof, room, event_id, "room.context_set", {"kind": "system", "id": "room-context"}, context)
    if not ev["idempotent"]:
        st["context"][room["room_id"]] = context
    return {"context": dict(context), "event": ev}


def _disband(ctx: Ctx, prof, p: dict) -> dict:
    """``_disband`` (session_group_controls.py:343-373) + the store's ``disband_room`` (sqlite 812-845)."""
    room_id = _ident(p.get("room_id"), "room_id")
    st = _st(ctx, prof)
    room = st["rooms"].get(room_id)
    if room is None:
        raise RoomError("hosted room not found")
    if room.get("disbanded_at") is not None:
        ev_index = st["index"][room_id].get("system:room-disbanded")
        replay = {"room_id": room_id, "disbanded_at": room["disbanded_at"], "idempotent": True}
        if ev_index is not None:
            replay["event"] = _event_view(st["events"][room_id][ev_index], idempotent=True)
        return {"tombstone": replay}
    live = any(t["status"] in LIVE + RETRYABLE for t in st["tasks"].get(room_id, []))
    if _g(ctx)["driver"]:
        if live:
            _stop(ctx, prof, room_id, p.get("cancel_id") or "room-disbanded")
    elif live:
        raise RoomError("runtime_coordination_required", reason="runtime_coordination_required")
    ev = _append(ctx, prof, room, "system:room-disbanded", "room.disbanded", _system_actor(), {"room_id": room_id})
    room["disbanded_at"] = ev["created_at"]
    room["revision"] += 1
    st["flags"][room_id]["hold"] = False
    ctx.log("NOTE", "room disbanded", room=room_id)
    return {"tombstone": {"room_id": room_id, "disbanded_at": room["disbanded_at"], "idempotent": False, "event": ev}}


def _list_all(ctx: Ctx, call: Call, p: dict) -> dict:
    """``_list_all_groups`` (session_group_controls.py:137-180): host scope only; every served profile's rooms."""
    if not getattr(call.conn, "host_scope", False):
        raise RoomError("permission_denied", reason="permission_denied")
    limit, offset, include = _page_args(p)
    newest: dict = {}
    for name, prof in sorted(ctx.profiles().items()):
        for room in _list_rows(ctx, prof, include):
            prev = newest.get(room["room_id"])
            if prev is None or room["updated_at"] > prev["updated_at"]:
                newest[room["room_id"]] = {**_room_view(room), "profile": name}
    ordered = sorted(newest.values(), key=lambda r: (-r["updated_at"], r["room_id"]))
    end = offset + limit
    return {"rooms": ordered[offset:end], "next_offset": end if end < len(ordered) else None,
            "unread_profiles": []}


def _dispatch(ctx: Ctx, call: Call, method: str) -> dict:
    """``dispatch_group_control`` (session_group_controls.py:67-112) then ``_group`` / ``_execution_control``."""
    g = _g(ctx)
    if g["none"]:
        raise ctx.unknown_method(method)
    caps = (getattr(call.conn, "grant", None) or {}).get("capabilities")
    if isinstance(caps, list) and GROUP_METHODS[method] not in caps:
        raise RoomError("permission_denied", reason="permission_denied")
    params = call.params
    if set(params) - (FIELDS[method] | {"profile"}):
        raise RoomError("invalid_params")
    if "profile" in params and not isinstance(params["profile"], str):
        raise RoomError("invalid_params")
    p = {k: v for k, v in params.items() if k != "profile"}
    prof = call.profile
    if method == "groups.peer.invite" or method == "groups.peer.revoke":
        raise RoomError("permission_denied", reason="permission_denied")
    if method == "groups.list_all":
        return _list_all(ctx, call, p)
    if method == "groups.disband":
        p["room_id"] = _ident(p.get("room_id"), "room_id")
    if method in ("groups.attachment.upload", "groups.attachment.download", "groups.peer.register"):
        raise RoomError("runtime_coordination_required", reason="runtime_coordination_required")
    driver = bool(g["driver"])
    if method in EXECUTION:
        if not driver:
            raise RoomError("runtime_coordination_required", reason="runtime_coordination_required",
                            admitted=False if method == "groups.send" else None)
        if not p.get("room_id"):
            raise RoomError("invalid_params")
        if method == "groups.send":
            return _send(ctx, prof, p)
        if method == "groups.stop":
            return {"cancelled": _stop(ctx, prof, p.get("room_id"), p.get("cancel_id") or uuid.uuid4().hex)}
        if method in ("groups.retry", "groups.discard"):
            return _attempt(ctx, prof, method, p)
        if method == "groups.continue":
            _room(ctx, prof, p.get("room_id"))
            raise RoomError("discussion is not paused")
        if (type(p.get("execution_generation")) is not int or p["execution_generation"] < 1
                or p.get("choice") not in {"once", "deny"} or not isinstance(p.get("request_id"), str)
                or not p["request_id"]):
            raise RoomError("invalid_params")
        raise RoomError("room approval is no longer pending", reason="room approval is no longer pending")
    if method == "groups.members.update":
        if not driver or not p.get("room_id"):
            raise RoomError("runtime_coordination_required", reason="runtime_coordination_required")
        return _members_update(ctx, call, p)
    if method == "groups.capabilities":
        return _capabilities(ctx, call)
    if method == "groups.list":
        limit, offset, include = _page_args(p)
        rows = _list_rows(ctx, prof, include)
        page = rows[offset:offset + limit]
        return {"rooms": [_room_view(r) for r in page],
                "next_offset": offset + limit if len(rows) > offset + limit else None}
    if method == "groups.create":
        return _create(ctx, call, p)
    if method == "groups.state":
        _require(p, "room_id")
        room = _room(ctx, prof, p["room_id"], include_disbanded=_flag(p.get("include_disbanded", False)))
        out = {"room": _room_view(room), "change_events": True}
        if room.get("disbanded_at") is None:
            out["context"] = dict(_st(ctx, prof)["context"].get(room["room_id"], EMPTY_CONTEXT))
            if driver:
                out["driver_status"] = _status(ctx, prof, room)
        return out
    if method == "groups.log":
        _require(p, "room_id")
        room_id = _ident(p["room_id"], "room_id")
        since = _bounded(p.get("since_seq", 0), "since_seq must be a non-negative integer")
        limit = _bounded(p.get("limit", 100), f"limit must be between 1 and {MAX_LOG_LIMIT}", 1, MAX_LOG_LIMIT)
        room = _room(ctx, prof, room_id, include_disbanded=_flag(p.get("include_disbanded", False)))
        latest = room["next_seq"] - 1
        if since > latest:
            raise RoomError("since_seq is ahead of the hosted room log")
        events = [_event_view(e) for e in _st(ctx, prof)["events"][room_id] if e["seq"] > since][:limit]
        cursor = events[-1]["seq"] if events else since
        return {"events": events, "cursor": cursor, "latest_seq": latest, "has_more": cursor < latest,
                "authority": {"gateway_id": room["authority_gateway_id"], "epoch": room["authority_epoch"]}}
    if method == "groups.rename":
        return _rename(ctx, prof, p)
    if method == "groups.context":
        return _context(ctx, prof, p)
    if method == "groups.disband":
        return _disband(ctx, prof, p)
    raise ctx.unknown_method(method)                    # pragma: no cover - every GROUP_METHODS verb is handled


# ── exports (agents' team fixture) ────────────────────────────────────────────────────────────

def export_seed_team(ctx: Ctx, profile, rooms: list) -> list:
    """Seed hosted rooms with an invented, settled history on *profile* (the projection owner). ``rooms`` =
    [{room_id, name, members: [(profile, display_name)], script: [(member_or_None, text)], hours_ago}]: a None
    member is the person, every other line a member reply. Returns the rooms with their log for the projection."""
    prof = ctx._prof(profile)
    out = []
    for spec in rooms:
        if spec["room_id"] in _st(ctx, prof)["rooms"]:
            continue
        at = ctx.now() - 3600 * float(spec.get("hours_ago", 1))
        members = [{"member_id": name, "profile": name, "handle": name, "target": {"kind": "local", "profile": name},
                    **({"display_name": title} if title else {})} for name, title in spec["members"]]
        room = _new_room(ctx, prof, spec["room_id"], spec["name"], members, at=at)
        log, user_event, n, times = [], None, 0, {}
        for who, text in spec["script"]:
            n += 1
            if who is None:
                user_event = _append(ctx, prof, room, user_event_id(spec["room_id"] + f"-u{n}"), "message.user",
                                     {"kind": "user", "id": "desktop"}, {"thread_id": "main", "text": text})
                times[user_event["seq"]] = at + n * 60
                log.append({"kind": "user", "member": None, "text": text, "at": at + n * 60})
                continue
            m = _member(room, who)
            seed = (spec["room_id"] + f"|{n}").encode()
            task = {"task_id": f"dtask:{hashlib.sha256(seed).hexdigest()[:48]}",
                    "turn_id": f"d{user_event['seq']}.r0.p{room['members'].index(m)}.s{user_event['seq']}"
                               f".m{_member_digest(m)}",
                    "member_id": who, "member_index": room["members"].index(m), "round_index": 0, "thread_id": "main",
                    "discussion_event_id": user_event["event_id"], "seen_through_seq": user_event["seq"],
                    "status": "settled", "execution_generation": 1, "cancel_generation": 0, "started_at": None,
                    "stopped": False}
            actor = {"kind": "member", "id": who, "profile": who,
                     **({"display_name": m["display_name"]} if m.get("display_name") else {})}
            reply = _append(ctx, prof, room, f"dreply:{task['task_id']}:1", "message.member", actor,
                            {**_coords(task), "text": text})
            settled = _append(ctx, prof, room, f"dterminal:{task['task_id']}:1", "turn.settled", _gateway_actor(),
                              {**_coords(task), "seen_through_seq": reply["seq"],
                               "message_event_id": reply["event_id"], "passed": False})
            times[reply["seq"]], times[settled["seq"]] = at + n * 60, at + n * 60 + 1
            _st(ctx, prof)["tasks"][room["room_id"]].append(task)
            log.append({"kind": "member", "member": who, "text": text, "at": at + n * 60})
        if user_event is not None:
            _maybe_settle(ctx, prof, room, user_event["event_id"])
        for ev in _st(ctx, prof)["events"][room["room_id"]]:
            ev["created_at"] = times.get(ev["seq"], at + n * 60 + 2)
        room["updated_at"] = at + n * 60 + 2
        out.append({"room_id": room["room_id"], "name": room["name"], "members": [m["profile"] for m in members],
                    "log": log})
    ctx.log("NOTE", "team rooms seeded", profile=prof.name, rooms=len(out))
    return out


def export_clear_team(ctx: Ctx, profile, room_ids) -> int:
    prof = ctx._prof(profile)
    st = _st(ctx, prof)
    n = 0
    for rid in room_ids:
        if st["rooms"].pop(rid, None) is not None:
            n += 1
        for key in ("events", "index", "tasks", "flags", "context"):
            st[key].pop(rid, None)
    if n:
        _changed(ctx, room_ids)
    return n


def export_rooms(ctx: Ctx, profile) -> list:
    return [_room_view(r) for r in _list_rows(ctx, ctx._prof(profile), True)]


# ── admin ─────────────────────────────────────────────────────────────────────────────────────

ADMIN_USAGE = ("rooms answering <room_id> [on|off] [profile=] | fail <room_id> <agent> [hard] [profile=] | "
               "pass <room_id> <agent> [profile=] | sync-pending <room_id> [off] [profile=] | none [off] | "
               "driver off|on | pace <seconds> | state")


def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = _g(ctx)
    verb, rest = (args[0] if args else ""), args[1:]
    prof = ctx.profile(kw.get("profile", "default"))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    st = _st(ctx, prof)

    def room_of(room_id):
        room = st["rooms"].get(room_id)
        if room is None or room.get("disbanded_at") is not None:
            raise ValueError(f"no live room {room_id!r} on {prof.name}")
        return room

    if verb == "answering" and len(rest) in (1, 2) and rest[1:] in ([], ["on"], ["off"]):
        room = room_of(rest[0])
        on = rest[1:] != ["off"]
        st["flags"][room["room_id"]]["hold"] = on
        posted = False
        if on and not any(t["status"] in LIVE for t in st["tasks"][room["room_id"]]):
            g["posts"] += 1
            ev = _append(ctx, prof, room, user_event_id(f"mock-answering-{g['posts']}"), "message.user",
                         {"kind": "user", "id": "desktop"},
                         {"thread_id": "main", "text": "Quick check-in: where are we on this?"})
            _queue_discussion(ctx, prof, room, ev)
            posted = True
        _changed(ctx, [room["room_id"]])
        if g["driver"]:
            _kick(ctx, prof, room["room_id"])
        return {"room_id": room["room_id"], "answering": on, "posted": posted}
    if verb in ("fail", "pass") and (len(rest) == 2 or (verb == "fail" and rest[2:] == ["hard"] and len(rest) == 3)):
        room = room_of(rest[0])
        if rest[1] not in {m["member_id"] for m in room["members"]}:
            raise ValueError(f"{rest[1]!r} is not a member of {room['room_id']!r}")
        outcome = "passed" if verb == "pass" else ("failed" if rest[2:] == ["hard"] else "deferred")
        st["flags"][room["room_id"]]["outcome"][rest[1]] = outcome
        return {"room_id": room["room_id"], "member": rest[1], "next_turn": outcome}
    if verb == "sync-pending" and len(rest) in (1, 2) and rest[1:] in ([], ["off"]):
        room = room_of(rest[0])
        pending = rest[1:] != ["off"]
        result = ctx.call_optional("agents.projection_sync", room["room_id"], pending, default=None)
        return {"room_id": room["room_id"], "sync_pending": pending,
                "projection": result if result is not None else "agents not loaded"}
    if verb == "none" and rest in ([], ["off"]):
        g["none"] = rest != ["off"]
        return {"none": g["none"]}
    if verb == "driver" and rest in (["off"], ["on"]):
        g["driver"] = rest == ["on"]
        if g["driver"]:
            for p in ctx.profiles().values():
                for rid, tasks in _st(ctx, p)["tasks"].items():
                    if any(t["status"] == "queued" for t in tasks):
                        _kick(ctx, p, rid)
        return {"driver": g["driver"]}
    if verb == "pace" and len(rest) == 1:
        g["pace"] = max(0.0, min(30.0, float(rest[0])))
        return {"pace": g["pace"]}
    if verb == "state" and not rest:
        out = {}
        for name, p in sorted(ctx.profiles().items()):
            s = _st(ctx, p)
            if s["rooms"]:
                out[name] = {rid: {"name_length": len(r["name"]), "members": [m["member_id"] for m in r["members"]],
                                   "latest_seq": r["next_seq"] - 1, "revision": r["revision"],
                                   "disbanded": r.get("disbanded_at") is not None,
                                   "hold": s["flags"][rid]["hold"], "armed": dict(s["flags"][rid]["outcome"]),
                                   "turns": [t["status"] for t in s["tasks"][rid]]}
                             for rid, r in s["rooms"].items()}
        return {"rooms": out, "none": g["none"], "driver": g["driver"], "pace": g["pace"]}
    raise ValueError(ADMIN_USAGE)


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("seed_team", export_seed_team)
    reg.export("clear_team", export_clear_team)
    reg.export("rooms", export_rooms)

    def verb(name: str):
        # Not in _contracts.py (Stage 3 verbs): kind authority = no generic key check; _dispatch applies the
        # session_group_controls.py closed key set itself, so the refusal carries no ``fields`` (as 1.0.7).
        keys = " ".join(sorted(FIELDS[name] | {"profile"}))

        @reg.rpc(name, kind="authority", params=f"| {keys}")
        def handler(ctx: Ctx, call: Call, _name=name):
            try:
                return _dispatch(ctx, call, _name)
            except RoomError as exc:
                raise _wire(exc) from None
        handler.__doc__ = f"{name}: HA/gateway/session_group_controls.py (see the module docstring)."
        return handler

    for name in GROUP_METHODS:
        verb(name)
