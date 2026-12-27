"""Connections (Apps, Messaging, DM pairing) for the Stage 2 Connections page (P-conn). MCP servers are the
``mcp`` module's. Shapes come from the Hermes 1.0.7 source, read as text (``HA/`` below =
``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``); research doc
``analysis/stage2/connections.md`` §1-5 and §8. Every fixture is invented.

RPC on /api/ws (all ``legacy``: an account owner, which the page sends, reaches the legacy handlers;
``HA/gateway/session_controls.py`` 462-471, ``HA/tui_gateway/ws_legacy_fallback.py`` 154-190). Every verb's
contract allows ``profile`` (``HA/tui_gateway/contracts/common.py`` 254-257). A top-level unknown key answers the
dispatcher's ``4000`` without ``data``; a bad value inside a known key answers the handler's own refusal,
``{code, message, data:{reason}}`` (``HA/tui_gateway/methods_connectors.py`` 19-20, ``connector_refusals.py`` 6-20).
  connectors.catalog        {profile?}                    {connectors:[{slug,name,description,category,logo_url}]}
  connectors.list           {owner:{type:'account'}, profile?}
                            {available, connectors:[{connector,enabled,connected,connection_status,status_reason,
                             gateway_disabled_tools}]}; a closed gate answers {available:false, connectors:[]}
  connectors.accounts       {connector?, profile?}        {accounts:[ConnectorAccountRow]}
  connectors.accounts.rename {connection_id, alias, profile?}   the row; 4041 / 4090 ALIAS_TAKEN
  connectors.accounts.remove {connection_id, profile?}    {connection_id, connector, status:'removed'} (every agent)
  connectors.policy.get     {profile?}                    {layers:[{kind,revision,body}], effective}
  connectors.policy.set     {change, expected_revision, profile?}   {revision, effective}; 4090 POLICY_CONFLICT
  connectors.tools          {slug, refresh?, profile?}    {connector,toolkit_version,etag,fetched_at,source,stale,tools}
  connectors.connect        {owner, connectors[], reconnect?, alias?, connection_id?, profile?}
                            the operation (targets keep connect_url and connection_id); opens or reuses one
                            account operation per (profile, connector, alias, repaired account)
  connectors.operation.status / .wake   {owner, op_id, profile?}   the operation / {status:'ok'}; 4004 once settled
  connection.respond        {owner, op_id, result:{targets?, settled_by?, said?}, profile?}   {status:'ok', settled}
Events (global, session_id ""): ``connection.update`` (every target move and the settlement of an account
operation, connect_url and connection_id stripped, owner {type:'account'}; ``methods_connectors.py`` 407-422),
``platforms.changed`` {} and ``pairing.changed`` {} (``HA/tui_gateway/change_watcher.py`` 711-721, 865-869).

REST (core guards first; ``?profile=`` or a body ``profile`` must name the ticket's home)
  GET    /api/messaging/platforms?profile=          {signature, env_path, gateway_start_command, platforms, available}
  GET    /api/messaging/platforms/signature?profile= {signature}
  PUT    /api/messaging/platforms/{id}?profile=     {enabled?, env{}, clear_env[], profile?}
                                                    {ok, platform, hot_served, live:{applied, state?, detail?}}
  POST   /api/messaging/platforms/{id}/test?profile= {ok, state, message, auth_posture?} (read semantics)
  POST   /api/messaging/catalog/{name}/install?profile=  {ok, plugin_name, platforms, warnings, already_installed?}
                                                    or {ok:false, error, install_command}
  POST   /api/messaging/telegram/onboarding/start   {pairing_id, suggested_username, deep_link, qr_payload, expires_at}
  GET    /api/messaging/telegram/onboarding/{id}    {status:'waiting', expires_at} | {status:'ready', bot_username,
                                                    owner_user_id, expires_at}; 410 expired/claimed; 404; 502
  POST   /api/messaging/telegram/onboarding/{id}/apply?profile=  {ok, platform, bot_username, needs_restart,
                                                    restart_started, restart_action?, restart_pid?, restart_error?,
                                                    restart_busy?} (a real restart of the mock when it starts)
  DELETE /api/messaging/telegram/onboarding/{id}    {ok:true}
  GET    /api/messaging/relay                       {managed_by, portal_url, platforms:[{platform, bot_url, accounts}]}
                                                    launch profile only; 503/409 {detail:{code, message}}
  GET    /api/pairing?profile=                      {pending:[...], approved:[...]} (prunes codes older than 1 h)
  POST   /api/pairing/approve {platform, request_id|code, profile?}   {ok, user:{user_id, user_name}}; 404; 429
  POST   /api/pairing/revoke  {platform, user_id, profile?}           {ok:true}; 404
  POST   /api/pairing/clear-pending?profile=        {ok, cleared}
Mock-only public pages (GET /mock/* needs no ticket; a browser sends no Origin on a top-level GET)
  /mock/connections/vendor/{op_id}?target=        the "vendor sign-in" page a connect_url opens (Approve/Deny/Expire)
  /mock/connections/vendor/{op_id}/{approve|deny|expire}?target=   decides that account (the watcher then moves the row)
  /mock/connections/telegram/{pairing_id}[/ready]  the Telegram deep link's page; /ready finishes the bot setup
  /mock/connections/logo/{slug}.png                a small PNG per catalog row (logo_url points here, never outbound)

Admin (``mock-admin "connections <verb> …"``; logged as ``ADMIN s2 connections …``)
  connectors ok|unavailable|needs-auth|token-rejected|no-member-layer|org-required|org-denied|upstream-fail
             [profile=]   unavailable: the gate is closed (list available:false, others 4031), per profile with
             profile=, else for every agent; needs-auth: no Nous sign-in (public catalog, [] lists, policy 4032; a
             connect makes a guest identity and ends this mode); token-rejected: every account call 4032;
             no-member-layer: policy has no member layer (tools writes refused, rules read-only); org-required:
             policy 4090 ORG_REQUIRED; org-denied: 4030; upstream-fail: 5034 *_UNAVAILABLE; ok: all back to normal
  connectors policy unrestricted|allow|deny|deny-all     the organisation layer's mode
  connectors policy-conflict                     another writer changes the member layer (the held revision is stale)
  connectors many <n>                            n extra catalog rows
  connect <slug> manual|auto|refused|active      how the next mints for that app go (default manual: waits for the
                                                 vendor page or connect-complete)
  connect-delay <s> / connect-tick <s>           mint delay (default 0.4) / watcher tick (default 1.0), both × --speed
  connect-complete <op|latest> connected|failed|expired [target=<slug>]   decide the account(s), wake the operation
  deadline <op|latest>                           the operation's deadline passes now (settles 'deadline')
  platform <id> connected|error|disconnected|retrying|pending_restart|disabled|not_configured [profile=]
  gateway running|stopped|startup_failed         the gateway liveness every card reports
  live-apply <id|*> pending|connected|unavailable|none [profile=]   what the next save's live apply answers
  heartbeat [every <s>|off]                      the 60 s gateway_state.json re-stamp: default's signature moves and
                                                 platforms.changed fires even though nothing changed
  signature-bump [profile=] / locked on|off / lazy-installs on|off [profile=]
  catalog-install <name> ok|fail|slow|warn       the next install of that catalog platform
  relay none|connector|portal|unknown|down|not-provisioned|refused
  pairing add-pending [n] [platform=] [profile=] new DM requests (returns their codes; at most 3 pending per platform)
  pairing lockout <platform> [profile=]          the code path is locked out (approve by code answers 429)
  telegram waiting|ready|expired|claimed [<pairing_id>] / telegram auto <polls> / telegram down on|off /
  telegram start-fail on|off
  restart-busy on|off / restart-fail on|off      what the Telegram apply's gateway restart answers
Fixtures: one Nous account (shared by every agent, as in Hermes): 8 catalog apps (4 with a mock logo), 6 accounts
(two named accounts on one app, one retired, one expired, one failed), org + member policy layers. Per agent:
the "available to this agent" switch (default blocks "chat", bumble blocks "crm" and "code-host"), 12 platform
cards (default: connected, Setup needed, Start failed, retrying, restart needed, off; bumble: mirrored API server
and webhooks, Telegram connected with a home channel, WeChat connected, paused WhatsApp, QQ Bot setup needed),
catalog platforms to add (default can install, bumble has lazy installs off), pairing (default: 1 pending, 1
legacy row without a request id, 1 expired that the first read prunes, 2 approved; bumble: 1 approved).
Empty mode: catalog and platform cards stay (Hermes always ships them), no accounts, only the API server on,
nothing paired. Secrets are stored masked ("•••• (len N)") and shown as «redacted:…» sentinels; logs carry key
names and lengths only.

Exports: ``connections.restart_busy(profile)`` (would a config-save restart be refused now),
``connections.pending_pairing(profile)`` (pending DM requests, no pruning), ``connections.platform_states(profile)``
(``{platform id: card state}``).

Fidelity notes: ``platforms.changed`` follows the launch home only (``change_watcher.py`` 126-129, 865-869): a
write to default fires it; a write to bumble moves bumble's signature but fires nothing unless a gateway
runtime record moved (live apply, restart), which lives in the launch home's gateway_state.json. Account
connect replies keep connect_url; the broadcasts never carry it. The session-owned connector path (chat
cards, served by the session authority) is not modelled: an owner of type ``session`` answers 4001 NOT_OWNER.
WhatsApp onboarding and relay link/unlink are not served (read-only in Stage 2).
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import html
import re
import struct
import zlib
from datetime import datetime, timezone
from urllib.parse import quote

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "connections"

# ─────────────────────────────────────────────────────────────────────────────────────────────
# Constants from the 1.0.7 source
# ─────────────────────────────────────────────────────────────────────────────────────────────

# HA/tui_gateway/contracts/connectors.py 14-16, 359
_SLUG = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
_ALIAS = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
_ULID = re.compile(r"^[0-7][0-9A-HJKMNP-TV-Z]{25}$")
_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

OPERATION_DEADLINE_SECONDS = 600.0     # HA/tools/connectors/operation.py 19
PREPARE_WAIT_SECONDS = 31.0            # HA/tools/connectors/account.py 18
WATCH_TICK_SECONDS = 1.0               # HA/tools/connectors/managed.py 23

# HA/tui_gateway/connector_refusals.py 6-20 (code, reason, message)
INVALID_PARAMS = (4000, "INVALID_PARAMS", "Connector parameters are invalid.")
INVALID_ANSWER = (4002, "INVALID_ANSWER", "Connection answer is invalid.")
UNKNOWN_OPERATION = (4004, "UNKNOWN_OPERATION", "No open operation with that op_id.")
UNKNOWN_TARGET = (4004, "UNKNOWN_TARGET", "No such target on the open operation.")
REQUEST_FAILED = (5034, "CONNECTOR_REQUEST_FAILED", "Connector request failed. Try again explicitly.")
LINK_STILL_VALID = (4002, "LINK_STILL_VALID", "Reopen the stored link.")
SETTLED_REFUSAL = (4002, "REISSUE_REFUSED", "The operation has settled.")
MIXED_KINDS = (4000, "INVALID_PARAMS", "One target kind per request.")
# HA/tui_gateway/methods_connectors.py 65-81
NOT_OWNER = (4001, "NOT_OWNER", "session not found or not owned by this transport")
GATE_CLOSED = (4031, "CONNECTORS_UNAVAILABLE", "Connectors are not available.")
# HA/tui_gateway/connector_refusals.py 23-29, methods_connectors_account.py 320-342
NEEDS_AUTH = (4032, "NEEDS_NOUS_AUTH", "Sign in to use connectors.")
ORG_DENIED = (4030, "ORG_ACCESS_DENIED", "This account cannot manage connectors for this organization.")
FORBIDDEN = (4030, "FORBIDDEN_SCOPE", "Connector policy cannot be changed for this member.")
ORG_REQUIRED = (4090, "ORG_REQUIRED", "Select an organization to manage connector rules.")
POLICY_CONFLICT = (4090, "POLICY_CONFLICT", "Connector policy changed. Refresh and try again.")
INVALID_POLICY = (4000, "INVALID_POLICY", "Connector policy change is invalid.")

# Target moves (HA/tools/connectors/contract.py 54-60): (from, to) -> the only actor allowed.
_TRANSITIONS = {
    ("pending", "initiated"): "backend_watcher", ("pending", "failed"): "backend_watcher",
    ("pending", "skipped"): "user",
    ("initiated", "connected"): "backend_watcher", ("initiated", "failed"): "backend_watcher",
    ("initiated", "expired"): "clock", ("initiated", "skipped"): "user",
    ("failed", "initiated"): "user", ("failed", "skipped"): "user",
    ("expired", "initiated"): "user", ("expired", "skipped"): "user",
}
_RESOLVED = ("connected", "skipped")
# Account read outcomes (HA/tools/connectors/managed.py 31-39)
_ACCOUNT_OUTCOME = {"active": ("connected", "backend_watcher"), "failed": ("failed", "backend_watcher"),
                    "revoked": ("failed", "backend_watcher"), "inactive": ("failed", "backend_watcher"),
                    "expired": ("expired", "clock")}

# HA/hermes_cli/web_routers/_common.py 178-189
REDACTED_WRITE_DETAIL = "Refusing to save a redacted credential preview; re-enter the full secret to replace it."
# HA/hermes_cli/web_routers/messaging.py 1169 (platform states after which a restart changes nothing)
_LIVE_SETTLED = ("connected", "retrying", "disabled", "not_configured", "shared", None)
_LISTENER_MIRRORS = ("api_server", "webhook")    # gateway.config.SHARED_LISTENER_MIRROR_PLATFORMS
_ALLOWLIST_KEY = re.compile(r"_ALLOWED(?:_[A-Z]+)?$")   # messaging.py 129
# HA/hermes_cli/catalog_platform_listing.py 28, 32-35
_RESTART_HINT = "{name} is installed; restart Hermes to load it in this window."
LAZY_OFF = "lazy_installs_off"
_BLOCKED_SENTENCES = {LAZY_OFF: "security.allow_lazy_installs is off, so Hermes does not install plugins from setup."}
# HA/hermes_cli/web_routers/messaging.py 836-837
_TG_NOT_FOUND = "Telegram setup session was not found. Start a new setup."
_TG_INCOMPLETE = "Telegram setup service returned an incomplete response."
# HA/gateway/pairing.py 32-36
CODE_TTL_SECONDS = 3600
MAX_PENDING_PER_PLATFORM = 3
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_SECONDS = 3600
# gateway/relay/link.py 159-164 default portal (https://portal.nousresearch.com/agents); the mock answers an .invalid
# host so a click in a test run opens nothing real.
PORTAL_AGENTS_URL = "https://portal.example.invalid/agents"

# ─────────────────────────────────────────────────────────────────────────────────────────────
# Invented fixtures
# ─────────────────────────────────────────────────────────────────────────────────────────────

# Hosted apps (generic names; the real catalog comes from the Nous portal). (slug, name, category, logo, desc)
CATALOG = [
    ("mail", "Mail", "Communication", True, "Read, sort and draft email from your inbox."),
    ("calendar", "Calendar", "Productivity", True, "See your schedule and add or move events."),
    ("files", "Files", "Storage", True, "Find, read and share documents in your cloud drive."),
    ("notes", "Notes", "Productivity", False, "Search and update your notebook pages."),
    ("tasks", "Tasks", "Productivity", False, "Keep to-do lists and projects up to date."),
    ("crm", "Sales CRM", "Sales", False, "Look up contacts, deals and follow-ups."),
    ("chat", "Team Chat", "Communication", True, "Post and read messages in team channels."),
    ("code-host", "Code Host", "Developer", False, "Browse repositories, issues and pull requests."),
]
_LOGO_RGB = {"mail": (0xD9, 0x4F, 0x3D), "calendar": (0x3B, 0x7D, 0xD8), "files": (0x2E, 0x9E, 0x6B),
             "chat": (0x8E, 0x5C, 0xD6)}

# Tools per app: (tool slug, name, facet, flags). flags: d = deprecated, n = no_auth
_TOOLS = {
    "mail": [("mail_search", "Search mail", "read", ""), ("mail_read_thread", "Read a thread", "read", ""),
             ("mail_list_labels", "List labels", "read", "n"), ("mail_draft", "Write a draft", "write", ""),
             ("mail_send", "Send a message", "write", ""), ("mail_delete_message", "Delete a message", "destructive", ""),
             ("mail_legacy_export", "Export (old)", "unclassified", "d")],
    "calendar": [("calendar_list_events", "List events", "read", ""), ("calendar_free_busy", "Find free time", "read", ""),
                 ("calendar_create_event", "Create an event", "write", ""),
                 ("calendar_delete_event", "Delete an event", "destructive", "")],
    "files": [("files_search", "Search files", "read", ""), ("files_read", "Read a file", "read", ""),
              ("files_upload", "Upload a file", "write", ""), ("files_share", "Share a file", "write", ""),
              ("files_trash", "Move to trash", "destructive", "")],
    "notes": [("notes_search", "Search pages", "read", ""), ("notes_append", "Add to a page", "write", "")],
    "tasks": [("tasks_list", "List tasks", "read", ""), ("tasks_add", "Add a task", "write", ""),
              ("tasks_complete", "Complete a task", "write", ""), ("tasks_delete", "Delete a task", "destructive", "")],
    "crm": [("crm_find_contact", "Find a contact", "read", ""), ("crm_log_call", "Log a call", "write", "")],
    "chat": [("chat_read_channel", "Read a channel", "read", ""), ("chat_post", "Post a message", "write", ""),
             ("chat_ping", "Check the connection", "unclassified", "n")],
    "code-host": [("code_list_repos", "List repositories", "read", ""), ("code_open_issue", "Open an issue", "write", ""),
                  ("code_close_issue", "Close an issue", "write", "")],
}

# Accounts on the shared Nous account: (id, connector, status, alias, label, disabled, reason, days ago)
ACCOUNTS = [
    ("ca_mock_mail_work", "mail", "active", "work", "sam@example.com", False, None, 40),
    ("ca_mock_mail_home", "mail", "active", "home", "sam.family@example.org", False, None, 25),
    ("ca_mock_mail_old", "mail", "inactive", None, "sam.old@example.net", True, "Replaced by a newer sign-in", 90),
    ("ca_mock_cal_main", "calendar", "expired", None, "sam@example.com", False, "The sign-in has expired", 60),
    ("ca_mock_files_main", "files", "active", None, "sam@example.com", False, None, 12),
    ("ca_mock_tasks_main", "tasks", "failed", None, "sam@example.com", False, "The app refused access", 3),
]

# Messaging platforms. env rows: (key, prompt, description, is_password, advanced)
def _env(key, prompt, description="", password=False, advanced=False):
    return (key, prompt, description, password, advanced)


PLATFORMS = {
    "api_server": dict(name="API server", description="An OpenAI-style endpoint other apps on this Mac can talk to.",
                       env=[_env("API_SERVER_KEY", "Access key", "Apps send this key with every request.", True),
                            _env("API_SERVER_PORT", "Port", "Leave empty for the default port.", advanced=True)],
                       required=[], builtin=True, authz=None),
    "telegram": dict(name="Telegram", description="Talk to your agent through a Telegram bot, in private chats or groups.",
                     env=[_env("TELEGRAM_BOT_TOKEN", "Bot token", "The token Telegram gives you for your bot.", True),
                          _env("TELEGRAM_ALLOWED_USERS", "Allowed user IDs", "Numeric Telegram user IDs."),
                          _env("TELEGRAM_PROXY", "Proxy URL", "Only needed on restricted networks.", advanced=True)],
                     required=["TELEGRAM_BOT_TOKEN"], authz=("TELEGRAM_ALLOWED_USERS", "TELEGRAM_ALLOW_ALL_USERS")),
    "discord": dict(name="Discord", description="Bring your agent into a Discord server or direct messages.",
                    env=[_env("DISCORD_BOT_TOKEN", "Bot token", "From the bot page of your Discord application.", True),
                         _env("DISCORD_ALLOWED_USERS", "Allowed user IDs", "Discord user IDs.")],
                    required=["DISCORD_BOT_TOKEN"], authz=("DISCORD_ALLOWED_USERS", "DISCORD_ALLOW_ALL_USERS")),
    "slack": dict(name="Slack", description="Mention your agent in Slack channels or send it a direct message.",
                  env=[_env("SLACK_BOT_TOKEN", "Bot token", "Starts with the bot prefix Slack shows.", True),
                       _env("SLACK_APP_TOKEN", "App token", "Needed for socket mode.", True),
                       _env("SLACK_ALLOWED_USERS", "Allowed member IDs", "Slack member IDs.")],
                  required=["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"], authz=("SLACK_ALLOWED_USERS", "SLACK_ALLOW_ALL_USERS")),
    "whatsapp": dict(name="WhatsApp", description="Reach your agent from WhatsApp through a linked phone.",
                     env=[_env("WHATSAPP_MODE", "Mode", "bot or self-chat."),
                          _env("WHATSAPP_ALLOWED_USERS", "Allowed numbers", "Phone numbers with country code.")],
                     required=["WHATSAPP_MODE"], authz=("WHATSAPP_ALLOWED_USERS", "WHATSAPP_ALLOW_ALL_USERS")),
    "signal": dict(name="Signal", description="Message your agent from Signal through a local Signal service.",
                   env=[_env("SIGNAL_ACCOUNT", "Account number", "The number the service is registered with."),
                        _env("SIGNAL_HTTP_URL", "Service URL", "Where the Signal service listens."),
                        _env("SIGNAL_ALLOWED_USERS", "Allowed numbers", "Phone numbers with country code.")],
                   required=["SIGNAL_ACCOUNT", "SIGNAL_HTTP_URL"], authz=("SIGNAL_ALLOWED_USERS", "SIGNAL_ALLOW_ALL_USERS")),
    "email": dict(name="Email", description="Send your agent an email and get the answer back by email.",
                  env=[_env("EMAIL_ADDRESS", "Address", "The mailbox your agent reads."),
                       _env("EMAIL_PASSWORD", "Password", "An app password is best.", True),
                       _env("EMAIL_IMAP_HOST", "IMAP server", "For example imap.example.com."),
                       _env("EMAIL_ALLOWED_USERS", "Allowed senders", "Addresses that may write to your agent.")],
                  required=["EMAIL_ADDRESS", "EMAIL_PASSWORD", "EMAIL_IMAP_HOST"],
                  authz=("EMAIL_ALLOWED_USERS", "EMAIL_ALLOW_ALL_USERS")),
    "matrix": dict(name="Matrix", description="Join Matrix rooms or chat with your agent one to one.",
                   env=[_env("MATRIX_HOMESERVER", "Homeserver", "The address of your homeserver."),
                        _env("MATRIX_ACCESS_TOKEN", "Access token", "For the account your agent uses.", True),
                        _env("MATRIX_ALLOWED_USERS", "Allowed users", "Full Matrix user IDs.")],
                   required=["MATRIX_HOMESERVER", "MATRIX_ACCESS_TOKEN"],
                   authz=("MATRIX_ALLOWED_USERS", "MATRIX_ALLOW_ALL_USERS")),
    "homeassistant": dict(name="Home Assistant", description="Let your agent hear from and talk to your smart home.",
                          env=[_env("HASS_URL", "Server URL", "Where Home Assistant runs."),
                               _env("HASS_TOKEN", "Long-lived token", "Made on your Home Assistant profile page.", True)],
                          required=["HASS_URL", "HASS_TOKEN"], authz=None),
    "webhook": dict(name="Webhooks", description="Start your agent from other services with a web address.",
                    env=[_env("WEBHOOK_SECRET", "Signing secret", "Callers sign requests with it.", True)],
                    required=[], builtin=True, authz=None),
    "weixin": dict(name="WeChat", description="Chat with your agent from WeChat through an official account.",
                   env=[_env("WEIXIN_APP_ID", "App ID", "From your official account settings."),
                        _env("WEIXIN_APP_SECRET", "App secret", "Shown once in the account settings.", True),
                        _env("WEIXIN_ALLOWED_USERS", "Allowed users", "WeChat user IDs.")],
                   required=["WEIXIN_APP_ID", "WEIXIN_APP_SECRET"], authz=("WEIXIN_ALLOWED_USERS", "WEIXIN_ALLOW_ALL_USERS")),
    "qqbot": dict(name="QQ Bot", description="Run your agent as a QQ bot for friends and groups.",
                  env=[_env("QQBOT_APP_ID", "App ID", "From the QQ bot console."),
                       _env("QQBOT_APP_SECRET", "App secret", "From the QQ bot console.", True)],
                  required=["QQBOT_APP_ID", "QQBOT_APP_SECRET"], authz=None),
}
PLATFORM_ORDER = list(PLATFORMS)

# Catalog platforms to add (invented chat apps). name -> (title, badge, summary, disclosure, platform card)
CATALOG_PLATFORMS = {
    "beacon-sms": ("Beacon SMS", "verified", "Text your agent from any phone through an SMS relay.",
                   "Installs a community-reviewed plugin that sends messages through the relay you choose.",
                   dict(name="Beacon SMS", description="Text your agent from any phone.",
                        env=[_env("BEACON_SMS_KEY", "Relay key", "From your relay account.", True),
                             _env("BEACON_SMS_ALLOWED_USERS", "Allowed numbers", "Phone numbers with country code.")],
                        required=["BEACON_SMS_KEY"], authz=("BEACON_SMS_ALLOWED_USERS", "BEACON_SMS_ALLOW_ALL_USERS"))),
    "lantern": ("Lantern Rooms", "official", "Bring your agent into Lantern chat rooms.",
                "Installs the official Lantern plugin and its small Python dependency.",
                dict(name="Lantern Rooms", description="Join Lantern rooms and answer when mentioned.",
                     env=[_env("LANTERN_TOKEN", "Bot token", "Made in the Lantern admin panel.", True)],
                     required=["LANTERN_TOKEN"], authz=None)),
    "parley": ("Parley", "verified", "Chat with your agent in Parley, one to one or in groups.",
               "Installs a reviewed plugin from its pinned source and turns it on for this agent.",
               dict(name="Parley", description="Answer direct messages and group mentions in Parley.",
                    env=[_env("PARLEY_BOT_TOKEN", "Bot token", "From Parley's developer settings.", True),
                         _env("PARLEY_ALLOWED_USERS", "Allowed user IDs", "Parley user IDs.")],
                    required=["PARLEY_BOT_TOKEN"], authz=("PARLEY_ALLOWED_USERS", "PARLEY_ALLOW_ALL_USERS"))),
    "tincan": ("Tincan", "official", "A lightweight messenger for households and small teams.",
               "Installs the official Tincan plugin from its pinned source.",
               dict(name="Tincan", description="Use your agent from Tincan chats.",
                    env=[_env("TINCAN_API_KEY", "API key", "From Tincan's settings.", True)],
                    required=["TINCAN_API_KEY"], authz=None)),
}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Small helpers
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds")


def _hex(*keys, n: int = 12) -> str:
    return hashlib.sha256("/".join(map(str, ("connections",) + keys)).encode()).hexdigest()[:n]


def _ulid(g: dict) -> str:
    """A deterministic ULID-shaped revision (``^[0-7][0-9A-HJKMNP-TV-Z]{25}$``)."""
    g["rev_counter"] += 1
    h = int(hashlib.sha256(f"connections/rev/{g['rev_counter']}".encode()).hexdigest(), 16)
    return "01J" + "".join(_CROCKFORD[(h >> (5 * i)) & 31] for i in range(23))


def _png(rgb: tuple, size: int = 32) -> bytes:
    """A tiny solid PNG (stdlib only), the mock's stand-in for a portal logo."""
    raw = b"".join(b"\x00" + bytes(rgb) * size for _ in range(size))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def _sentinel(stored: str) -> str:
    """The display-only «redacted:…» preview (messaging.py 257 via _common.py 185-189); never derived from a value."""
    m = re.search(r"len (\d+)", stored or "")
    return f"«redacted:mock…(len {m.group(1) if m else '?'})»"


def _cerr(ctx: Ctx, refusal: tuple, message: str | None = None):
    """A connector refusal: ``{code, message, data:{reason}}`` (methods_connectors.py 19-20)."""
    code, reason, default = refusal
    return ctx.rpc_error(code, message or default, {"reason": reason})


class _Bad(Exception):
    """A value the handler's pydantic model would refuse."""


def _check(cond) -> None:
    if not cond:
        raise _Bad()


def _profile_ok(params: dict) -> None:
    _check(params.get("profile") is None or isinstance(params.get("profile"), str))


def _owner(value) -> dict:
    """``ConnectorOwner`` (contracts/common.py 260-269): {type:'account'} or {type:'session', session_id}."""
    _check(isinstance(value, dict))
    if value.get("type") == "account":
        _check(set(value) == {"type"})
        return {"type": "account"}
    _check(value.get("type") == "session" and set(value) <= {"type", "session_id"})
    _check(isinstance(value.get("session_id"), str) and value["session_id"])
    return dict(value)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# State
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _catalog_rows(empty: bool) -> list:
    return [{"slug": s, "name": n, "description": d, "category": c, "logo": logo} for s, n, c, logo, d in CATALOG]


def seed_global(ctx: Ctx, *, empty: bool):
    """The Nous account (shared by every agent): catalog, accounts, policy; plus the scenario switches."""
    now = ctx.now()
    g = {"rev_counter": 0, "op_counter": 0, "account_counter": 0, "pairing_counter": 0,
         "catalog": _catalog_rows(empty), "accounts": [], "mode": "ok", "gate_closed_all": False,
         "no_member_layer": False, "connect_outcome": {}, "connect_delay": 0.4, "tick": WATCH_TICK_SECONDS,
         "latest_op": None, "gateway": "running", "relay": "none", "locked": False, "catalog_install": {},
         "restart_busy": False, "restart_fail": False, "heartbeat_every": 0.0, "heartbeat_gen": 0,
         "telegram": {"pairings": {}, "counter": 0, "auto": 0, "down": False, "start_fail": False, "latest": None}}
    if not empty:
        for cid, connector, status, alias, label, disabled, reason, days in ACCOUNTS:
            g["accounts"].append({"connection_id": cid, "connector": connector, "status": status,
                                  "status_reason": reason, "label": label, "alias": alias,
                                  "active": status == "active" and not disabled, "disabled": disabled,
                                  "created_at": _iso(now - days * 86400), "updated_at": _iso(now - days * 43200)})
    org = {"kind": "org", "revision": _ulid(g),
           "body": {"mode": "deny", "disabled_connectors": ["code-host"], "tools": {}, "tags": None}}
    member = {"kind": "member", "revision": _ulid(g),
              "body": {"mode": "deny", "disabled_connectors": [],
                       "tools": {} if empty else {"mail": ["mail_delete_message"]}, "tags": None}}
    g["policy"] = {"layers": [org, member], "effective_rev": _ulid(g), "issued_at": now}
    return g


def _platform_entry(pid: str, spec: dict) -> dict:
    return {"id": pid, "spec": spec, "env": {}, "enabled": None, "home_channel": None, "runtime": {}}


def _put_env(ctx: Ctx, card: dict, key: str, value: str) -> None:
    """Store one value: list fields (IDs, not secrets) as they are, everything else masked."""
    card["env"][key] = value if _ALLOWLIST_KEY.search(key) else ctx.mask(value)


def _seed_platforms(ctx: Ctx, profile, empty: bool) -> list:
    cards = {pid: _platform_entry(pid, spec) for pid, spec in PLATFORMS.items()}
    now = ctx.now()
    host = profile.name == "default"
    if host:
        cards["api_server"].update(enabled=True, runtime={"state": "connected", "updated_at": _iso(now - 7200)})
        _put_env(ctx, cards["api_server"], "API_SERVER_KEY", "mock-api-server-key-0001")
    else:
        # A served secondary: the default's shared listener mirrors api_server and webhook (messaging.py 262-267).
        for pid in _LISTENER_MIRRORS if not empty else ("api_server",):
            cards[pid]["runtime"] = {"state": "connected", "mirrored_from": "default", "updated_at": _iso(now - 7200)}
    if empty:
        return [cards[pid] for pid in PLATFORM_ORDER]
    if host:
        tg = cards["telegram"]
        tg["enabled"] = True
        _put_env(ctx, tg, "TELEGRAM_ALLOWED_USERS", "40000010")
        dc = cards["discord"]
        dc["enabled"] = True
        _put_env(ctx, dc, "DISCORD_BOT_TOKEN", "mock-discord-bot-token-value")
        _put_env(ctx, dc, "DISCORD_ALLOWED_USERS", "50000011")
        dc["runtime"] = {"state": "fatal", "error_code": "auth_failed",
                         "error_message": "Discord did not accept the bot token.", "updated_at": _iso(now - 1800)}
        sl = cards["slack"]
        sl["enabled"] = True
        _put_env(ctx, sl, "SLACK_BOT_TOKEN", "mock-slack-bot-token")
        _put_env(ctx, sl, "SLACK_APP_TOKEN", "mock-slack-app-token")
        sl["runtime"] = {"state": "retrying", "error_code": "network",
                         "error_message": "Lost the connection; trying again.", "updated_at": _iso(now - 300)}
        sg = cards["signal"]
        sg["enabled"] = True
        _put_env(ctx, sg, "SIGNAL_ACCOUNT", "+15550100200")
        _put_env(ctx, sg, "SIGNAL_HTTP_URL", "http://127.0.0.1:8099")
        em = cards["email"]
        em["enabled"] = False
        _put_env(ctx, em, "EMAIL_ADDRESS", "agent@example.com")
        ha = cards["homeassistant"]
        ha["enabled"] = True
        _put_env(ctx, ha, "HASS_URL", "http://homeassistant.local:8123")
        _put_env(ctx, ha, "HASS_TOKEN", "mock-home-assistant-token")
        ha["home_channel"] = {"platform": "homeassistant", "chat_id": "living-room", "name": "Living room"}
        ha["runtime"] = {"state": "connected", "updated_at": _iso(now - 5400)}
        cards["webhook"]["enabled"] = False
    elif profile.name == "bumble":
        tg = cards["telegram"]
        tg["enabled"] = True
        _put_env(ctx, tg, "TELEGRAM_BOT_TOKEN", "mock-telegram-token-for-bumble")
        _put_env(ctx, tg, "TELEGRAM_ALLOWED_USERS", "40000020,40000021")
        tg["home_channel"] = {"platform": "telegram", "chat_id": "-1009000000001", "name": "Family group"}
        tg["runtime"] = {"state": "connected", "updated_at": _iso(now - 3600)}
        wx = cards["weixin"]
        wx["enabled"] = True
        _put_env(ctx, wx, "WEIXIN_APP_ID", "wxmock0000000001")
        _put_env(ctx, wx, "WEIXIN_APP_SECRET", "mock-weixin-secret-value")
        wx["runtime"] = {"state": "connected", "updated_at": _iso(now - 3000)}
        wa = cards["whatsapp"]
        wa["enabled"] = True
        _put_env(ctx, wa, "WHATSAPP_MODE", "bot")
        wa["runtime"] = {"state": "paused", "error_code": "phone_offline",
                         "error_message": "The linked phone is offline.", "updated_at": _iso(now - 900)}
        qq = cards["qqbot"]
        qq["enabled"] = True
        _put_env(ctx, qq, "QQBOT_APP_ID", "1029384756")
    return [cards[pid] for pid in PLATFORM_ORDER]


def _seed_pairing(ctx: Ctx, profile, empty: bool) -> dict:
    now = ctx.now()
    out = {"pending": [], "approved": [], "failed": {}, "lockout": {}}
    if empty:
        return out
    if profile.name == "default":
        out["pending"] = [
            {"request_id": _hex("pair", "default", 1, n=16), "platform": "telegram", "user_id": "40000001",
             "user_name": "Alex", "created_at": now - 12 * 60, "code_secret": "KX7M2PQR"},
            {"request_id": "", "platform": "discord", "user_id": "50000002", "user_name": "Robin",
             "created_at": now - 30 * 60, "code_secret": ""},          # legacy pre-hash entry (pairing.py 599-602)
            {"request_id": _hex("pair", "default", 3, n=16), "platform": "telegram", "user_id": "40000003",
             "user_name": "Casey", "created_at": now - 75 * 60, "code_secret": "ZT4N8WQA"},   # expired: pruned on read
        ]
        out["approved"] = [
            {"platform": "telegram", "user_id": "40000010", "user_name": "Sam", "approved_at": now - 8 * 86400},
            {"platform": "discord", "user_id": "50000011", "user_name": "Kim", "approved_at": now - 3 * 86400},
        ]
    elif profile.name == "bumble":
        out["approved"] = [
            {"platform": "telegram", "user_id": "40000020", "user_name": "Jordan", "approved_at": now - 2 * 86400},
        ]
    return out


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per agent: the app switches (config), open account operations, platform cards, catalog installs, pairing."""
    name = profile.name
    disabled = [] if empty else (["chat"] if name == "default" else ["crm", "code-host"] if name == "bumble" else [])
    available = sorted(CATALOG_PLATFORMS) if name != "bumble" or empty else ["beacon-sms", "parley"]
    return {"disabled_connectors": disabled, "gate_closed": False, "ops": {},
            "platforms": _seed_platforms(ctx, profile, empty), "available": available, "installed": [],
            "lazy_installs": not (name == "bumble" and not empty), "sig_rev": 0, "live_apply": {},
            "pairing": _seed_pairing(ctx, profile, empty)}


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _st(ctx: Ctx, profile) -> dict:
    return ctx.state(profile)


def _origin(ctx: Ctx) -> str:
    return ctx.gw.api_origin


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Apps: policy
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _layers(g: dict) -> list:
    return [layer for layer in g["policy"]["layers"] if not (g["no_member_layer"] and layer["kind"] == "member")]


def _member(g: dict) -> dict | None:
    return next((layer for layer in _layers(g) if layer["kind"] == "member"), None)


def _effective(g: dict) -> dict:
    """A simple merge of the layers (organisation, member) into ``ConnectorPolicyEffective`` (connectors.py 291-324)."""
    bodies = [layer["body"] for layer in _layers(g)]
    tools: dict = {}
    for b in bodies:
        for slug, names in (b.get("tools") or {}).items():
            tools.setdefault(slug, [])
            tools[slug] += [n for n in names if n not in tools[slug]]
    base = {"version": 1, "revision": g["policy"]["effective_rev"], "issued_at_ms": int(g["policy"]["issued_at"] * 1000)}
    if any(b["mode"] == "deny-all" for b in bodies):
        return {**base, "mode": "deny-all"}
    allow = [b for b in bodies if b["mode"] == "allow"]
    denied = sorted({c for b in bodies if b["mode"] == "deny" for c in b["disabled_connectors"]})
    if allow:
        allowed = set(allow[0]["connectors"])
        for b in allow[1:]:
            allowed &= set(b["connectors"])
        return {**base, "mode": "allow", "connectors": sorted(allowed - set(denied)), "tools": tools, "tags": None}
    if denied or tools:
        return {**base, "mode": "deny", "disabled_connectors": denied, "tools": tools, "tags": None}
    return {**base, "mode": "unrestricted"}         # deny layers that deny nothing restrict nothing


def _allows(eff: dict, slug: str) -> bool:
    mode = eff["mode"]
    return (mode == "unrestricted" or (mode == "allow" and slug in eff["connectors"])
            or (mode == "deny" and slug not in eff["disabled_connectors"]))


def _layer_shape(body: dict | None) -> tuple[str, list, bool]:
    """``tools/connectors/portal/policy.py`` 25-28: (key, values, allow) of the member body."""
    body = body or {"mode": "unrestricted"}
    mode = body["mode"]
    if mode == "allow":
        return "connectors", list(body["connectors"]), True
    if mode == "deny":
        return "disabled_connectors", list(body["disabled_connectors"]), False
    return ("connectors", [], True) if mode == "deny-all" else ("disabled_connectors", [], False)


def _member_allows(body: dict | None, slug: str) -> bool:
    _key, values, allow = _layer_shape(body)
    return (slug in values) == allow                                  # policy.py 52-56


def _policy_changed(ctx: Ctx, g: dict, layer: dict | None = None) -> None:
    if layer is not None:
        layer["revision"] = _ulid(g)
    g["policy"]["effective_rev"] = _ulid(g)
    g["policy"]["issued_at"] = ctx.now()


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Apps: account operations (HA/tools/connectors/operation.py, run.py, account.py, managed.py)
# ─────────────────────────────────────────────────────────────────────────────────────────────

class _Illegal(Exception):
    pass


def _target_snapshot(t: dict, with_url: bool = True) -> dict:
    """``Target.snapshot`` (operation.py 60-82)."""
    out = {"name": t["name"], "kind": "connector", "action": t["action"], "state": t["state"],
           "resolved": t["state"] in _RESOLVED}
    if t.get("alias"):
        out["alias"] = t["alias"]
    if t.get("detail"):
        out["detail"] = t["detail"]
    if with_url and t.get("connect_url"):
        out["connect_url"] = t["connect_url"]
    if t.get("connection_id"):
        out["connection_id"] = t["connection_id"]
    return out


def _snapshot(op: dict) -> dict:
    """``_result_locked`` (operation.py 221-238): the frozen snapshot once settled."""
    if op["frozen"] is not None:
        return copy.deepcopy(op["frozen"])
    return {"op_id": op["op_id"], "seq": op["seq"], "deadline_at": op["deadline_at"], "settled_at": op["settled_at"],
            "settled_by": op["settled_by"], "targets": [_target_snapshot(t) for t in op["targets"]]}


def _view(op: dict) -> dict:
    """``_operation_view`` (methods_connectors.py 399-404): the snapshot plus ``settled``."""
    snap = _snapshot(op)
    return {**snap, "settled": snap.get("settled_at") is not None}


def _bump(op: dict) -> dict:
    if op["frozen"] is None:
        op["seq"] += 1
    return _snapshot(op)


def _broadcast(ctx: Ctx, op: dict, change: dict | None, snapshot: dict) -> None:
    """``_connection_update`` for an account operation (methods_connectors.py 407-421): global, links stripped."""
    payload = {**snapshot, "settled": snapshot.get("settled_at") is not None}
    if change:
        payload.update(change)
    payload["targets"] = [{k: v for k, v in t.items() if k not in ("connect_url", "connection_id")}
                          for t in payload["targets"]]
    payload["owner"] = {"type": "account"}
    ctx.emit_global("connection.update", payload)


def _target(op: dict, name: str) -> dict | None:
    return next((t for t in op["targets"] if t["name"] == name), None)


def _transition(ctx: Ctx, op: dict, name: str, to: str, actor: str, *, detail=None, connect_url=None,
                connection_id=None) -> dict | None:
    """``ConnectionOperation.transition`` (operation.py 120-152)."""
    t = _target(op, name)
    if t is None:
        raise _Illegal(f"unknown target {name!r}")
    if t["state"] == to:
        return None
    if _TRANSITIONS.get((t["state"], to)) != actor:
        raise _Illegal(f"connector {name}: {t['state']} -> {to} by {actor}")
    change = {"target": name, "from": t["state"], "to": to, "actor": actor}
    t["state"] = to
    if detail is not None:
        t["detail"] = detail
    change["detail"] = t.get("detail", "")
    if connect_url is not None:
        t["connect_url"] = connect_url
    if connection_id is not None:
        t["connection_id"] = connection_id
    snap = _bump(op)
    ctx.log("NOTE", f"connection op {op['op_id']}: {name} {change['from']} -> {to} by {actor}")
    op["wake"].set()
    _broadcast(ctx, op, change, snap)
    return change


def _refresh(ctx: Ctx, op: dict, name: str, *, connect_url, detail: str, actor: str = "user") -> None:
    """``ConnectionOperation.refresh`` (operation.py 154-172): new link/detail, no state change."""
    t = _target(op, name)
    t["connect_url"] = connect_url
    t["detail"] = detail
    snap = _bump(op)
    op["wake"].set()
    _broadcast(ctx, op, {"target": name, "from": t["state"], "to": t["state"], "actor": actor, "detail": detail}, snap)


def _all_resolved(op: dict) -> bool:
    return bool(op["targets"]) and all(t["state"] in _RESOLVED for t in op["targets"])


def _settle(ctx: Ctx, op: dict, by: str) -> bool:
    """``ConnectionOperation.settle`` (operation.py 201-216), then ``live.close`` (run.py 89-97, 161-162)."""
    if op["settled_at"] is not None:
        return False
    op["settled_at"] = ctx.now()
    op["settled_by"] = by
    for t in op["targets"]:
        if t["state"] not in _RESOLVED:
            t["state"] = "not_connected"
    op["frozen"] = _bump(op)
    ctx.log("NOTE", f"connection op {op['op_id']} settled by {by}: "
            + ", ".join(f"{t['name']}={t['state']}" for t in op["targets"]))
    op["wake"].set()
    _broadcast(ctx, op, None, op["frozen"])
    st = _st(ctx, op["prof"])
    if st is not None and st["ops"].get(op["op_id"]) is op:
        del st["ops"][op["op_id"]]
    return True


def _account(g: dict, connection_id: str | None) -> dict | None:
    return next((a for a in g["accounts"] if a["connection_id"] == connection_id), None) if connection_id else None


def _new_account(ctx: Ctx, g: dict, connector: str, alias: str | None) -> dict:
    g["account_counter"] += 1
    now = _iso(ctx.now())
    acct = {"connection_id": f"ca_mock_{connector.replace('-', '_')}_{g['account_counter']:03d}", "connector": connector,
            "status": "pending", "status_reason": None, "label": "Sign-in in progress", "alias": alias,
            "active": False, "disabled": False, "created_at": now, "updated_at": now}
    g["accounts"].append(acct)
    return acct


def _vendor_decide(ctx: Ctx, connection_id: str, outcome: str) -> bool:
    """What the vendor page (or an admin verb) does to the account the watcher reads."""
    g = _g(ctx)
    acct = _account(g, connection_id)
    if acct is None:
        return False
    acct["updated_at"] = _iso(ctx.now())
    if outcome == "connected":
        acct.update(status="active", status_reason=None, active=True, disabled=False)
        if acct["label"] == "Sign-in in progress":
            acct["label"] = f"user{g['account_counter']:02d}@example.com"
    elif outcome == "failed":
        acct.update(status="failed", status_reason="Access was declined on the sign-in page", active=False)
    elif outcome == "expired":
        acct.update(status="expired", status_reason="The sign-in link ran out of time", active=False)
    else:
        return False
    return True


def _mint(ctx: Ctx, op: dict, names: list, *, reinitiate: bool, actor: str) -> None:
    """``managed.mint`` (managed.py 99-152): one link per app; the gateway's answer moves each row."""
    g = _g(ctx)
    for name in names:
        t = _target(op, name)
        outcome = g["connect_outcome"].get(name, "manual")
        if outcome == "refused":
            detail = "Not allowed by your organization's policy."
            if t["state"] == "failed":
                _refresh(ctx, op, name, connect_url=None, detail=detail, actor=actor)
            elif t["state"] == "expired":
                _transition(ctx, op, name, "initiated", actor)
                _transition(ctx, op, name, "failed", "backend_watcher", detail=detail)
            else:
                _transition(ctx, op, name, "failed", "backend_watcher", detail=detail)
            continue
        acct = _account(g, t.get("repair_id")) or _account(g, t.get("connection_id"))
        if acct is None and t.get("alias"):
            acct = next((a for a in g["accounts"] if a["connector"] == name and a["alias"] == t["alias"]
                         and not a["disabled"]), None)
        if acct is None:
            acct = _new_account(ctx, g, name, t.get("alias"))
        url = f"{_origin(ctx)}/mock/connections/vendor/{op['op_id']}?target={quote(name)}"
        if outcome == "active":
            acct.update(status="active", active=True, status_reason=None)
            _transition(ctx, op, name, "initiated", actor)
            _transition(ctx, op, name, "connected", "backend_watcher", connection_id=acct["connection_id"])
            continue
        acct.update(status="pending", status_reason=None, active=False, updated_at=_iso(ctx.now()))
        _transition(ctx, op, name, "initiated", actor, connect_url=url, connection_id=acct["connection_id"], detail="")
        if outcome == "auto":
            cid = acct["connection_id"]
            asyncio.get_running_loop().call_later(1.5 * ctx.gw.speed, lambda: _vendor_decide(ctx, cid, "connected"))


def _observe(ctx: Ctx, op: dict) -> None:
    """``managed._observe`` (managed.py 205-221): one account read per live target."""
    g = _g(ctx)
    for t in op["targets"]:
        if op["settled_at"] is not None or t["state"] not in ("pending", "initiated"):
            continue
        acct = _account(g, t.get("connection_id"))
        outcome = _ACCOUNT_OUTCOME.get(acct["status"]) if acct else None
        if outcome is None:
            continue
        to, actor = outcome
        try:
            if _TRANSITIONS.get((t["state"], to)) is None:
                _transition(ctx, op, t["name"], "initiated", "backend_watcher")
            _transition(ctx, op, t["name"], to, actor, detail=acct.get("status_reason") or t.get("detail") or "")
        except _Illegal:
            pass


async def _watch(ctx: Ctx, op: dict) -> None:
    """``run._watch`` (run.py 171-200): tick, wake early on ``wake``, settle at the deadline or when resolved."""
    while op["settled_at"] is None and (_st(ctx, op["prof"]) or {}).get("ops", {}).get(op["op_id"]) is op:
        if ctx.now() >= op["deadline_at"]:
            _settle(ctx, op, "deadline")
            return
        _observe(ctx, op)
        if op["settled_at"] is not None:
            return
        if _all_resolved(op):
            _settle(ctx, op, "all_resolved")
            return
        wait = min(_g(ctx)["tick"] * ctx.gw.speed, max(0.0, op["deadline_at"] - ctx.now()))
        try:
            await asyncio.wait_for(op["wake"].wait(), timeout=max(0.01, wait))
        except asyncio.TimeoutError:
            pass
        op["wake"].clear()


def _find_open(st: dict, names: list, alias, repair_id) -> dict | None:
    """``account._matching_open_operation`` + ``live.find_target`` (account.py 30-38, live.py 72-81)."""
    matches = [next((op for op in st["ops"].values() if op["settled_at"] is None and (t := _target(op, n)) is not None
                     and t.get("alias") == alias and t.get("repair_id") == repair_id), None) for n in names]
    first = next((op for op in matches if op is not None), None)
    if first is None:
        return None
    if any(op is not first for op in matches):
        raise _Bad("requested connectors do not share one open operation")
    return first


def _find_op_anywhere(ctx: Ctx, op_id: str):
    for prof in ctx.profiles().values():
        st = _st(ctx, prof)
        if st and op_id in st["ops"]:
            return prof, st["ops"][op_id]
    return None, None


def _resolve_op_ref(ctx: Ctx, ref: str):
    if ref == "latest":
        latest = _g(ctx)["latest_op"]
        if not latest:
            raise ValueError("no connection operation has been opened yet")
        ref = latest[1]
    prof, op = _find_op_anywhere(ctx, ref)
    if op is None:
        raise ValueError(f"no open connection operation {ref!r}")
    return prof, op


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Apps: availability modes
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _gate_closed(ctx: Ctx, prof) -> bool:
    return _g(ctx)["gate_closed_all"] or _st(ctx, prof)["gate_closed"]


def _ensure_guest(ctx: Ctx) -> None:
    """``ensure_guest_identity`` for the entry points that may create one (config.py 187-202): with no Nous
    identity a write makes a guest identity, after which reads have a token."""
    g = _g(ctx)
    if g["mode"] == "needs-auth":
        g["mode"] = "ok"
        ctx.log("NOTE", "connectors: a write created a guest Nous identity (needs-auth mode ends)")


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Messaging: cards
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _card(ctx: Ctx, prof, st: dict, card: dict) -> dict:
    """``_messaging_platform_payload`` (HA/hermes_cli/web_routers/messaging.py 218-310), profile-scoped arm."""
    g = _g(ctx)
    spec = card["spec"]
    pid = card["id"]
    gateway_running = g["gateway"] == "running"
    rt = dict(card["runtime"]) if gateway_running else {}
    env = card["env"]
    env_vars = []
    for key, prompt, description, password, advanced in spec["env"]:
        stored = env.get(key) or ""
        is_list = not password and bool(_ALLOWLIST_KEY.search(key))
        env_vars.append({"key": key, "required": key in spec["required"], "is_set": bool(stored),
                         "redacted_value": _sentinel(stored) if stored else None,
                         "value": stored if is_list and stored else None, "description": description,
                         "prompt": prompt, "help": "", "url": None, "is_password": password, "is_list": is_list,
                         "advanced": advanced})
    if spec.get("builtin"):
        configured = True
        enabled = bool(card["enabled"])
    else:
        configured = bool(spec["required"]) and all(env.get(k) for k in spec["required"])
        enabled = False if card["enabled"] is False else bool(card["enabled"]) or configured
    if gateway_running and rt.get("mirrored_from") and pid in _LISTENER_MIRRORS:
        enabled, configured = True, True
    elif rt.get("mirrored_from") and not (enabled and configured):
        rt = {}
    state = rt.get("state")
    if not enabled:
        state = "disabled"
    elif not configured:
        state = "not_configured"
    elif gateway_running and not state:
        state = "pending_restart"
    elif not gateway_running and not state:
        state = "startup_failed" if g["gateway"] == "startup_failed" else "gateway_stopped"
    error_code, error_message = rt.get("error_code"), rt.get("error_message")
    if state == "startup_failed":
        error_code = error_code or "startup_failed"
        error_message = error_message or "The gateway stopped while starting up (mock)."
    fronted = prof.name == "default" and g["relay"] in ("connector", "portal", "unknown") and pid in ("telegram", "discord")
    payload = {"id": pid, "name": spec["name"], "description": spec["description"],
               "docs_url": f"https://docs.example.invalid/hermes/messaging/{pid}", "enabled": enabled,
               "configured": configured, "gateway_running": gateway_running, "state": state, "error_code": error_code,
               "error_message": error_message, "updated_at": rt.get("updated_at"),
               "home_channel": copy.deepcopy(card["home_channel"]) if isinstance(card["home_channel"], dict) else None,
               "env_vars": env_vars, "disabled_by_relay": False, "relay_fronted": fronted, "relay_exclusive": False,
               "ingress_url": (f"{_origin(ctx)}/p/{prof.name}/" if gateway_running and rt.get("mirrored_from") else None)}
    if pid == "whatsapp":
        mode = "bot" if env.get("WHATSAPP_MODE") else ""
        payload["whatsapp_setup"] = {"mode": mode, "allowed_users_set": bool(env.get("WHATSAPP_ALLOWED_USERS")),
                                     "home_channel_set": bool(card["home_channel"])}
    return payload


def _signature(ctx: Ctx, prof) -> str:
    """``platform_list_signature`` (catalog_platform_listing.py 82-91): moves with config, manifest and state stamps."""
    st = _st(ctx, prof)
    return _hex("sig", prof.name, st["sig_rev"], _g(ctx)["gateway"], n=16)


def _platforms_changed(ctx: Ctx, prof, *, config: bool = True, runtime: bool = False) -> None:
    """A write's signature moves, and the change watcher (launch home only, change_watcher.py 126-129, 865-869)
    fires ``platforms.changed`` for the default's files or a gateway runtime record (also the launch home's)."""
    host = ctx.host
    if config:
        _st(ctx, prof)["sig_rev"] += 1
    # A runtime record lives in the launch home's gateway_state.json, whose mtime is part of the launch home's
    # signature (catalog_platform_listing.py 82-91): it moves for the launch home too (P-conn fix: an adapter that
    # came up after a default save left the default signature unchanged, so a page polling it never re-read).
    if runtime and not (config and prof is host):
        _st(ctx, host)["sig_rev"] += 1
    if prof is host or runtime:
        ctx.emit_global("platforms.changed", {})


def _find_card(st: dict, pid: str) -> dict | None:
    return next((c for c in st["platforms"] if c["id"] == pid), None)


def _card_state(ctx: Ctx, prof, st: dict, card: dict) -> str:
    return _card(ctx, prof, st, card)["state"]


def _missing(card: dict) -> list:
    return [k for k in card["spec"]["required"] if not card["env"].get(k)]


async def _connect_later(ctx: Ctx, prof, card: dict, token: object) -> None:
    await ctx.sleep(1.5)
    if card["runtime"].get("pending_token") is token:
        card["runtime"] = {"state": "connected", "updated_at": _iso(ctx.now())}
        _platforms_changed(ctx, prof, config=False, runtime=True)


def _apply_live(ctx: Ctx, prof, st: dict, card: dict) -> dict:
    """``_apply_platform_live`` (messaging.py 1172-1198): the serving gateway reconciles the adapter now."""
    payload = _card(ctx, prof, st, card)
    if card["runtime"].get("mirrored_from") and card["id"] in _LISTENER_MIRRORS:
        return {"applied": True, "state": "shared"}      # served by the default's shared listener (_LIVE_SETTLED)
    if not payload["enabled"]:
        card["runtime"] = {}
        return {"applied": True, "state": "disabled"}
    if not payload["configured"]:
        card["runtime"] = {}
        return {"applied": True, "state": "not_configured", "detail": f"needs {', '.join(_missing(card))}"}
    if _g(ctx)["gateway"] != "running":
        return {"applied": False}
    outcome = st["live_apply"].get(card["id"]) or st["live_apply"].get("*") or "pending"
    if outcome == "connected":
        card["runtime"] = {"state": "connected", "updated_at": _iso(ctx.now())}
        return {"applied": True, "state": "connected"}
    if outcome == "unavailable":
        card["runtime"] = {}
        return {"applied": False, "state": "unavailable",
                "detail": "the running gateway could not build this platform's adapter"}
    if outcome == "none":
        card["runtime"] = {}
        return {"applied": False}
    token = object()
    card["runtime"] = {"state": "connecting", "updated_at": _iso(ctx.now()), "pending_token": token}
    asyncio.ensure_future(_connect_later(ctx, prof, card, token))
    return {"applied": True, "state": "connecting"}


def _gate_env(card: dict | None, key: str) -> str:
    return (card or {}).get("env", {}).get(key, "") if card else ""


def _posture(ctx: Ctx, prof, st: dict, card: dict) -> dict | None:
    """``_messaging_platform_posture`` (messaging.py 1273-1353) for a connected platform."""
    authz = card["spec"].get("authz")
    if not authz:
        return None
    allowed_env, allow_all_env = authz
    name = card["spec"]["name"]
    if str(card["env"].get(allow_all_env, "")).lower() in ("true", "1", "yes"):
        return {"posture": "open", "message": f"{name} is open: {allow_all_env} is set."}
    value = card["env"].get(allowed_env, "")
    if value.strip():
        n = len([p for p in value.split(",") if p.strip()])
        return {"posture": "allowlist", "message": f"Connected. {n} user{'s' if n != 1 else ''} allowlisted via {allowed_env}."}
    _prune_pairing(ctx, prof, st)
    approved = [a for a in st["pairing"]["approved"] if a["platform"] == card["id"]]
    pending = [p for p in st["pairing"]["pending"] if p["platform"] == card["id"]]
    if approved:
        n = len(approved)
        return {"posture": "pairing", "message": f"Connected. {n} user{'s' if n != 1 else ''} paired."}
    base = (f"{name} is connected, but no users are authorized yet — set {allowed_env}, approve a pairing request, "
            "or enable pairing for new users.")
    if pending:
        base += f" {len(pending)} pairing request{'s' if len(pending) != 1 else ''} pending approval."
    return {"posture": "deny_all", "message": base}


def _install_command(prof, name: str) -> str:
    return f"hermes -p {prof.name} plugins install {name}"     # memory_provider_migration.py 228-240


def _available_rows(prof, st: dict) -> list:
    """``available_catalog_platforms`` (catalog_platform_listing.py 130-159), sorted by title."""
    blocked = "" if st["lazy_installs"] else LAZY_OFF
    rows = []
    for name in st["available"]:
        title, badge, summary, disclosure, _card_spec = CATALOG_PLATFORMS[name]
        rows.append({"name": name, "title": title, "badge": badge, "summary": summary, "disclosure": disclosure,
                     "blocked": blocked, "install_command": _install_command(prof, name),
                     "blocked_reason": _BLOCKED_SENTENCES.get(blocked, "")})
    return sorted(rows, key=lambda r: r["title"].lower())


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Pairing (HA/gateway/pairing.py)
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _prune_pairing(ctx: Ctx, prof, st: dict) -> int:
    """``_cleanup_expired``: codes older than 1 h go (a read that writes, pairing.py 588-606)."""
    now = ctx.now()
    pend = st["pairing"]["pending"]
    keep = [p for p in pend if now - p["created_at"] <= CODE_TTL_SECONDS]
    pruned = len(pend) - len(keep)
    if pruned:
        st["pairing"]["pending"] = keep
        ctx.log("NOTE", f"pairing: pruned {pruned} expired request(s) in {prof.name}")
        ctx.emit_global("pairing.changed", {})
    return pruned


def _locked_out(ctx: Ctx, st: dict, platform: str) -> bool:
    return st["pairing"]["lockout"].get(platform, 0) > ctx.now()


def _allowlist_sync(ctx: Ctx, st: dict, platform: str, user_id: str, add: bool) -> None:
    """``_sync_allowlist_add`` / remove (pairing.py 153-161): only an allowlist that is already configured."""
    card = _find_card(st, platform)
    key = f"{platform.upper()}_ALLOWED_USERS"
    if card is None or not card["env"].get(key):
        return
    ids = [i.strip() for i in card["env"][key].split(",") if i.strip()]
    if add and "*" not in ids and user_id not in ids:
        ids.append(user_id)
    elif not add:
        ids = [i for i in ids if i != user_id]
    if ids:
        card["env"][key] = ",".join(ids)
    else:
        card["env"].pop(key, None)


def _approve(ctx: Ctx, st: dict, entry: dict) -> dict:
    st["pairing"]["pending"].remove(entry)
    approved = st["pairing"]["approved"]
    approved[:] = [a for a in approved if not (a["platform"] == entry["platform"] and a["user_id"] == entry["user_id"])]
    approved.append({"platform": entry["platform"], "user_id": entry["user_id"], "user_name": entry["user_name"],
                     "approved_at": ctx.now()})
    _allowlist_sync(ctx, st, entry["platform"], entry["user_id"], True)
    ctx.emit_global("pairing.changed", {})
    return {"user_id": entry["user_id"], "user_name": entry["user_name"]}


def _add_pending(ctx: Ctx, prof, st: dict, platform: str, n: int) -> tuple[list, int]:
    g = _g(ctx)
    _prune_pairing(ctx, prof, st)
    names = ["Avery", "Blake", "Drew", "Emery", "Finley", "Harper", "Indy", "Jules", "Kai", "Lane"]
    added, skipped = [], 0
    for _ in range(n):
        if sum(1 for p in st["pairing"]["pending"] if p["platform"] == platform) >= MAX_PENDING_PER_PLATFORM:
            skipped += 1
            continue
        g["pairing_counter"] += 1
        k = g["pairing_counter"]
        code = "".join("ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[int(c, 16) * 2 % 32] for c in _hex("code", k, n=8))
        entry = {"request_id": _hex("pair", prof.name, "add", k, n=16), "platform": platform,
                 "user_id": str(41000000 + k), "user_name": names[(k - 1) % len(names)],
                 "created_at": ctx.now(), "code_secret": code}
        st["pairing"]["pending"].append(entry)
        added.append({"request_id": entry["request_id"], "platform": platform, "user_id": entry["user_id"],
                      "user_name": entry["user_name"], "code": code})
    if added:
        ctx.emit_global("pairing.changed", {})
    return added, skipped


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Telegram onboarding (HA/hermes_cli/web_routers/messaging.py 836-993) and restarts
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _tg_prune(ctx: Ctx) -> None:
    tg = _g(ctx)["telegram"]
    now = ctx.now()
    for pid in [p for p, rec in tg["pairings"].items() if rec["expires_ts"] < now]:
        del tg["pairings"][pid]


def _tg_ready(ctx: Ctx, rec: dict) -> None:
    rec["status"] = "ready"
    rec["bot_username"] = rec["bot_username"] or "mock_household_bot"
    rec["owner_user_id"] = rec["owner_user_id"] or "40000099"
    rec["token_stored"] = ctx.mask("mock-telegram-bot-token-from-setup")


def _tg_ready_payload(rec: dict) -> dict:
    return {"status": "ready", "bot_username": rec["bot_username"], "owner_user_id": rec["owner_user_id"],
            "expires_at": rec["expires_at"]}


def _live_sessions(ctx: Ctx) -> int:
    n = 0
    for prof in ctx.profiles().values():
        for s in prof.sessions.values():
            task = getattr(s, "turn_task", None)
            if task is not None and not task.done():
                n += 1
    return n


def _restart_after(ctx: Ctx, prof, what: str) -> dict:
    """``_restart_gateway_after`` (HA/hermes_cli/web_server_gateway.py 742-758)."""
    g = _g(ctx)
    busy = _live_sessions(ctx) or (1 if g["restart_busy"] else 0)
    if busy:
        msg = (f"Refusing to restart the gateway: {busy} live session(s) would be interrupted.\n"
               "  Let them finish, or interrupt them deliberately:\n"
               f"    POST /api/gateway/restart?interrupt=true   # interrupts {busy} live session(s)")
        return {"restart_started": False, "restart_error": msg, "restart_busy": True}
    if g["restart_fail"]:
        return {"restart_started": False, "restart_error": "Could not start the gateway restart (mock)."}
    spawned = ctx.actions.spawn("gateway-restart", prof, [f"Restarting the gateway after {what}", "Stopping adapters",
                                                          "Starting the gateway", "Gateway is back"], step_s=0.3)
    asyncio.ensure_future(ctx.gateway_restart(delay=0.6))
    ctx.log("NOTE", f"gateway restart after {what} (mock restart scheduled)")
    return {"restart_started": True, "restart_action": "gateway-restart", "restart_pid": spawned["pid"]}


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Mock pages
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _page(title: str, body: str) -> Raw:
    doc = ("<!doctype html><html><head><meta charset=utf-8><title>" + html.escape(title) + "</title>"
           "<style>body{font:15px -apple-system,system-ui,sans-serif;max-width:34em;margin:3em auto;padding:0 1em;"
           "color:#222}a.b{display:inline-block;margin:.3em .5em .3em 0;padding:.5em 1em;border-radius:8px;"
           "background:#2f6fde;color:#fff;text-decoration:none}a.b.alt{background:#777}code{background:#eee;"
           "padding:0 .3em;border-radius:4px}.note{color:#666;font-size:13px}</style></head><body>"
           + body + "<p class=note>Mock page served by the Capiz test gateway. Nothing leaves this Mac.</p>"
           "</body></html>")
    return Raw(200, doc, "text/html; charset=utf-8", {"Cache-Control": "no-store"})


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Admin
# ─────────────────────────────────────────────────────────────────────────────────────────────

_ADMIN_HELP = ("connections connectors <mode> [profile=] | connectors policy <mode> | connectors policy-conflict | "
               "connectors many <n> | connect <slug> manual|auto|refused|active | connect-delay <s> | connect-tick <s> | "
               "connect-complete <op|latest> connected|failed|expired [target=] | deadline <op|latest> | "
               "platform <id> <state> [profile=] | gateway running|stopped|startup_failed | "
               "live-apply <id|*> pending|connected|unavailable|none [profile=] | heartbeat [every <s>|off] | "
               "signature-bump [profile=] | locked on|off | lazy-installs on|off [profile=] | "
               "catalog-install <name> ok|fail|slow|warn | relay <mode> | pairing add-pending [n] [platform=] [profile=] | "
               "pairing lockout <platform> [profile=] | telegram waiting|ready|expired|claimed [id] | telegram auto <n> | "
               "telegram down|start-fail on|off | restart-busy on|off | restart-fail on|off")


def _on_off(args: list, i: int = 1) -> bool:
    if len(args) <= i or args[i] not in ("on", "off"):
        raise ValueError(_ADMIN_HELP)
    return args[i] == "on"


async def _heartbeat_loop(ctx: Ctx, gen: int) -> None:
    g = _g(ctx)
    while g is _g(ctx) and g["heartbeat_gen"] == gen and g["heartbeat_every"] > 0:
        await asyncio.sleep(g["heartbeat_every"])
        if g is not _g(ctx) or g["heartbeat_gen"] != gen or g["heartbeat_every"] <= 0:
            return
        _platforms_changed(ctx, ctx.host, config=True)


async def admin(ctx: Ctx, args: list, kw: dict) -> dict:
    g = _g(ctx)
    prof = ctx.profile(kw.get("profile", "default"))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    st = _st(ctx, prof)
    verb = args[0] if args else ""
    if verb == "connectors" and len(args) >= 2:
        mode = args[1]
        if mode == "ok":
            g.update(mode="ok", gate_closed_all=False, no_member_layer=False)
            for p in ctx.profiles().values():
                _st(ctx, p)["gate_closed"] = False
            return {"connectors": "ok"}
        if mode == "unavailable":
            if "profile" in kw:
                st["gate_closed"] = True
            else:
                g["gate_closed_all"] = True
            return {"connectors": "unavailable", "profile": kw.get("profile", "all")}
        if mode in ("needs-auth", "token-rejected", "org-required", "org-denied", "upstream-fail"):
            g["mode"] = mode
            return {"connectors": mode}
        if mode == "no-member-layer":
            g["no_member_layer"] = True
            return {"connectors": mode}
        if mode == "policy" and len(args) == 3 and args[2] in ("unrestricted", "allow", "deny", "deny-all"):
            org = g["policy"]["layers"][0]
            org["body"] = {"unrestricted": {"mode": "unrestricted"}, "deny-all": {"mode": "deny-all"},
                           "allow": {"mode": "allow", "connectors": [c["slug"] for c in g["catalog"]
                                                                     if c["slug"] != "code-host"],
                                     "tools": {}, "tags": None},
                           "deny": {"mode": "deny", "disabled_connectors": ["code-host"], "tools": {}, "tags": None}}[args[2]]
            _policy_changed(ctx, g, org)
            return {"policy": args[2], "effective": _effective(g)["mode"]}
        if mode == "policy-conflict":
            member = g["policy"]["layers"][1]
            member["body"].setdefault("tools", {}).setdefault("files", [])
            if "files_trash" not in member["body"]["tools"]["files"]:
                member["body"]["tools"]["files"].append("files_trash")
            _policy_changed(ctx, g, member)
            return {"member_revision": member["revision"]}
        if mode == "many" and len(args) == 3:
            n = max(0, min(2000, int(args[2])))
            cats = ["Productivity", "Communication", "Storage", "Developer", "Sales", "Finance"]
            g["catalog"] = [c for c in g["catalog"] if not c["slug"].startswith("extra-app-")]
            for i in range(n):
                g["catalog"].append({"slug": f"extra-app-{i:04d}", "name": f"Extra app {i}",
                                     "description": f"Generated row {i} for scroll and search checks.",
                                     "category": cats[i % len(cats)], "logo": False})
            return {"catalog": len(g["catalog"])}
    if verb == "connect" and len(args) == 3 and args[2] in ("manual", "auto", "refused", "active"):
        g["connect_outcome"][args[1]] = args[2]
        return {"connect": {args[1]: args[2]}}
    if verb == "connect-delay" and len(args) == 2:
        g["connect_delay"] = max(0.0, min(120.0, float(args[1])))
        return {verb: g["connect_delay"]}
    if verb == "connect-tick" and len(args) == 2:
        g["tick"] = max(0.05, min(600.0, float(args[1])))
        return {verb: g["tick"]}
    if verb == "connect-complete" and len(args) == 3 and args[2] in ("connected", "failed", "expired"):
        _p, op = _resolve_op_ref(ctx, args[1])
        names = [kw["target"]] if "target" in kw else [t["name"] for t in op["targets"]]
        decided = []
        for name in names:
            t = _target(op, name)
            if t is None:
                raise ValueError(f"no target {name!r} on operation {op['op_id']}")
            if t.get("connection_id") and _vendor_decide(ctx, t["connection_id"], args[2]):
                decided.append(name)
            elif args[2] != "connected" and t["state"] in ("pending", "initiated"):
                to, actor = ("failed", "backend_watcher") if args[2] == "failed" else ("expired", "clock")
                if t["state"] == "pending":
                    _transition(ctx, op, name, "initiated", "backend_watcher")
                _transition(ctx, op, name, to, actor, detail="Decided by the mock")
                decided.append(name)
        op["wake"].set()
        return {"op_id": op["op_id"], "decided": decided, "outcome": args[2]}
    if verb == "deadline" and len(args) == 2:
        _p, op = _resolve_op_ref(ctx, args[1])
        op["deadline_at"] = ctx.now()
        op["wake"].set()
        return {"op_id": op["op_id"], "deadline_at": op["deadline_at"]}
    if verb == "platform" and len(args) == 3:
        card = _find_card(st, args[1])
        if card is None:
            raise ValueError(f"no platform {args[1]!r} in {prof.name}")
        state, now = args[2], _iso(ctx.now())
        mirrored = {"mirrored_from": card["runtime"]["mirrored_from"]} if card["runtime"].get("mirrored_from") else {}
        if state in ("connected", "error", "disconnected", "retrying", "pending_restart"):
            if card["enabled"] is False or card["enabled"] is None:
                card["enabled"] = True
            for key in _missing(card):
                _put_env(ctx, card, key, f"mock-{key.lower()}-value")
        if state == "connected":
            card["runtime"] = {**mirrored, "state": "connected", "updated_at": now}
        elif state == "error":
            card["runtime"] = {**mirrored, "state": "fatal", "error_code": "auth_failed",
                               "error_message": f"{card['spec']['name']} did not accept the credentials.", "updated_at": now}
        elif state in ("disconnected", "retrying"):
            card["runtime"] = {**mirrored, "state": "retrying", "error_code": "network",
                               "error_message": "Lost the connection; trying again.", "updated_at": now}
        elif state == "pending_restart":
            card["runtime"] = {}
        elif state == "disabled":
            card["enabled"], card["runtime"] = False, {}
        elif state == "not_configured":
            card["enabled"] = True
            for key in card["spec"]["required"]:
                card["env"].pop(key, None)
            card["runtime"] = {}
        else:
            raise ValueError(_ADMIN_HELP)
        _platforms_changed(ctx, prof, config=state in ("disabled", "not_configured"), runtime=True)
        return {"platform": args[1], "profile": prof.name, "state": _card_state(ctx, prof, st, card)}
    if verb == "gateway" and len(args) == 2 and args[1] in ("running", "stopped", "startup_failed"):
        g["gateway"] = args[1]
        for p in ctx.profiles().values():
            _st(ctx, p)["sig_rev"] += 1
        ctx.emit_global("platforms.changed", {})
        return {"gateway": args[1]}
    if verb == "live-apply" and len(args) == 3 and args[2] in ("pending", "connected", "unavailable", "none"):
        st["live_apply"][args[1]] = args[2]
        return {"live_apply": dict(st["live_apply"]), "profile": prof.name}
    if verb == "heartbeat":
        if len(args) == 1:
            _platforms_changed(ctx, ctx.host, config=True)
            return {"heartbeat": True, "signature": _signature(ctx, ctx.host)}
        if args[1:2] == ["off"]:
            g["heartbeat_every"] = 0.0
            g["heartbeat_gen"] += 1
            return {"heartbeat_every": 0}
        if args[1:2] == ["every"] and len(args) == 3:
            g["heartbeat_every"] = max(0.2, min(600.0, float(args[2])))
            g["heartbeat_gen"] += 1
            asyncio.ensure_future(_heartbeat_loop(ctx, g["heartbeat_gen"]))
            return {"heartbeat_every": g["heartbeat_every"]}
    if verb == "signature-bump" and len(args) == 1:
        st["sig_rev"] += 1
        return {"signature": _signature(ctx, prof), "profile": prof.name}
    if verb == "locked":
        g["locked"] = _on_off(args)
        return {"locked": g["locked"]}
    if verb == "lazy-installs":
        st["lazy_installs"] = _on_off(args)
        return {"lazy_installs": st["lazy_installs"], "profile": prof.name}
    if verb == "catalog-install" and len(args) == 3 and args[2] in ("ok", "fail", "slow", "warn"):
        g["catalog_install"][args[1]] = args[2]
        return {"catalog_install": dict(g["catalog_install"])}
    if verb == "relay" and len(args) == 2 and args[1] in ("none", "connector", "portal", "unknown", "down",
                                                          "not-provisioned", "refused"):
        g["relay"] = args[1]
        return {"relay": args[1]}
    if verb == "pairing" and len(args) >= 2:
        if args[1] == "add-pending":
            n = int(args[2]) if len(args) > 2 else 1
            added, skipped = _add_pending(ctx, prof, st, kw.get("platform", "telegram").lower(), max(0, min(50, n)))
            return {"added": added, "skipped": skipped, "profile": prof.name}
        if args[1] == "lockout" and len(args) == 3:
            st["pairing"]["lockout"][args[2].lower()] = ctx.now() + LOCKOUT_SECONDS
            return {"lockout": args[2].lower(), "profile": prof.name}
    if verb == "telegram" and len(args) >= 2:
        tg = g["telegram"]
        if args[1] in ("waiting", "ready", "expired", "claimed"):
            pid = args[2] if len(args) > 2 else tg["latest"]
            rec = tg["pairings"].get(pid or "")
            if rec is None:
                raise ValueError("no Telegram setup in progress")
            if args[1] == "ready":
                _tg_ready(ctx, rec)
            else:
                rec["status"] = args[1]
            return {"pairing_id": pid, "status": rec["status"]}
        if args[1] == "auto" and len(args) == 3:
            tg["auto"] = max(0, int(args[2]))
            return {"auto": tg["auto"]}
        if args[1] in ("down", "start-fail"):
            tg["down" if args[1] == "down" else "start_fail"] = _on_off(args, 2)
            return {args[1]: tg["down" if args[1] == "down" else "start_fail"]}
    if verb in ("restart-busy", "restart-fail"):
        g[verb.replace("-", "_")] = _on_off(args)
        return {verb: g[verb.replace("-", "_")]}
    raise ValueError(_ADMIN_HELP)


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Exports and hooks
# ─────────────────────────────────────────────────────────────────────────────────────────────

def restart_busy(ctx: Ctx, profile=None) -> bool:
    """Export ``connections.restart_busy``: whether a config-save restart would be refused right now."""
    return bool(_g(ctx)["restart_busy"] or _live_sessions(ctx))


def pending_pairing(ctx: Ctx, profile) -> int:
    """Export ``connections.pending_pairing``: pending DM requests for a profile (no pruning, no event)."""
    st = ctx.state(profile)
    now = ctx.now()
    return sum(1 for p in st["pairing"]["pending"] if now - p["created_at"] <= CODE_TTL_SECONDS)


def platform_states(ctx: Ctx, profile) -> dict:
    """Export ``connections.platform_states``: ``{platform id: card state}`` for a profile, so another module
    (System's ``/api/status`` ``gateway_platforms``) can agree with the Messaging cards."""
    prof = ctx.profile(profile) if isinstance(profile, str) else profile
    st = ctx.state(prof)
    return {c["id"]: _card(ctx, prof, st, c)["state"] for c in st["platforms"]}


def _renamed(ctx: Ctx, profile, old: str) -> None:
    g = _g(ctx)
    if g and g["latest_op"] and g["latest_op"][0] == old:
        g["latest_op"] = (profile.name, g["latest_op"][1])


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Declarations
# ─────────────────────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("restart_busy", restart_busy)
    reg.export("pending_pairing", pending_pairing)
    reg.export("platform_states", platform_states)
    reg.on_profile_renamed(_renamed)

    # ── Apps (connectors) ─────────────────────────────────────────────────────────────────────

    @reg.rpc("connectors.catalog")
    def connectors_catalog(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 76-90 (``_account_method`` 17-48: the gate first);
        contract HA/tui_gateway/contracts/connectors.py 156-177. No token → the public catalog."""
        g = _g(ctx)
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        if g["mode"] == "token-rejected":
            raise _cerr(ctx, NEEDS_AUTH)
        if g["mode"] == "org-denied":
            raise _cerr(ctx, ORG_DENIED)
        if g["mode"] == "upstream-fail":
            raise _cerr(ctx, (5034, "CATALOG_UNAVAILABLE", "Connector catalog is unavailable."))
        origin = _origin(ctx)
        return {"connectors": [{"slug": c["slug"], "name": c["name"], "description": c["description"],
                                "category": c["category"],
                                "logo_url": f"{origin}/mock/connections/logo/{c['slug']}.png" if c["logo"] else None}
                               for c in g["catalog"]]}

    @reg.rpc("connectors.list")
    def connectors_list(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors.py 202-209, 237-250, 285-288 (validation, then the gate: a closed
        gate answers ``{available:false, connectors:[]}``); contract connectors.py 46-69."""
        g = _g(ctx)
        try:
            _profile_ok(call.params)
            owner = _owner(call.params.get("owner"))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS) from None
        if owner["type"] == "session":
            raise _cerr(ctx, NOT_OWNER)
        if _gate_closed(ctx, call.profile):
            return {"available": False, "connectors": []}
        if g["mode"] == "needs-auth":
            return {"available": True, "connectors": []}
        if g["mode"] == "token-rejected":
            raise _cerr(ctx, NEEDS_AUTH)
        if g["mode"] == "org-denied":
            raise _cerr(ctx, ORG_DENIED)
        if g["mode"] == "upstream-fail":
            raise _cerr(ctx, REQUEST_FAILED)
        st = _st(ctx, call.profile)
        eff = _effective(g)
        rows = []
        for c in g["catalog"]:
            slug = c["slug"]
            accts = [a for a in g["accounts"] if a["connector"] == slug and not a["disabled"]]
            rank = {"active": 0, "pending": 1, "expired": 2, "failed": 3, "revoked": 4, "inactive": 5}
            top = min(accts, key=lambda a: rank.get(a["status"], 9)) if accts else None
            rows.append({"connector": slug, "enabled": _allows(eff, slug) and slug not in st["disabled_connectors"],
                         "connected": any(a["status"] == "active" for a in accts),
                         "connection_status": top["status"] if top else None,
                         "status_reason": top["status_reason"] if top else None,
                         "gateway_disabled_tools": list((eff.get("tools") or {}).get(slug, []))})
        return {"available": True, "connectors": rows}

    def _account_gate(ctx: Ctx, call: Call, unavailable: tuple, *, creates_guest: bool, needs_token: bool = False):
        """The shared preamble of ``_account_method`` (methods_connectors_account.py 17-48), after validation."""
        g = _g(ctx)
        if creates_guest:
            _ensure_guest(ctx)
        if g["mode"] == "token-rejected" or (needs_token and g["mode"] == "needs-auth"):
            raise _cerr(ctx, NEEDS_AUTH)
        if g["mode"] == "org-denied":
            raise _cerr(ctx, ORG_DENIED)
        if g["mode"] == "upstream-fail":
            raise _cerr(ctx, unavailable)

    @reg.rpc("connectors.accounts")
    def connectors_accounts(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 93-127 (rows 113-127); contract connectors.py 180-216.
        Accounts belong to the Nous account, so every agent sees the same list."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        connector = call.params.get("connector")
        try:
            _profile_ok(call.params)
            _check(connector is None or (isinstance(connector, str) and _SLUG.match(connector)))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS, "connector must be a slug.") from None
        _account_gate(ctx, call, (5034, "ACCOUNTS_UNAVAILABLE", "Connector accounts are unavailable."),
                      creates_guest=False)
        if _g(ctx)["mode"] == "needs-auth":
            return {"accounts": []}
        rows = [dict(a) for a in _g(ctx)["accounts"] if connector is None or a["connector"] == connector]
        return {"accounts": rows}

    @reg.rpc("connectors.accounts.rename")
    def connectors_accounts_rename(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 130-165: 4041 CONNECTION_NOT_FOUND, 4090 ALIAS_TAKEN."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        cid, alias = call.params.get("connection_id"), call.params.get("alias")
        try:
            _profile_ok(call.params)
            _check(isinstance(cid, str) and cid and isinstance(alias, str) and _ALIAS.match(alias))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS, "connection_id and a valid alias are required.") from None
        _account_gate(ctx, call, (5034, "ACCOUNTS_UNAVAILABLE", "Connector accounts are unavailable."),
                      creates_guest=True)
        g = _g(ctx)
        acct = _account(g, cid)
        if acct is None:
            raise _cerr(ctx, (4041, "CONNECTION_NOT_FOUND", "Connector account not found."))
        if any(a is not acct and a["connector"] == acct["connector"] and a["alias"] == alias for a in g["accounts"]):
            raise _cerr(ctx, (4090, "ALIAS_TAKEN", "That name is already used."))
        acct["alias"] = alias
        acct["updated_at"] = _iso(ctx.now())
        return dict(acct)

    @reg.rpc("connectors.accounts.remove")
    def connectors_accounts_remove(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 168-199: removes the account for every agent."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        cid = call.params.get("connection_id")
        try:
            _profile_ok(call.params)
            _check(isinstance(cid, str) and cid)
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS, "connection_id is required.") from None
        _account_gate(ctx, call, (5034, "ACCOUNTS_UNAVAILABLE", "Connector accounts are unavailable."),
                      creates_guest=True)
        g = _g(ctx)
        acct = _account(g, cid)
        if acct is None:
            raise _cerr(ctx, (4041, "CONNECTION_NOT_FOUND", "Connector account not found."))
        g["accounts"].remove(acct)
        return {"connection_id": acct["connection_id"], "connector": acct["connector"], "status": "removed"}

    @reg.rpc("connectors.policy.get")
    def connectors_policy_get(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 202-229 (needs a token: 4032; org 4090/4030);
        contract connectors.py 250-343."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        g = _g(ctx)
        if g["mode"] in ("needs-auth", "token-rejected"):
            raise _cerr(ctx, NEEDS_AUTH)
        if g["mode"] == "org-required":
            raise _cerr(ctx, ORG_REQUIRED)
        if g["mode"] == "org-denied":
            raise _cerr(ctx, ORG_DENIED)
        if g["mode"] == "upstream-fail":
            raise _cerr(ctx, (5034, "POLICY_UNAVAILABLE", "Connector policy is unavailable."))
        return {"layers": [copy.deepcopy(layer) for layer in _layers(g)], "effective": _effective(g)}

    @reg.rpc("connectors.policy.set")
    def connectors_policy_set(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 232-278 (compose: tools/connectors/portal/policy.py 45-64).
        ``tools`` writes the account-wide member layer (expected_revision must match, else 4090 POLICY_CONFLICT);
        ``connector`` writes this agent's ``tools.connectors.disabled_connectors`` and only touches the member
        layer to lift an older account-wide "off". Mock choice: with no member layer a tools write is 4030."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        change, expected = call.params.get("change"), call.params.get("expected_revision")
        try:
            _profile_ok(call.params)
            _check(isinstance(change, dict) and isinstance(expected, str) and _ULID.match(expected))
            _check(isinstance(change.get("connector"), str))
            if change.get("type") == "tools":
                _check(set(change) == {"type", "connector", "disabled_tools"})
                tools = change["disabled_tools"]
                _check(isinstance(tools, list) and len(tools) <= 2000 and all(isinstance(x, str) for x in tools))
            else:
                _check(change.get("type") == "connector" and set(change) == {"type", "connector", "enabled"})
                _check(isinstance(change["enabled"], bool))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS) from None
        g = _g(ctx)
        _ensure_guest(ctx)
        if g["mode"] == "token-rejected":
            raise _cerr(ctx, NEEDS_AUTH)
        if g["mode"] == "org-required":
            raise _cerr(ctx, ORG_REQUIRED)
        if g["mode"] == "org-denied":
            raise _cerr(ctx, ORG_DENIED)
        if g["mode"] == "upstream-fail":
            raise _cerr(ctx, (5034, "POLICY_UNAVAILABLE", "Connector policy is unavailable."))
        slug = change["connector"]
        if not _SLUG.match(slug):
            raise _cerr(ctx, INVALID_POLICY)
        member = _member(g)
        body = member["body"] if member else None
        revision = member["revision"] if member else expected
        if change["type"] == "tools":
            if member is None:
                raise _cerr(ctx, FORBIDDEN)
            key, values, allow = _layer_shape(body)
            if (slug in values) != allow:
                raise _cerr(ctx, INVALID_POLICY)
            if expected != member["revision"]:
                raise _cerr(ctx, POLICY_CONFLICT)
            names = list(dict.fromkeys(change["disabled_tools"]))
            body.setdefault("tools", {})
            if names:
                body["tools"][slug] = names
            else:
                body["tools"].pop(slug, None)
            _policy_changed(ctx, g, member)
            revision = member["revision"]
        else:
            if change["enabled"] and not _member_allows(body, slug):
                if expected != member["revision"]:
                    raise _cerr(ctx, POLICY_CONFLICT)
                key, values, allow = _layer_shape(body)
                values = [v for v in values if v != slug]
                if allow:
                    values.append(slug)
                body[key] = values
                _policy_changed(ctx, g, member)
                revision = member["revision"]
            disabled = _st(ctx, call.profile)["disabled_connectors"]
            if change["enabled"] and slug in disabled:
                disabled.remove(slug)
            elif not change["enabled"] and slug not in disabled:
                disabled.append(slug)
        return {"revision": revision, "effective": _effective(g)}

    @reg.rpc("connectors.tools")
    def connectors_tools(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors_account.py 51-73 (24 h cache; ``refresh`` revalidates); contract
        connectors.py 105-153. Unknown slug → 4041 CONNECTOR_NOT_FOUND."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        slug, refresh = call.params.get("slug"), call.params.get("refresh", False)
        try:
            _profile_ok(call.params)
            _check(isinstance(slug, str) and isinstance(refresh, bool))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS, "slug and refresh are required parameters") from None
        _account_gate(ctx, call, (5034, "TOOLS_UNAVAILABLE", "Connector tools are unavailable."), creates_guest=True,
                      needs_token=True)
        g = _g(ctx)
        if not any(c["slug"] == slug for c in g["catalog"]) or (slug not in _TOOLS and not slug.startswith("extra-app-")):
            raise _cerr(ctx, (4041, "CONNECTOR_NOT_FOUND", "Connector not found."))
        rows = []
        for tslug, name, facet, flags in _TOOLS.get(slug, [(f"{slug.replace('-', '_')}_read", "Read", "read", "")]):
            rows.append({"slug": tslug, "name": name, "description": f"{name} in {slug}.", "facet": facet,
                         "hints": ["read-only"] if facet == "read" else [], "categories": [facet],
                         "no_auth": "n" in flags, "deprecated": "d" in flags})
        stale = slug == "notes" and not refresh
        return {"connector": slug, "toolkit_version": "2026.12.1", "etag": f'W/"mock-{slug}-{len(rows)}"',
                "fetched_at": ctx.now() - (90000 if stale else 0 if refresh else 1800),
                "source": "network" if refresh else "cache", "stale": stale, "tools": rows}

    def _op_params(ctx: Ctx, params: dict) -> dict:
        """``ConnectionOperationParams`` (connectors_operation.py 257-259) → owner, or the refusal."""
        try:
            _profile_ok(params)
            owner = _owner(params.get("owner"))
            _check(isinstance(params.get("op_id"), str))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS) from None
        if owner["type"] == "session":
            raise _cerr(ctx, NOT_OWNER)
        return owner

    def _open_op(ctx: Ctx, call: Call) -> dict:
        """``_operation_for_request`` (methods_connectors.py 322-333): the gate, then this agent's open op."""
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        op = _st(ctx, call.profile)["ops"].get(call.params["op_id"])
        if op is None or op["settled_at"] is not None:
            raise _cerr(ctx, UNKNOWN_OPERATION)
        return op

    @reg.rpc("connectors.connect")
    async def connectors_connect(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors.py 212-234, 237-250, 291-294; contract connectors.py 72-102;
        HA/tools/connectors/account.py 41-98 (one op per profile/connector/alias/repaired account, a 31 s wait
        for the mint); managed.py 99-152 (the mint). The reply keeps ``connect_url``; a reuse of an open op whose
        rows are failed/expired re-mints (Try again), a mix of live and stale rows answers 4002 LINK_STILL_VALID."""
        p = call.params
        try:
            _profile_ok(p)
            owner = _owner(p.get("owner"))
            names = p.get("connectors")
            _check(isinstance(names, list) and names and all(isinstance(n, str) and _SLUG.match(n) for n in names))
            reconnect = p.get("reconnect", False)
            _check(isinstance(reconnect, bool))
            alias, cid = p.get("alias"), p.get("connection_id")
            _check(alias is None or (isinstance(alias, str) and _ALIAS.match(alias)))
            _check(cid is None or (isinstance(cid, str) and cid))
            _check(alias is None or len(names) == 1)
            _check(cid is None or (reconnect and len(names) == 1 and not alias))
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS) from None
        if owner["type"] == "session":
            raise _cerr(ctx, NOT_OWNER)
        g = _g(ctx)
        if _gate_closed(ctx, call.profile):
            raise _cerr(ctx, GATE_CLOSED)
        _ensure_guest(ctx)
        if g["mode"] in ("token-rejected", "org-denied", "upstream-fail"):
            raise _cerr(ctx, REQUEST_FAILED)      # the mint thread fails: start.failed (methods_connectors.py 230-231)
        st = _st(ctx, call.profile)
        names = list(dict.fromkeys(names))
        try:
            op = _find_open(st, names, alias, cid)
        except _Bad:
            raise _cerr(ctx, INVALID_PARAMS) from None
        if op is not None:
            targets = [_target(op, n) for n in names]
            if any(t["state"] in ("failed", "expired") for t in targets):
                if not all(t["state"] in ("failed", "expired") for t in targets):
                    raise _cerr(ctx, LINK_STILL_VALID)
                if op["settled_at"] is not None:
                    raise _cerr(ctx, SETTLED_REFUSAL)
                _mint(ctx, op, names, reinitiate=True, actor="user")
            return _view(op)
        g["op_counter"] += 1
        op_id = _hex("op", g["op_counter"])
        now = ctx.now()
        op = {"op_id": op_id, "profile": call.profile.name, "seq": 0, "created_at": now,
              "deadline_at": now + OPERATION_DEADLINE_SECONDS, "settled_at": None, "settled_by": None, "frozen": None,
              "wake": asyncio.Event(), "prof": call.profile,
              "targets": [{"name": n, "action": "reconnect" if reconnect else "connect", "state": "pending",
                           "alias": alias, "detail": "", "connect_url": None, "connection_id": None,
                           "repair_id": cid} for n in names]}
        st["ops"][op_id] = op
        g["latest_op"] = (call.profile.name, op_id)
        done = asyncio.Event()

        async def prepare():
            try:
                await ctx.sleep(g["connect_delay"])
                if st["ops"].get(op_id) is not op:
                    return
                _mint(ctx, op, names, reinitiate=False, actor="backend_watcher")
                if _all_resolved(op):
                    _settle(ctx, op, "all_resolved")
            except Exception as exc:          # account.py 89-91: a failed prepare closes the operation
                ctx.log("ERROR", f"connection op {op_id} prepare failed: {type(exc).__name__}: {exc}")
                if st["ops"].get(op_id) is op:
                    del st["ops"][op_id]
                return
            finally:
                done.set()
            if op["settled_at"] is None:
                try:
                    await _watch(ctx, op)
                except Exception as exc:
                    ctx.log("ERROR", f"connection op {op_id} watcher failed: {type(exc).__name__}: {exc}")

        asyncio.ensure_future(prepare())
        try:
            await asyncio.wait_for(asyncio.shield(done.wait()), PREPARE_WAIT_SECONDS * ctx.gw.speed)
        except asyncio.TimeoutError:
            pass
        return _view(op)

    @reg.rpc("connectors.operation.status")
    def connectors_operation_status(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors.py 336-345 (the snapshot with links); 4004 once settled/closed."""
        _op_params(ctx, call.params)
        return _view(_open_op(ctx, call))

    @reg.rpc("connectors.operation.wake")
    def connectors_operation_wake(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors.py 348-358: the watcher reads the account now (run.py 189-200)."""
        _op_params(ctx, call.params)
        op = _open_op(ctx, call)
        op["wake"].set()
        return {"status": "ok"}

    @reg.rpc("connection.respond")
    def connection_respond(ctx: Ctx, call: Call):
        """HA/tui_gateway/methods_connectors.py 361-396; HA/tools/connectors/run.py 89-97 and mcp.py 574-608
        (skip a row, or Continue = settle 'continue'); contract connectors_operation.py 274-311."""
        envelope = {k: v for k, v in call.params.items() if k != "result"}
        _op_params(ctx, envelope)
        answer = call.params.get("result")
        try:
            _check(isinstance(answer, dict) and set(answer) <= {"targets", "settled_by", "said"})
            targets = answer.get("targets", [])
            _check(isinstance(targets, list))
            for t in targets:
                _check(isinstance(t, dict) and set(t) <= {"name", "status", "detail", "env"})
                _check(isinstance(t.get("name"), str) and t.get("status") in ("approved", "skipped"))
                _check(t.get("detail") is None or isinstance(t["detail"], str))
                _check(t.get("env") is None or (isinstance(t["env"], dict)
                                                and all(isinstance(v, str) for v in t["env"].values())))
            _check(answer.get("settled_by") in (None, "all_resolved", "continue", "deadline", "interrupt"))
            _check(answer.get("said") is None or isinstance(answer["said"], str))
        except _Bad:
            raise _cerr(ctx, INVALID_ANSWER) from None
        op = _open_op(ctx, call)
        for entry in targets:
            t = _target(op, entry["name"].strip().lower())
            if t is None or entry["status"] != "skipped":
                continue
            try:
                _transition(ctx, op, t["name"], "skipped", "user")
            except _Illegal:
                if t["state"] not in _RESOLVED and op["settled_at"] is None:
                    raise _cerr(ctx, INVALID_ANSWER) from None
        if answer.get("settled_by") == "continue" and not _all_resolved(op):
            _settle(ctx, op, "continue")
        if op["settled_at"] is None and _all_resolved(op):
            _settle(ctx, op, "all_resolved")
        return {"status": "ok", "settled": op["settled_at"] is not None}

    @reg.rest("GET", "/mock/connections/logo/{file}")
    def logo(ctx: Ctx, req: Req):
        """Mock-only: the logo a catalog row's ``logo_url`` points at (a solid PNG; real logos come from the portal)."""
        slug = req.params["file"].removesuffix(".png")
        rgb = _LOGO_RGB.get(slug)
        if rgb is None or not req.params["file"].endswith(".png"):
            return Raw(404, b"not found", "text/plain; charset=utf-8")
        return Raw(200, _png(rgb), "image/png", {"Cache-Control": "max-age=3600"})

    @reg.rest("GET", "/mock/connections/vendor/{op_id}")
    def vendor_page(ctx: Ctx, req: Req):
        """Mock-only: the vendor sign-in page a ``connect_url`` opens. It never redirects to hermes://."""
        op_id = req.params["op_id"]
        target = req.query("target", "")
        _prof, op = _find_op_anywhere(ctx, op_id)
        if op is None:
            return _page("Sign-in finished", "<h2>This sign-in link is no longer open</h2>"
                         "<p>Go back to Capiz to see where things stand.</p>")
        name = html.escape(target or op["targets"][0]["name"])
        q = f"?target={quote(target or op['targets'][0]['name'])}"
        base = f"/mock/connections/vendor/{quote(op_id)}"
        return _page(f"Sign in to {name}",
                     f"<h2>Allow Hermes to use {name}?</h2><p>This is a pretend sign-in page for the app "
                     f"<code>{name}</code>.</p><p><a class=b href='{base}/approve{q}'>Allow</a>"
                     f"<a class='b alt' href='{base}/deny{q}'>Deny</a>"
                     f"<a class='b alt' href='{base}/expire{q}'>Let the link expire</a></p>")

    @reg.rest("GET", "/mock/connections/vendor/{op_id}/{decision}")
    def vendor_decision(ctx: Ctx, req: Req):
        """Mock-only: the vendor's answer; the operation's watcher then reads the account (managed.py 205-221)."""
        decision = {"approve": "connected", "deny": "failed", "expire": "expired"}.get(req.params["decision"])
        _prof, op = _find_op_anywhere(ctx, req.params["op_id"])
        if decision is None or op is None:
            return _page("Nothing to do", "<h2>This sign-in link is no longer open</h2>")
        names = [req.query("target")] if req.query("target") else [t["name"] for t in op["targets"]]
        for name in names:
            t = _target(op, name or "")
            if t is not None and t.get("connection_id"):
                _vendor_decide(ctx, t["connection_id"], decision)
        word = {"connected": "You're signed in", "failed": "Access declined", "expired": "The link has expired"}[decision]
        return _page(word, f"<h2>{word}</h2><p>You can close this tab and go back to Capiz.</p>"
                     f"<p class=note>A real sign-in would now offer to open "
                     f"<code>hermes://connections/done?op={html.escape(op['op_id'])}</code>; this page does not.</p>")

    # ── Messaging ─────────────────────────────────────────────────────────────────────────────

    @reg.rest("GET", "/api/messaging/platforms")
    def messaging_platforms(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 999-1020 (cards 218-310; available rows
        HA/hermes_cli/catalog_platform_listing.py 38-53, 130-159). The real route may fetch the plugin catalog."""
        prof = req.profile
        st = _st(ctx, prof)
        home = prof.profile_id
        sub = "gateway start" if prof.name == "default" else f"-p {prof.name} gateway start"
        return {"signature": _signature(ctx, prof), "env_path": f"{home}/.env",
                "gateway_start_command": f"hermes {sub}",
                "platforms": [_card(ctx, prof, st, c) for c in st["platforms"]],
                "available": _available_rows(prof, st)}

    @reg.rest("GET", "/api/messaging/platforms/signature")
    def messaging_signature(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 1023-1033: stat-cheap, the page polls it while visible."""
        return {"signature": _signature(ctx, req.profile)}

    @reg.rest("PUT", "/api/messaging/platforms/{platform_id}")
    def messaging_put(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 1091-1164 (validation before any write: 404, 409 multiplex,
        409 locked, 400 key, 400 sentinel, 400 rule), then ``_apply_platform_live`` 1172-1198. Body model
        HA/hermes_cli/web_models.py 81-86."""
        prof = req.profile
        st = _st(ctx, prof)
        body = req.require_json(dict)
        enabled, env, clear = body.get("enabled"), body.get("env", {}), body.get("clear_env", [])
        if enabled is not None and not isinstance(enabled, bool):
            raise ctx.http_422(("body", "enabled"), "Input should be a valid boolean", "bool_type")
        if not isinstance(env, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
            raise ctx.http_422(("body", "env"), "Input should be a valid dictionary of strings", "dict_type")
        if not isinstance(clear, list) or not all(isinstance(k, str) for k in clear):
            raise ctx.http_422(("body", "clear_env"), "Input should be a valid list of strings", "list_type")
        pid = req.params["platform_id"]
        card = _find_card(st, pid)
        if card is None:
            raise ctx.http_error(404, f"Unknown messaging platform: {pid}")
        spec = card["spec"]
        if enabled and pid in _LISTENER_MIRRORS and prof.name != "default":
            raise ctx.http_error(409, f"Cannot enable '{pid}' on profile '{prof.name}': gateway.multiplex_profiles is on "
                                      f"and the default profile's listener already serves it for every profile at "
                                      f"/p/{prof.name}/. Configure it on the default profile instead (disabling or "
                                      "clearing it here is still allowed).")
        if _g(ctx)["locked"]:
            raise ctx.http_error(409, f"Cannot save messaging platform {pid}: this Hermes config is managed by a "
                                      "package manager (mock lock).")
        allowed = {row[0] for row in spec["env"]}
        updates = {}
        for key in clear:
            if key not in allowed:
                raise ctx.http_error(400, f"{key} is not configurable for {spec['name']}")
        for key, value in env.items():
            if key not in allowed:
                raise ctx.http_error(400, f"{key} is not configurable for {spec['name']}")
            trimmed = value.strip()
            if not trimmed:
                continue
            if trimmed.startswith("«redacted") or trimmed == "***" or re.fullmatch(r".{4}\.\.\..{4}", trimmed):
                raise ctx.http_error(400, REDACTED_WRITE_DETAIL)
            if pid == "telegram" and key == "TELEGRAM_BOT_TOKEN" and not re.fullmatch(r"\d+:[A-Za-z0-9_-]{30,}", trimmed):
                raise ctx.http_error(400, "Telegram bot token must be the whole token from @BotFather.")
            if pid == "telegram" and key == "TELEGRAM_ALLOWED_USERS" and not all(
                    re.fullmatch(r"\d+", u.strip()) for u in trimmed.split(",") if u.strip()):
                raise ctx.http_error(400, "Telegram allowed users must be numeric user IDs separated by commas.")
            updates[key] = trimmed
        for key in clear:
            card["env"].pop(key, None)
        for key, value in updates.items():
            _put_env(ctx, card, key, value)
        if enabled is not None:
            card["enabled"] = enabled
        ctx.log("NOTE", f"messaging platform updated: {pid} profile={prof.name} enabled={enabled}",
                env_keys=",".join(sorted(updates)) or "-", cleared=",".join(sorted(clear)) or "-",
                lengths=",".join(str(len(v)) for _k, v in sorted(updates.items())) or "-")
        live = _apply_live(ctx, prof, st, card)
        _platforms_changed(ctx, prof, config=True, runtime=live.get("applied", False))
        return {"ok": True, "platform": pid, "hot_served": live["applied"], "live": live}

    @reg.rest("POST", "/api/messaging/platforms/{platform_id}/test")
    def messaging_test(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 1356-1397 (posture 1273-1353): read semantics, sends nothing."""
        prof = req.profile
        st = _st(ctx, prof)
        card = _find_card(st, req.params["platform_id"])
        if card is None:
            raise ctx.http_error(404, f"Unknown messaging platform: {req.params['platform_id']}")
        payload = _card(ctx, prof, st, card)
        name = card["spec"]["name"]

        def result(ok: bool, message: str) -> dict:
            return {"ok": ok, "state": payload["state"], "message": message}
        if not payload["enabled"]:
            return result(False, f"{name} is disabled. Enable it, then restart the gateway.")
        if not payload["configured"]:
            missing = [f["key"] for f in payload["env_vars"] if f["required"] and not f["is_set"]]
            return result(False, f"Missing required setup: {', '.join(missing)}" if missing else "Platform setup is incomplete.")
        if not payload["gateway_running"]:
            return result(False, "Gateway is not running. Restart the gateway to connect this platform.")
        if payload["state"] == "connected":
            posture = _posture(ctx, prof, st, card)
            if posture is None:
                return result(True, f"{name} is connected.")
            return {"ok": True, "state": "connected", "message": posture["message"], "auth_posture": posture["posture"]}
        if payload.get("error_message"):
            return result(False, payload["error_message"])
        return result(False, "Setup looks complete, but the gateway has not reported a connection yet. Restart the gateway.")

    @reg.rest("POST", "/api/messaging/catalog/{name}/install")
    async def messaging_catalog_install(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 1036-1047; HA/hermes_cli/catalog_platform_listing.py 168-211
        (already installed first, then unknown, blocked, the install). Always 200 with ``ok``."""
        prof = req.profile
        st = _st(ctx, prof)
        name = req.params["name"]
        if name in st["installed"]:
            card = _find_card(st, name)
            return {"ok": True, "plugin_name": name, "platforms": [name] if card else [],
                    "warnings": [] if card else [_RESTART_HINT.format(name=name)], "already_installed": True}
        if name not in st["available"]:
            return {"ok": False, "error": f"'{name}' is not a catalog platform this home can add.", "install_command": ""}
        cmd = _install_command(prof, name)
        if not st["lazy_installs"]:
            return {"ok": False, "error": _BLOCKED_SENTENCES[LAZY_OFF], "install_command": cmd}
        outcome = _g(ctx)["catalog_install"].get(name, "ok")
        await ctx.sleep(20.0 if outcome == "slow" else 1.5)
        if outcome == "fail":
            return {"ok": False, "error": "Could not fetch the plugin's pinned source (mock failure).",
                    "install_command": cmd}
        if name not in st["available"]:          # another install landed meanwhile
            return {"ok": True, "plugin_name": name, "platforms": [], "warnings": [], "already_installed": True}
        st["available"].remove(name)
        st["installed"].append(name)
        platforms, warnings = [], []
        if outcome == "warn":
            warnings.append(_RESTART_HINT.format(name=name))
        else:
            st["platforms"].append(_platform_entry(name, CATALOG_PLATFORMS[name][4]))
            platforms = [name]
        _platforms_changed(ctx, prof, config=True)
        return {"ok": True, "plugin_name": name, "platforms": platforms, "warnings": warnings}

    @reg.rest("POST", "/api/messaging/telegram/onboarding/start")
    def telegram_start(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 884-904 (the real one asks the Nous Telegram setup service)."""
        tg = _g(ctx)["telegram"]
        body = req.json() if isinstance(req.json(), dict) else {}
        if tg["start_fail"]:
            raise ctx.http_error(502, _TG_INCOMPLETE)
        _tg_prune(ctx)
        tg["counter"] += 1
        pid = "tgp_" + _hex("tg", tg["counter"], n=16)
        exp = ctx.now() + 600
        bot_name = str(body.get("bot_name") or "Hermes Agent").strip() or "Hermes Agent"
        link = f"{_origin(ctx)}/mock/connections/telegram/{pid}"
        tg["pairings"][pid] = {"pairing_id": pid, "status": "waiting", "expires_at": _iso(exp), "expires_ts": exp,
                               "bot_username": None, "owner_user_id": None, "polls": 0, "bot_name": bot_name[:64]}
        tg["latest"] = pid
        return {"pairing_id": pid, "suggested_username": "mock_household_bot", "deep_link": link,
                "qr_payload": link, "expires_at": _iso(exp)}

    @reg.rest("GET", "/api/messaging/telegram/onboarding/{pairing_id}")
    def telegram_status(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 907-943: waiting | ready; 410 expired/claimed; 404; 502."""
        tg = _g(ctx)["telegram"]
        _tg_prune(ctx)
        pid = req.params["pairing_id"]
        rec = tg["pairings"].get(pid)
        if rec is None:
            raise ctx.http_error(404, _TG_NOT_FOUND)
        if rec["status"] == "ready":
            return _tg_ready_payload(rec)
        if tg["down"]:
            raise ctx.http_error(502, "Telegram setup service returned an unknown status.")
        if rec["status"] in ("expired", "claimed"):
            del tg["pairings"][pid]
            raise ctx.http_error(410, "This Telegram setup has expired. Start a new setup." if rec["status"] == "expired"
                                 else "This Telegram setup was already used. Start a new setup.")
        rec["polls"] += 1
        if tg["auto"] and rec["polls"] >= tg["auto"]:
            _tg_ready(ctx, rec)
            return _tg_ready_payload(rec)
        return {"status": "waiting", "expires_at": rec["expires_at"]}

    @reg.rest("POST", "/api/messaging/telegram/onboarding/{pairing_id}/apply")
    def telegram_apply(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 946-986 (writes the token, the allowlist and enabled, then a
        best-effort whole-gateway restart: HA/hermes_cli/web_server_gateway.py 742-758)."""
        body = req.require_json(dict)
        ids = body.get("allowed_user_ids")
        if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
            raise ctx.http_422(("body", "allowed_user_ids"), "Input should be a valid list", "list_type")
        normalized = [str(i).strip() for i in ids]
        if not all(re.fullmatch(r"\d+", i) for i in normalized):
            raise ctx.http_error(400, "Allowed Telegram user IDs must be numeric.")
        normalized = list(dict.fromkeys(normalized))
        if not normalized:
            raise ctx.http_error(400, "Add at least one allowed Telegram user ID.")
        tg = _g(ctx)["telegram"]
        _tg_prune(ctx)
        rec = tg["pairings"].get(req.params["pairing_id"])
        if rec is None:
            raise ctx.http_error(404, _TG_NOT_FOUND)
        if rec["status"] != "ready":
            raise ctx.http_error(409, "Telegram setup is not ready yet.")
        if _g(ctx)["locked"]:
            raise ctx.http_error(409, "Cannot save Telegram setup: this Hermes config is managed by a package manager "
                                      "(mock lock).")
        prof = req.profile
        st = _st(ctx, prof)
        card = _find_card(st, "telegram")
        card["env"]["TELEGRAM_BOT_TOKEN"] = rec["token_stored"]
        card["env"]["TELEGRAM_ALLOWED_USERS"] = ",".join(normalized)
        card["enabled"] = True
        del tg["pairings"][rec["pairing_id"]]
        ctx.log("NOTE", f"telegram setup applied to {prof.name}", allowed_users=len(normalized))
        restart = _restart_after(ctx, prof, "Telegram onboarding")
        card["runtime"] = ({"state": "connected", "updated_at": _iso(ctx.now())} if restart["restart_started"] else {})
        _platforms_changed(ctx, prof, config=True, runtime=restart["restart_started"])
        return {"ok": True, "platform": "telegram", "bot_username": rec["bot_username"],
                "needs_restart": not restart["restart_started"], **restart}

    @reg.rest("DELETE", "/api/messaging/telegram/onboarding/{pairing_id}")
    def telegram_cancel(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging.py 989-993: forgets the in-memory setup."""
        _g(ctx)["telegram"]["pairings"].pop(req.params["pairing_id"], None)
        return {"ok": True}

    @reg.rest("GET", "/mock/connections/telegram/{pairing_id}")
    def telegram_page(ctx: Ctx, req: Req):
        """Mock-only: where the Telegram deep link (and its QR code) leads."""
        pid = req.params["pairing_id"]
        rec = _g(ctx)["telegram"]["pairings"].get(pid)
        if rec is None:
            return _page("Telegram setup", "<h2>This Telegram setup is no longer open</h2>")
        return _page("Telegram setup", f"<h2>Create your Telegram bot</h2><p>In real life this link opens Telegram. "
                     f"Here you can pretend the bot <code>{html.escape(rec['bot_name'])}</code> was made.</p>"
                     f"<p><a class=b href='/mock/connections/telegram/{quote(pid)}/ready'>The bot is ready</a></p>")

    @reg.rest("GET", "/mock/connections/telegram/{pairing_id}/ready")
    def telegram_page_ready(ctx: Ctx, req: Req):
        rec = _g(ctx)["telegram"]["pairings"].get(req.params["pairing_id"])
        if rec is None:
            return _page("Telegram setup", "<h2>This Telegram setup is no longer open</h2>")
        _tg_ready(ctx, rec)
        return _page("Telegram setup", "<h2>Your bot is ready</h2><p>Go back to Capiz to finish.</p>")

    @reg.rest("GET", "/api/messaging/relay")
    def messaging_relay(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/messaging_relay.py 20-47; HA/gateway/relay/link.py 213-223. Always the launch
        gateway (the profile is ignored, messaging.py 339-344); no fronted platform means nothing goes outbound."""
        mode = _g(ctx)["relay"]
        if mode == "down":
            raise ctx.http_error(503, {"code": "gateway_not_answering", "message": "The gateway did not answer. Make "
                                       "sure it is running and up to date: it holds the Team Gateway connection."})
        if mode == "not-provisioned":
            raise ctx.http_error(503, {"code": "relay_not_provisioned",
                                       "message": "Team Gateway has not finished setting up this instance yet."})
        if mode == "refused":
            raise ctx.http_error(409, {"code": "connector_refused", "message": "Team Gateway refused the request."})
        if mode == "none":
            return {"managed_by": "connector", "portal_url": PORTAL_AGENTS_URL, "platforms": []}
        now = ctx.now()
        accounts = {"telegram": [{"platformUserId": "40000010", "displayName": "Sam", "linkedAt": _iso(now - 5 * 86400)}],
                    "discord": []}
        return {"managed_by": mode, "portal_url": PORTAL_AGENTS_URL,
                "platforms": [{"platform": p, "bot_url": f"https://relay.example.invalid/bot/{p}", "accounts": accounts[p]}
                              for p in ("discord", "telegram")]}

    # ── Pairing ───────────────────────────────────────────────────────────────────────────────

    @reg.rest("GET", "/api/pairing")
    def pairing_list(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 87-91; HA/gateway/pairing.py 436-442, 588-606 (prunes codes older
        than 1 h: a read that writes). Codes are never returned; a legacy entry reports ``request_id: ""``."""
        prof = req.profile
        st = _st(ctx, prof)
        _prune_pairing(ctx, prof, st)
        now = ctx.now()
        pending = [{"platform": p["platform"], "request_id": p["request_id"], "user_id": p["user_id"],
                    "user_name": p["user_name"], "age_minutes": int((now - p["created_at"]) / 60)}
                   for p in st["pairing"]["pending"]]
        approved = [dict(a) for a in st["pairing"]["approved"]]
        return {"pending": pending, "approved": approved}

    @reg.rest("POST", "/api/pairing/approve")
    def pairing_approve(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 94-120; HA/gateway/pairing.py 531-586 (a request id is never locked
        out; the code path counts failures: 5 → a 1 h lockout, answered 429). Body HA/hermes_cli/web_models.py 453-457."""
        prof = req.profile
        st = _st(ctx, prof)
        body = req.require_json(dict)
        platform = str(body.get("platform") or "").lower().strip()
        request_id, code = str(body.get("request_id") or ""), str(body.get("code") or "")
        target = (request_id or code).strip()
        if not platform or not target:
            raise ctx.http_error(400, "platform and request_id or code are required")
        by_request = bool(request_id) or (len(target) == 16 and all(c in "0123456789abcdefABCDEF" for c in target))
        _prune_pairing(ctx, prof, st)
        pend = [p for p in st["pairing"]["pending"] if p["platform"] == platform]
        if by_request:
            entry = next((p for p in pend if p["request_id"] and p["request_id"].lower() == target.lower()), None)
            if entry is not None:
                return {"ok": True, "user": _approve(ctx, st, entry)}
        else:
            if not _locked_out(ctx, st, platform):
                wanted = "".join(target.upper().split())
                entry = next((p for p in pend if p["request_id"] and p["code_secret"] == wanted), None)
                if entry is not None:
                    st["pairing"]["failed"].pop(platform, None)
                    return {"ok": True, "user": _approve(ctx, st, entry)}
                fails = st["pairing"]["failed"].get(platform, 0) + 1
                st["pairing"]["failed"][platform] = fails
                if fails >= MAX_FAILED_ATTEMPTS:
                    st["pairing"]["lockout"][platform] = ctx.now() + LOCKOUT_SECONDS
                    st["pairing"]["failed"][platform] = 0
            if _locked_out(ctx, st, platform):
                raise ctx.http_error(429, f"Platform '{platform}' is locked out after too many failed approvals.")
        raise ctx.http_error(404, f"Pairing request or code not found or expired for platform '{platform}'.")

    @reg.rest("POST", "/api/pairing/revoke")
    def pairing_revoke(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 123-131; HA/gateway/pairing.py 455-488 (drops their pending codes and
        the allowlist mirror). Body HA/hermes_cli/web_models.py 459-462."""
        prof = req.profile
        st = _st(ctx, prof)
        body = req.require_json(dict)
        platform = str(body.get("platform") or "").lower().strip()
        user_id = str(body.get("user_id") or "")
        if not platform or not user_id:
            raise ctx.http_error(400, "platform and user_id are required")
        approved = st["pairing"]["approved"]
        hit = [a for a in approved if a["platform"] == platform and a["user_id"] == user_id]
        if not hit:
            raise ctx.http_error(404, f"User {user_id} not found in approved list for {platform}.")
        approved[:] = [a for a in approved if a not in hit]
        st["pairing"]["pending"] = [p for p in st["pairing"]["pending"]
                                    if not (p["platform"] == platform and p["user_id"] == user_id)]
        _allowlist_sync(ctx, st, platform, user_id, False)
        ctx.emit_global("pairing.changed", {})
        return {"ok": True}

    @reg.rest("POST", "/api/pairing/clear-pending")
    def pairing_clear(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/ops.py 134-136."""
        st = _st(ctx, req.profile)
        n = len(st["pairing"]["pending"])
        st["pairing"]["pending"] = []
        if n:
            ctx.emit_global("pairing.changed", {})
        return {"ok": True, "cleared": n}
