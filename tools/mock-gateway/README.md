# Mock Hermes gateway (offline testing for Capiz)

Paths under `analysis/`, and `NOTES.md` and `LEFTOVERS.md` files, are internal working notes that are not in this repository.

A stand-in for the Hermes Agent **1.0.7** gateway that Capiz talks to, so the app can be
tested without a live Hermes install (PARITY §4.0). It uses only the Python 3.12 standard library
and writes only inside this project:

| What | Where |
|---|---|
| Fake `HERMES_HOME` (mode 0700, with `profiles/bumble`) | `data/mock/home/` |
| Sticky active profile (`bumble` unless `--active-profile` says otherwise) | `data/mock/home/active_profile` |
| Control socket (AF_UNIX, mode 0600) | `data/mock/home/gateway.sock` |
| `gateway_state.json` (points health checks at the mock) | `data/mock/home/gateway_state.json` |
| PID file while running | `data/mock/home.pid` |
| Request log | `data/mock/mock.log` |
| With `--tag LABEL`: home, PID file and log | `data/mock/s2/LABEL/home/`, `data/mock/s2/LABEL/home.pid`, `data/mock/s2/LABEL/mock.log` |

No secrets are created. The log never contains ticket values, only a short SHA-256 reference
(`ref=…`).

## Run it

```sh
cd <this repository>
python3 tools/mock-gateway/mock_gateway.py            # --home data/mock/home --port 0
```

It prints:

```
MOCK_API_ORIGIN=http://127.0.0.1:54821
MOCK_HERMES_HOME=<this repository>/data/mock/home
MOCK_CONTROL_SOCKET=<this repository>/data/mock/home/gateway.sock
MOCK_PID=68678
```

and then echoes each log line (use `--quiet` to stop that). Stop it with Ctrl-C or
`kill -TERM <pid>`. It removes the socket and the PID file when it exits.

Options:

| Flag | Meaning |
|---|---|
| `--home DIR` | Fake Hermes home. Must be inside this project. Default `data/mock/home`. |
| `--port N` | Listener port. Default `0` (an ephemeral port, as Hermes uses). |
| `--log FILE` | Log file. Must be inside this project. Default `data/mock/mock.log`. |
| `--speed X` | Delay multiplier for scripted streams. `0.2` is 5× faster, `3` is slower. |
| `--ws-reject close\|http` | How a refused `/api/ws` upgrade is answered. `close` (default) accepts, then closes with the code (4401, 4403 or 1013) so you can see it. `http` answers **HTTP 403** before the upgrade, which is what the real gateway (uvicorn) does. |
| `--strict-ids` | Run-control verbs (`prompt.submit`, `session.interrupt`, `session.steer`, `approval.respond`, …) refuse the stored session id and need the live one. |
| `--lenient` | Accept an older `execution_generation`. Implies `--lenient-profiles`. |
| `--lenient-profiles` | The old forgiving profile routing: find a sibling profile's session without `params.profile`, and strip `profile` on every verb. The real gateway does neither (see "Profile routing"). |
| `--active-profile NAME` | Write `NAME` (`default` or `bumble`) to `<home>/active_profile`. `none` removes the file. Without the flag, `bumble` is written only when the file is missing (a new home). |
| `--quiet` | Do not echo log lines. |
| `--tag LABEL` | A builder's own layout: `--home data/mock/s2/LABEL/home --log data/mock/s2/LABEL/mock.log` (unless those are given). LABEL is 1-20 characters of `a-z 0-9 - _`, so the socket path stays under the 103-byte limit. `--admin` takes `--tag` too. Env `HERMES_MOCK_TAG_ROOT=data/mock/s3` (Stage 3) replaces `data/mock/s2` for `--tag` in the mock and in `selftest.py`; it must name a folder inside `data/mock`, relative to the project root, or `--tag` is refused. |
| `--stage2 all\|none\|a,b` | Which Stage 2 modules to load from `stage2/` (default `all`, env `HERMES_MOCK_STAGE2`). See "Stage 2 modules". |
| `--stage2-path DIR` | An extra folder (inside the project) searched for modules after `stage2/` (env `HERMES_MOCK_STAGE2_PATH`), for experiments. |

## Point Capiz at it

`AppPaths.hermesHome` honours `HERMES_HOME`, so the app discovers the mock through its control
socket exactly as it discovers the real gateway:

```sh
open -n --env HERMES_HOME="$PWD/data/mock/home" "build/dev/Capiz.app"
```

**Start the mock first.** If it is stopped, Start in the app does nothing: the app never starts a real Hermes
in a test home.

Then watch `data/mock/mock.log`: every REST call shows its ticket purpose, status and, for a
refusal, the reason (for example `Origin header present`, `missing X-Hermes-Gateway-Ticket`,
`reused`, `/api/cron/jobs requires ?profile=<name>`).

`gateway_state.json` sets `platforms.api_server.listener_base` to the mock, and the mock answers
`GET /health`. Anything that still reads that file therefore checks the mock and not the live
`:8642`. The current native layer already takes liveness from `identify`.

## Admin actions (mock only)

These go over the control socket as the extra verb `mock-admin`:

```sh
python3 tools/mock-gateway/mock_gateway.py --admin stats           # counters: tickets, sockets, requests
python3 tools/mock-gateway/mock_gateway.py --admin drain           # state=draining: open sockets close 1013, REST 503
python3 tools/mock-gateway/mock_gateway.py --admin ready           # back to ready
python3 tools/mock-gateway/mock_gateway.py --admin restart         # new instance_id, epoch+1, NEW PORT, tickets revoked,
                                                                    # new start_time / boot_id, state ready
python3 tools/mock-gateway/mock_gateway.py --admin kick            # drop every socket without a close frame
python3 tools/mock-gateway/mock_gateway.py --admin expire-tickets  # revoke outstanding tickets ("stale ticket")
python3 tools/mock-gateway/mock_gateway.py --admin "stop-race finish"    # next Stop: the turn finishes first (d1)
python3 tools/mock-gateway/mock_gateway.py --admin "stop-race followup"  # next Stop: lands after the steer is stored (d2)
python3 tools/mock-gateway/mock_gateway.py --admin "stop-race late"      # next Stop: lands after settlement (d3)
python3 tools/mock-gateway/mock_gateway.py --admin "stop-race off"       # disarm
python3 tools/mock-gateway/mock_gateway.py --admin "finalize-window 1.5" # finalizer window for every turn (0 = off)
python3 tools/mock-gateway/mock_gateway.py --admin "post-settle-window 6" # late-steer window after every normal turn end (0 = off)
```

The `stop-race` and `finalize-window` actions script the Stop-vs-finish race for steers;
`post-settle-window` (alias `late-steer`) scripts a steer that arrives after the turn-end settle; see
"Steer" below.

Add `--home DIR` (or `--tag LABEL`) if the mock runs with a different home. The Stage 2 verbs (faults,
jobs, events, plugins, runtime profiles and each module's own `<group> <verb>`) are listed under
"Stage 2 modules"; `--admin stats` also reports `stage2: {loaded, failed, faults, jobs, …}`.

## What it implements

### Control socket (`gateway.sock`)

One JSON line in and one JSON line out per connection (it closes after the reply). The socket is
0600 and the home is 0700, so the native `ControlSocket` ownership checks pass. Peers that run as
another user are refused.

- `identify`: `{ok, protocol:1, id, result:{instance_id, runtime_protocol:1, authority_epoch, state, api_origin, served_profiles:[{profile_id, home}×2], capabilities:["session-authority-v1","durable-admission-v1","event-replay-v1"], supervisor:"none", pid, code_version:"1.0.7-mock", code_sha:"mock", …}}`.
- `session-ticket` with `{profile_id, instance_id, purpose, scope?}`: returns `{ticket, expires_in_seconds:30, instance_id, profile_id, runtime_protocol:1}`. It checks the rules of `gateway/control_socket.py` and `runtime_bootstrap.py`:
  - the params are a closed set;
  - the `instance_id` must be current (else `stale runtime instance`);
  - the profile must be served;
  - `scope:"host"` is allowed only for `interactive`;
  - at most 1024 tickets may be outstanding.
  - Errors look like `{"ok":false,"error":"PermissionError: …"}`.
- Tickets are single-use, last 30 s and are stored as SHA-256 hashes. A wrong-purpose redemption does **not** consume the ticket, as in Hermes. Every mint, redemption and refusal is logged (a reuse is named as a reuse).
- `status` and `mock-admin` are also served.
- A restart (`--admin restart`, a module's `ctx.gateway_restart`, Stage 2 `system`'s restart) acts like a new
  gateway process: `start_time` (identify/status) is the restart time, the state is `ready`, and Stage 2's
  `/api/system/stats` `process.create_time` follows it. The pid stays the mock's own.

### REST (`http://127.0.0.1:<port>`)

Guarded like `hermes_cli/dashboard_auth/native_http.py`:

- **Any `Origin` header** (even on a public path) → `401 {"detail":"Unauthorized"}`.
- A bad `Host` header → 400.
- Public paths work without a ticket: `/api/health`, `/api/status`, `/api/model/info`, `/health`.
- Every other route needs **exactly one** `X-Hermes-Gateway-Ticket` with purpose `native-http`. A missing, reused, expired or wrong-purpose ticket → 401.
- Profile scope → `403 {"detail":"profile_scope_mismatch"}`:
  - `?profile=` (or `profile` in a JSON body) must name the ticket's home. On most routes, an empty or `current` value means the ticket's home. On `/api/profiles/*`, `/api/cron/jobs*` and `/api/sessions*`, the name is compared exactly.
  - `/api/cron/jobs` **requires** `?profile=`.
  - `/api/profiles/sessions/sidebar` **requires** `?recents_profile=<the ticket's profile>`. `all` is refused for a native ticket.
- While draining, everything except the public GETs → `503 {"error":"gateway_not_ready"}`.

Routes:

| Route | Answer |
|---|---|
| `GET /api/health`, `GET /api/status` | Liveness. `status` has `version:"1.0.7"`, `gateway_mode:"multiplex"`, `profiles:["default","bumble"]`, `auth_required:false`, `boot_id`, … |
| `GET /api/profiles` | The `_profile_to_dict` rows (`name, path, is_default, model, provider, skill_count, description, …`) |
| `GET /api/profiles/active` | `{active, current}`: `active` is `<home>/active_profile` (or `default`), `current` is always `default` (the profile the server runs as) |
| `GET /api/model/options`, `GET /api/model/info` | Anthropic, OpenRouter and Local providers. The model, provider and context window. |
| `GET /api/profiles/sessions/sidebar?recents_profile=` | `{recents:{sessions, profiles_truncated, profiles_usage}, cron:{sessions}, messaging:{sessions,total}, errors, storage}` |
| `GET /api/sessions`, `/api/sessions/search?q=`, `/api/sessions/{id}`, `/api/sessions/{id}/messages` | List rows. FTS-style search results with a `>>>match<<<` snippet. One session row. A `{session_id, profile, messages, pagination}` page (newest 500 by default). |
| `GET /api/sessions/{id}/mutation-snapshot`, `PATCH /api/sessions/{id}` | The fence counters `{session_id, exists, runtime_revision, runtime_generation, project_id}`. A fenced `sidebar` mutation (`title`, `archived`, `hidden`, `pinned`, `unread`; `request_id` + `expected_revision` required, as in 1.0.7: unfenced → 409 `client_upgrade_required`, stale → 409 `revision_conflict`). This is how the app renames a chat that is not open, and how it archives one. |
| `DELETE /api/sessions/{id}?request_id=&expected_revision=&expected_generation=` | Deletes the chat, with the same fence in the query: `{ok, deleted_ids}`, or `{ok, already_absent}` for one that is gone. Refused with 409 `session_busy` while its agent works. A title with `[children]` answers 409 `session_has_children`, one with `[locked]` 404 `not_found`. |
| `GET /api/cron/jobs?profile=` | A list of job dicts (`id, name, prompt, schedule{kind,expr,display}, enabled, state, next_run_at, …`) |
| `GET /api/skills`, `GET /api/memory` | Skill rows (`name, description, category, enabled, locked, usage, provenance`). `{active, providers, builtin_files}`. |
| `POST /api/audio/transcribe` | `{transcript, provider:"mock"}` |
| `GET /api/audio/voice-config` | Voice is off: `{ok:true, stt:{mode:"relay", reason, streaming:false, streaming_conversation:false, preview:false, preview_conversation:false}, tts:{mode:"relay", reason, available:false}}` (`speech/voice/client_config.py`) |
| `GET /api/audio/voice-live/status` | Nothing live: `{ok:true, selected:"auto", mode:"chained", available:false, reason:null, model:"", voice:"", greeting:false, engines:{gpt-live, grok-live, gemini-live, elevenlabs-live: {available:false, reason, model, voice}}}` (`speech/voice/live_engines.py`) |
| `GET /api/actions/{name}/status?lines=` | Stage 2 core: the latest run of a spawned action `{name, running, exit_code, pid, lines}`; never run → `running:false, exit_code:null, pid:null, lines:[]`; unknown name → `404 {"detail":"Unknown action: <name>"}` |
| any other `/api/*` | A Stage 2 module route if one is loaded, else `404 {"detail":"Not Found","mock":"route not implemented"}` (logged as such, so you can see which routes the UI needs) |

Seeded chats:

- **default**: "Trip planning" (pinned), "Refactor notes" (cli), "Explain WebSockets", "Server disk check" (with a tool call), "Daily digest" (cron), "Grocery list" (telegram), and "Old experiment" (archived).
- **bumble**: "Morning briefing" and "Household budget". The last reply in "Household budget" is a
  **stopped reply**, stored the way 1.0.7 stores one (see "Interrupted turns").

The state is in memory, so it resets each time the mock starts. It survives `--admin restart`.

### `/api/ws` (canonical JSON-RPC 2.0, `hermes-gateway-v1`)

The RFC 6455 handshake and framing are implemented by hand. The mock checks:

- client frames are masked;
- no extensions are used (any `permessage-deflate` offer is ignored);
- ping is answered with pong;
- close is echoed;
- fragmented messages are reassembled;
- messages are at most 16 MiB.

Upgrade rules (from `gateway/run_api.py`):

| Condition | Result |
|---|---|
| `Origin` present | 4403 |
| No `hermes-gateway-ticket.*` subprotocol | 4401 |
| Ticket without `hermes-gateway-v1`, or two tickets | 4403 |
| Gateway draining | 1013 |
| Ticket invalid, reused or of the wrong purpose (`interactive` is required) | 4401 |
| Accepted | `101` with `Sec-WebSocket-Protocol: hermes-gateway-v1` only (the ticket protocol is never echoed) |

With `--ws-reject http`, every refusal is an HTTP 403 instead (see "Notes for the app").

First frame: `event gateway.ready {skin, skin_etag, change_events, heartbeat:true, replay_epoch, resumed_handshake:true, session_authority:true, reply_surface:true, skin_profile, profile_skins}`.

Global events (`sessions.changed`, and the Stage 2 modules' `cron.changed`, `skills.changed`, …) go to
every socket as `{"type":…, "session_id":"", "payload":…}`, with `session_id` an empty string as in
`tui_gateway/server.py` 579-582.

Validation is like the canonical dispatcher:

- **Canonical methods** use closed key sets. An unknown or missing key → `4001 invalid_params` with `data.fields`.
- **Legacy methods** that are still reachable answer `4000` for an unknown key.
- **Blocked legacy names** (`session.title`, `session.status`, `session.usage`, `session.activate`, `session.compress`, …) and unknown methods → `-32601` with `data:{reason:"unknown_method"}`.
- **`params.profile`** routes the call (see "Profile routing" below).

#### Profile routing (from `gateway/session_controls.py` `dispatch` and `_sibling_for`)

- The socket's own authority is the ticket's profile. Capiz mints its host-scoped
  `interactive` ticket for the default home, so the host is **`default`**. **`bumble`** is a sibling.
- Only a non-empty string `params.profile` routes. It goes to a served sibling (host-scoped tickets
  only) or to the socket's own home. An unserved name, or a sibling named on a profile-bound ticket,
  → `4001 profile_mismatch`.
- **Without `profile`, the frame goes to the host.** A sibling's session is not found there:
  `{code:4001, message:"not_found", data:{reason:"not_found"}}`. This applies to every session-bound
  verb (`session.resume/info/stats/history/context_breakdown/transcript/mutate/interrupt/steer`,
  `prompt.submit/cancel/receipt`, `approval.respond`, `clarify.respond`, `subagent.list`, …).
  `session.create` and `session.list` without `profile` create and list in `default`. With
  `profile:"bumble"` they create and list in bumble.
- After routing, `profile` is **stripped only for the `_PROFILE_IMPLICIT` verbs**: `session.create`,
  `session.list`, `session.info`, `session.resume`, `session.detach`, `prompt.submit`,
  `prompt.receipt`, `prompt.cancel`, `prompt.resolve_unknown`, `prompt.steer_queued`,
  `prompt.replace_queued`, `prompt.resume_queue`, `session.interrupt`, `session.events.since`,
  `session.mutate`, `session.stats`, `session.account_usage`, `approval.respond`, `clarify.respond`.
  Every other verb keeps `profile`, so its closed key set decides. For example, `runtime.describe
  {profile}` → `4001 invalid_params fields:["profile"]`. `session.history`, `session.transcript`,
  `session.context_breakdown`, `session.steer`, `config.get`, `model.options` and `subagent.list`
  allow it.
- A routed call is logged as `ROUTE … -> sibling profile 'bumble'`. A sibling's session addressed
  without `profile` is logged as a `NOTE`.
- Routing runs before any handler, legacy verbs included: an unserved `profile` on `profiles.describe`,
  `mcp.servers.list`, … is `4001 profile_mismatch`, as 1.0.7's session-authority dispatch answers
  (`gateway/session_controls.py` 244-270, 404-409). The legacy wrapper's `4064 "profile '<p>' not found"`
  (`tui_gateway/methods_tools.py` 58-61) is only reached on a transport without a session authority
  (`tui_gateway/ws.py` 449-483), so the mock never answers it for `profile`. (`profiles.describe` does answer
  `4063 "name required"` / `4064 "profile '<name>' not found"` for its own `name` key, legacy style without
  `data`, `tui_gateway/methods_profiles.py` 67-79.)
- `--lenient-profiles` (or `--lenient`) brings back the old forgiving behaviour.

Methods:

| Group | Methods |
|---|---|
| Handshake | `client.hello` (applies capabilities and replays `watermarks`), `client.capabilities`, `gateway.ping`, `gateway.capabilities`, `runtime.describe` |
| Roster and config | `profiles.list`, `profiles.describe`, `model.options`, `commands.catalog`, `config.get`, `config.set` (`key:"model"` → `use_session_mutation_model`), `prompt.history.list/add`, `projects.list/tree` (empty), `insights.get` |
| Sessions | `session.list` (`scope` live\|stored, `picker`, `query`, `cursor`), `session.active_list`, `session.most_recent`, `session.create`, `session.resume` (snapshot; `omit_messages`), `session.detach`, `session.history`, `session.transcript` (cursor pages, `order`), `session.info`, `session.stats`, `session.context_breakdown`, `session.account_usage`, `session.export`, `session.events.since` |
| Turns | `prompt.submit` (**`submission_id` required**; idempotent per id; queues while a turn runs), `prompt.cancel`, `prompt.receipt` (`include_result:true` on a terminal admission adds `result {final_response, pending_steer?}` and `usage`), `prompt.resume_queue`, `session.interrupt` (`execution_generation`, `hold_queue`), `session.steer` (see "Steer"), `session.redirect` |
| Prompts | `approval.respond`, `clarify.respond` |
| Ancillary | `subagent.list` → `{subagents:[], delegations:[]}` |
| Edits | `session.mutate` with `rename`, `archive`, `sidebar`, `delete`, `rewind`, `reset`, `model`, `reasoning`, `workspace`, `branch`, `compress`, `edit_policy`, `editor_mcp`. Each is fenced by `expected_revision` (`revision_conflict`). `expected_generation` is checked when given (`stale_generation`). Most are refused mid-turn (`session_busy`). A retried `request_id` returns the same receipt. |

Session model:

- `session.create` returns a snapshot whose `session_id` is a **live id** (`live_…`), different from `stored_session_id` (`YYYYMMDD_HHMMSS_xxxxxx`). Events carry the live id. Reads and `session.resume` accept either id. Run-control verbs accept either id unless `--strict-ids` is set; using the stored id there is logged as a note.
- Like Hermes, a new chat is **not** in `session.list {scope:"stored"}` (or the REST lists) until its first prompt.
- `execution_generation` goes up by one each time a turn starts. The admission receipt and every event of that turn carry it. `session.interrupt` needs the current generation, even when idle. `session.steer`, `session.redirect` and `approval.respond`/`clarify.respond` also need the turn to be running. Otherwise → `4001 stale_generation`.
- Every session event carries `session_id` (live), `seq` (per session, strictly increasing), `replay_epoch`, `authority_epoch`, `execution_generation` and `admission_id`.
- The last 2000 events per session are kept for `session.events.since` and `client.hello` replay. An unknown `replay_epoch` → `snapshot_required:true`. `--admin restart` changes the epoch.
- Global events: `sessions.changed` when a chat is stored (first prompt), a turn ends, or a chat is renamed,
  archived or deleted, in 1.0.7's shape (`tui_gateway/change_watcher.py` 631-662,
  `tui_gateway/change_notice_log.py` 315-382, contract `tui_gateway/contracts/events.py` 929-967):
  `{profiles:[name], changes:[{profile, seq, full_refresh, tree_changed, session_ids?, deleted_ids?}],
  broadcast_id:"<replay_epoch>:<n>", full_refresh?}`. `seq` counts per profile and is shared with the Stage 2
  modules (`ctx.sessions_changed`); `session_ids` / `deleted_ids` are stored ids (only when non-empty);
  `tree_changed` is true for a new row, an archive or a delete. A profile that appeared, left (removed: the
  removed name) or was renamed (old and new name) is a `full_refresh: true` entry with no ids, and then the
  payload's own `full_refresh: true`. Counters and `broadcast_id` restart with `--admin restart`.
- **A scheduled job's chat is read-only.** `prompt.submit` into a session whose source is `cron` (the
  "Daily digest" chat, a Routines run, an Inbox item) is admitted (`status:"started"`) but never run: it
  settles with `message.complete {text, content, admission_id, outcome:"failed", status:"error",
  error_surface:{layer:"gateway", code:"cron_session_read_only", retryable:false}}` and the receipt goes
  terminal/failed. Nothing is stored (`gateway/session_cron.py` 153-156, 331-345; the text is
  `gateway.errors.cron_session_read_only`).
- **Model follows the agent.** With Stage 2 `agents` loaded, `GET /api/model/info`, `config.get {key:"model"}`
  (no session), `/api/model/options` (core), `profiles.list`/`/api/profiles` rows and a new chat's model read
  `agents.model_of(profile)`, so a change on the Agents page (or Local models' "Use for <agent>") shows
  everywhere; with `--stage2 none` they read the seeded profile.

### Attachments (`file.attach`, `image.attach`, `image.attach_bytes`, `image.detach`)

As 1.0.7 `methods_prompt.py` / `prompt_attachments.py`: `file.attach {session_id, path | data_url, name}` decodes a
base64 `data:` URL (4015 without path/data_url, 4016 bad base64, 4017 over 25 MiB) and answers `{attached, name, path,
ref_path, ref_text: "@file:<ref>", uploaded}` with the path Hermes would use under `<home>/workspace/attachments/`
(the ref is quoted when it has spaces); `image.attach_bytes {content_base64|data, filename, ext}` sniffs the type and
queues an image (`{attached, path, count, text, name, bytes}`), `image.attach {path}` queues a named image,
`image.detach {path}` drops it. Errors use the legacy shape (no `data`). The mock never writes these files; the next
turn clears the queue. `HEAD /api/files/download` answers 405 like 1.0.7's FastAPI route (the app then probes with a
ranged GET, `lib/media-source.mjs`).

### Scripted turns (chosen by words in the prompt)

| Prompt contains | What streams |
|---|---|
| *(anything else)* | `message.start`, `status.update`, `reasoning.delta`×3, then `message.delta` chunks of markdown with a heading, lists, a link, a python code block, a table and a quote. Then `session.usage` and `message.complete {text, content, usage, status:"complete", outcome:"completed", admission_id, persisted_turn, reasoning}`. The first turn also sends `session.title`. |
| `tool` | `tool.generating`, `tool.start {tool_id,name,args,preview,context}`, `tool.progress`×3, `tool.complete {result_text, summary, duration_s}`, `message.interim` (commentary, `already_streamed:false`), then the answer. A steer sent before `tool.complete` is read at this tool boundary (see "Steer"). **`long tool`**: 12 progress steps (about 3 s at `--speed 1`), to steer while the tool runs. |
| `approve` | `approval.request {kind, prompt_id, execution_generation, command, description, choices:[once,deny,session,always], timeout_s}`, then it waits for `approval.respond`. Then `approval.settled`, and the tool runs (or not, on `deny`). A Stop sends `approval.cancelled`. |
| `clarify` | A `clarify` **tool call** (as live): `tool.generating`, `tool.start {name:"clarify"}`, `clarify.request {prompt_id, question, choices, multi_select:false}`, then it waits for `clarify.respond` (an empty answer means skipped). Then `clarify.settled`, `tool.complete`, the stored assistant `tool_calls` row and `clarify` tool row, and an answer that uses the choice. A steer sent while the question is open is read at that tool boundary (a `steer` row). |
| `secret` | A server→client request `{"id":"srq-N","method":"secret","params":{session_id, env_var, prompt}}`. It is sent only to a socket that declared `server_requests:true`; otherwise the turn says it failed fast. It waits for the JSON-RPC reply and reports only the length of the value. A withdrawn request sends `request.cancel`. |
| `slow` | About 85 chunks, 0.35 s apart (about 30 s), for trying Stop and Steer. It has no tool call, so a steer is **not** read mid-reply: it runs as a follow-up when the reply ends, or is dropped by a Stop (see "Steer"). A redirect switches the answer. |
| `error` | Part of an answer, then `error {message, code:"provider_error"}` and `message.complete {status:"error", error, recoverable:true, partial:true}` |
| `story` | A long plain-text reply (about 106 chunks, 0.3 s apart, about 32 s) with **no tool call**, like the live re-test's lighthouse story. With `short` (or `race`) in the prompt it streams one paragraph (about 22 chunks, 7 s). A steer is never read mid-reply. **Stop** drops it. If the reply finishes, the steer runs as a follow-up: a seal, then a **plain** user row (the raw steer text), then a reply that starts *About your follow-up (“…”)*, all in the same admission and generation (see "Steer"). |
| `race` (modifier) | Opens a 1.5 s **finalizer window** after the reply's last delta, and the same window again after a follow-up's user row is stored. A Stop in the first window lands after the model loop ended (d1). A Stop in the second lands after the steer was stored (d2). The windows are real seconds, not scaled by `--speed`. Example: `tell a story race`. |
| `steer-reject` (modifier) | `session.steer` on this turn answers `{status:"rejected", text, execution_generation, authority_epoch, delivered:false}` and buffers nothing. This is what Hermes answers when no live agent can take the steer. |
| `steer-receipt` (modifier) | A leftover steer is **handed back** instead of running: the turn settles completed with no follow-up, and `prompt.receipt {admission_id, include_result:true}` returns `result.pending_steer` = the steer text (`gateway/run_busy.py` 216-287). |
| `lines` | A short reply with one value per line, separated by single newlines (markdown soft breaks): `Here are the squares:`, `1 1` … `10 100`, `Done.` Use it to check that the app keeps the line breaks. |
| `clarify-refuse` | The `clarify` scenario. The **first** `clarify.respond` for its prompt is refused with `4001 not_found` (`data:{reason:"not_found"}`), even with the right `profile` and generation. The prompt stays open (it is still in the snapshot's `prompts[]`), so a retry resolves it. Use this to test the app's error path for a refused answer. |
| `approve-refuse` | The same for the `approve` scenario and `approval.respond`. |

An interrupted turn ends with `message.complete {status:"interrupted", outcome:"cancelled", partial:true}`. A queued prompt then starts by itself, unless `hold_queue` was set.

### Steer (Hermes 1.0.7, session-authority path)

The mock follows the path Capiz uses: `/api/ws`, then `gateway.session_controls`, then
`gateway/run_turn.py`. It does **not** follow the legacy `tui_gateway/prompt_turn.py` and
`session_auto_continue.py` sidecar path, which `/api/ws` never reaches. These rules apply to **every**
scenario.

- **`session.steer`** (`gateway/session_busy_controls.py` 246-304). It needs the running generation
  (otherwise `stale_generation`). Blank text with no attachments → `4001 invalid_params
  fields:["text"]`. It answers `{status:"queued", text, execution_generation, authority_epoch}`.
  **No event is published**, neither at steer time nor when the steer is read: there is no
  `status.update` and no `steer.queued`.
- **Read at a tool boundary** (`agent/agent_runtime_helpers.py` 3113-3151). After a tool batch, every
  buffered steer is joined with `\n` into **one** user row stored right after the tool result:
  `content = "[OUT-OF-BAND USER MESSAGE — …]\n<steer>\n[/OUT-OF-BAND USER MESSAGE]"`,
  `display_kind:"steer"`, with no `display_metadata` and no `finish_reason`. The turn continues; the
  following text starts *Noted, …*. `session.history` and `display_messages` show the unwrapped
  words (`text`/`content` = the steer). `session.transcript`, REST messages and resume `messages`
  keep the marker. Rows: prompt, assistant (`tool_calls`, `finish_reason:"tool_calls"`), tool,
  user steer, assistant (`finish_reason:"stop"`). `persisted_turn.user_row_ids` = [prompt row,
  steer row]. A steer is never read mid-reply in a turn without a tool call.
- **Leftover on a normal finish** (`_merge_leftover_steer`, then `_run_agent_queued_followup`):
  1. turn 1's reply is stored (`finish_reason:"stop"`);
  2. if turn 1 streamed text, `message.interim {text:"", already_streamed:true, turn_id, segment}`
     **seals** the segment, and later deltas use `segment+1`, starting again at offset 0;
  3. the steer is stored as a **plain** user row: the raw text, no `display_kind`, no
     `display_metadata`;
  4. the follow-up reply streams with **no** `message.start`, in the **same admission and
     generation** (no new admission);
  5. steers sent during the follow-up repeat this, up to 3 rounds. A leftover after the third round is
     **requeued**, not dropped (`run_turn.py` 1568-1575 `_requeue_at_depth_cap`, `run_busy.py` 134-146):
     it goes to the head of the admission queue as a **carry-over turn** that runs after the chain
     (its own admission, generation N+1 and `message.start`; a plain user row with no
     `display_metadata`);
  6. **one** `message.complete` closes the chain. Its `text` is the **last follow-up's reply
     only**, and `persisted_turn` describes the follow-up turn (`user_row_id` = the plain row,
     `submission_id` = the original one).
- **Stop** (`interrupt_control.py` `_settle_turn_end_steer`). Unread steers are **dropped**: they are
  not requeued and not handed back, and no event, row or log line in the reply mentions them.
  `message.complete {status:"interrupted", outcome:"cancelled", partial:true}`.
- **Stop racing a normal finish.** Two ways to script it:
  - the `race` modifier, with real 1.5 s windows (see the table above);
  - `--admin "stop-race finish|followup|late"`, one shot. It arms the **next** `session.interrupt`
    that reaches a streaming turn (not one waiting on an approval, clarify or secret prompt). When
    the Stop arrives, the rest of the reply is flushed at once (the model loop "finishes first"),
    and then:

  | Variant | Stop lands | `session.interrupt` answers | Result |
  |---|---|---|---|
  | **d1** `finish` (or a Stop in the `race` finalizer window) | before the turn-end settle | the handle, `execution_state:"running"` | Steer dropped. `message.complete {status:"complete", outcome:"completed"}`, reply stored with `finish_reason:"stop"` and no interrupted metadata, no seal, no steer row. |
  | **d2** `followup` (or a Stop in the `race` follow-up-start window) | after the steer was stored as the follow-up's user row | the handle | Seal, plain user row, **no** assistant row after it. `message.complete {status:"interrupted", outcome:"cancelled", partial:true, text:""}`, `persisted_turn {user_row_id: the plain row, complete:false, final_assistant_row_id:null}`. |
  | **d3** `late` | after settlement | `4001 stale_generation`, sent once the chain has finished | Same as a normal finish: the steer ran as a follow-up. |

  `--admin "finalize-window <s>"` opens the d1/d2 windows on every turn, without `race` in the prompt.
- **Late steer** (`--admin "post-settle-window <s>"`). In Hermes the finalizer settles the steer
  (`_settle_turn_end_steer`) BEFORE memory sync, hooks and persistence, and the admission settles
  after them. A `session.steer` in that gap still answers `queued` (the generation is running) and is
  buffered on the cached agent; nothing reads it in this turn, `interrupt()` never drops it, and the
  next turn's `adopt_agent` keeps it (soft clear). With the window set, every turn that ends normally
  waits `<s>` real seconds in that state before `message.complete`: a steer sent then gets no row and
  no follow-up (a Stop then answers the handle and changes nothing), and the chat's **next** turn reads
  it (at its first tool step as a `steer` row, or as a follow-up when it ends). The app's ledger reports
  this as "Steer arrived late" and decides it again when the next run ends.
- **Queued prompts.** Capiz queues on the client, so the gateway sees steer, Stop, then a
  fresh `prompt.submit`: a new admission with generation N+1 and its own `message.start`. A prompt
  queued on the gateway (sent while busy) also starts as N+1 after the Stop. A steer is never merged
  into a queued admission.
- **Live attach.** A second socket that called `session.resume` gets the same events, including the
  seal and the single `message.complete`. Its `session.steer` and `session.interrupt` behave the
  same as the submitter's.
- **Prompt rows** carry `display_metadata {gateway_input_owner, submission_id}`, like live rows
  6829/6833/6837. Follow-up rows carry none. The app can anchor on the run's prompt row with the
  `submission_id` it sent.
- **`message.complete`** carries `admission_id`, `outcome` (`completed` | `cancelled` | `failed`),
  `content` (= `text`) and `persisted_turn {row_ids, complete, user_row_id, user_row_ids,
  final_assistant_row_id, submission_id}` for the chain's last turn.
- Not modelled: a steer on a turn that fails (`error`) is dropped. A steer latched before the agent
  is adopted behaves like any buffered steer.

### Interrupted turns (stored rows)

A stopped reply is stored the way 1.0.7 stores it (`agent/turn_api_call.py`,
`agent/message_sanitization.py`, `tui_gateway/session_history.py`):

- Partial text → an assistant row `{content: <partial>, finish_reason:"interrupted",
  display_metadata:{interrupted:true}}`. Its reasoning is **not** stored (as in the live test).
- No partial text after a tool row → a hidden placeholder row `{content:"", display_kind:"hidden",
  api_content:"[interrupt: no assistant output for this turn]", finish_reason:"interrupted",
  display_metadata:{interrupted:true}}`. No partial text and no tool row → no row.
- **`session.resume`** answers the raw stored rows in `messages` (hidden rows, `finish_reason` and
  `api_content` included), as 1.0.7's `_resume_transcript` does; with `display_projection:true` it adds
  the display projection as a separate `display_messages` key.
- **`session.history`** (display projection) leaves out hidden rows. It carries
  `display_metadata:{interrupted:true}` on the stopped reply, but **not** `finish_reason` or
  `api_content`.
- **REST `/api/sessions/{id}/messages` and `session.transcript`** (wire rows) keep `finish_reason`,
  `display_metadata`, `display_kind` and `api_content`.

The app can therefore show a persistent "Stopped" note from `display_metadata.interrupted` on a
history row.

Also in the open snapshot while a turn waits:

- `prompts[]`: the open approval or clarify prompts;
- `open_requests[]`: the open server requests;
- `pending[]`: the running turn and the queued rows.

## Self-test

```sh
python3 tools/mock-gateway/selftest.py                   # add --verbose to list every check
python3 tools/mock-gateway/selftest.py --ws-reject-http  # same checks; refused upgrades must be HTTP 403
python3 tools/mock-gateway/selftest.py --tag routines --only control,rest,profiles,stage2 --stage2 routines
```

Flags: `--home DIR --log FILE` or `--tag LABEL` (`data/mock/s2/LABEL/selftest-home` and
`…/selftest.log`; selftests with different labels run at the same time, and one never deletes a home
where a gateway still answers or a folder without the mock marker); `--only` with any of `control, rest,
ws-refusals, ws-chat, steer, profiles, stage2, drain-restart, lenient` (skip the minute-long chat and steer
sections while building a module); `--stage2 all|none|a,b` (passed to the mock, and picks the module
tests); `--keep`, `--verbose`, `--ws-reject-http` as before.

The self-test:

1. starts the mock with a throwaway home (`data/mock/selftest-home`), its own log (`data/mock/selftest.log`) and `--speed 0.2`. It checks that `active_profile` is written as `bumble`;
2. checks the control socket (modes, identify, every ticket refusal);
3. checks REST with and without tickets, with an `Origin`, with a reused ticket, a wrong purpose and profile mismatches;
4. opens `/api/ws` through its own small WebSocket client;
5. runs the whole chat flow and every scenario (stream, tool, approval, clarify, secret, steer, interrupt, queue, error, replay, mutate, delete);
   then the steer cases, each in a fresh chat:
   - (a) a tool-boundary steer row (marker stored, unwrapped in history, `user_row_ids` = [prompt, steer]);
   - (b) a follow-up after a normal finish, for both `story` and `slow` (one seal, one `message.complete` whose text is the follow-up only, same admission and generation, plain user row);
   - (c) a Stop drops the steer;
   - (d1) a Stop in the `race` finalizer window and with `stop-race finish`;
   - (d2) a Stop in the follow-up-start window and with `stop-race followup`;
   - (d3) `stop-race late` → `stale_generation`;
   - `finalize-window`;
   - (e) Stop, then a client-queued prompt and then a gateway-queued prompt (generation N+1, steer nowhere);
   - (f) steer and Stop from a second (attach) socket, and a follow-up seen on both sockets;
   - `steer-reject` and `steer-receipt`;
   - a late steer (`post-settle-window`): queued after the settle, kept through a Stop, no row, then
     read by the next turn's tool step;
   - the follow-up cap: three follow-ups, then a carry-over turn that stores the rest;
   - a steer while a `clarify` question is open: read at the clarify tool boundary (a `steer` row).

   The old `slow` check "steer text reaches the stream" was wrong (Hermes never reads a steer
   mid-reply) and now checks the opposite. The old `story` checks (a `display_kind:"steer"`
   follow-up row) were replaced by case (b);
6. checks profile routing on the host-scoped socket. A bumble session without `profile` gets `not_found`, and with it the call is routed. It checks that `profile` is stripped for implicit verbs and kept (`invalid_params`) on others, `profile_mismatch`, and create/list/submit/interrupt in bumble. It also covers the `clarify-refuse` and `approve-refuse` scenarios, the interrupted rows (display projection vs. wire rows), `subagent.list`, `/api/profiles/active` and the two voice routes;
7. checks the WebSocket refusals, then drain and restart;
8. stops the mock with SIGTERM and checks that the socket and PID file are gone and that no ticket value reached the log;
9. deletes the throwaway home (unless `--keep`);
10. starts a second, short-lived mock with `--lenient-profiles --active-profile default` (throwaway home `<home>-lenient`, always deleted). It checks the forgiving routing, then stops it.

The `stage2` section (after step 6, before drain/restart) runs each selected `stage2/test_<group>.py`
with the harness `h`, then checks the Step 0 machinery on core routes and verbs (faults with `times=` and
`profile=`, delay, hang + clear, `emit` and `event-latency`, the `session_id:""` broadcast, action
status, the plugin gate, the launch-home guard, runtime profiles with a serve delay). After the main mock
stops it starts one more short mock with deliberately broken modules in `<home>-s2/modules` (syntax
error, raising `register`, a core-route clash, a failing seed, a wrong `GROUP`, a missing name) and checks
each is skipped with an ERROR line while `_template` still loads. A final log scan checks that no value a
module test passed to `h.secret(…)` was logged.

It exits non-zero if any check fails.

## Stage 2 modules

Stage 2 grows the mock one page group at a time. Mock Step 0 added a loader, a module API and seven small
hooks to `mock_gateway.py`. Every page group is then one file, `stage2/<group>.py`, with its test,
`stage2/test_<group>.py`. A builder adds only those two files and never edits `mock_gateway.py`,
`selftest.py`, this README or the `stage2/_*.py` files. Each module documents itself in its top docstring
(the full route, RPC, admin and fixture reference); "The modules" below is the summary of all fourteen
(Stage 3 added `rooms`).

```
stage2/
  __init__.py        loader: find, import, register, seed; a broken module is skipped, never fatal
  _api.py            what modules import: Registry, Ctx, Req, Call, PluginSocket, Raw (+ Template, mask, CODES)
  _core.py           faults, jobs, actions and /api/actions/{name}/status, plugin-socket gate, generic admin verbs
  _contracts.py      Stage 2 RPC contracts, generated from HA/tui_gateway/contracts/*.py (read as text, ast.parse)
  _template.py       a complete, copyable example module (loaded only on request: --stage2 _template)
  test__template.py  its test, and the model for test_<group>.py
  <group>.py  test_<group>.py      market, connections, mcp, skills, tools, memory, memgraph, routines,
                                   inbox_library, kanban, agents, system, localmodels, rooms (Stage 3)
```

`HA/` below is the Hermes 1.0.7 source in `/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent`,
read as text only. The design is `analysis/stage2/mock-architecture.md` §2-§6.

### Loading

- `--stage2 all` (the default) loads every `stage2/*.py` whose name does not start with `_` or `test_`.
  `--stage2 none` loads none. `--stage2 routines,inbox_library` (or `_template`) loads exactly those, which
  proves a module runs without the others.
- A module that fails to import, register or seed is skipped with
  `ERROR stage2 <group> failed to load: <stage>: <reason>` in the log and on stderr, and is listed in
  `--admin stats` under `stage2.failed`. The rest of the mock, other modules included, keeps running.
- Stage 2 state is in memory, seeded at start, survives `--admin restart` and is rebuilt by `reset`.

The hooks in `mock_gateway.py` (each marked `Stage 2 (Hn)`): **H1** `sys.dont_write_bytecode`, `stage2/`
importable under `python3 -I`, the `--stage2`/`--tag` flags; **H2** the loader call and `Profile.ext`;
**H3** REST: faults after the auth guards, then module routes, then the core chain, plus public module
routes; **H4** `Raw` bodies with their own content type, and `HEAD`; **H5** plugin WebSockets under
`/api/plugins/…` (with the optional per-agent gate) and, after a restart, the modules' `reg.on_restart`
hooks; **H6** RPC: module verbs after routing and `BLOCKED`, legacy errors without `data`, faults on core
verbs too; **H7** admin verbs, runtime profiles (`add_profile`, `remove_profile`, `rename_profile`, hot-serve
delay), the launch-home guard for registry tickets, and global events with `session_id: ""`. Integration
added two core reads of module state: `s2.call_optional("agents.model_of", …)` (the configured model in
`/api/model/info`, `config.get model`, new chats) and the shared `sessions.changed` builder
(`sessions_change_payload`, used by `ctx.sessions_changed`).

### A module

```python
"""Routines (cron) for the Stage 2 Routines page. Routes, RPCs, events, admin verbs, fixtures: …"""
from __future__ import annotations
from _api import Registry, Ctx, Req, Call, Raw

GROUP = "routines"                      # must equal the file name

def seed(ctx: Ctx, profile, *, empty: bool):
    return {"jobs": [] if empty else [...], "runs": {}}

def register(reg: Registry) -> None:    # declarations only: never read or write state here
    reg.seed(seed)
    reg.admin(admin)                    # mock-admin "routines <verb> …"
    reg.export("run_now", run_now)      # ctx.call("routines.run_now", …) from another module

    @reg.rest("GET", "/api/cron/jobs", override=True)       # takes over a core route
    def list_jobs(ctx: Ctx, req: Req):
        """HA/hermes_cli/web_routers/cron.py:799 …"""
        return [dict(j) for j in ctx.state(req.profile)["jobs"]]

    @reg.rpc("cron.manage")                                 # kind and keys from _contracts.py
    async def cron_manage(ctx: Ctx, call: Call):
        if call.params.get("action", "list") not in ("list", "add", "remove", "pause", "resume"):
            raise ctx.rpc_error(4016, "unknown cron action")  # HA/tui_gateway/methods_tools.py:1369
        ...
```

| `Registry` | Meaning |
|---|---|
| `reg.rest(method, template, *, override=False, public=False, head=False)` | `handler(ctx, req)`. `{name}` is one path segment, `{name:path}` any run (slashes included, anywhere in the template). Matching uses the percent-decoded path, so captures arrive decoded; trailing slashes are ignored. Taking a core route needs `override=True`; the same method+template in two modules is a load error naming both. `public=True` (GET) needs no ticket; `head=True` also answers HEAD (headers only). GET routes under `/mock/` are public automatically. |
| `reg.rpc(name, *, kind=None, params=None, override=False)` | `handler(ctx, call)`. `kind` (`canonical`, `legacy`, `authority`) and `params` (`"req1 req2 \| opt1 opt2"`) default to `_contracts.py`; a verb missing there needs both, with a cited reason. A core verb needs `override=True`; a `BLOCKED` one is refused. |
| `reg.ws(template, *, gate=None)` | `async handler(ctx, sock)` for a plugin socket under `/api/plugins/<plugin>/…`. `gate(ctx, profile) -> bool` is asked before the 101: `False` is a 403 handshake (a plugin switched off for that agent, `web_server_dashboard.py` 1172-1177). |
| `reg.seed(fn, scope="profile"\|"global")` | `fn(ctx, profile, *, empty)` / `fn(ctx, *, empty)` → the state. Runs after every module registered, on `reset`/`empty`, and (profile scope) for each profile created later. |
| `reg.admin(fn)` | `fn(ctx, args, kw)` for `mock-admin "<group> …"`; a trailing JSON object arrives as `kw["json"]`. |
| `reg.export(name, fn)` | `fn(own_ctx, *a, **kw)`, reached as `ctx.call("<group>.<name>", …)` or `ctx.call_optional(…, default=…)`. The only way to change another group's state. |
| `reg.on_profile_removed(fn)`, `reg.on_profile_renamed(fn)` | `fn(ctx, profile)` / `fn(ctx, profile, old_name)` for global state keyed by profile name. |
| `reg.on_restart(fn)` | `fn(ctx)` once a core restart is up (new `boot_id` and start time): drop what lived in the old process's memory (jobs, action runs). |

Route precedence: more literal segments win, and a core route that is more specific than a module
template always wins (`GET /api/profiles/active` stays core beside a module's `/api/profiles/{name}`). A
path that a module serves for another method only answers `405 {"detail":"Method Not Allowed"}`.

**REST handlers** return a body (200), `(status, body)` or `Raw(status, data, content_type, headers)`, or
raise `ctx.http_error(status, detail)` (`{"detail": …}`) or `ctx.http_422(loc, msg, type)` (FastAPI's list
shape). `Req` has `method`, `path`, `params` (captures), `query(name)`, `query_all`, `query_int(name, default,
lo, hi, clamp=False)` and `query_bool` (bad values → FastAPI-style 422), `json()`, `require_json(dict)`,
`form()` (multipart or urlencoded; files as `{filename, content_type, data}`), `header(name)`, `body`,
`grant`, `purpose`, `profile` (query, else body, else the ticket's home; the core guard already proved a
named profile is that home) and `path_profile` (the `{name}` in `/api/profiles/{name}/…`, 404 if unknown).

**RPC handlers** return the result. `Call` has `method`, `params` (Stage 2 verbs keep `profile`),
`profile` (the routed profile: the one `params.profile` names, else `default`, the host of Capiz's socket),
`conn` (`conn.server_request(…)` asks the client) and `session(required=True)`. Errors:
`ctx.refusal(reason, code=4001, **data)` (canonical: `data:{reason, …}`), `ctx.rpc_error(code, message)`
(legacy: no `data`), `ctx.unknown_method(name)` (`-32601`). Profile routing runs first, as in the gateway.

| kind | Unknown key | Missing required key | Source |
|---|---|---|---|
| `canonical` | `4001 invalid_params {fields}` | `4001 invalid_params` (not for a canonical override of a shared name) | `HA/gateway/session_controls.py` 430-438 |
| `legacy` | `4000 "invalid params for <m>: <key>: Extra inputs are not permitted — …"`, no `data` | left to the handler | `HA/tui_gateway/rpc_dispatch.py` 52-56 |
| `authority` | the handler decides | the handler decides | `HA/gateway/session_controls.py` 297-378 |

So a legacy verb whose contract has no `profile` (`tools.list`, `toolsets.list`, `learning.*`,
`model.save_key`) answers `4000` when the app sends `profile`: bumble pages must use the REST twin. The
connector verbs `connectors.connect`, `connectors.operation.status|wake` and `connection.respond` are
listed as `legacy`, which is what an account owner (the Connections page) reaches; a module modelling the
session-owned path passes `kind="authority"`.

**`_contracts.py`** holds `{method: (kind, required, optional)}` for the Stage 2 verbs, with `SOURCES`
(file:line), `SHARED_CANONICAL`, `OPEN_PARAMS` and `NOTES`. It is generated from the Hermes sources by
`ast.parse` of the text (never imported); fix a wrong entry in your module's `reg.rpc(params=…)` with a
cited reason, not in the generated block:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --check       # 0 = up to date
PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --show cron.manage
PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --write       # after adding a verb to STAGE2_VERBS
```

**`Ctx`** (one per module): `group`, `gw` (read only), `log(kind, msg, **fields)` (never secrets; log
lengths), `now()`, `t0` (mock start, for relative fixture times), `await sleep(s)` (× `--speed`),
`rng(*keys)` (deterministic), `mask(value)` (`"•••• (len N)"`); profiles `profiles()`, `profile(name)`,
`host`, `await add_profile(name, *, model, provider, description, clone_from, serve_delay)`,
`await remove_profile(name)`, `await rename_profile(old, new)`; state `state(profile[, group])`,
`global_state([group])`, `empty([group])`; events `emit_global(type, payload=None, *, delay=0)` (to every
`/api/ws` socket with `session_id: ""`), `emit_session(session, type, payload, …)`,
`sessions_changed(profile, session_ids=None, *, deleted_ids=None, tree_changed=False, delay=0)` (1.0.7's
`{profiles, changes:[{profile, seq, …}], broadcast_id}` with the core's per-profile `seq`; no ids = a full
refresh of that profile; sent like `emit_global`);
sessions `new_session(profile, title, source, turns, *, stored_id, ago_h, persisted, **attrs)` (core chat
sessions, same turn tuples as `seed_profiles`), `find_session(profile, sid)`; work `jobs`, `actions`;
`call` / `call_optional`; `await gateway_restart(delay)`, `gateway_state()`.

**Long work.** `ctx.jobs.start(kind, profile, steps, *, result=None, exit_code=0, on_change=None)` runs
`[(delay_s, {"line": …} | {"progress": n} | {"set": {…}})]` with delays × `--speed`; a `Job` has `id`
(`<kind>-<n>`), `state` (queued, running, paused, done, failed, cancelled), `lines`, `progress`, `fields`,
`result`, `exit_code`, `cancel()`, `pause()`, `resume()`. `ctx.actions.spawn(name, profile, lines, *,
exit_code=0, step_s=0.4)` answers `{"ok": true, "pid": <fake>, "name": name}` like a spawned CLI action, and
the core serves `GET /api/actions/{name}/status` for it (known names from
`HA/hermes_cli/web_server_gateway.py` 335-346 plus any name spawned at runtime).
`ctx.actions.spawn_steps(name, profile, steps, *, exit_code=0, on_change=None)` takes the job engine's own
steps (uneven delays); `ctx.actions.forget(name, keep_tail=True)` leaves only the log tail (the status reads
`{running:false, exit_code:null, pid:null, lines}`, what a new gateway process knows) or, without
`keep_tail`, nothing; `ctx.actions.remember_tail(name, lines)` records an older run's tail only;
`ctx.actions.latest` maps a name to its latest run (read only).

**Plugin sockets** (`HA/hermes_cli/dashboard_auth/native_http.py` 192-249): an Origin, not exactly one
`X-Hermes-Gateway-Ticket`, a ticket that is not a fresh `native-http` one, a `?profile=` naming another home,
a draining gateway, a disabled plugin or a socket `gate` that says no for the ticket's agent → an HTTP **403
handshake** (closed before accept). Otherwise `101`
with no subprotocol. `PluginSocket` has `params`, `query(name)`, `profile`, `grant`, `await send_json(obj)`,
`await recv_json(timeout)` (None on timeout, `SocketClosed` once the peer closed; pings are answered for
you), `await close(code, reason)`, `closed`. Sockets close with 1012 on `--admin restart`, 1008 when their
plugin is disabled.

**Runtime profiles.** `add_profile` creates `<home>/profiles/<name>` (0700), serves it (tickets,
`identify.served_profiles`, `gateway_state.json`), seeds every group and broadcasts `sessions.changed`.
With a serve delay (argument or `profile serve-delay <s>`) the profile is "starting" first: tickets for it
are refused and an RPC naming it answers `4001 runtime_draining` with detail "the profile is still
starting" (`HA/gateway/session_controls.py` 265-269). `remove_profile` stops serving and deletes the folder;
`rename_profile` moves the folder (the stored chats keep their ids) and, as 1.0.7 retires the old name's session
authority (`HA/hermes_cli/profiles.py` `rename_profile`, `HA/gateway/run_runtime.py` `unserve_profile_runtime`), stops
its running turns, drops its subscribers and gives each of its sessions a new live id: an old live id answers
`not_found`, and `session.resume {session_id: <stored id>, profile: <new name>}` continues the chat (log line
`PROFILE renamed <old> -> <new> … live_retired=<n>`). Both a rename and a remove first stop **and join** the
agent's running turns (`_retire_profile_authority`: stop, join within `TURN_SETTLE_SECONDS` = 45 s, then drop the
runtime; queued turns don't start meanwhile), so a client still subscribed gets each stopped turn's
`message.complete {status:"interrupted"}` before its subscription goes (log `PROFILE turns stopped for retire …
settled=True`); a turn that doesn't settle fails the call with "Profile workers did not stop; ownership retained".
`default` can never be removed or renamed. A `native-profile-registry` ticket can never delete the launch
home (a PATCH, the display-name rename, passes) and every `?profile=` it carries is checked
(`native_http.py` 143-162).

### Generic admin verbs

All go through `mock-admin` (`--admin "<action>"`, or `h.admin(…)` in tests). Grammar: words (shell-style
quoting allowed), then `key=value` pairs, then an optional trailing JSON object.

| Action | Effect |
|---|---|
| `fail rest <METHOD\|*> <path\|template\|prefix*> <status> [times=1\|N\|*] [detail=…] [profile=<name>]` | After the auth guards, the next N matching calls answer `{"detail": detail}` (default: the status phrase). Works on core routes too. |
| `fail rpc <method> <code> [message=…] [reason=…] [times=] [profile=]` | The next N calls fail; with `reason=` canonical style (`data:{reason}`), without it legacy style (no `data`). Core verbs too. |
| `delay rest [<METHOD>] <selector> <seconds> [times=]`, `delay rpc <method> <seconds> [times=]` | Wait real seconds (not × `--speed`) first. |
| `hang rpc <method> [times=]` | Never answer (the client's timeout path); `clear` releases it without an answer. |
| `clear [rest\|rpc\|all]` | Drop faults. |
| `reset <group\|all>` | Reseed. |
| `empty <group\|all> on\|off` | Reseed with `empty=True` (a fresh install); remembered for profiles created later. |
| `state <group> [profile]` | Dump the state, secrets masked. |
| `emit <event.type> [json]` | A global event, e.g. `emit cron.changed {}` (a CLI edit the change watcher would see). |
| `event-latency real\|instant` | `real`: `ctx.emit_global` waits the watcher interval (cron 1 s, pairing 2 s, platforms 5 s, skills 5 s, sessions 2 s, others 1 s). |
| `jobs list`, `jobs manual on\|off`, `jobs step <id\|kind\|all> [n]`, `jobs hold <kind>`, `jobs release <kind>`, `jobs fail-next <kind> [exit=1] [at=<step>] [line=…]`, `jobs cancel\|pause\|resume <id\|kind\|all>` | Drive long work by hand: manual mode waits for `step`; `hold` keeps the last step back (the "running" state stays on screen); `fail-next` makes the next job of that kind stop at step `at` (default: the end) with that exit code. |
| `plugin <name> enable\|disable` | While disabled, `/api/plugins/<name>/…` REST answers `404 {"detail":"Plugin not found"}` and its sockets a 403 handshake (open ones close 1008). |
| `profile serve-delay <s>`, `profile add <name> [model=] [provider=] [description=] [clone_from=]`, `profile remove <name>`, `profile rename <old> <new>` | Runtime profiles (above). |
| `<group> <verb> …` | The module's own scenarios (see its docstring), logged as `ADMIN s2 <group> …`. |

### Module tests

`selftest.py` loads `stage2/test_<group>.py` and calls `run(h)` (a crash is one failed check named after
the module). Tests talk only over the wire and reset their own group first, so the order never matters.

| `h` | Meaning |
|---|---|
| `h.check(cond, name, detail="")` | A check, prefixed `[<group>]`. |
| `h.rest(method, path, *, profile="default", body=None, origin=None, ticket=…, data=, content_type=, headers=)` | `(status, JSON or bytes)`. Mints a fresh `native-http` ticket for `profile`; `ticket=None` sends none, `"profile-create"` / `"profile-registry:<name>"` mint those purposes, any other string is sent as is. `h.request(…)` returns `(status, headers, raw bytes)`. |
| `h.ws(profile=None)` | A host-scoped `interactive` socket with `gateway.ready` read: `.call`, `.request`, `.wait(pred)`, `.events_until`, `.inbox`. |
| `h.plugin_ws(path, profile="default", origin=None, ticket=…)` | A plugin socket client (header ticket, no subprotocol); `.status` is 101 or 403. |
| `h.admin(action)` / `h.admin_raw(action)` | The `mock-admin` result (raises on `ok:false`) / the whole reply. |
| `h.ticket(purpose, profile, scope)`, `h.identify()`, `h.home_of(name)`, `h.ctl(verb, params)` | Control socket helpers. |
| `h.is_event(type)`, `h.err(frame)`, `h.secret(value)`, `h.poll_action(name)`, `h.speed`, `h.group` | Event predicate, the error object, a value the final log scan must not find, poll an action until it ends, `0.2`, the group. |

Every module test covers: both `default` and `bumble`; a ticket for one profile with `?profile=` naming
the other → 403; at least one mutation with its event and a re-read; one fault (`fail`/`delay`); each of
the group's admin scenarios; empty mode; for RPC, an unknown key → 4000 (legacy) or 4001 (canonical), and
a profile-less legacy verb given `profile` → 4000. `test__template.py` does all of these.

### Rules for module authors (mock-architecture §2.6)

- Look the real route or verb up in `HA/` (text only) and cite `file:line` in the handler's docstring;
  `analysis/gateway-api.md` is a guide, not proof.
- Invented, deterministic fixtures (fixed ids, times relative to `ctx.t0`, `ctx.rng`), different for
  `default` and `bumble`, 5-15 rows plus a `many <n>` switch, every edge state seeded, an empty mode.
- Never log or return a real-looking secret: store `ctx.mask(value)`, log the length.
- `await ctx.sleep(…)`, never `time.sleep`; no blocking I/O (one asyncio loop).
- Keep the core invariants the selftest checks: `job_digest` and `job_bins` stay the first cron jobs, no
  new pinned chat, no new chat containing "lisbon", new chats older than "Grocery list" unless needed,
  `/api/skills` and `/api/memory` answer 200.
- Run `selftest.py --tag <label> --only control,rest,profiles,stage2 --stage2 <group>`, then once with
  `--stage2 all`.

### Recipe (one builder, label `L`)

```sh
R="$PWD"; L=routines; S="$R/data/mock/s2/$L"; mkdir -p "$S"
PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$R/tools/mock-gateway/mock_gateway.py" --tag "$L" --quiet --speed 0.5 &
mkdir -p "$S/appdata"
open -n --env HERMES_HOME="$S/home" --env CAPIZ_DEV=1 --env CAPIZ_DATA="$S/appdata" \
        --env CAPIZ_WEB_ROOT="$R/Capiz/Web" "$R/build/dev/Capiz.app"
PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$R/tools/mock-gateway/mock_gateway.py" --tag "$L" --admin "routines run-fails job_bins"
PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$R/tools/mock-gateway/selftest.py" --tag "$L" --only control,rest,profiles,stage2 --stage2 routines
kill -TERM "$(cat "$S/home.pid")"          # stop your own mock (the app first)
```

A fresh home: stop the mock, `rm -rf "$S/home"`. Never point two mocks at one home (the second refuses
with exit 3).

### The modules

Fourteen modules, one per page group (Stage 3 added `rooms`). `--stage2 all` loads them all (what the app runs against); each also
runs alone (`--stage2 <group>`), falling back to small local stand-ins for the exports it would otherwise
use. Each module's top docstring is the full reference (every route with its body and refusals, every admin
verb with its options, the fixtures); this section is the map.

**Ownership rules** (one owner per route, verb and socket; the loader refuses a second registration):

- Core routes taken over (`override=True`): `GET /api/cron/jobs` (routines), `GET /api/skills` (skills),
  `GET /api/memory` (memory), `GET /api/profiles` and `GET /api/model/options` (agents),
  `GET /api/sessions/{id}/messages` (inbox_library), `GET /api/status` (system). Core verbs taken over:
  `profiles.list`, `profiles.describe`, `model.options` (agents), `insights.get` (system). With
  `--stage2 none` the core versions answer.
- Shared documents have one owner: `PUT /api/env` is **market**'s (others read `market.env_keys`);
  `GET` / `PUT /api/config` are **memory**'s (agents hooks in through `agents.config_view` /
  `agents.config_saved` and writes through `memory.config_merge`; `/api/config/schema|defaults|issues` are
  agents'); `/api/profiles/sessions` and `/api/sessions/{id}/messages` are **inbox_library**'s (with agents
  but not inbox_library loaded, `GET /api/profiles/sessions` answers 405: agents' `/api/profiles/{name}`
  template matches it); `GET /api/status` and `POST /api/gateway/restart` are **system**'s (the core
  `/api/status` body remains for `--stage2 none`); `/api/learning/*` is **memgraph**'s (skill ids go through
  `skills.detail|set_content|archive`, memory cards through `memory.*` when those modules are loaded).
- The Kanban switch per agent is **market**'s (`market.is_enabled(profile, "kanban")`): kanban answers REST
  `404 Plugin not found` and refuses a new events socket with a 403 handshake (`reg.ws(…, gate=)`); the
  global `plugin kanban disable` stays the core gate.
- `profiles.configure` sections land in their owners: `disabled_skills` → `skills.set_disabled`,
  `enabled_toolsets` → `tools.set_enabled_toolsets`, `enabled_mcp_servers` → `mcp.set_enabled` (agents keeps
  a local overlay only while that module is not loaded).
- The configured model is **agents**'; the core asks `agents.model_of` (see "Model follows the agent").
  Local models' "Use for <agent>" calls `agents.set_model`.

**Cross-module exports** (`ctx.call` / `ctx.call_optional`; the only way to touch another group's state):

| Export | Answers | Called by |
|---|---|---|
| `agents.config_view(p, doc)`, `agents.config_saved(p, doc)` | overlay / pick up the model in memory's `/api/config` | memory |
| `agents.model_of(p)`, `agents.set_model(p, provider, model)`, `agents.meta(p)` | `{model, provider}` / move the agent's default model / roster metadata | core, localmodels |
| `agents.projection_sync(room_id, pending)` | drop a room from every `hermes-bots-groups` projection and refuse projection writes while pending | rooms |
| `rooms.seed_team(p, specs)`, `rooms.clear_team(p, ids)`, `rooms.rooms(p)` | seed the team rooms with a settled history / remove them / room rows | agents |
| `connections.platform_states(p)`, `connections.restart_busy(p)`, `connections.pending_pairing(p)` | per-platform runtime states / would a restart be refused / pending DM codes | system |
| `inbox_library.deliver(p, session, job_view)`, `inbox_library.items(p)` | file a run as an Inbox item / the items | routines |
| `kanban.summary(board=None)` | `{board, running, ready, total}` | (for agents / system) |
| `localmodels.staged_model_ids()` | staged GGUF variant ids (the "Local" picker row) | agents |
| `market.is_enabled(p, name)`, `market.installed(p)`, `market.env_keys(p)` | plugin on for that agent / installed rows / `.env` keys set | kanban, tools |
| `mcp.servers(p)`, `mcp.status(p)`, `mcp.set_enabled(p, names)` | list summaries / status rows / replace config-server switches | agents, tools |
| `memory.config(p)`, `config_raw`, `config_merge(p, partial, unset)`, `limits`, `chunks`, `entries`, `set_entries`, `cards`, `nodes`, `rows`, `usage`, `detail`, `edit_chunk`, `delete_chunk`, `add_entry`, `set_content`, `delete` | the config document and the MEMORY.md / USER.md store | agents, memgraph |
| `memgraph.graph(p)`, `memgraph.memory_entries(p)`, `memgraph.memory_reset(p, target)` | the graph payload / entries from whichever memory store / a reset | (tests, admin) |
| `routines.jobs(p)`, `routines.run_now(p, job_id, *, outcome, file_inbox)` | the jobs / an instant finished run | inbox_library |
| `skills.list(p)`, `detail`, `set_content`, `archive`, `enabled_names`, `set_disabled(p, names)` | rows with provenance, pin, usage, related / learning-node edits / replace `skills.disabled` | agents, kanban, memgraph, memory |
| `system.status(p)`, `system.gateway_state()`, `system.restart(p)` | the `/api/status` body / gateway state / a coalesced restart | (connections, tests) |
| `tools.enabled_toolsets(p)`, `tools.describe_toolsets(p)`, `tools.set_enabled_toolsets(p, names)` | enabled names / profiles.describe rows / pin or clear `platform_toolsets.cli` | agents |

The fourteen at a glance (routes are under the prefix shown; "takes over" = a core route or verb):

**routines** (Routines page). REST `/api/cron/jobs` (list takes over; get, create, update, delete, pause,
resume, long `trigger` with a held run, `cancel`, `runs`), `/api/cron/jobs/paused/{draft_id}` (GET/POST),
`/api/cron/delivery-targets`, `/api/cron/blueprints` (+ `instantiate`); RPC `cron.manage` (legacy). Events:
`cron.changed {}` for default-profile changes only (the watcher stats the launch home), `sessions.changed` for
run sessions. Admin: `run-fails`, `delivery-fails`, `run-slow <job> <s|off>`, `tick`, `finish`,
`trigger-conflict`, `scheduler-stopped on|off`, `registration-fails`, `many`. Fixtures: default 9 jobs
(`job_digest` first; a running one, a paused one, one whose last 3 runs failed, a paused draft, a one-shot),
bumble 9 (`job_bins` first; a script-only one, an overdue one); run sessions are core chats with source `cron`
(so a prompt typed into one answers `cron_session_read_only`). Exports `jobs`, `run_now`; calls `inbox_library.deliver` when a run delivers to
Inbox.

**skills** (Skills page). REST `/api/skills` (list takes over; `content` GET/PUT, `toggle`, `lock`, POST
create), `/api/skills/hub/{official,sources,search,preview,scan,updates,install,uninstall,update}`; RPC
`skills.manage` (legacy), `skills.reload` (authority). Event `skills.changed {}` after any change. Admin: `hub
down|up|no-index|index|timeouts on|off`, `scan <id> safe|caution|dangerous`, `install <id> ok|blocked|…|lost`,
`updates <n>`, `usage-damaged on|off` (usage 0, nothing locked, and the `list` export drops created_by, pin
and last use, so the graph has no learned skills), `many`, `add`, `archive`, `set-content`. Fixtures: default
12 rows of every provenance (a pinned user skill, a folder named apart from its skill, a hub update), bumble 9
(a locked, pinned learned skill `bin-day`, a ClawHub update, a disabled agent skill); hub action names are
`skills-install|uninstall-<slug>-<sha1[:8]>`. An edit re-reads `related_skills`. Exports above.

**market** (Hermes Market). REST `/api/dashboard/plugins` (+ `catalog`, `rescan`, `auto-update` GET/PUT),
`/api/dashboard/agent-plugins/{install,update-all}` and `/{name}/{enable,disable,update}` + DELETE,
`PUT /api/env` (records which keys are set); RPC `plugins.manage` (list, inspect, install, toggle, settings,
update, update_all, auto_update, check, remove), `plugins.catalog.lookup` (legacy), `plugins.list`
(authority). Event `plugin.<key>.settings.changed`; server request `plugin.request` (`market
plugin-request`). Admin: `catalog ok|unavailable|empty|slow <s>`, `install-outcome <name> …`,
`update-outcome`, `inspect`, `update-available`, `many`, `timing real|fast`, `plugin-request`,
`enable-refused`, `managed-config`. Fixtures: 42 catalog entries + 2 removed, per-agent installed sets; images
and screenshots use the three GitHub URL shapes on `.invalid` hosts (`raw.githubusercontent.com.invalid`, …)
and docs links `plugins.example.invalid`, so nothing reaches the internet; repo URLs stay github.com text.

**connections** (Connections › Apps, Messaging, Pairing). RPC `connectors.*` (catalog, list, accounts,
rename, remove, policy get/set, tools, connect, operation status/wake) and `connection.respond` (legacy, the
account-owner path); REST `/api/messaging/platforms` (+ `signature`, PUT, `test`), `/api/messaging/catalog/
{name}/install`, Telegram onboarding (`start`, poll, `apply`, DELETE), `/api/messaging/relay`,
`/api/pairing` (+ `approve`, `revoke`, `clear-pending`); public mock pages `/mock/connections/{logo,vendor,
telegram}/…` (catalog logos are listener-origin PNGs, never outbound). Events `connection.update`,
`platforms.changed`, `pairing.changed`. Admin: `connectors <mode>|policy|policy-conflict|many`,
`connect`, `connect-delay`, `connect-tick`, `connect-complete`, `deadline`, `platform <id> <state>`,
`gateway`, `live-apply`, `heartbeat`, `signature-bump`, `locked`, `lazy-installs`, `catalog-install`,
`relay`, `pairing add-pending|lockout`, `telegram …`, `restart-busy`, `restart-fail`. The relay's portal link
is `https://portal.example.invalid/agents` (1.0.7's real default is the Nous portal).

**mcp** (Connections › MCP servers). RPC `mcp.catalog`, `mcp.servers.{list,status,add,set_api_key,test,remove,
oauth.start,oauth.poll,oauth.cancel,oauth.callback}` (legacy) and `reload.mcp` (authority); REST
`/api/mcp/servers` (GET/POST/PUT, `/{name}` DELETE, `test`, `enabled`, `tools`, `auth`), `/api/mcp/oauth/
flows/{id}`, `/api/mcp/oauth/callback/{server}` (public), `/api/mcp/catalog` (+ `install`); mock OAuth pages
`/mock/oauth/{flow}`. No events (pages poll status). Admin: `test`, `status`, `connect-outcome`,
`oauth-approve|deny|timeout|expire`, `oauth-start`, `tick`, `housekeeping`, `reload-gate`, `managed`, `many`.
Fixtures: default 8 config servers + 2 plugin servers, bumble 2 plugin servers.

**memory** (Memory › Notes and Settings). REST `/api/memory` (takes over), `/api/memory/provider` (PUT),
`/api/memory/reset`, `/api/memory/providers/{name}/{config,setup,oauth/status,oauth/start}`,
`/api/curator` (+ `paused`, `run`), `GET` / `PUT /api/config` (the whole trimmed config document, masked).
No events. Admin: `provider-state`, `curator running|paused|idle|disabled`, `curator-run fail|ok`, `reset
fail|ok`, `setup ok|fail|slow`, `provider-oauth`, `managed`, `add`, `rewrite`, `long-entry`, `many`,
`limits`, and export runners. Fixtures: bumble near its limits (MEMORY.md 2,159/2,200, USER.md 1,357/1,375)
with providers hindsight (active) and oauthdemo; default small. Exports above.

**memgraph** (Memory › Graph). REST `/api/learning/graph`, `/api/learning/node` (GET/PUT/DELETE: memory
cards and skill ids, budget refusals, stale ids); RPC `learning.{detail,edit,delete,frames}` (legacy, no
`profile`: bumble pages use REST). Admin: `many <n> [memories=]`, `many off`, `edit refuse`, `delete refuse`,
`agent-forget`, `agent-rewrite`, `source`. Learned skills come from `skills.list` (agent-made, `/learn`-made
or used; never bundled or external), memory cards from memory's store; own fixtures stand in when those are
not loaded. After a memory write the card id changes (refresh the graph).

**tools** (Tools page). REST `/api/tools/toolsets` (+ `/{name}` toggle, `config`, `models`, `model`,
`provider`, `env`, `post-setup`), `/api/tools/terminal/{backends,backend}`, `/api/tools/computer-use/{status,
permissions/grant}`; RPC `tools.list`, `toolsets.list`, `tools.configure` (legacy) and `tools.show`
(authority). No events. Admin: `computer-use <state>`, `post-setup`, `backend <id> <state>`, `managed-config`,
`nous`, `key-lock`, `installed`, `grant`, `vision`, `many`, `exports`. Fixtures: default 28 toolset rows
(pinned), bumble fewer (not pinned); installs and Computer Use are machine-wide.

**kanban** (Kanban page). REST under `/api/plugins/kanban/` (board, boards, tasks and their comments, links,
attachments, logs, runs, reassign, reclaim, specify, decompose, estimate, home-subscribe, dispatch, stats,
assignees, workflow, config, orchestration, profiles, projects, diagnostics, workers, home channels, model
options, board export/import); socket `WS /api/plugins/kanban/events?board=&since=` (header ticket; 403
handshake when the plugin is off globally or for that agent; 1008 for an unknown or archived board; 1012 on
reset). No `/api/ws` events. Admin: `move`, `worker <task> <outcome>`, `dispatch fail|ok`,
`board-archived`, `tick`, `dispatcher on|off`, `auto-finish`, `aux ok|fail`, `many`. Export `summary`.

**agents** (Agents page). REST `/api/profiles` (list takes over; create with a profile-create ticket; PATCH /
DELETE with a registry ticket), `/api/profiles/{name}/{soul,description,model,describe-auto,export,
export/download,desktop-overlay,setup-command,open-terminal}`, `/api/config/{schema,defaults}` (public),
`/api/config/issues`, `/api/model/{auxiliary,moa}`, `/api/model/options` (takes over); RPC `profiles.list`
(canonical), `profiles.describe` (4063 without `name`, 4064 unknown name), `profiles.configure`,
`profiles.create`, `profiles.get_asset`, `profiles.set_asset` (legacy), `model.options` (authority; per-agent
catalogs plus a "Local" llamacpp row while localmodels has staged models). No events of its own (create,
rename, delete broadcast `sessions.changed` through the core). Admin: `create-conflict`, `create
slow|warnings|fail|normal`, `delete fail|settlement-pending|normal`, `owner-wait <s>` (rename/delete first wait
that long inside the request, as 1.0.7's multiplexer tear-down, and finish even when the client gave up), `confirm-model`, `soul-conflict`,
`unfinished-delete`, `describe-auto`, `issues`, `configure-ignored`, `moa`, `aux-pin`, `lazy-count`, `avatar`,
`bot-chat`, `worker`, `many`, `state`, and for Stage 3 `team [clear]` (five agents: default retitled "Hermes",
bumble with its PNG, desk names only, juniper a legacy classic shape, atlas a pet; direct chats for bumble, juniper
and atlas; two rooms hosted by default, "Launch room" `room-launch` and "Weekend trip" `room-trip`, plus their v3
projection in default's `ui_meta['hermes-bots-groups']`; opt-in, so every Stage 2 fixture is unchanged until you run
it) and `conflict <name> <key> [title=]` (another app saved that `ui_meta` key: its revision goes up, so a card
holding the old revision gets `applied.ui_meta_conflicts`). `profiles.configure` keeps 1.0.7's per-key
compare-and-set for any key, including Stage 3's `hermes-studio`.

**rooms** (Stage 3 rooms, room bar, Room details; unit M1). RPC `groups.capabilities`, `groups.list`,
`groups.list_all`, `groups.create`, `groups.state`, `groups.log`, `groups.send`, `groups.rename`,
`groups.members.update`, `groups.context`, `groups.disband`, `groups.stop`, `groups.retry`, `groups.discard`
(authority kind), modelled on 1.0.7's session-authority path (`HA/gateway/session_group_controls.py`): every verb
has a **closed key set** (plus `profile`), and any other key answers `4001 invalid_params` with `data {reason}` only;
room errors map to `invalid_params` or to their reason (`room_membership_conflict`, `room_membership_busy`);
`groups.send` refused before its event committed adds `admitted: false`. `groups.continue`, `groups.approve`,
`groups.attachment.*` and `groups.peer.*` answer the refusal 1.0.7 gives when nothing is pending, no file store or
no operator grant exists (rooms are text only here). Rooms live per profile (`profile` routes the verb), in memory.
A small room driver answers as the members: one turn per addressed member (`@handle`, the profile name, `@hermes`
for default, `@all`; none = everyone), queued → running (`rooms pace`, default 1.6 s × `--speed`) →
`message.member` + `turn.settled`, then `room.activity {settled, silent_round}`; `groups.state.driver_status` shows
`member_activity` and a deferred turn's `pending_actions [{kind: retry, …}]`. Event `groups.changed {room_ids,
broadcast_id}` on every change. Admin: `answering <id> [on|off]` (hold the room at "answering"; posts a message when
idle), `fail <id> <agent> [hard]` (next turn deferred → Try again / failed for good), `pass <id> <agent>`,
`sync-pending <id> [off]` (the room leaves the projection and projection writes are refused: "Not saved"), `none
[off]` (every `groups.*` → -32601, the fallback path), `driver off|on`, `pace <s>`, `state`; `profile=` picks the
hosting agent (default `default`). No rooms until a client creates some or `agents team` seeds two. Logs carry ids,
kinds, counts and lengths, never message text or room names.

**inbox_library** (Inbox and Library pages). RPC `inbox.list`, `inbox.read` (canonical); REST
`/api/profiles/sessions`, `/api/sessions/{id}/messages` (takes over: paging, media, paths, links),
`/api/fs/read-data-url`, `/api/files/download`, `/api/fs/download` (+ HEAD), `/api/media`, `/api/media/proxy`
(allowlisted hosts checked, nothing fetched). Event `sessions.changed` (shared `seq`). Admin: `deliver
[profile] [n]`, `running`, `finish`, `media many|broken|add`, `unsupported on|off`. Fixtures: default 6 Inbox
items (one running), Library media; bumble none (use the verbs). An Inbox item is a source-`cron` run chat, so
a reply typed into it is refused with `cron_session_read_only` by the core.

**system** (System page). REST `/api/status` (takes over; per profile, draining in the restart gap; `degraded`
when the boot parked a chat app, i.e. any served profile's platform is `fatal`, as 1.0.7's `_serving_state`;
`memory.boot_id` per home: the launch home's follows restarts, a sibling's is null or a stale one from
`system sentinel stale profile=<name>`), `/api/system/stats` (`process.create_time` = the gateway start, reset by a restart), `/api/logs`,
`/api/analytics/{usage,models}`, `POST /api/gateway/restart` (coalesced, a real mock restart after the gap),
`/api/ops/{doctor,security-audit,prompt-size,dump,config-migrate,debug-share,backup,import,import-upload,
checkpoints,checkpoints/prune}`, `/api/ops/backup/{download,chunk}`; RPC `insights.get` (takes over),
`usage.bars`, `system.battery` (legacy). Event `platforms.changed`. Its runs are core actions
(`ctx.actions.spawn_steps`), forgotten to the "unknown" tail by `reg.on_restart`. Admin: `state` (incl.
`degraded`; `running` also clears a parked boot), `sentinel stale|none`, `logs`,
`doctor`, `audit findings`, `backup fail|slow|spawn-fail|ok|seed`, `config-file-tooling`, `usage days`,
`restart`, `restart-gap`, `restart-fail`, `platform`, `share`, `store`, `plan`, `stats psutil`, `pressure`,
`fts`, `history`, `battery`. REST other than `/api/status` keeps answering in the restart gap (no core drain).

**localmodels** (Local models page). REST `/api/local-models/{status,hardware,catalog,jobs,jobs/{id},search,
search/files}` and the writes `runtime/install`, `download` (+ `pause`, `resume`), `models/{id}` DELETE,
`quickstart`, `server`, `eject`, `activate`, `download-browsed`, `sideload`. No events (pages poll). Jobs
live in gateway memory and end with a restart (`reg.on_restart`). Admin: `hardware`, `runtime`, `download
<model> slow|fail|pause-at <pct>|normal`, `status-error`, `search down|ok`, `managed`, `server`, `load`,
`unload`, `update-available`, `many`, `sideload`. Export `staged_model_ids`; an activate or quickstart calls
`agents.set_model(profile, "llamacpp", <variant>)`.

## Notes for the app (things the mock makes visible)

- **Refused upgrades on the real gateway are HTTP 403, not close codes.** `run_api.py` closes before `accept()`, so uvicorn answers HTTP 403. A client sees a failed handshake (in `URLSessionWebSocketTask`, `didCompleteWithError`, which the bridge reports as 1006), not 4401/4403/1013. Only a socket that was already open gets a real close code (for example 1013 on drain). Test with `--ws-reject http` to make sure the app re-identifies and retries on a failed handshake.
- **Every frame about a non-default profile's chat must carry `params.profile`** (the live test's
  clarify bug). Without it the host answers `4001 not_found`. Run the app against the mock's default
  `active_profile` (`bumble`) to catch a missing `profile`.
- A new chat appears in the stored list only after its first prompt. The UI should keep its own optimistic row until then.
- `session.steer` and `session.interrupt` need the generation of the **running turn** (from the admission receipt or the event envelope), not the one in the snapshot taken before the turn started.
