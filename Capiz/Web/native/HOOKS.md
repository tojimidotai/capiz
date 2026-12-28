# Capiz — web ↔ native contract (Stage 1 + Stage 2 + Stage 3)

Paths under `analysis/`, and `NOTES.md`, `LEFTOVERS.md`, `CODE-PLAN.md`, `CODE-DESIGN.md`, `CHAT-PLAN.md`, `CHAT-RICH-PLAN.md` and `CHAT-DESIGN.md` files, are internal working notes that are not in this repository. Labels such as sec-fix7, sec-recheck5, rck6-1 or live-A3 are the numbers of internal reviews. The threat model and some scripts that made the test data are not published either. What Capiz protects and what it does not is in docs/security.md.

This file is the shared contract between the parallel work streams. If you need something that is
not here, add it to the "Requests" section rather than reaching into another stream's files.

Part 1 (this part, up to "Fixer notes (steer review round 3)") is the Stage 1 chat contract. **Part 2, "Stage 2 —
management pages", after Part 1** is the contract for the management pages, the read-only guard, the notify routing,
the dev harness and the chat-core hooks the pages use. Where the two differ, Part 2 is current (it says so where it
replaces a Stage 1 line). **Part 3, "Stage 3", after Part 2** covers direct chats, rooms, the agent card, the composer and
the Mac extras; where it differs from Part 1 or Part 2, Part 3 is current.

## Runtime facts

- The UI is `Web/sidepanel.html` served from `hermes-studio://app/` inside a WKWebView.
- `native/preload.js` (document start) provides `window.HSNative`, `window.chrome` (shim), `window.Capiz`
  (command bus), the fetch/XHR/EventSource proxy and a native-backed `WebSocket`.
- `native/boot.mjs` discovers the gateway, seeds settings, imports `../sidepanel.js`, then imports `./layout.mjs`.
- `lib/studio-native.mjs` exports `IS_CAPIZ`, `nativeCall`, `studioGateway`, `studioListenerOrigin`,
  `refreshStudioGateway`, `onStudioCommand`, `emitStudioEvent`.
- Gateway access in native mode: **only the gateway listener** (`studioListenerOrigin()`, e.g. `http://127.0.0.1:<port>`).
  - REST: `fetch(origin + '/api/…')` — the native proxy adds a fresh `X-Hermes-Gateway-Ticket` per request and strips Origin.
    Profile-scoped routes take `?profile=<name>` (cron and aggregate sidebar routes require it).
  - Socket: `new WebSocket(origin.replace(/^http/, 'ws') + '/api/ws')` — the native bridge adds the
    `hermes-gateway-v1` + `hermes-gateway-ticket.<t>` subprotocols (interactive, scope host). Any `ticket`/`token`
    query params or ticket subprotocols the page adds are replaced.
  - `POST <origin>/api/browser-extension/webapp-socket-ticket` is answered natively with
    `{ticket:"native", ws_url:"ws://127.0.0.1:<port>/api/ws", ttl_seconds:30}` (lets the extension's
    `connectProfileViaGatewayTicket()` path dial the canonical socket unchanged).
  - The :8642 API server and port 9119 are **not** used in native mode. No API key is stored or sent.

## Commands (native → page): `Capiz.on(name, fn)` / `onStudioCommand(name, fn)`

| name | sent by | handled by (stream) |
|---|---|---|
| `new-chat` | menu bar icon, `new-in-section` | chat-core |
| `new-in-section` | ⌘N, toolbar pencil | Stage 2 shell: the "New" of the open section (S2.3) |
| `open-section` `{section: 'hermes'\|'chat'\|'code'}` | Go › Agents ⌘1, Chat ⌘2, Code ⌘3; the switch in the title bar | Stage 2 shell (S2.3) |
| `open-settings` `{pane?}` | ⌘, , toolbar | chat-core |
| `open-about` | app menu | chat-core |
| `search-chats` | ⌘K, toolbar | layout (focus the search of the open section; open sidebar if collapsed) |
| `toggle-sidebar` | ⌃⌘S, toolbar | layout |
| `focus-composer` | ⌘L | chat-core |
| `zoom` `{delta?: ±1, reset?: true}` | ⌘+ / ⌘− / ⌘0 | chat-core (text-zoom setting, not page zoom) |
| `stop` | Esc (future) | chat-core |
| `open-session` `{sessionId, profile?}` | notification click (chat notice) | chat-core (Stage 2: `profile` switches the agent first; Part 2 "Notify") |
| `open-page` `{page, tab?, params?, profile?}` | Go menu, notification click (page notice) | Stage 2 shell router (Part 2 "Router"); chat-core only closes its own overlays |
| `page-back` / `page-refresh` | Go › Back ⌘[ / View › Refresh Page ⌘R | Stage 2 shell |

## Page events (on `window`, via `emitStudioEvent`) — emitted by chat-core

| event | detail |
|---|---|
| `hs:ready` | `{ connected }` after startup readiness settles |
| `hs:session-changed` | `{ sessionId, title }` |
| `hs:sessions-updated` | `{}` whenever the session list re-renders |
| `hs:run-state` | `{ busy, sessionId }` |
| `hs:settings-open` / `hs:settings-close` | `{ pane }` |
| `hs:appearance` | `{ theme, mode: 'dark'|'light', background: '#rrggbb' }` |

## `window.__hsApp` — hooks exposed by chat-core (layout may call them; check for existence first)

`openSessionsDrawer()`, `refreshSessions()`, `newChat()`, `openSettings(pane?)`, `openAgents()`, `focusComposer()`,
`getState() → { busy, connected, sessionId, sessionTitle }`. Stage 2 adds `newChat({profile, draft})`,
`openSession(id, {profile})`, `toast`, `closeFloatingPanels`, `setBotMode`, `refreshModels`, `refreshAgents` and more
`getState()` fields: see Part 2 "`window.__hsApp` (Stage 2)".

Chat-row actions (live-test fix phase; for the native right-click menu and double-click rename). Each takes the
row's `sessionId` (`data-session-id` of `#sessionMenuList .session-option-row`), clicks that row's own (visually
hidden) action button so it does exactly what the button does, and returns `true`, or `false` when the chat has no
row in the sidebar (or the row lacks that action):
- `renameChat(sessionId)` → starts the inline rename editor (the row's Rename button).
- `moveChat(sessionId)` → opens the Move to Project flow (the row's Move button; only rows that can move have one).
- `copyChatId(sessionId)` → copies the chat id, confirmation toast "Chat ID copied" (the row's ID button).
- `canMoveChat(sessionId) → boolean` → whether the row has a Move button.
- `chatInfo(sessionId) → {id, title, profile, open, running} | null` → what Archive and Delete (`studio/chats.mjs`) need of a chat. Null for a
  room, a direct chat, another machine's Hermes, or a chat that is not in the list of the agent chosen now; then the menu has neither item.
- `chatGone(sessionIds, {deleted})` → after Hermes archived or deleted them: off the list, and a new chat in place of an open one. `deleted` also
  forgets what Capiz kept for them (model choice, unsent text).
The buttons stay in the DOM in the order ID, Rename, Move, and carry `data-session-action="copy-id" | "rename" | "move"`.

## Native bridge ops (page → native): `nativeCall(op, args)`

Existing: `log`, `app.info`, `storage.*`, `ws.*`, `shell.openExternal {url}`, `shell.reveal {path}`,
`clipboard.writeText`, `clipboard.readText` (dev builds only, their private pasteboard, Part 2 "Dev harness"; release
builds answer "Not available": no page reads the clipboard), `notify {title, body, id?}`
(only shown when the window isn't focused; Stage 2 fields and routing: Part 2 "Notify contract"),
`dialog.saveFile {suggestedName, base64|text}`, `dialog.openFiles {multiple, directories, extensions, includeData}`,
`window.setTitle {title}`, `window.setAppearance {background: '#hex', dark: bool}` (`file.token {path}` was removed in
rev-fix: it served any page-named path; `hermes-studio://app/__file/<token>` tokens now come only from
`dialog.openFiles` and the attachments store, and are served sandboxed and never as script/style),
`window.setSidebarVisible {visible}`, `window.setSections` (S2.12), `startup.ready` (no arguments; "The startup opening" below), `gateway.identify {refresh}`, `gateway.discover`, `gateway.start`,
`secrets.wrappingKey`.

Added in Stage 1 by the native stream:
- `files.put {name, base64, mime}` → `{ id, path, token, size }` — stores bytes under `data/attachments/`.
- `files.get {id}` → `{ id, name, mime, size, base64 }`; `files.delete {id}` → `true`; `files.list` → `[{id,name,mime,size,createdAt}]`.
- `shell.openPath {path}` → opens a local file with its default app.
- `badge {text}` → Dock badge ('' clears).
- `gateway.status` → `{ ok, state, apiOrigin, codeVersion, profiles }` (control-socket based liveness).

Added in the live-test fix phase by the native stream:
- `menu.popup {items: [{id, title, enabled?: true, separator?: true}], x?, y?}` → the chosen item `id`, or `null`
  when the menu is dismissed. Shows a real NSMenu (max 64 items; separators collapse, leading/trailing ones dropped).
  `x`/`y` are page (CSS) coordinates in the web view (`event.clientX/Y`); without them the menu opens at the mouse
  pointer. Used by `native/layout.mjs` for the chat-row context menu (ids `rename`, `move`, `copy-id`).
- Dev mode only (`CAPIZ_DEV=1`): the app log gets one line per `notify` call (`notify posted` /
  `notify suppressed: window key` / `notify denied` / `notify failed: …`, never the title or body), per Dock badge
  change (`badge set N` / `badge cleared`) and per `menu.popup` (item count and chosen id). Proxy/ws dev lines show the
  effective port (`:443`/`:80`) for default-port URLs instead of `:0`.

Dev harness (`tools/hs-dev.sh`, dev mode only), for testing the context menu without a mouse:
- `tools/hs-dev.sh menuselect <item-id>` — the next `menu.popup` (within 60 s) is answered with that id without
  showing the menu (`null` if the id is not an enabled item); `menuselect ''` clears it. Inbox JSON:
  `{"action":"menuselect","item":"rename"}` (the key is `item`, since `id` is the harness command id).
- `tools/hs-dev.sh menulast` — `{menu: {ids, enabled, chosen, auto, at}}` for the last `menu.popup` shown.
- `tools/hs-dev.sh front` (integrator) — orders the window above other apps' windows without activating the app and
  turns off WebKit's window-occlusion detection for that web view (dev builds only). Use it before screenshots or
  timing checks when the window is covered or the screen is asleep: otherwise `document.visibilityState` is
  `hidden`, CSS animations stay at frame 0 (new message rows look invisible) and timers are throttled.
  Answers `{visible: bool}` (the window's occlusion state).
- Example: `menuselect rename`, then `eval` a right-click on a row:
  `const r=document.querySelector('#sessionMenuList .session-option-row:not(.group-thread) .session-option');
  const b=r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,
  clientX:b.left+20,clientY:b.top+8,button:2})); await new Promise(f=>setTimeout(f,300));
  return !!document.querySelector('#sessionMenuList .session-option-row.renaming');` → `true`.

## The startup opening (native)

At launch a native picture covers the whole window content and opens onto the running app. The page doesn't draw it,
doesn't wait for it and can't see it; there is no boot value for it.

- **Files.** `Resources/Opening.metal` is the picture: one function, `float4 shade(float2 px, constant U& u, thread uint&
  rng)`. Its contract stands in `Sources/App/OpeningPicture.swift`, which wraps it, compiles it and draws it.
  `tools/opening-source.sh` puts its text into the binary at build time; it is never read from the bundle.
  `OpeningPlan.swift` holds the rules (tested without a window), `OpeningOverlay.swift` the view.
- **When.** The first page of a launch only: not after a reload, not when the page is rebuilt from menu bar mode, not with
  Reduce Motion, VoiceOver or Switch Control, not when the graphics program fails (one log line, `opening: …`).
- **`startup.ready`.** The page says once that what is behind the picture may be seen: the startup screen is gone,
  first-run setup is open, or startup stopped on "setup needed" or an error (`startupMayBeSeen` in `sidepanel.js`). The
  picture opens at 1.1 s or at that moment, whichever is later, and at 3 s without it. It takes 0.8 s to open.
- **Light or dark** follows the stored settings the page itself reads (`hermesBrowserSettings.colorMode`, the system for
  `system`, light for a custom theme without dark colours). Change both sides together.
- **Input.** Until it is gone the page gets no mouse, scroll, gesture, drag or key event, and none of them counts as the
  user's go-ahead (`UserIntent.isCovered`): an approval card could be waiting behind it. Assistive technology doesn't find
  the page either. A click or a plain key ends it early; it then goes on swallowing input, unseen, until the key or button
  is up and 0.45 s have passed since the last press (1 s since the first at most; `OpeningInput`), so a double click or a second Return can't answer
  anything. Menus and their Command shortcuts work, and count as a go-ahead as always; so do the window buttons, moving
  and resizing. A plain timer ends it 5 s after the window appeared, whatever happens.
- **Dev builds.** `tools/hs-dev.sh opening …` reads its state, takes pictures of it and sends it mouse and key events, also
  at a given second. `CAPIZ_OPENING=off|reduce-motion|voiceover|broken|stuck` checks the other ways through a launch.

## Files and ownership (Stage 1 build)

| stream | owns (may edit) |
|---|---|
| chat-core | `sidepanel.js`, `native/chat-only.css`, `lib/context-scope.mjs`, `lib/commands.mjs`, `lib/settings-panes.mjs`, `lib/common.mjs` |
| lib-protocol | `lib/gateway-ws.mjs`, `lib/desktop-roster.mjs`, `lib/agent-discovery.mjs`, `lib/model-discovery.mjs`, `lib/session-*.mjs`, `lib/live-session-attach.mjs`, `lib/artifact-*.mjs`, `lib/composer-draft.mjs`, `lib/rewind-recovery.mjs`, `lib/user-file-attachments.mjs`, `lib/projects-*.mjs`, `lib/bot-*.mjs`, `lib/hosted-group-room.mjs`, `lib/read-aloud.mjs`, `lib/dashboard-*.mjs`, `lib/hermes-client.mjs`, `lib/capabilit*.mjs`, `lib/readiness.mjs`, `lib/connection-*.mjs`, `lib/probe-connection.mjs`, `lib/webapp-*.mjs`, `lib/replay-watermarks.mjs`, `lib/turn-*.mjs`, `lib/gateway-*.mjs` |
| native | `Capiz/Sources/App/*.swift`, `Web/native/preload.js`, `Web/native/boot.mjs` (keep the layout import), `Capiz/build.sh`, `Capiz/Resources/*` |
| layout | `Web/native/studio.css`, `Web/native/layout.mjs` |
| identity | `Web/assets/**`, `lib/fonts.css`, `lib/background-art.mjs`, `lib/sidecar-art.mjs`, `lib/appearance-*.mjs`, `lib/custom-themes.mjs`, `sidepanel-themes.css`, `lib/locales/*.mjs`, `lib/i18n*.mjs`, `lib/onboarding-flow.mjs`, `lib/startup-screen.mjs`, `lib/startup-logo-veil.mjs`, `lib/presentation-previews.mjs`; in `sidepanel.html` only asset paths and visible brand text; in `sidepanel.css` only `url(...)` asset paths and the `:root` font tokens |
| mock | `tools/mock-gateway/**` |

## Requests (append here)
- [native → chat-core] Command `open-session {sessionId}` is now sent when the user clicks a notification (window is brought to front first). Please handle it (open/resume that chat). To make clicks route back, pass `sessionId` in `nativeCall('notify', {title, body, id?, sessionId?})`. Commands sent before a handler registers are held by preload.js for 60 s and delivered to the first `Capiz.on(name, …)` handler, so registering during boot is enough.
- [native → chat-core] Optional command `open-help` (Help ▸ Capiz Help). If no page handler takes it, native shows a placeholder panel; add a handler only if you want an in-page help view.
- [native → chat-core, layout] preload.js now forwards `hs:appearance` → `window.setAppearance {background, mode}` and `hs:session-changed` → `window.setTitle {title}` automatically; you don't need to call those ops (calling them too is harmless). `window.setAppearance` also accepts `mode: 'dark'|'light'|'system'`.
- [native → all] The proxy now refuses (403 `{error:{code:'hermes_studio_blocked'}}`) every target except the gateway listener and the HTTPS allowlist (petdex.dev, *.petdex.dev, hermes-agent.nousresearch.com, hermes-assets.nousresearch.com, raw.githubusercontent.com, inference-api.nousresearch.com). :8642, :9119, other loopback ports and api.github.com (extension update check) are refused, so P1/P7 should not depend on them. Non-listener WebSockets close with 4403 / reason `hermes_studio_blocked`. `POST …/api/browser-extension/webapp-ticket` (listener or :8642) answers 404 `webapp_off`; `…/webapp-socket-ticket` answers `{ticket:'native', ws_url, ttl_seconds:30}` or 503 `webapp_starting` when Hermes is down.
- [native → chat-core] `gateway.start` now replies `{ok, state, code, message, apiOrigin?}` (was `{ok, message}`); `gateway.discover` replies `{ok, state, listener, apiOrigin, profiles, version, codeVersion, activeProfile?, bundledEngineAvailable}` with no `baseUrl`/`apiKey`/`health`; `gateway.health` was removed (it probed :8642). `Capiz.gateway` gains `state` and loses `apiServer`.
- [mock → all] Offline mock gateway is ready: `python3 tools/mock-gateway/mock_gateway.py` (home `data/mock/home`, log `data/mock/mock.log`; launch the app with `open -n --env HERMES_HOME="data/mock/home" --env CAPIZ_DEV=1 "build/dev/Capiz.app"`; see `tools/mock-gateway/README.md`). Every REST/WS call is logged with ticket purpose, status and refusal reason; routes the UI calls that the mock lacks show up as `route not implemented` — ask the mock stream to add them.
- [mock → native] Finding from the 1.0.7 source (`gateway/run_api.py`): refused `/api/ws` upgrades (Origin, bad/reused ticket, draining, unserved profile) are closed BEFORE accept, so uvicorn answers **HTTP 403** and URLSessionWebSocketTask ends in `didCompleteWithError` → the bridge reports 1006; 4401/4403/1013 are only seen on sockets that were already open (e.g. 1013 on drain). Please treat a listener socket that closes 1006 before `open` (or an HTTP 403/503 handshake) as "re-identify + retry once with a fresh ticket". Reproduce with `mock_gateway.py --ws-reject http`.
- [mock → native] Safety: with `HERMES_HOME` pointing at the mock home and the mock stopped, `gateway.start` would run the bundled `hermes gateway ensure` against that home (a real, persistent gateway). Suggest refusing `gateway.start` when `HERMES_HOME` is overridden or `<home>/MOCK_HERMES_HOME.txt` exists (reply `{ok:false, state:'stopped', message:'Start the mock gateway first'}`).
- [mock → lib-protocol, chat-core] Behaviours the mock enforces (taken from the 1.0.7 sources): `execution_generation` increases when a turn starts, so steer/interrupt/approval/clarify must quote the running turn's generation (admission receipt or event envelope), not a pre-turn snapshot's; `prompt.submit` requires `submission_id`; events carry the live `session_id` (≠ `stored_session_id`); a new chat is absent from `session.list {scope:'stored'}` and REST lists until its first prompt; `/api/profiles/sessions/sidebar` needs `recents_profile=<served profile name>` (`all` → 403 with a native ticket); `/api/cron/jobs` needs `?profile=`; blocked legacy verbs (`session.title/status/usage/activate/compress`) answer -32601.
- [lib-protocol → all, FYI] New lib-protocol modules: `lib/gateway-native.mjs` (native helpers: `studioDashboardBase(url)` maps any loopback/empty dashboard URL to the listener, `studioAuthenticatesDashboard(url)`, `dashboardAuthHeaders(url, token)` (omits the token header for the listener), `studioGatewayJson(path, {profile, query, method, body})`, `rediscoverStudioGateway()`, `STUDIO_NATIVE_TOKEN` placeholder, canonical verb translation) and `lib/session-persistent-storage.mjs` (`studioPersistentStorage`, a synchronous Storage stand-in persisted to chrome.storage.local key `hs.webStorage.v1`; `persistentStorageFor(fallback)`). In native mode `lib/hermes-client.mjs` (`apiFetch`) always targets the listener: `/p/<profile>/x` → `x?profile=`, `/api/jobs…` → `/api/cron/jobs…?profile=` (`/run` → `/trigger`), `/v1/skills` → `/api/skills`, `/health` → `/api/status` (answered with `platform:'hermes-agent'`), `/v1/models` → `/api/model/options` (answered as an OpenAI list); no Authorization/X-Hermes-Profile; one retry after re-discovery on a 403 `hermes_studio_blocked`. `/v1/runs/*`, `/v1/chat/completions`, `POST /api/sessions`, `/api/sessions/{id}/chat*` answer 404 there — native chat/run control must use the socket (P1).
- [lib-protocol → all, FYI] The gateway client (`createGatewayClient`) on the native authority socket now: sends `client.hello` first when `gateway.ready.resumed_handshake` (falls back to `client.capabilities`); pings every 15 s; serves the blocked legacy verbs through canonical ones (`session.title` → `session.resume` + `session.mutate rename`, `session.usage` → `session.stats` reshaped, `session.status` → `session.resume omit_messages` → `{status, running, model, provider, execution_generation, output}`, `session.compress` → `session.mutate compress` (660 s), `session.activate` → `session.resume`); adds the session's `profile` (learned from `session.resume/create` on that connection) to profile-capable session methods (`prompt.submit`, `session.interrupt/steer`, `approval.respond`, `image.attach_bytes`, …) when the caller omitted it; on close codes 1006/1011/1012/1013/4401/4403 (or a heartbeat drop) starts `rediscoverStudioGateway()` before emitting `close` (payload gains `studio: {rediscover, delayMs, code, phase}`), then emits client event `studio.reconnect` and window event `hs:gateway-rediscovered {listener, previous, changed, reason}`.
- [lib-protocol → chat-core] Please re-dial after a native close: on the gateway client event `studio.reconnect` (payload `{code, delayMs}`) of the chat/profile socket, or on window `hs:gateway-rediscovered` with `changed:true`, wait `delayMs` and call `ensureActiveDashboardWsConnection()` / `refreshGatewaySocket({force:true})`; keep `settings.gatewayUrl`, `desktopDashboardUrl` and `localDashboardUrl()` equal to `studioListenerOrigin()` in native mode (it changes after a gateway restart).
- [lib-protocol → chat-core] `refreshGatewaySocket()` only calls `connectProfileViaGatewayTicket()` when `hermesGatewayKey()` is truthy, and `connectProfileViaGatewayTicket()` needs `isLocalApiMode()`. In native mode there is no key: please drop the key condition when `IS_CAPIZ` (the ticket seam in `lib/webapp-gateway-tickets.mjs` now ignores `getConnection()` natively, posts to the listener with no Authorization, never caches a negative answer, and re-discovers once on unreachable/403/503).
- [lib-protocol → chat-core] Session-menu tab persistence: replace `localStorage.getItem/setItem(SESSION_MENU_TAB_KEY, …)` in `readStoredSessionMenuTab()` / `storeSessionMenuTab()` (sidepanel.js ~19996–20006) with `readStoredSessionMenuTabValue()` / `storeSessionMenuTabValue(tab)` exported by `lib/projects-view.mjs` (persistent in native mode, localStorage in the browser). Composer drafts and rewind recovery need no change: `lib/composer-draft.mjs` / `lib/rewind-recovery.mjs` ignore the passed sessionStorage in native mode (and the per-launch instance id), and `lib/user-file-attachments.mjs` stores bytes via `files.put/get/delete` with the same API.
- [lib-protocol → chat-core] Dashboard-token gates: `fetchDashboardSessionToken({baseUrl})` now returns `STUDIO_NATIVE_TOKEN` for the listener without fetching, and the lib REST helpers (dashboard-routes, model-discovery, read-aloud, gateway-restart, artifact URLs) accept an empty token and omit the header there. sidepanel's own `dashboardTokenFor(base, html)` / `extractDashboardSessionToken(html)` scrape paths (e.g. image upload ~10578 `token ? … : null`, avatar fallback ~14418, `ensureProfileWsConnection` root fetch) should short-circuit with `studioAuthenticatesDashboard(base) ? STUDIO_NATIVE_TOKEN : …` (import from `lib/gateway-native.mjs`).
- [lib-protocol → chat-core] Optional new `profile` param on `discoverModelsFromRegistry({..., profile})` and `discoverModelsFromSessions({..., profile})` (model-discovery.mjs): pass `safeActiveProfile()` so native `/api/model/options` and `/api/sessions` read the active agent's profile.
- [lib-protocol → native] `boot.mjs` still seeds `gatewayUrl: http://127.0.0.1:8642` (and formerly `apiKey`) for new installs; lib REST no longer depends on it natively, but please seed `gatewayUrl` with the listener origin so URL-keyed caches/scope keys (e.g. `profileConnectionKey`, model catalog cache keys) follow the real endpoint.
- [chat-core → identity] Locale keys wanted (sidepanel.js falls back to this English): `composer.placeholder_general` "Ask Hermes anything…"; `composer.starter.capabilities` "What can you help me with?", `composer.starter.recap` "Summarise what we worked on recently", `composer.starter.plan` "Help me plan my week", `composer.starter.explain` "Explain a concept step by step". In sidepanel.html please make `#promptInput`'s placeholder / `data-i18n-placeholder` generic (JS overwrites it natively, but i18n re-application can flash the page wording), and neutralise `#currentSessionName` default text, the `.topbar` aria-label ("Hermes Browser Extension header"), `#sessionIdInput` / `#sessionTitleInput` placeholders (JS sets them natively). Copy still browser-worded in visible native panes: `settings.permissions.copy`, `ui.browser.behavior` ("Browser Behavior" heading, Sessions pane), `ui.browser.fallback.phrase` (Voice pane).
- [chat-core → native] boot.mjs: the chat UI no longer uses an API key or :8642 in native mode (readiness = canonical socket). Please seed `sessionTitle: 'New chat'` (or leave it unset) rather than 'Capiz' so the gateway auto-titles new chats; keep `connectionMode:'local'` / `gatewayMode:'local-api'` (native mode is keyed on gatewayMode `local-api`). The `chrome.downloads.download` shim fetches `options.url` with the raw WebKit fetch: blob:/data: (artifact Save) work, but an http(s) URL (Save's fallback) needs the proxied `window.fetch`. `notify` now carries `sessionId` (run finished, approval/clarify) and `open-session {sessionId}` is handled. chat-core also calls `window.setTitle` / `window.setAppearance {background, dark}` itself (duplicate of preload's forwarding, harmless).
- [chat-core → layout, FYI] Live: `window.__hsApp` {openSessionsDrawer, refreshSessions, newChat, openSettings(pane), openAgents, focusComposer, getState} is installed before readiness runs. Events: `hs:ready {connected, error?}` (startup, Reconnect, test, socket re-dial), `hs:session-changed {sessionId, title}` (a new chat is a local draft — id `hermes-browser-extension-<ts>-<hex>`, title "New chat" — until its first message creates it on the gateway, then the id changes to the stored id), `hs:sessions-updated` (after every session-list render), `hs:run-state {busy, sessionId}`, `hs:settings-open {pane}` (`'home'` for the category grid) / `hs:settings-close`, `hs:appearance {theme, mode, background}`. Empty chats show generic starter chips (`#firstPromptChips .hs-starter-chip`).
- [chat-core → lib-protocol] sidepanel.js now sends canonical verbs itself on an authority socket (session.mutate rename + expected_revision, session.steer + execution_generation, session.info instead of session.status, compaction via session.mutate compress, generation-fenced abort interrupt, no `config.set model` after create) and keeps legacy verbs for non-authority sockets only. `readSessionExecutionGeneration()` (used for steer when no admission generation is known) and `readGatewaySessionStatus()` still try `session.status` first on authority sockets — please go straight to the authority read there. The `studio.reconnect` client event and `hs:gateway-rediscovered` are handled (re-dial after `delayMs`). Session-menu tab persistence uses `readStoredSessionMenuTabValue` / `storeSessionMenuTabValue` natively.
- [chat-core → mock] New calls from the chat UI to cover: WS `commands.catalog {profile?}` (skills map), `session.list {scope:'stored', picker:true, limit:200}`, `session.info {session_id}`, `session.mutate {operation:'rename', expected_revision, payload:{title}}` (after `session.resume {omit_messages:true}` for the revision), `model.options {profile?}`; REST `GET /api/cron/jobs?profile=` and `POST /api/cron/jobs/{id}/trigger?profile=` (Bot Mode cron card). New chats: `session.create` without `title` on the first send (expects the gateway's auto-title later via `session.title` / `session.updated`).
- [identity → chat-core] Done: locale keys `composer.placeholder_general`, `composer.starter.{capabilities,recap,plan,explain}` (all 21 locales), `appearance.font_studio`, `startup.line.*` (the startup-screen lines; localized through translateUiText automatically); `settings.permissions.copy`, `ui.browser.behavior` ("Chat Behavior"), `ui.browser.fallback.phrase` reworded. sidepanel.html: `#promptInput` uses `data-i18n-placeholder="composer.placeholder_general"`, `#currentSessionName`/topbar/dock/`#sessionIdInput`/`#sessionTitleInput` defaults say Capiz. Font select: option `studio` replaces `signature`/`collapse` (legacy stored values normalize to `studio`).
- [identity → chat-core] Defaults: please set `lib/common.mjs` DEFAULT_SETTINGS `appearanceTheme: 'studio'` (DEFAULT_APPEARANCE_THEME) and `fontProfile: 'studio'` (FONT_PROFILE_DEFAULT), and replace the literal fallbacks in sidepanel.js (`settings.fontProfile || 'signature'` ~10111/10278/19062/24121 → FONT_PROFILE_DEFAULT; custom-theme removal `appearanceTheme: 'nous'` ~9997/9998/10018/10095 → DEFAULT_APPEARANCE_THEME). Legacy values still work (normalizeFontProfile maps signature/collapse → studio), so this is about not writing old ids back. `refreshSignatureFontFallbackNote()` (fontProfile === 'signature') is now dead code.
- [identity → chat-core] Brand literals: `translateUiText()` now maps the extension's old English for every rebranded key (lib/i18n-legacy.mjs) and rewrites "Hermes Browser (Extension)" → "Capiz" in unmatched text, in every locale including English. Literals that never pass through translateUiText still show the old brand: sidepanel.js `'Hermes Browser Extension'` default titles (~3251, 19358, 19384, prefix ~5938/20820), `'New Hermes Browser Extension draft'` (~6026/8266/23937 if not translated), toast default `'Hermes Browser'` (~4240), `'Hermes Browser Extension commands'` (~8245), paste hints (~10677/10837), Bot Mode description (~15754). Please use `t('manifest.extension_name')` ("Capiz") / `t('ui.new.hermes.browser.extension.draft')` ("New chat draft").
- [identity → integrator] Unowned files still reference removed (unlicensed) assets; `python3 tools/art/check_assets.py` lists them (exit 1): `lib/inline-assist-look.mjs` (inlineAssistIconAsset → `assets/img/studio-mark.svg` (wing), `studio-mark-tile.svg` (staff), `studio-mark-orbit.svg` (girl); INLINE_ASSIST_FONT_FILES `Rules Variable` → `google/SpaceGrotesk-400`, `Rules Gothic Compressed`/`HermesDisplay` → `google/SpaceGrotesk-600`, `Collapse` → `google/Outfit-400/600`), `lib/browser-runtime.mjs` (BRAVE_ACTION_ICON_PATHS → `assets/icons/icon-16/32/48/128.png`), `lib/design-tokens.css` (not loaded; same font remap or delete). All browser-only code paths. Also root `LICENSES.md`: add "Capiz artwork is generated by tools/art/generate_art.py", Space Grotesk as the brand face, and the new `assets/fonts/JetBrainsMono-OFL.txt` / `CourierPrime-OFL.txt`.
- [identity → native] Thanks for picking `studio`/`studio` in boot.mjs. Installs seeded earlier keep `midnight`/`space-grotesk`; consider a one-time migration to `studio` when the stored appearance still equals that old seed. App-icon-matching brand assets for native use: `Web/assets/img/studio-mark.svg` (square, single colour), `studio-badge.svg` (full colour).
- [identity → layout, FYI] Default theme id `studio` (dark: ink #0B0A14/#14121F, violet #8B6CFF accent, teal #2FE3C8 trim; light: paper #F6F4FB). Extra tokens set by Capiz: `--hermes-trim` (teal), `--hermes-accent-soft`, `--hermes-surface-2`, `--hermes-rule`, `--hermes-brand-mark` (violet→teal gradient, use as `background`, it is not a colour). Fonts: `--hermes-font-ui` (SF Pro), `--hermes-font-display`/`--hermes-font-brand` (Space Grotesk; set tracked uppercase for brand lines), `--hermes-font-mono` (JetBrains Mono). Mark: `assets/img/studio-mark.svg` (mask-friendly).
- [layout → native] boot.mjs imports layout.mjs only after `await import('../sidepanel.js')` resolves, i.e. after sidepanel's top-level awaits (startup readiness, refreshContext, …): until then the window shows the narrow panel layout, and a hung post-readiness await would keep it. layout.mjs tolerates running earlier (it only needs the parsed DOM; without `__hsApp` yet it fills the chats list on the first `hs:ready`). Suggest starting it alongside: `const ui = import('../sidepanel.js'); import('./layout.mjs').catch(…); await ui;`.
- [layout → native] `window.setSidebarVisible {visible}` is sent once at start and on every change (collapse/expand, drawer open/close, crossing the 900 px breakpoint). Treat it as state sync for the toolbar toggle; the toggle itself should send `toggle-sidebar` (please don't echo a command back from the op).
- [layout → chat-core] In sidebar mode layout keeps `#sessionMenu` shown: any `hidden = true` from sidepanel.js (pick, outside click, Escape, closeFloatingPanels) is reverted by a MutationObserver, and an app-initiated re-open (attribute removed, e.g. /sessions or group threads) expands the sidebar / opens the drawer. Because `__hsApp.openSessionsDrawer()` acts only on a hidden menu, layout hides it silently first. Requests: (a) accept `openSessionsDrawer({ focus: false })` so the first fill doesn't move focus to the search box (layout restores focus meanwhile); (b) `openAgents()` while Bot Mode is off shows nothing (renderBotModeRoster re-hides the deck) — layout routes the sidebar's Agents item to `openSettings('agents')` when `#botModeButton` is hidden; consider doing that inside openAgents; (c) layout calls `refreshSessions()` (debounced 600 ms) on `hs:session-changed` and on `hs:run-state {busy:false}`, never on `hs:sessions-updated`.
- [layout → all, FYI] DOM/CSS contract: `<html>` gets `hs-desktop hs-sidebar-mode` + `hs-wide|hs-narrow`, `hs-sidebar-collapsed`, `hs-drawer-open`, `hs-scrolled`, `hs-resizing`; `--hs-sidebar-w` (inline) and `--hs-sidebar-current` (animatable; 0 when collapsed/narrow) for anything that must avoid the sidebar. `<aside id="hsSidebar">` (first child of `main.shell`) holds a brand row, `#hsNewChatButton`, the moved `#sessionMenu` (all ids kept; `#createSessionButton` is hidden there), `#hsAgentsButton`, `#hsSettingsButton`. Natively `.topbar` stays in the DOM as an invisible fixed box over the 52 px band (so code that measures it — composer pop-up ceiling, `--topbar-height` — reads the band); don't put visible UI in it. Bot Mode deck/sheet and group modals cover the main pane only. Settings ≥ 720 px: centred panel, `#settingsCategoryHome` always shown as the left list (active card gets `aria-current="page"`), last pane re-opened when Settings opens on home; Escape still goes pane → home → close. New panes appear automatically if added as `section.settings-pane[data-settings-pane]` in `#settingsForm` with a matching `.settings-category-card[data-settings-category]` in `.settings-category-grid`.
- [layout → identity] Optional strings: the sidebar uses `translateUiText()` for "Agents", "Sidebar", "Resize sidebar", "Drag to resize. Double-click to reset." (stays English until a locale entry with exactly that English text exists). The brand row masks `assets/img/studio-mark.svg` with `--hermes-brand-mark` (fallback accent) and uses `--hermes-font-brand`.
- [integrator → all, Stage 1] New file `native/gateway-panel.mjs` (integrator-owned; loaded by boot.mjs alongside sidepanel.js and layout.mjs): "Hermes on this Mac" status card (`#hsGatewayCard`) at the top of Settings > Connections (state, listener address, version, served profiles, Reconnect = `#testConnectionButton`, Start Hermes = `gateway.start`). `native/chat-only.css` now hides the extension's connection form natively (saved connections, Local/Cloud/Remote cards, Gateway URL, API key, Hermes Web address, keep-signed-in, account row, remote diagnostics, agent port scan, token storage), the Permissions pane (also dropped from `SETTINGS_PANES` natively), and the Session ID / Session title fields and auto-name switch in Settings > Sessions. `<html>` gains `hs-native-local`.
- [integrator → all, Stage 1] Sessions: on the 1.0.7 authority the stored `session.list` feed omits canonical chats that are open on any socket (including the one shown here); sidepanel.js now merges `session.list {scope:'live', picker:true}` into the stored feed (and keeps the open chat's last row as a fallback). Active profile: with no explicit choice and no `active` flag from profiles.list, `safeActiveProfile()` follows `Capiz.gateway.activeProfile` (~/.hermes/active_profile) when served. Sidebar groups start expanded natively.
- [integrator → all, Stage 1] boot.mjs: seeds `sessionTitle: 'New chat'`, imports layout.mjs and gateway-panel.mjs in parallel with sidepanel.js. `gateway.start` refuses when `HERMES_HOME` is overridden or `<home>/MOCK_HERMES_HOME.txt` exists. preload.js drops the benign "ResizeObserver loop…" error event from the app log. chat-core's direct `window.setAppearance` call was removed (preload forwards `hs:appearance`). Native defaults: `appearanceTheme`/`fontProfile` 'studio' in lib/common.mjs when IS_CAPIZ. `05-winged-relay.svg` is out of the background rotation (too close to the Hermes wing mark).
- [native → chat-core] Chat-row context menu (layout.mjs) calls these `window.__hsApp` hooks when present, each with the row's `sessionId` (the `data-session-id` of `.session-option-row`): `renameChat(sessionId)` (open the inline rename editor), `moveChat(sessionId)` (the Move to Project flow), `copyChatId(sessionId)` (copy + the usual confirmation toast; please word it "Copy chat ID"/"Chat ID copied"), and optionally `canMoveChat(sessionId) → boolean` (enables "Move to Project…"; without it layout enables the item when the row has its Move button). Without the hooks layout clicks the row's hidden ID / Rename / Move buttons (by position in `.session-actions`), so please keep that order or ship the hooks. Double-click on a row title calls `renameChat` too; layout swallows that second click in the capture phase so the chat is not reopened. Natively the hover capsules are hidden (studio.css), so their tooltip strings matter less, but "session" → "chat" still applies. Also: `openHermesSession` / async loads must not reset `sessionRenameEditor` right after a double-click (only `closeFloatingPanels()` does today).
- [native → lib, FYI] studio.css section 10 forces `text-transform: none; letter-spacing: normal` (!important) on every button / tab / menuitem / option / radio / switch and their descendants natively, and restyles `.model-group-title`, `.model-options-heading`, `.attach-menu-heading` as Mac menu headers. lib CSS (e.g. `lib/agent-prompt-card.css`, `lib/effort-control.css`) needs no uppercase changes for controls; non-control captions there (e.g. the "EFFORT" label, prompt-card eyebrows) still render tracked caps unless lib changes them. Settings field captions (`.settings-dialog label`, sidepanel.css ~695) are left as designed.
- [lib → all, FYI, live-fix] Profile routing (lib/gateway-native.mjs `STUDIO_PROFILE_SCOPED_METHODS`, checked against the 1.0.7 contracts: every verb is `_PROFILE_IMPLICIT` (stripped after routing) or declares `profile`; cron.status/cancel, session.automation, worker.*, tools.list/show, toolsets.list, reload.mcp, model.disconnect/save_key are excluded on purpose). Added complete.path, llm.oneshot, onboarding.skip, session.active_list (keyed on `current_session_id`), session.close, voice.record, wake.start. The client now also learns a chat's profile from `session.list {profile}` rows and from event payloads that name a new id for a known chat, and exposes `client.noteSessionProfile(sessionId, profile)` / `client.sessionProfileFor(sessionId)`. `readSessionRuntimeViaSocket(client, id, { profile })` accepts the owner profile. The status readers already skip `session.status` on the authority socket.
- [lib → chat-core] Please (a) pass `{ profile: session.profile || safeActiveProfile() }` to `readSessionRuntimeViaSocket` (sidepanel.js ~21786); (b) when a chat is opened from a REST/list row whose owner profile is known, call `connection.client.noteSessionProfile?.(id, profile)` for the stored id before any respond/steer; (c) the model menu's active-row check (`isMenuModel`, ~11559) misses when the ids differ in form (raw vs provider-qualified) — compare `rawModelId` too; (d) `microphonePermissionError('Microphone access is blocked or pending for this extension origin…')` (~8695) — natively use `microphonePermissionHelp()` (now macOS copy) or `t('voice.mic_blocked_mac')`; (e) the Steer button may use `t('composer.steer_title')` ("Send this to Hermes while it works") as its tooltip; label "Steer" is `ui.steer`; (f) `handlePromptNotice` 'failed' notices now carry `reasonKey` (a locale key such as `prompt.failure.not_found`); natively prefer `t('clarify.not_received')` / `t('exec_approval.not_received')` + `t(reasonKey)` over `send_failed` with the raw error. New literal keys: `ui.copy.chat.id` ("Copy chat ID"), `ui.rename.chat` ("Rename chat") match the native literals already in sidepanel.js.
- [lib → all, FYI] Prompt answers natively: a refused `clarify.respond` / `approval.respond` closes the card only for an explicit withdrawal (2xx `already_resolved`, `stale_generation`, `approval_not_pending/active`, or a `*.settled` / `request.cancel` / turn-end event). `not_found`, timeouts and dropped sockets keep the card open (the narrow rule applies to the authority-socket call only: `isPromptRetired(status, code, { native: true })`; a REST answer's 404/409 still retires the card) with "Hermes didn't receive your answer. Try again." + a short reason (entry.errorReasonKey). The browser build keeps the old rule. Card: one heading natively (eyebrow `clarify.eyebrow` + the question as title; approvals show only their title), sentence-case 13px buttons, no 3px accent bar, Esc skips a clarify (hint `clarify.keys_hint`). Markdown: `renderMarkdown(text, { softBreaks })` renders single newlines as `<br />` natively (default on in Capiz, off in the browser build). Model names: `modelDisplayName()` returns the friendly name natively, and ids with deliberate casing keep tokens as written ("Sample 35B A3B Quality oQ4 mtp"). Session groups: local/desktop/gui/tui/cli/hermes_browser chats are labelled "On this Mac" natively.
- [lib → mock] Please make the mock route/strip `profile` exactly like 1.0.7 `gateway/session_controls.py dispatch`: a non-empty `profile` naming a served sibling routes the frame there; for `_PROFILE_IMPLICIT` verbs (session.create/list/info/resume/detach, prompt.submit/receipt/cancel/resolve_unknown/steer_queued/replace_queued/resume_queue, session.interrupt/events.since/mutate/stats/account_usage, approval.respond, clarify.respond) the key is then stripped before the closed-key check; other canonical verbs keep it and refuse it only if their contract lacks `profile`. A sibling chat's `clarify.respond` without `profile` on the host socket should answer 4001 `not_found` (to reproduce the live bug), and the same with `profile` should resolve.
- [chat → all, live-fix] sidepanel.js: `window.__hsApp.renameChat/moveChat/copyChatId/canMoveChat(sessionId)` shipped (see the hooks list above; row buttons carry `data-session-action`). Natively: the main send button reads "Steer" (`translateUiText('Steer')`, title `composer.steer_title`, class `hs-main-steer`) and steers while a run is busy with a text draft; the selected sidebar row has no trailing check; row tooltips say "Copy chat ID" / "Rename chat" (lib keys `ui.copy.chat.id` / `ui.rename.chat`); live-only `session.list {scope:'live'}` rows take the chat's stored source (remembered from the stored feed, else the stored local chats' source, "local" first) so a running chat never jumps groups; composer popovers get per-element `--hermes-composer-left/-bottom` measured from their own containing block (the model menu returns into the dock, which starts after the sidebar); the model menu marks the current model by id, then raw id, then provider-stripped id; stored assistant rows flagged interrupted (`display_metadata.interrupted === true` or `finish_reason === 'interrupted'`) get the "Stopped" note in any position (the in-memory last-turn note is only a fallback when no row carries the flag); a reader at the transcript tail stays there through any message-list or scroller resize (run end, Stop, dock growth), and pins write the exact end with a 1px nudge so WebKit re-sends the scroll offset; `session.active_list` names the active profile on the authority socket; opening a chat notes its owner profile on the client before any session-bound call.
- [chat → mock] `session.active_list {profile}` is now sent natively (the 1.0.7 contract accepts `profile` and `current_session_id`); history rows may carry `display_metadata: {interrupted: true}` (session.history display rows) and `finish_reason: 'interrupted'` (raw resume rows) on a stopped reply: please emit them on an interrupted turn so the Stopped note can be tested after a reopen/restart.
- [chat → lib] Still open in sidepanel.js (not in this pass): (d) the microphone permission copy (~8695) and (f) `handlePromptNotice` `reasonKey`; `t('composer.steer_title')` is used for the Steer tooltip with a `translateUiText('Steer the current run')` fallback.

## Integrator notes (live-fix pass)
- Transcript scroll thumb: WebKit counts a sticky box at its stuck position (plus its transform) in the scrollable
  overflow and sticks it below the top padding. The overlay thumb (`[data-overlay-scroll]::before`) therefore kept
  `.app-scroll` as tall as the previous scroll position after the content shrank, and grew it by the top padding
  on every layout at the end: the "opened chat lands past its end / blank pane" bug. Natively the transcript's
  thumb is now `.app-scroll::after` (sticky bottom, lifted by a negative transform; native/studio.css) and
  lib/overlay-scrollbar.mjs measures other thumbs from the padding edge. Browser output unchanged.
- Model menu: `groupModelsForMenu` copies rows, so the native active-row test compares ids; opening the menu jumps
  to the active model's provider.
- Mock: `lines` scenario (single-newline reply), `GET /api/sessions/{id}/mutation-snapshot` and fenced
  `PATCH /api/sessions/{id}` (renaming a chat that is not open goes through these on 1.0.7).


## Fixer notes (review round after the live-fix pass)
- Replay routing: `replayStore.save()` natively also carries `profiles` (session id -> profile) for marked
  chats, and a new client seeds its profile map from them, so `session.events.since` right after
  `gateway.ready` names the sibling profile (lib/replay-watermarks.mjs keeps the key only when given).
- Tail follow: the reader "left the tail" only when `.app-scroll`'s own scrollTop went up within 300 ms of
  their input (wheel, key, touch, held pointer). Nested scrollers and blank-space clicks no longer stop
  auto-follow; `renderMessagesFromStorage` honours the flag for small scroll-ups.
- Startup telemetry files a restored chat under its list profile (or the active profile) before
  `session.stats` / `session.context_breakdown`, as opening a chat does.
- Visual: reply eyebrow kept for screen readers only in one-on-one chats; one "Thinking" label with a CSS
  chevron and live ellipsis; meta rail at full opacity in a 4.5:1 secondary colour, hidden while streaming;
  Cobalt light text uses Mac label colours; `html.hs-window-inactive` (layout.mjs, window focus/blur) greys
  the sidebar selection; Mac pill switches; settings titles in the UI font; overlay thumb fades when idle;
  24px top fade under the title bar; plain "Thinking…" spinner instead of emoticons.
- Mock: `session.resume` answers raw stored rows (hidden rows, finish_reason, api_content) as 1.0.7 does;
  `display_projection:true` adds `display_messages`. The app hides hidden rows (web-run-state.mjs).

## Fixer notes
- Steer draft: `steerCurrentDraft()` natively saves the cleared composer at once
  (`persistCurrentComposerDraft({immediate:true})`). The Capiz draft is one global key in
  `hs.webStorage.v1` (storage-local.json), so before this a sent steer came back after a relaunch.
  `restoreBackendQueuedSteerDraft()` also saves the text it puts back.
- Steer dropped by Stop: superseded by the steer ledger (next section). Correction: on a normal finish a
  leftover steer runs as a follow-up in the same admission and generation and is stored as a PLAIN user row
  (no display_kind, no display_metadata), not as a `display_kind:"steer"` row; only a steer read at a tool
  boundary is a `steer` row. `studioReturnSteerDroppedByStop` is gone.
- Context telemetry: `refreshSessionContextTelemetry()` natively skips an unsaved draft chat
  (`isUnsavedBrowserDraftSession`), so a default launch (`sessionStartupMode: 'new-session'`) no longer sends
  `session.stats` / `session.context_breakdown` for the draft id (both were 4001 not_found; meter read '–').
- Mock: new `story` scenario (README). (Since the steer-ledger round every mock scenario follows the 1.0.7 steer
  rules, not only `story`.)

## Fixer notes (steer ledger, 2026-12-20)
Ground truth (Hermes 1.0.7, session-authority socket; `gateway/session_busy_controls.py correct`,
`agent/interrupt_control.py _settle_turn_end_steer`, `gateway/run_turn.py _run_agent_queued_followup`): Hermes
sends NO event about a steer. `session.steer` answers `{status:'queued'|'rejected', ...}`. A queued steer is
(a) read after the next tool batch: stored as a user row `display_kind:'steer'` (marker content, unwrapped in
session.history); (b) still unread when the reply ends: run as a follow-up in the SAME admission/generation,
stored as a plain user row, sealed on the wire by `message.interim {text:'', already_streamed:true}`, with ONE
`message.complete` for the chain whose text is the follow-up reply only; (c) still unread at the user's Stop
(or a gateway drain): dropped, no row, no event; (d) handed back on the admission receipt
(`prompt.receipt {include_result:true}` -> `result.pending_steer`) on a few settlement paths.
- `lib/steer-ledger.mjs` (new, pure): history window per run (anchored on the prompt row's
  `display_metadata.submission_id`, else rows after the newest row id on screen when the steer was sent; the
  window ends at the next prompt row), classification (`applied` / `followup` / `followup-stopped`), receipt
  reading, the toast wording, and the send-failure wording.
- sidepanel.js (all native-only, `IS_CAPIZ`): `studioSteerLedger` holds one entry per accepted steer
  (`studioRecordSteer`, from both branches of `sendSteerText`: own run and live attach). An own run's entry
  shares `studioCurrentRunSteerInfo` (submission id and admission id from prompt.submit, prompt text, whether
  its `message.complete` was seen and said interrupted). `pendingSteerText` is display-only natively (the
  dashed row = undecided entries of the viewed chat + a steer on its way); the history commit no longer
  clears it.
- Decision: `studioResolveSessionSteers(sessionId, {stopRequested, allowUnknown, laterPromptTexts})` waits
  until the run has ended (its message.complete seen, or `session.active_list`/resume says idle or a newer
  generation; at most 15 s), reads `session.history` directly (no transcript commit, no `sending` check),
  classifies each entry, then `prompt.receipt` when not found. Outcomes: applied / followup -> nothing shown,
  nothing returned; followup-stopped -> toast "Steer saved, not answered"; returned -> text back + "Steer
  returned"; dropped -> text back + "Steer not used" (Stop wording only when Stop was requested:
  `stopRequestedAt` never decides); unknown (history unreadable / still running after 15 s) -> text back +
  "Steer status unknown". Each entry is decided and given back once; one toast per batch. A decision for a
  chat that is not on screen waits for it (`studioResumeParkedSteers`, called where `openHermesSession`
  used to restore parked steers blindly).
- Order: `settleActiveRunTerminal()` awaits the decision (bounded 4 s) BEFORE `flushQueuedTurnForSession`; a
  decision that outlives 4 s still returns the text while the queued turn is sending (its window ends at the
  queued message). `completeAttachedRun()` does the same for a followed run.
- Live attach: `detachLiveSession()` no longer clears steers natively. A finished attach decides them
  (`studioSettleAttachSteers`, `attach.userStopped` picks the Stop wording); an attach dropped mid-run parks
  them until the chat is opened again and idle, or the next attach finishes. `releaseBackgroundLocalRun()`
  parks an own run's steers the same way.
- Streaming: an empty already-streamed `message.interim` seals the reply segment (own stream and attach), so
  the follow-up reply starts a new paragraph, and `message.complete` replaces only the last segment; the
  post-turn history reload then shows reply 1, the plain follow-up user row and reply 2 as separate rows.
- Every steer outcome reaches a toast natively: "Nothing to steer", "Steer not delivered" (rejected), "Run
  already ended" (stale_generation), "Steer failed" (`studioReportSteerSendFailure`), "Steer not injected",
  and the ledger outcomes above. "Steer sent" stays quiet (the dashed row confirms it); its label reads
  "Steer queued" (the explanation is its tooltip since review round 3).
  The dead `steer.queued` -> `restoreBackendQueuedSteerDraft` path is ignored natively (browser unchanged).
- (Superseded in review round 3: undecided steers are now saved across a relaunch.)
- Integration pass (2026-12-20, real app against the mock, cases a-f): two fixes.
  (1) Queued message held for good: right after a run ends, its `session.active_list` roster row can
  still read live, so `askHermes` refused ("Hermes is still working") and `flushQueuedTurnForSession`
  had already set `autoSend = false`; the draft then sat in the queue with "Restore draft" after both a
  normal finish and a Stop (also before the steer ledger). Natively the flush now leaves the draft queued
  while the roster row of that chat still reads live and asks for a roster poll; the poll that sees the
  run settle sends it (`refreshLiveSessionRoster`). (2) Followed run (live attach): the run's
  `message.complete` can arrive before the `session.interrupt` reply, so its steers were decided before
  `attach.userStopped` was set ("The run ended…" wording, and an unanswered follow-up row would read as
  answered). `stopCurrentTurn` now sets `attach.userStopRequested` before the interrupt (cleared when the
  Stop fails or finds the run already ended), and `studioSettleAttachSteers` counts it as the user's Stop.

## Fixer notes (steer review round 3, 2026-12-20)
- New ledger state `late` (lib/steer-ledger.mjs). Hermes 1.0.7 settles the leftover steer
  (`_settle_turn_end_steer`) before memory sync, hooks and persistence; a `session.steer` in that gap still
  answers `queued`, stays buffered on the cached agent, and the chat's NEXT turn reads it (`adopt_agent`
  soft-clears; `interrupt()` never drops steers). So a steer that is not stored, with no Stop and a run that
  ended normally (not interrupted, not failed), is decided `late`: toast "Steer arrived late" (quotes the
  steer), text NOT put back, entry kept as `carried` (anchor = end of that run's rows, run/generation
  cleared). It shows in the dashed row during the next run and is decided when that run ends
  (`settleActiveRunTerminal` marks carried entries `runEnded` on the run's message.complete;
  `studioResolveSessionSteers` skips them while `studioChatRunIsActive`; `studioDecideSteer` keeps them
  undecided until a prompt row follows the anchor). Found -> "Earlier steer used"; not found after a Stop ->
  "Steer not used" + text back; otherwise -> "Steer status unknown" + text back. This also covers the
  follow-up depth cap (Hermes requeues the leftover as a carry-over turn, a plain row without submission id).
- Stop that raced a run which still ended normally (`message.complete` not interrupted): the steer may have
  arrived before the settle (dropped) or after it (kept). Text goes back with the "may still use it" wording
  (`uncertainDrop`), and the entry is watched through the next run (`returnedAlready`, hidden from the dashed
  row): a late use there gives "Earlier steer used ... remove it there if you have not sent it again";
  otherwise it ends quietly. A followed run's `message.complete` outcome is kept on the attach
  (`finishInterrupted` / `finishFailed`, `studioTerminalOutcome`).
- `sendSteerText` captures the chat id, its run info and the history anchor BEFORE awaiting `session.steer`
  and passes them to `studioRecordSteer`; a reply that arrives after the run settled (Stop right after Steer)
  or after the followed run's attach ended is decided at once (`studioRecordSteer` starts
  `studioResolveSessionSteers`; `studioRunInfo.stopRequested` carries the Stop wording).
- Persistence: undecided entries (and decided ones still waiting for their chat) are saved under
  `hermesStudio.steerLedger.v1` in hs webStorage (`serializeSteerLedger` / `restoreSteerLedger`, lazy restore
  in `studioSteerEntries`). Restored entries are decided when their chat is opened (`studioResumeParkedSteers`)
  or its followed run ends; a restored steer not found is "Steer status unknown" (text back).
- `restoreBackendQueuedSteerDraft(reason 'ledger')` skips appending only when the draft holds the steer as
  whole lines (`rowHoldsSteer`).
- Wording: toast titles and the dashed-row label are sentence case in the UI font natively
  (`html.hs-native` overrides in native/studio.css); "Steer failed" no longer shows raw errors
  (another-session message reworded, connection errors and everything else get Mac wording; the raw text goes
  to the console). One toast per batch now adds the sentence of every other outcome in that batch.
- /steer: "Steer needs guidance" is also a toast natively, and a sent /steer saves the cleared draft.
- Mock: `--admin "post-settle-window <s>"` (alias `late-steer`), the follow-up cap requeues a carry-over turn,
  `clarify` is a tool call (steer read at its tool boundary), follow-up replies stream at a model-like pace.
  Selftest 269/269. Node tests: `tests/steerfix/tests` (48).
- Not covered / deferred: a returned steer is still saved into the single global Capiz draft, so after a
  relaunch it can show in the New chat's composer, away from the chat it belonged to; a late steer whose
  cached agent Hermes evicts before the next turn is lost by Hermes (the toast quoted it); live-attach steer
  flows were not re-run in the app this round (node tests only).


---

# Part 2. Stage 2 — management pages: hooks and contracts (merged by integ-merge, 2026-12-20)

Merged from every Stage 2 unit's NOTES (`tests/stage2/<label>/NOTES.md`: f0a, f0b, f0c, f0join, f0fix, m0, the page and
mock units, w1-w4check, integ-web, integ-native, integ-mock). The design is `analysis/stage2/BUILD-PLAN.md` §3-§6 (API
client, kit, page/tab/badge contracts, native, mock) and §8 (live check, guard allowlist); this part records what was
built, what changed from the plan, and what other code and tests rely on. It does not repeat the plan's tables where
they still hold.

Contents: S2.1 Where things live · S2.2 Boot and layout hooks · S2.3 Shell and router · S2.4 Page, tab and badge
modules · S2.5 Deep links per page · S2.6 Kit (additions to BUILD-PLAN §4.5) · S2.7 API client (additions to §3) ·
S2.8 Strings · S2.9 Store · S2.10 `window.__hsApp` (Stage 2) and chat-core events · S2.11 Notify contract ·
S2.12 Native ops and menus (Stage 2) · S2.13 Network, CSP and the control socket · S2.14 Read-only guard · S2.20 Review fix round ·
S2.21 Fix round 2 (fix2) · S2.22 Fix round 3 (fix3) · S2.15 Dev harness and dev-only native guards · S2.16 Test tips · S2.17 Mock (Stage 2) ·
S2.18 Known open items.

## S2.1 Where things live

- `Web/studio/`: `shell.mjs` (+`shell.css`: nav, page host, router, prompt-pending banner, badge service,
  `window.__hsStudio`), `registry.mjs` (`NAV_ITEMS`, `DEV_PAGES`), `kit.mjs` (+`kit.css`), `icons.mjs`, `api.mjs`
  (the `hermes` client), `store.mjs`, `i18n.mjs`, `format.mjs`, `strings.mjs` (common/nav/shell English defaults).
- `Web/studio/pages/<id>/`: `index.mjs` (page module), `<id>.css`, `strings.mjs` (English defaults), optional
  `badge.mjs`; tab modules `pages/connections/mcp/mcp.mjs` and `pages/memory/graph/graph.mjs` (own `strings.mjs` and
  `tab.css`). Dev pages: `_kit` (component gallery), `_host` (mounts one tab module alone), `_placeholder`.
- Native: `Sources/App/ReadOnlyGuard.swift` (guard), `NotifyRoute.swift` (notify routing), `NetworkPolicy.swift` /
  `NetworkProxy.swift` (hosts, image rules), `DevHarness.swift`, `NativeBridge.swift`, `AppDelegate.swift`,
  `ControlSocket.swift`, `MainWindowController.swift`.
- Mock: `tools/mock-gateway/stage2/*.py` (one module per page group; README "Stage 2 modules" and "The modules").
- Tools: `tools/hs-dev.sh` (harness client), `tools/hs-pages.sh` (page screenshots), `tools/check-web.sh`.

## S2.2 Boot and layout hooks (F0c)

- `native/boot.mjs` lazily imports `../studio/shell.mjs` right after `layout.mjs` evaluates (not awaited by the chat;
  skipped when the stock layout stays). `<html data-hs-shell="loading|ready|failed|skipped">` records the outcome. If
  the shell fails, or has not mounted `#hsNav` 3 s after `hs:ready` (checked again at 15 s), boot calls
  `__hsLayout.navUnavailable()` so the footer Agents button stays reachable.
- `window.__hsLayout = { mountNav(node), closeDrawerIfNarrow(), revealSidebar(opts), navUnavailable(reason),
  pageSide(part), state() }` (frozen; only when the desktop sidebar layout exists). `mountNav` puts the nav right after
  `#hsNewChatButton` (before `#sessionMenu`), replaces an earlier nav node and removes the footer Agents button.
- `pageSide({top, body} | null)`: the open page's own part of the sidebar. `top` takes the place of New chat
  (`#hsPageTopSlot`), `body` that of the chats list (`#hsPageBodySlot`); `null` brings both back. New chat and
  `#sessionMenu` stay in the document, hidden by an inline `display:none` (the menu's `hidden` attribute is chat-core's), so
  the list keeps being drawn and keeps its scroll position. `search-chats` then focuses the search field in `body`. Only the
  shell calls it; a page uses `ctx.sidebar` (S2.4).
- Window event `hs:layout-ready {ok, wide, collapsed}` right after layout `init()` (`ok:false`, no `__hsLayout`, when
  the stock layout stays). The shell may load after it fired: read `window.__hsLayout` directly.
- Layout adds `is-active` + `data-hs-deck-open` to `#hsNav-agents` while the Bot Mode deck is open (removes only what
  it added). The shell's deck watcher counts only a real visible → hidden change of the deck (`attributeOldValue`);
  a deck close followed within 800 ms by `hs:session-changed` (the deck opened a chat) returns from a page to chat.
- Settings: "Hermes on this Mac" pane (key `studio.settings.gatewayPane`) with "Open System page"
  (`studio.settings.openSystemPage`, shown only while the shell is loaded); Settings › Agents & Bot Mode gets
  "Manage agents…" (`#hsManageAgentsRow`, `studio.settings.manageAgents*`) which closes Settings and opens Agents.

## S2.3 Shell and router

- **Sections.** The sidebar has a switch (`#hsSwitch`) with three sections: Agents (`hermes`: the conversation `chat`, all pages
  of Hermes and `pages`), Chat (`chat`: the page `local-chat`) and Code (`code`: the page `code`). `registry.mjs` says which page
  belongs where (`SECTIONS`, `sectionOf(pageId)`), `html[data-hs-section]` says which one is open. Another section opens as it was
  left; the marked one goes to its start. The ids are older than the names: the page `chat` is shown as "Agents", the page
  `agents` as "Team", the page `local-chat` as "Chat".
- DOM: `#hsNav` with rows `button.hs-side-item.hs-nav-item#hsNav-<id>[data-page]` (Team is `#hsNav-agents`): the pinned pages and
  then All pages, or everything in the groups Work and Set up, which fold. Stored as `hs.studio.nav.panel`
  `{all, pins, folded}` (`normalisePanel`, `panelRows`); right-click a row: Remove from sidebar, Show all pages or Show the
  short list, Reset sidebar. A page without a row is marked, named and has its badge on All pages or on the folded caption.
  There is no More any more; `nav.layout` and `nav.more` of 0.3.0 are neither read nor removed. Also `#hsPageHost`, the
  prompt-pending banner, `#hsToastLayer`.
  Opening a page sets `html.hs-page-open` + `html[data-hs-page=<id>]` and makes `.app-scroll` / `.bottom-dock` `inert`
  + `visibility:hidden` (never `display:none`, so the transcript keeps its scroll and a run keeps streaming behind
  the page). Window title "{page} — {agent}" (`studio.shell.titleWithAgent`).
- `router.go(id, {tab, params, replace}) → {page, tab, params, ready, error?}`, `back()`, `current()`, `onChange(fn)`;
  window event `hs:page-changed {page, tab, previous}`. Errors: `unknown_page`; `startup` (refused while
  `body.startup-active` or before the first `hs:ready`); `superseded` (a newer `go` started); `unknown_tab` (the tab is
  not in `page.tabs`: the default tab is shown and the answer names it; a page without tabs answers `tab: null`, plus
  `unknown_tab` when a tab was asked); `ready_timeout` (`page.ready` did not settle within 15 s); `no_host`; or the
  page module's error text.
- Before every page change the router runs `beforeLeave` = `kit.dismissSheets()` (open sheets resolve as Cancel, an
  Activity sheet hides). This covers nav rows, ⌘1-9, ⌘N, Go menu, `open-page`, `open-session`, `focus-composer`.
- Native commands handled: `open-page {page, tab?, params?, profile?}` (dismisses open sheets first, also for the page
  already shown; `profile` is put into `params.profile` unless `params` names one), `open-section {section}` (as a click on the
  label; during the startup screen it waits like `open-page`), `new-in-section` (Agents: `new-chat`; Chat and Code: a click on
  the `.hs-side-new` of the part that the page gave to the sidebar), `page-back`, `page-refresh`.
  `new-chat`, `open-session`, `focus-composer` return to chat (listeners registered only after `__hsApp` exists, so
  preload's held commands still reach chat-core). Return-to-chat triggers: a click on `#sessionMenuList
  .session-option`, `#hsNewChatButton`, ⌘L, ⌘1. Keys: ⌘F focuses the page search, Esc clears it / closes the
  inspector overlay; ⌘[ back; ⌘R refresh.
- **Page signal rule**: `ctx.signal` is aborted when the page hides or unmounts; a new controller is made only when a
  hidden page is shown again. Re-showing a visible page (a deep link with new params, the same page from `open-page`)
  keeps the signal, so in-flight reads and selections survive. Pages stop timers and polls in `hide()`; events while
  hidden only mark the page stale (re-read on the next `show`).
- Prompt-pending banner + amber dot of Agents from `hs:prompt-pending {total, sessionId, title}` (`getState().promptPending`
  for a late shell); "Open chat" returns to the chat with the card.
- **Start without Hermes.** Pages can't open under the startup screen, and Code and Chat need no Hermes. So in its phases
  `setup-needed` and `error` that screen has the buttons "Open Code" and "Open Chat" (`#startupOpenCodeButton`,
  `#startupOpenChatButton`, made in `sidepanel.js`). They do what "Connect later" does (`connectDeferred`,
  `connectDialogDismissed`) and send `open-page {page:'code'}` or `{page:'local-chat'}`. The shell keeps that page in
  `hs.studio.startPage` while it is the page shown, and removes it as soon as another page or the chat is, also when
  a start with Hermes shows the chat. If it is set when a start ends without Hermes, `sidepanel.js` goes to that page without
  asking (once per start, never during first-run setup) and says `startup.ready` only when the page is there.
- `shell.css` mirrors `prefers-reduced-motion` / `-transparency` as `html.hs-reduced-motion` /
  `html.hs-reduced-transparency` (harness can force them).

## S2.4 Page, tab and badge modules

- Page module and `ctx` as BUILD-PLAN §4.3, plus: `ctx.noteTab(tabId)` (a page that switches tabs itself records it for
  back and the harness), `ctx.pageInfo`, `ctx.target` (placeholder), `ctx.scope.mode` / `allowAll` (a
  `profile-or-all` page gets its own page scope that also allows `all`; `shared` pages use the shared scope),
  `ctx.app` (below), badge `compute()` also receives `readOnly`. `PageHandle.debugState()` feeds
  `__hsStudio.state()`. The shell loads `page.css` (array, relative) when declared, else `pages/<folder>/<folder>.css`;
  `ctx.t` uses `pages/<folder>/strings.mjs` (prefix `studio.<page id>.`).
- `ctx.app = { newChat({profile, draft}), openSession(id, {profile}), openAgents(), openSettings(pane), getState(),
  setBotMode(on), refreshModels(profile), refreshAgents(), renameActiveProfile(old, new) }`: thin passthroughs to
  `window.__hsApp` (S2.10).
- `ctx.sidebar.set(data | null)`: while this page is open, the sidebar shows its projects instead of New chat and the chats
  list. `data = { projects, sessions, current, onNew(), onSession(id), onProject(id), menu({session} | {project}) }`: `projects` and `sessions` in the
  shapes of CODE-PLAN.md 7.3 (read: project `id, name, missing`; session `id, project, name, phase, asks, unread,
  updated`), in the order they should show (sessions are sorted by `updated`); `current = {session?, project?}`.
  `onNew` is the button "New project"; `onProject` is called only for a project without sessions (the others fold and
  unfold). `menu` (optional) gives the items (`kit.showMenu`) for a row's "…" and its right-click, read when the menu opens. Call it with fresh data as often as needed: rows that stay the same are not touched. The shell keeps the last data
  and shows it at once on the next visit; `null` shows the chats again. Texts: `studio.shell.projects*`.
- `ctx.sidebar.own({top, body} | null)`: the same place for a page that makes its part itself (Chat: its button "New chat", its
  search and its list). The page keeps the two elements up to date.
- **Chat** (`local-chat`, shown as "Chat"; the Hermes chats keep the id `chat`): the page `studio/pages/local-chat/` and the
  native `Chat*.swift` files talk with the model in oMLX only and use nothing of Hermes: no `ctx.api`, `ctx.app`, `ctx.scope`.
  Commands `chat.*` and `chats` (table `ChatRule` in `ChatTypes.swift`) go through the usual bridge, events come to
  `window.__hsLocalChat.push`. A chat in its own window has a web view of its own (`ChatWindow.swift`, `window.html`) with the
  message handler `chatWindow`, which takes a short list of commands for this one chat; the main bridge is not there. Files that
  are dropped on `[data-hs-drop="local-chat"]` go to `DropCoordinator.onChatFiles`, never into the attachments store; text comes
  as `hs:drop {text}`.
- `ctx.panel` (only the page `pages`, "All pages", has it) says and changes what the sidebar shows:
  `get() → {all, pins}` (a copy); `setAll(on)` and `setPinned(pageId, on)` → a promise, after which it is stored (the row that a
  change adds glows for a moment); `onChange(fn) → stop()` after every change of the panel or of a badge, also from the sidebar's
  own menu; `pages() → [{id, title, icon, group: 'work'|'setup', badge: null | {count, tone, dot, label}}]`, the twelve pages in
  the order of the sidebar.
- `PageHandle.forgetAgents(names)` (optional, fix2): when `hs:gateway-rediscovered` reports `removed` agents, the
  shell calls it on every mounted page that has it, after moving the `profile-or-all` page scopes. A page drops what it
  read for those agents (Skills: its rows and SKILL.md cache when they belong to one of them; Memory: its per-agent
  read cache; Agents: its per-agent data, then a quiet roster re-read). The shared scope itself moves in api.mjs.
  fix3 (recheck2-3): the profile-or-all pages have it too, so an 'All agents' view drops a gone agent at once instead of
  at its next poll: Routines (its routines, load error, pending/trigger marks, runs cache, cached delivery targets and
  templates; an open inspector of theirs closes), Inbox (its items and load error; an open item of theirs closes; badge
  recomputed), Library (list errors, pending index work, an index run naming it stops quietly, an open item of theirs
  closes, the grid is rebuilt from the served agents; the saved index keeps their entries, never shown while the name
  is not served).
- `PageHandle.show({tab, requestedTab, params, reason, again})` (rev-fix): `again` is true when the person chose the page in the
  sidebar while it was already open (Code then shows all projects); `tab` is the resolved tab (asked ?? current ?? last
  ?? default); `requestedTab` is the caller's own tab, `null` when the deep link named none (or an unknown one), so a
  page can pick the tab from its params (Market: `select` → Installed, `id` → Discover). A page that picks its own tab
  during `show` calls `ctx.noteTab(tab)` and the router answers with that tab. The shell never shows, titles or
  focuses a page the route left while it was mounting or showing (`superseded`), and `tabHost.hide()` cancels a tab
  show still waiting for its module.
  `setBotMode` answers `null` and `refreshModels` `false` when the chat core lacks the hook.
- Tab modules (`export const tab`, `mountTab(root, ctx)` → TabHandle = PageHandle shape). `kit.tabHost({frame, ctx,
  tabs:[{id, title, load: () => import('./x/x.mjs'), url}]})` mounts with `Object.create(ctx, {frame})` (the live
  `signal` / `readOnly` getters stay live; never spread `ctx`), loads `<module dir>/tab.css` through
  `kit.loadTabStylesheet(href)` when `url` is given (a failed sheet is removed so a later load retries); a failing
  import shows "This tab isn't built yet". Dev page `_host` does the same:
  `__hsStudio.go('_host', {params:{module:'connections/mcp/mcp.mjs'}})`.
- Connections loads `./mcp/mcp.mjs` lazily on mount and on scope change and calls its `serverCount(api, {profile,
  signal}) → number | null` (one Tier A `mcp.servers.list`) for the "MCP servers N" tab count, also on the Apps tab.
- Badge modules (`pages/<id>/badge.mjs`, default export `{id, intervalMs, events, compute({api, profiles, signal,
  readOnly})}`): the shell runs them 8 s after `hs:ready`, then every `max(15 s, intervalMs || 120 s)` **only while
  `document.visibilityState` is not hidden**, and on their events (debounced 1.5 s). A page may call
  `ctx.badge.set()` with fresher data. Routines' danger badge keeps DESIGN's "!" as its own filled mark before the
  number.

## S2.5 Deep links per page (`router.go` / `__hsStudio.go` / `open-page` params)

A deep link may leave out the tab: the page infers it from its params where the table says so (Market), else it opens
on its current or last tab.

| Page (scope) | Tabs | Params |
|---|---|---|
| inbox (profile-or-all) | `all`, `unread` | `select:'<profile>/<session>'` (or `session` + `profile`), `query`; a result not listed yet makes it re-read `inbox.list` once |
| market (profile) | `discover`, `installed` | `select:<plugin>` (Installed detail; `settings:true` opens its settings), `id:<catalog entry>` (Discover); without a tab, `select` opens Installed and `id` Discover |
| connections (profile) | `apps`, `mcp`, `messaging`, `pairing` | Apps `connect:<app>`; Messaging `add`, `telegram`, `restart`; MCP `add` |
| skills (profile) | `installed`, `hub` | Installed `id`/`select` (skill name), `edit`; Get more `id` (identifier), `install`, `other:'disclosure'\|'open'\|<query>`, `checkUpdates` |
| memory (profile) | `notes`, `graph`, `settings` | Notes `search`, `edit`, `expand`; Graph `id`/`select` (node); Settings `provider`, `curator:'progress'` |
| routines (profile-or-all) | none | `select:'<profile>/<id>'` (or `id` + `profile`), `inspector:'runs'` (or `tab:'runs'`), `status`, `query`, `editor:'new'\|'weekly'\|'once'\|'template'\|'edit'`, `template` |
| kanban (shared) | none | `select:<task id>`, `board:<slug>`, `profile` (followed only when the current agent cannot show the board), `lanes`, `query`, `new:'card'\|'ready'` |
| agents (gateway) | `overview`, `instructions`, `model`, `abilities`, `advanced` | `select` (alias `agent`, `id`), `create` (object; opens the New agent sheet) |
| tools (profile) | none | `id`/`select` (toolset key), `section:'terminal'\|'computer-use'` |
| library (profile-or-all) | `all`, `images`, `files`, `links` | `select`/`id` (item path), `query`, `view:'grid'\|'list'`, `sort` |
| system (machine; Usage and Logs carry an Agent pop-up bound to the shared scope) | `overview`, `usage`, `logs`, `maintenance` | Usage `days`; Logs `file`, `level`, `component`, `search` |
| code (machine; needs no Hermes) | none | `session:<session id>` |
| local-chat (machine; needs no Hermes) | none | none |
| pages ("All pages"; needs no Hermes) | none | none |
| local-models (machine; the "Use for…" sheet has an Agent pop-up; the shared scope marks whose model is in use) | none | `select`/`id` (catalog, variant or staged id), `section:'hub'` |

## S2.6 Kit (additions to BUILD-PLAN §4.5)

- F0a extras: `imageTile`, `showMenu`, `contextMenu`, `spinner`, `initials`, `errorTitle`, `menuChecksSupported`,
  `readOnlyReason`; button kind `destructive-filled`; badge tone `outline-ok`; capsule tone `readonly`; sheet action
  `filled:true`; `pageFrame` options `onRefresh`, `layout` and handle `setPrimary`, `setActions`, `setIcon`,
  `setTabCount`, `setToolbar`, `watchScroll(el)`, `refreshScope`, `dispose`, `main`, `inspectorSlot`,
  `setActivity(count, onClick, label?)`. A primary button is disabled in read-only unless `primary.write:false`. The
  compact header (< 760 px wide) shows the primary as its glyph; the subtitle may wrap to two lines whenever it does
  not fit (all widths).
- Sheets and toasts (f0fix, integ-web): `dismissSheets()`, `openSheetCount()`, `sheet({onDismiss})`,
  `handle.dismiss()`; `toast()` draws in `#hsToastLayer` (`toastRegion()`) with Capiz line glyphs, up to 3 stacked
  (oldest non-error dropped first); chat-core's own `#operationToast` is moved into the same region (its first slot).
  `placeToasts()` places the layer: bottom centre of the page area while a page is open, under an open sheet (or under
  its title when the sheet is tall), top centre in chat; it never covers the header controls, the read-only capsule,
  the toolbar or a sheet's title/footer. Called by `toast()`, sheets (open/resize/close) and the shell.
- `card()` drops null children (badges, body, footer); `row({kv:true})` key-value rows (label never shrinks).
- `activity()`: `done({ok, title, detail, actions, sheetTitle})` / `fail(error, {sheetTitle})` set a finished sheet
  title (default "Finished" / "It didn’t finish"); an early `fail` shows no empty log box; the log under a failure is
  scrolled to its end; `show()` re-opens a hidden Activity sheet (same live state or the outcome), `isOpen()`;
  `setProgress(null)` goes back to indeterminate.
- Controls: `button({className})` (kept through `set()`); `toggle({showLabel, errorTitle(error)})` (`el` = wrapper,
  `switchEl` = switch); `checkbox()` (sheet checkbox); `segmented({foldable})` + `section()`; `popup({countsAsFilter:false})`
  for Sort pop-ups; popup/filterMenu/segmented `section()` lets a compact frame fold them into one "Filter" button,
  which shows the active-filter count (controls fire `hs-k-filterchange`); `secretInput({clearable:false})` (also
  through `schemaForm`); `statusDot({labelHidden})` (label → accessible name + tooltip); `confirm({scope: string |
  {text, icon}, scopeIcon})` (default globe glyph); menu/pop-up items `disabledReason` (native: title gets " — reason"
  plus a `toolTip` key, which native menus ignore today; DOM menu: a second text line); `infoCallout` action wraps
  under the text in narrow callouts (< ~345 px).
- `loadTabStylesheet(href)` and `tabHost` `url` (S2.4).
- CSS: `.hs-k-frame` / `.hs-k-inspector` `grid-template-columns: minmax(0, 1fr)`; `.hs-k-main` and l3/l4 `.hs-k-body`
  `overflow: clip`; group footer type also inside sheets. Page CSS must not copy these.
- pageFrame applies its width classes on the next frame and ignores a hidden page's zero width (no "ResizeObserver loop"
  warnings on re-show).

## S2.7 API client (additions to BUILD-PLAN §3)

- Scope follows the served agents (rev-fix): `hermes.scope.reconcile()`, `hermes.servedScopeFor(name)` and
  `hermes.noteProfileRenamed(old, new)`. When `hs:gateway-rediscovered` reports `profilesChanged`, the shared scope
  (api.mjs) and every mounted `profile-or-all` page scope (shell) that names an agent Hermes no longer serves move to its
  new name (after an Agents rename), else the chat's agent, else `default`; `all`, a name just renamed to that Hermes
  has **not served yet** (it may still be starting it) and anything while the served list is unknown stay. The header
  Agent pop-up re-reads its list on the same event. The pages reload through their normal `scope.onChange`.
  fix2: the rename grace lasts only until the new name is first seen served (then it is a name like any other, so a
  rename followed by a delete leaves the deleted name at once); `hermes.noteProfileRemoved(name)` (the Agents delete
  flow) drops every rename to or from it.
- Served-agents watch (fix2; agents made, renamed or deleted outside Capiz): api.mjs asks identify again — native
  `gateway.identify {refresh:true}`, i.e. the control socket's `identify` only, no gateway REST or RPC — when the window
  becomes visible or gains focus (at most every 10 s), every 120 s while the window is visible, and after a page REST /
  RPC call fails in a way that says its agent may be gone (`suggestsAgentGone(error)`: kind `scope` — 403
  `profile_scope_mismatch`, 4001 `profile_mismatch`, 4064 —, 1.0.7's "bootstrap binding rejected" in a 503 from the
  native ticket mint, or a 404 "Profile not found"; at most every 5 s). Any re-discovery in the last gap counts.
  Exports: `SERVED_WATCH {intervalMs, visibleGapMs, errorGapMs}`, `checkServedAgents(reason, {minGapMs, rediscover})`,
  `suggestsAgentGone`, `startServedWatch({doc, win, intervalMs, check})` (started at import in Capiz),
  `stopServedWatch()`, `servedWatchState()`; `hermes.checkServedAgents`. A changed list raises the usual
  `hs:gateway-rediscovered {profilesChanged, added, removed}`, so the scopes, the pages' caches (`forgetAgents`) and the
  chat's roster follow.

- `hermes.remoteImageURL(url, {signal, maxBytes = 5 MB})`: https catalog images through the proxied fetch with the
  image marker header (S2.14), raster types only (SVG refused), blob URL cached per URL, failures remembered 5 min; any
  refusal → the caller shows the monogram. Read-only pages never request remote images.
- `HermesError` carries `kind` (`ERROR_KINDS`: offline, timeout, readonly, invalid, refused, scope, not_found,
  conflict, unauthorized, unavailable, unknown_method, server, forbidden, profile_unroutable), `code`, `status`,
  `message` (one paragraph) and `fullMessage` (uncut, for long scan reports), plus `tier`/`host` for `readonly`.
  `restErrorText()` / `restErrorMessage()` read REST error bodies.
- Mapping (beyond §3.6): RPC 4001 `data.reason:'studio_readonly'` → `readonly`; 4001 `not_found` → `not_found`; other
  4001 → `refused`; a bare 4064 whose message says "not found" and does not name a profile → `not_found`; REST 403
  `error:'studio_readonly'` → `readonly`; REST 409 "Cannot …" / managed install / administrator / locked →
  `refused` (`isRefusal`), other 409 → `conflict`; REST 401 → re-identify once and retry, a second 401 → `offline`;
  REST 400 → `invalid` for validation wording or FastAPI lists, else `refused`; scope `all` on a single-agent call →
  `invalid` code `scope_all`; `FORBIDDEN_RPC` → `forbidden` without opening a socket.
- `shouldRetryRest`: GET/HEAD are resent after a failed fetch or a blocked answer; any other method only after a 403
  `hermes_studio_blocked` **and** only when re-discovery found a different listener (a POST is never sent twice).
- `hermes.download(path, …)` uses native `gateway.download`; cancel → `{saved:false}`; `saved:false` with
  `error`/`code` throws a `HermesError` (`downloadError`: 413 → `invalid`/too_large, 404 → `not_found`, 403/409 →
  `refused`, `studio_readonly` → `readonly`).
- `pollAction`: 404 → `gone`; `unknown` after two polls; transient offline/unavailable answers keep polling (rides out
  a restart). `recentCalls()` keeps the last 200 entries (kind, path template, profile, status, ms; never bodies).

## S2.8 Strings

- `pageStrings(pageId, defaults)` → keys `studio.<pageId>.<name>`; tab modules use `pageStrings('connections.mcp', …)`
  and `pageStrings('memory.graph', …)`; `commonStrings()` → `studio.common.*`, `navStrings()` → `studio.nav.*`,
  `shellStrings()` → `studio.shell.*` (defaults in `Web/studio/strings.mjs` exports `default`, `nav`, `shell`).
  Lookup: the active locale, then English (`lib/locales/en.mjs`), then the page default (the strings.mjs files stay
  the fallback and the source of truth). Plural objects `{one, other}` and `{name}` placeholders work in both paths.
- `lib/locales/en.mjs` holds every `studio.*` key in one generated block at the **start** of the object (so
  chat-core's reverse lookup, `translateText`, keeps mapping English text shared with chat keys to the chat keys).
  The block also holds the chat-core / native keys used with an English fallback in code: `studio.chat.*`
  (read-only open/send, start failed, agent unavailable, finish reply first, new chat failed,
  `cronReadOnlyTitle/Detail`) and `studio.settings.*` (gateway pane, Open System page, Manage agents).
  Regenerate after editing any strings.mjs: `node tests/stage2/integ-merge/merge-strings.mjs`; check with
  `node tests/stage2/integ-merge/check-strings.mjs` (A: every default in en.mjs with the same text; B: no duplicate or
  conflicting keys; C: every literal `t()`/`c()`/`common()` call in `Web/studio` resolves, template keys match
  something; D: no obsolete `studio.*` key; E: the reverse lookup of every pre-existing message is unchanged; F: plural
  shape). The other 20 locales have no `studio.*` keys and fall back to English.

## S2.9 Store

- `pageStore(id)`: chrome.storage.local shim, keys `hs.page.<id>.<key>` (dev pages `_x` → `dev-x`), values ≤ 256 KB.
- `pageBlob(id)`: larger JSON through native `files.put/get/delete` (≤ 8 MB; e.g. the Library index in
  `<CAPIZ_DATA>/attachments/<id>/library-index.json`). `write()` first tries the optional native
  `files.replace {id, base64, mime}`; native has no such op yet, so after one "Unknown bridge op" per launch it uses
  put + delete (one copy kept).
- `studioStore`: `hs.studio.<key>` (`nav.panel`, scope, start page).

## S2.10 `window.__hsApp` (Stage 2) and chat-core events

Chat-core (`sidepanel.js`, all gated on `IS_CAPIZ`) installs these before readiness runs:
- `getState() → { busy, connected, sessionId, sessionTitle, profile, profiles, promptPending: {total, sessionId, title},
  botMode }` (`profile` = the agent new chats use, `'default'` when empty; `profiles` = roster or served names).
- `newChat({profile, draft}) → Promise<boolean>`: returns to chat; same agent → a new draft chat, other agent → a clean
  chat on that agent; the draft goes into the composer unsent (appended after a blank line unless the composer already
  holds it as whole lines). **Seeded-draft rule**: such a draft is bound to new (unsent) chats of that agent: opening
  another chat takes it out of the composer, the next new chat of that agent with an empty composer gets it back;
  sending, clearing or rewriting it ends the binding (in memory only: after a relaunch a persisted draft shows in the
  startup chat). `newChat()` with no options is the New chat button.
- `openSession(id, {profile}) → Promise<boolean>`: returns to chat, switches the agent first when `profile` names
  another one, notes the session's profile on the socket, opens the chat. Refuses with a toast when the agent is not
  served or a reply is running in the viewed chat; opens the Bot Mode leave dialog when Bot Mode is engaged.
- `openAgents() → 'deck' | 'settings' | ''`: the Bot Mode deck when Bot Mode is on, else Settings › Agents & Bot Mode.
- `setBotMode(on) → Promise<{ok, enabled}>`: the one Bot Mode path (Settings' switch uses it too): saves, shows or hides
  the deck button, loads the roster when turned on, puts the switch back when the save fails; raises
  `hs:botmode-changed {enabled}` on a change. The Agents page's Bot Mode card uses only this,
  `getState().botMode` and the event.
- `refreshModels(profile) → Promise<boolean>`: re-syncs the chat's model picker (`model.options` + the agent's model,
  without the stale roster pin) when `profile` is the chat's agent or empty; another agent → `false`, nothing sent.
  Also run on window event `hs:models-changed {profile, source}` (Local models and Agents › Model dispatch it after a
  change).
- `refreshAgents() → Promise<string[]>`: reloads the roster (`loadProfiles({quiet:true})`) so the Bot Mode deck and
  `getState().profiles` follow; the Agents page calls it after create/rename/delete. Chat-core also reloads (250 ms
  debounce) when `hs:gateway-rediscovered` reports `profilesChanged`.
- `renameActiveProfile(old, new) → Promise<boolean>` (rev-fix; fix2: the Agents page calls it after **every** rename):
  when it was the chat's agent, the saved choice (`settings.activeProfile`, persisted), the boot-time sticky name
  (`~/.hermes/active_profile`, which 1.0.7 retargets on rename), the identify list and the roster row take the new name
  before the roster is read again, then `hs:profile-changed` fires; new chats never fall back to `default` after a
  rename. fix2 (`studioRebindRenamedProfileSessions`): every chat filed under the old name follows it — each socket's
  session→agent map (`client.renameSessionProfile(old, new)`, which also re-saves the replay marks' profiles), the
  listed chat rows, and a connection that carried a chat of that agent (`connection.profile` → new name, its live id
  dropped because 1.0.7 retired the old name's session authority; the stored id stays). The next send in the open chat
  therefore resumes the same stored chat under the new name (`session.resume`, then a turn in the same chat, next
  generation) instead of `session.create`.
- `toast({kind, title, detail, action, duration}) → {close()}` (kinds info|success|warning|error, also ok/warn; 4 s /
  8 s / errors stay; errors `aria-live=assertive`; one action `{label, onClick}`), `closeFloatingPanels()` (model menu,
  drawer, Bot Mode deck, pop-ups, quick commands, agent switcher, room members, context-scope menu; an already hidden
  deck is not rewritten). Chat info toasts still use the `ok` tone (check glyph); the shell marks the read-only
  "showing the saved chat" note `info` by its title.
- Events on `window`: `hs:profile-changed {profile}` (after a roster load or agent switch; not for the first reading),
  `hs:prompt-pending {total, sessionId, title}` (deduplicated), `hs:botmode-changed {enabled}`,
  `hs:gateway-rediscovered {listener, previous, changed, reason, profiles, profilesChanged, added, removed}`
  (lib/gateway-native.mjs; fix2: `profilesChanged` is measured against the list the last event announced, seeded from
  the boot identify, so an identify done by another path — `refreshStudioGateway` on a re-dial or a page's first call —
  cannot swallow a change; `added` / `removed` name the agents that appeared / went away, `[]` when nothing changed).
  Listened: `hs:models-changed {profile}`.
- Chat list empty line (fix2, Capiz only; the extension keeps "No sessions found"): "No chats found" for a search with
  no match, "No chats yet" with no chats; in Bot Mode (the list holds only the open group chat's threads) "No threads
  found" / "This group chat has no threads yet", or with a single agent's bot chat "Bot Mode has one chat per agent.
  Your other chats are under Regular chats." (`studio.chat.noChatsFound|noChatsYet|noThreadsFound|noThreadsYet|
  botModeListEmpty`).
- Chat-core's own `open-page` handler only closes chat-side overlays (Settings dialog, composer pop-ups) and registers
  after the shell settles (`data-hs-shell`), so a held command (a click that launched the app) reaches the router.
- `open-session {sessionId, profile}` → `openSession(id, {profile})`. Run-finished and approval/clarify notices carry
  `sessionId` and `profile`.
- A reply typed into a routine's run (Inbox result) settles with `error_surface.code: 'cron_session_read_only'`
  (`isCronSessionReadOnlyError`, `lib/turn-recovery.mjs`): the bubble says "Routine results are read-only", a warning
  toast explains it, and the text stays in the composer.
- Read-only test (guard on): stored chats open over REST without `session.resume` (toast "Read-only test: showing the
  saved chat"); a send shows "Read-only test: chats can’t be sent" and keeps the composer text; below Tier B2 the
  model picker uses the saved catalog (no `model.options`); at Tier A the model context table
  (raw.githubusercontent.com) is not fetched, so boot, reloads and cross-agent new chats make **0** refusals.

## S2.11 Notify contract

- `HSNative.call('notify', {title, body, id?, sessionId?, profile?, page?, params?})`. Only the routing fields go into
  the notification's `userInfo`, checked and bounded (`NotifyRoute.swift`): `sessionId` ≤ 200 chars; `profile`
  `[A-Za-z0-9._-]{1,64}` not starting with `.`; `page` `[a-z][a-z0-9_-]{0,39}`; `params` ≤ 16 plain keys/values,
  strings ≤ 400, ≤ 2048 bytes as JSON (else dropped; the page still opens); identifier ≤ 200. Thread id = the chat or
  `page-<id>`.
- Click → `open-page {page, params, profile}` when `page` is set (params also carry `profile` unless they name one),
  else `open-session {sessionId, profile}`; with neither it only brings the window forward. A click that launches the
  app holds the command until the page has loaded.
- Senders: Kanban `{title, body, id:'kanban-<task>-<kind>', page:'kanban', params:{select:<task>, board}, profile}`;
  Inbox single result `{…, page:'inbox', params:{select:'<profile>/<session>'}, profile}` (`sessionId` kept for the
  current agent, for an older native), batch `{page:'inbox', params:{}}`; chat-core run/prompt notices
  `{sessionId, profile}`.
- Dev builds never post: the app log gets `notify recorded (dev, not posted) (opens page <id> | opens a chat)` (no
  title, body or values) and the harness records the userInfo (`notifylast`, `notifyclick`, S2.15). The macOS
  delivery path (`UNUserNotificationCenter` delegate) is release-only.

## S2.12 Native ops and menus (Stage 2)

- `gateway.download {path:'/api/…', query?, profile?, suggestedName}` → `{saved:true, path, size}` | `{saved:false}` (cancel)
  | `{saved:false, code:'studio_readonly', tier, host, error}` (guard) | `{saved:false, error, status?}`. Paths must
  start `/api/`, no `?` (use `query`); `query.profile` is used when `profile` is absent; the file is written `0600`, no
  `.part` left on failure. Dev builds: saves only to a queued `hs-dev.sh savepanel <path>`, else cancelled.
- `backups.list {profile}` → `{ok, profile, directory, items:[{name, path, size, modified(ms)}], source}` (newest first,
  regular files only; falls back to the HERMES_HOME layout when Hermes is down, `source:'layout'`).
- `gateway.status` adds `pid`, `startTime`, `activeAgents` (control-socket `status`).
- `menu.popup` items accept `checked`, `header` (section header rows) and `toolTip` (not shown yet); `__HS_BOOT.menuChecks:
  true` advertises `checked`/`header`.
- `window.setSections {show, section: 'hermes'|'chat'|'code', marks: {hermes, chat, code: ''|'accent'|'warn'|'danger'|'busy'},
  tips: {hermes, chat, code}}` → `true`: the three sections as the title bar and the menus show them. The page decides
  everything, native only draws it (`SectionState` in `MainWindowController.swift`).
  - `show` puts a segmented control Agents | Chat | Code beside the pencil or takes it out. The page says `true` only while the
    side panel is hidden. Loading or releasing the page takes it out until the new page says it again.
  - A mark is a dot (accent, orange, red) or for `busy` a ring; gray, like the window buttons, while the window isn't in front.
    A tip is the tooltip and part of the name for VoiceOver (`NotifyText.clean`, ≤ 200). The labels are native.
  - An unknown word counts as empty, an unknown section as `hermes`.
  - A click sends `open-section`, also on the marked segment. The page says the sections again before its handler returns;
    if it doesn't, the mark goes back to where it was.
  - `section` also names File's first entry and the pencil: New Chat, in Code New Project.
- Go menu: Agents and Rooms… ⌘J; Agents ⌘1, Chat ⌘2, Code ⌘3 → `open-section`; Inbox ⌘4, Routines ⌘5, Team ⌘6, Kanban ⌘7,
  Library ⌘8, All pages ⌘9, and without a key Connections, Skills, Tools, Memory, Hermes Market, Models for Hermes, System,
  Models → `open-page`; Back ⌘[ → `page-back`. The titles and their order are those of `registry.mjs` (`MainMenu.goPages`).
- File menu: New Chat or New Project ⌘N → `new-in-section`; New Chat with Agent… ⇧⌘N → `open-switcher {mode:'new-chat'}`;
  Search… ⌘K → `search-chats`. The menu of the chats with Hermes is called Agents (Ask in 0.3.0). View › Refresh Page ⌘R →
  `page-refresh`.
- Boot flags `__HS_BOOT` / `Capiz.boot`: `readOnly`, `readOnlyTier`, `menuChecks`, `dev` (dev build).
- Not built (optional): `files.replace` (S2.9), native use of a menu item's `toolTip`.

## S2.13 Network, CSP and the control socket

> **Security round (2026-12-22): read S2.23 first.** The CSP, the proxy contract (per-launch nonce), the navigation
> policy, WebRTC, browser opens, `shell.openPath` and the dev/release split changed; the lines below are the Stage 2
> state they replaced where S2.23 says so.

- `sidepanel.html` CSP: `default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `font-src 'self'
  data:`, `img-src 'self' data: blob:`, `media-src 'self' blob:`, `connect-src 'self' blob: data:` (no
  http/https/ws/wss: every gateway call goes through the native scheme proxy and socket bridge), `frame-src 'self'`,
  `form-action 'none'`, `base-uri 'self'` (rev-fix: stylesheets, `@import` and fonts can no longer reach a host or
  loopback port directly, outside the proxy and NetworkPolicy; checked by the guard static checks). Dev builds record CSP refusals in
  `window.__hsCspViolations` (last 50, directive + blocked origin) and one `csp violation: …` app-log line each.
- `MainWindowController` cancels every http(s) subframe navigation (no loopback allowance; Capiz embeds no web page).
- Proxy allowlist (Stage 1 list) plus image-only hosts `github.com`, `*.githubusercontent.com`,
  `portal.nousresearch.com` (with `raw.githubusercontent.com`): see S2.14 "image marker". Other hosts → 403
  `hermes_studio_blocked`.
- `ControlSocket.request()` checks the verb at run time before the socket opens: only `identify`, `session-ticket`,
  `status`, then `ReadOnlyGuard.allowsControlVerb`.
- Dev RPC trace (`WebSocketBridge`, dev only) logs method, id, profile and error **codes only**: `error code=<n>` plus
  `reason=<data.reason>` only when it is a snake_case machine code; never the error message.
- `GatewayAuth`: `/api/profiles/{name}/<suffix>` (not a collection route) mints the ticket for `{name}`.

## S2.14 Read-only guard (dev builds; `ReadOnlyGuard.swift`)

- On only when `CAPIZ_DEV=1` **and** `HS_LIVE_READONLY=1` (read once at launch). Tier from
  `HS_LIVE_READONLY_OUTBOUND`: `cache` → B1, `all` → B2, else **A**.
  Release builds ignore both variables. Startup log `LIVE READ-ONLY GUARD ON tier=<t>` and `LIVE READ-ONLY GUARD:
  direct http(s)/ws(s) loads blocked; navigations gated`; `__HS_BOOT.readOnly/readOnlyTier`; the pages show a "Read-only
  test" capsule in the header and sidebar and disable writes with "Read-only test: changes are turned off.".
- **Fails closed on a half-set switch** (fix3, L3): a launch with `HS_LIVE_READONLY` set to anything but empty / `0`
  that does not get the guard (`true`, `yes`, `1 `…, or `HS_LIVE_READONLY=1` without `CAPIZ_DEV=1`, release
  builds included) logs `LIVE READ-ONLY GUARD NOT ON: <why>. Quitting …` and quits before any window, socket or
  request (`ReadOnlyGuard.switchProblem`). `HS_LIVE_READONLY_OUTBOUND` set without the guard, or with an unknown value
  (Tier A is used), logs a `LIVE READ-ONLY GUARD: …` error line and carries on.
- **WebRTC off** (fix3, H1): peer connections open UDP/TCP sockets (STUN/TURN/ICE) from WebKit's network process to any
  host and port, outside the proxy, the guard, NetworkPolicy, the CSP and the content rule list. Under the guard WebKit's
  peer-connection preference is switched off in the web view configuration (private `-[WKPreferences
  _setPeerConnectionEnabled:]` via KVC, else the `PeerConnectionEnabled` WKFeature), a document-start script deletes the
  WebRTC names in **every** frame, and after every page load `ReadOnlyWebGate` probes the main frame and a fresh
  about:blank frame realm; if any name is reachable (or the probe can't run) the app quits. Log lines `LIVE READ-ONLY
  GUARD: WebRTC peer connections off (WebKit preference) …` and `… WebRTC check passed …`; counters `webRTC`
  (`on`/`off`/`script`/`exposed`) and `webRTCChecks`. Effect on the pages: `RTCPeerConnection` is undefined, so
  chat-core's GPT-Live voice is "not supported": the boot no longer sends `GET /api/audio/voice-live/status` under the
  guard and the live-voice button stays hidden. **Without the guard WebRTC is unchanged** (GPT-Live voice, opt-in per
  profile with `voice.voice_chat_mode: gpt-live`, is its only user; whether normal use should keep it is open, S2.18).
  **Superseded by the security round (S2.23):** WebRTC is off in normal use too unless the user allowed GPT-Live voice.
- REST (scheme proxy, before any ticket is minted): GET/HEAD only, no body, no method-override headers, plainly spelled
  path (no `%`, `..`, `//`, trailing `/`; rule `encoding`), the never-list first, then the BUILD-PLAN §8.3 rows for the
  tier (with §8.4 amendments). Refusal: **403 `{error:'studio_readonly', detail, tier, host, rule}`** (`tier`
  B1/B2/`write`; never-list and unlisted reads report `write`).
- RPC on `/api/ws` (every outgoing frame judged, allowed frames re-serialized): the §8.3 RPC table with exact keys;
  `model.options` is **B2** (exact keys `profile, session_id, explicit_only, include_unconfigured, refresh,
  picker_usage`; `refresh`/`picker_usage` refused at every tier); `session.resume` is refused at **every** tier (Capiz
  reads stored chats over REST); `client.hello` keys `capabilities, replay_epoch, watermarks, session_epochs,
  session_profiles` with `capabilities` only `server_requests, client`; `session.detach` keys `session_id,
  subscription_id, profile`. Refusal: **JSON-RPC error 4001 `data {reason:'studio_readonly', method, tier, host,
  rule}`**. Disallowed notifications are dropped (`droppedNotifications`).
- **Server-request answer rule**: answers carrying `result` are dropped; error answers pass only with a string id, no
  `result` and an integer `error.code` 4404 or -32601 (Hermes' decline codes); anything else is dropped
  (`droppedAnswers`). Batches: forwarded only when every member is allowed, else nothing is sent and each request is
  answered 4001 (single frames). Binary and unparsable frames refused.
- Sockets: only `/api/ws` and `/api/plugins/kanban/events` may open (every outgoing frame on the Kanban socket is
  refused, `refusedPluginFrames`); other upgrades close **4403 reason `studio_readonly`** before a ticket.
- Native: `gateway.start`, `ensure` and any Hermes CLI spawn → `{ok:false, state, code:'studio_readonly', message}`;
  `gateway.download` → the REST rule before the panel; `shell.openExternal` refuses loopback, local names, IP literals
  (every spelling) and plain http (`checkExternalOpen`). fix3 (M1): `shell.openPath` and `shell.reveal` go through
  `checkLocalOpen` before the existence test: nothing inside the Hermes home, `~/.hermes` or any served agent's home
  (from the cached identify) is opened or shown in Finder (rule `home`; the opened app or Finder's .DS_Store could write
  there), and outside them `shell.openPath` opens only documents and pictures (pdf, images, text/markdown/json/csv/yaml,
  office files, audio/video): archives (rule `archive`: Archive Utility extracts next to the file), web pages, svg and
  xml (rule `web`: the browser) and every other type (rule `unknown`) are refused; folders outside the homes still open
  in Finder. Refusals answer the op with an error ("Read-only live test: …"), count as `refusedNative` and log the type
  only (`readonly refused native open this file .zip …`), never the path.
- Capiz's own outbound HTTPS (public allowlist, image hosts) is refused at Tier A: 403 `studio_readonly`, `tier:'B1'`,
  `rule:'outbound'`, `host`, counted as `refusedOutbound`; allowed at B1/B2.
- **Direct WebKit loads**: a WKContentRuleList blocks every http/https/ws/wss load from the page; it is compiled into
  **`<CAPIZ_DATA>/readonly-guard-rules`** (never the default `~/Library/WebKit` store); if compiling fails the
  app quits (fails closed). `ReadOnlyWebGate` (navigation + UI delegate in front of MainWindowController) cancels
  http(s) subframes and refuses main-frame / new-window opens of local addresses or plain http.
- **Image marker**: a request with header `X-Hermes-Studio-Image: 1` (sent by `remoteImageURL`) always gets the
  image-only rules: GET only, catalog image hosts only (raw.githubusercontent.com, github.com,
  `*.githubusercontent.com`, portal.nousresearch.com), raster types only (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO; SVG
  refused), 8 MB cap, page headers not forwarded, redirects only to image hosts; the marker is not forwarded; at Tier A
  it is refused as outbound. Image refusals: `hermes_studio_image_refused` (413 size, 415 type, else the upstream
  status); other hosts 403 `hermes_studio_blocked`.
- Counters (`hs-dev.sh readonly`, with the last 50 refusals): `refusedHTTP`, `refusedRPC`, `droppedNotifications`,
  `droppedAnswers`, `refusedSockets`, `refusedBinary`, `refusedPluginFrames`, `refusedNative`, `refusedOutbound`,
  `refusedPolicy` (fix3), `refusedTotal`, `passedHTTP`, `passedRPC`, `passedSockets`, `passedLocal` (fix3), `webRTC`,
  `webRTCChecks` (fix3). App log: `readonly refused …` lines.
- fix3 (L1): NetworkPolicy's own refusals are counted under the guard as **`refusedPolicy`** (part of `refusedTotal`)
  with a `readonly refused policy <METHOD> <host[:port]/path>` line (never the query): proxy targets that are not
  allowlisted (external hosts included), plain http, other loopback ports and loopback spellings the policy rejects, an
  image host asked for a non-GET, an unreadable proxy target, redirects the proxy won't follow (method `REDIRECT`), and
  WebSocket dials the policy closes (method `WS`: `wss://` to the listener, other ports or hosts). Without the guard dev
  builds log `proxy blocked <METHOD> host:port/path` / `ws blocked …` for every such refusal (external hosts too).
  Still not visible to the native side: loads stopped inside WebKit by the content rule list or the CSP in a frame
  realm, and popups stopped by WebKit's popup policy (the CSP refusals of the main document are in
  `window.__hsCspViolations`).
- fix3 (L2): the listener paths the proxy answers itself (`POST /api/browser-extension/webapp-socket-ticket` → the
  `native` placeholder ticket, `…/webapp-ticket` → 404 `webapp_off`) never reach Hermes; under the guard they count as
  **`passedLocal`** (not a refusal) with a `readonly local POST <path> (answered by Capiz, not sent to Hermes)`
  line. A normal boot and page tour send neither (`passedLocal 0`).
- **Expected refusals at Tier A: none.** The one known boot refusal (chat-core's model context table from
  raw.githubusercontent.com) was removed by integ-native; boot, each reload, the full page tour, open-page clicks and a
  cross-agent "New chat about this" give `refusedTotal 0`. Any refusal while browsing is a finding: a write
  (POST/PUT/PATCH/DELETE or a write RPC) means a page writes on open; a refused Tier A read means an allowlist gap;
  a refused never-list read means a page forgot to skip it in read-only mode.
- Pages skip Tier B reads at Tier A and show `kit.readOnlyState({tier, host})` instead (Market catalog, messaging
  catalog, connectors, toolset provider config, local-model catalog, Kanban model options, relay, `model.options`);
  `debugState().readOnlySkipped` names what was skipped.
- Guard tests: `tests/stage2/f0fix/tests/swift/run-tests.sh` (6 environments + static checks; F0b's own runner is
  obsolete).

## S2.15 Dev harness and dev-only native guards

- `tools/hs-dev.sh` (HS_DATA=<instance data folder>; answers JSON): `eval '<js body>'` (async; `return` a value),
  `snapshot <png>`, `windowshot <png>` (real window incl. title bar; without glass, so the marked segment of the switch is a hole in it,
  which `opening realshot <png>` shows as macOS draws it), `resize W H`, `reload`, `front` (window above
  others, WebKit occlusion detection off for that view; answers `{visible}`), `command <name> [json]` (e.g. `command
  open-page '{"page":"kanban","params":{"select":"t_1"},"profile":"bumble"}'`, `command open-session
  '{"sessionId":"…","profile":"bumble"}'`), `menuselect <item-id>` (answers the next native `menu.popup` within 60 s
  without showing it; `''` clears), `menulast` (`{menu:{ids, enabled, checked, headers, chosen, auto, at}}`),
  `page <id> [tab]` (`__hsStudio.go` + settle animations), `state [page]`, `frame X Y W H` (top-left origin of the main
  screen's visible area), `readonly` (guard counters), `logtail <text> [n]`, `savepanel <abs path>` (the next save
  panel saves there; `''` clears), `quit` (this instance only), `menus` / `menuinvoke <menu> <item>` / `menushot <png>
  [menu]`, `sections [hermes|chat|code]` (what `window.setSections` said and what the title bar shows: `{show, section,
  marks, tips, shown, selected, labels, new}`; with a name it presses that segment first), `notifylast` (userInfo of the last recorded notify), `notifyclick last | '<json userInfo>'` (runs the
  notification-click path without activating the app; prints the command it sent).
- `tools/hs-pages.sh <prefix> <page[/tab]>…`: front → page → settle → windowshot `.cache/shots/<prefix>-<page>[-<tab>].png`.
- `window.__hsStudio` (always installed; harmless in release): `go(page, {tab, params})` (resolves when `page.ready`
  settles, ≤ 15 s), `back()`, `current()`, `pages()` (`[{id, title, tabs, place, built}]`), `ready(page)`,
  `state(page)` (`debugState()` + `mounted`, `placeholder`, `readOnly`, `readOnlyTier`, `apiStatus`), `scope(name?,
  {page}?)` (no `page`: read/set the shared scope; with `{page}`: that mounted page's own scope, e.g. a
  profile-or-all page set to `'all'`; `null` if the page is not mounted), `badges()`, `appearance({theme, mode})`
  (Settings › Appearance code path), `reduceMotion(on)`, `reduceTransparency(on)` (`null` = follow the system),
  `calls()` (`hermes.recentCalls()`), `previewReadOnly(tier)` (UI preview only; sends nothing different),
  `navLayout()` (`{panel: {all, pins, folded}, rows: [ids of the visible rows]}`; in `pages()`, `place` is `list` with a visible
  row, `more` without one, `dev` for developer pages), `setBadge(id, data)`, `readOnly`.
- **Dev-only native guards** (`CAPIZ_DEV=1`; release builds unchanged, enforced by the guard tests' static
  checks): no `NSSavePanel` / `NSOpenPanel` is ever created (`dialog.saveFile` / `gateway.download` save only to a
  queued `savepanel` path, else cancel; `dialog.openFiles` and the WebKit open panel return none and log `open panel
  skipped (dev)`); `notify` only logs (S2.11) and the `UNUserNotificationCenter` delegate is not set; `clipboard.*`
  uses a private named pasteboard (`DevHarness.pasteboard`), so Copy is asserted with
  `HSNative.call('clipboard.readText')` and the user's clipboard is never touched. (Reason: an `NSSavePanel` made AppKit
  create a preferences file.)
- fix3 (recheck2-2): a dev instance holds a `ProcessInfo` activity (`userInitiatedAllowingIdleSystemSleep` +
  `latencyCritical`: no App Nap or timer throttling while its window is hidden or covered; idle system sleep still
  allowed), polls the inbox from a common-modes timer (also during menu tracking and modal panels) and wakes on a
  file-system watch of the inbox folder (typical answer ~50-60 ms instead of ~0.3 s). Log line `dev harness: App Nap off
  for this instance (activity held), inbox watched`. Release builds create no harness at all.
- `Capiz/build.sh` honours `HS_BUILD_OUT=<dir inside the project>` (default `build/`) for WIP builds.
- Launch pattern for tests (one mock + up to two apps per unit): mock `PYTHONDONTWRITEBYTECODE=1 nohup python3 -I -B
  tools/mock-gateway/mock_gateway.py --tag <label> --stage2 all --quiet &` (home `data/mock/s2/<label>/home`, pid in
  `home.pid`); app `open -n --env HERMES_HOME=<that home> --env CAPIZ_DEV=1 --env CAPIZ_DATA=<ditto of
  data/test-mock> --env CAPIZ_WEB_ROOT="$R/Capiz/Web" "build/dev/Capiz.app"` (add `--env
  HS_LIVE_READONLY=1 --env HS_EXPECT_GUARD=A` for the guard); stop with `hs-dev.sh quit`, then by PID. Templates:
  `tests/security/sec-fix/{env,mock-start,mock-stop,app-start,app-quit,app-start-ro,app-quit-ro}.sh` (security round;
  an older template that names `build/Capiz.app` fails, because the release app refuses `CAPIZ_DEV=1`: change the
  path to `build/dev/Capiz.app`).

## S2.16 Test tips

- **Occluded test windows**: when the window is covered or the display sleeps, `document.visibilityState` is
  `hidden`, rAF does not run, CSS animations stay at frame 0 and timers are throttled. Poll for results instead of
  fixed sleeps; use `hs-dev.sh front` before screenshots; the `page` verb finishes animations. Windowshots of an
  occluded window can show a stale frame.
- **Badges** compute only while visible. In an occluded test window override it in a dev eval (test only):
  `Object.defineProperty(document,'visibilityState',{get:()=>'visible',configurable:true});
  Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});`
- Arm `menuselect` **before** clicking anything that opens a native menu ("More actions", row menus, pop-ups below
  760 px): a real `menu.popup` blocks the harness inbox until it is dismissed.
- Theme changes need a web view reload to repaint the native chrome. Reloads in read-only runs no longer add refusals.
- While a chat runs, chat-core polls `session.active_list` / `subagent.list` every 2 s (expected in logs).
- Never use the Bash tool's `run_in_background` (its task file lands outside the project); start mocks/apps with
  `nohup … &` and stop them by PID. Python only as `PYTHONDONTWRITEBYTECODE=1 python3 -I -B`.
- Node tests: `node --test tests/steerfix/tests` and every `tests/stage2/*/tests` (runner:
  `tests/stage2/integ-merge/run-node-tests.sh`). Web syntax: `tools/check-web.sh`.

## S2.17 Mock (Stage 2)

- `mock_gateway.py --stage2 all|none|<group,…> --tag <label>`; modules register REST routes, RPCs, events, sockets,
  admin verbs and exports (README "Stage 2 modules" / "The modules" with the cross-module export table). Selftest:
  `selftest.py --tag <label> --stage2 all` (every section), groups `--only control,rest,profiles,stage2 --stage2 <group>`.
- 1.0.7 behaviours the pages depend on: `sessions.changed {profiles, changes:[{profile, seq, full_refresh,
  tree_changed, session_ids?, deleted_ids?}], broadcast_id}`; `prompt.submit` into a cron session settles
  `cron_session_read_only`; the agent's model follows Agents changes (`/api/model/info`, `config.get model`,
  `model.options` incl. the "Local" llamacpp row when GGUFs are staged); the Kanban events socket is refused with a 403
  handshake (bridge sees 1006) when Market turns Kanban off for that agent; an unknown profile on a legacy verb answers
  4001 `profile_mismatch` (as 1.0.7's authority dispatch does). Fixture URLs use `.invalid` hosts (no outbound).
- Gaps: no `file.attach` / `image.attach` (a send with attachments stops at the upload).
- rev-fix (1.0.7 fidelity): `/api/status` reports `degraded` for a serving gateway whose boot parked a chat app (any
  served profile's platform `fatal`; decided per process, run_startup.py `_serving_state`), and `gateway_busy` /
  `gateway_drainable` count it as serving; `system state degraded` forces it. `memory.boot_id` (and the top-level
  superset key) is per home: the launch home's follows restarts, a sibling's is absent, or stale with
  `system sentinel stale profile=<name>`. `agents owner-wait <s>` makes rename/delete wait that long inside the request
  (the multiplexer tear-down) and finish even when the client gave up.
- fix2 (1.0.7 fidelity): renaming an agent (REST PATCH or `profile rename`) retires the old name's live sessions as
  1.0.7's `unserve_profile_runtime` does: running turns stop, subscribers are dropped, each session gets a new live id
  (an old live id answers `not_found` afterwards; the log line `PROFILE renamed … live_retired=<n>`), while the stored
  chats move with the folder: `session.resume {session_id: <stored id>, profile: <new name>}` continues the same chat
  (next generation).
- fix3 (recheck2-1, 1.0.7 `_retire_profile_authority`): a rename **and** a remove first stop every running turn of the
  agent and **join** it (bounded by `TURN_SETTLE_SECONDS` = 45 s; queued turns don't start meanwhile), so each stopped
  turn's `message.complete {status:'interrupted'}` reaches the clients still subscribed; only then are the subscribers
  dropped and the live ids retired (log `PROFILE turns stopped for retire profile=<n> turns=<k> settled=True` before
  `PROFILE renamed …` / `PROFILE removed …`). A turn that doesn't settle in time fails the rename/remove ("Profile
  workers did not stop; ownership retained"), as 1.0.7 keeps the ownership then. Known difference left: the mock's
  cancelled turn drops unread steers like the person's own Stop; 1.0.7 labels a runtime stop differently
  (`interrupt_for_stop … 'Profile runtime is stopping'`), which is not modelled.

## S2.18 Known open items (for the next units)

- Library `scanPaths` not adopted by chat file cards.
- Graph category label can sit under the count pill after a deep-link centre.
- (fix3) WebRTC in normal use: **decided in the security round (S2.23)**: off by default in every mode; GPT-Live voice
  needs the user's native opt-in and then runs behind the preload's WebRTC guard.
- (Done in integ-fix, see S2.19: chat-core `info` toast tone, native menu `toolTip`, `files.replace`, one chat-app name
  table for both restart sheets.)

## S2.20 Review fix round (rev-fix)

- **Kit**: `sheet()` refuses every action but Cancel while another action's promise is pending (held buttons get
  `aria-disabled`; Cancel stays usable) — no double submits (Save routine + Save paused). (Superseded by S2.21: Cancel
  is held too.) `kit.keepFocus(root, render)`
  re-renders without dropping keyboard focus (matched by a key attribute such as `data-id`, else tag + role + name +
  text); System › Overview, Agents (roster + current tab) and Inbox use it for their background refreshes. System ›
  Overview also skips the rebuild when the markup is unchanged. `kit.scopePicker(store)` is an Agent pop-up for a
  toolbar or sheet on a machine-wide page.
- **Chat list**: the 2 s live-roster poll redraws `#sessionMenuList` only when the roster answer changed, and a redraw
  puts focus back on the same chat row / row button / group header.
- **Memory › Graph**: the map's nodes are one Tab stop (roving tabindex: selected, else last focused, else first);
  arrows move to the nearest visible node in that direction, Home/End to the first/last in list order; arrows on the
  map itself still pan.
- **Restart wait** (lib/gateway-restart.mjs): `gatewayIsRunning` accepts `running` and `degraded`
  (`SERVING_GATEWAY_STATES`); `readGatewayBootId({baseUrl})` reads the unscoped `/api/status` boot id, which System and
  Messaging (and Telegram apply through Messaging's confirm) now use as the restart's "before" instead of the scoped one.
- **Agents**: rename/delete allow 90 s / 120 s (1.0.7 waits up to 60 s for a multiplexed gateway to release the agent);
  after a timeout the page re-identifies and re-reads the roster before calling it a failure. Instructions: Revert asks
  first; an unsaved draft is kept in page storage (`soul-draft.<agent>`) and comes back with a note after a quit.
  Bot Mode card: Open Bot Mode is off (with the reason) while Bot Mode is off; the copy no longer points at a toolbar
  button.
- **Bot Mode deck**: New agent… opens Agents' New agent sheet (`profiles.create {no_alias:true}`); the deck's own
  sheet (Edit bot…) also sends `no_alias:true`. Deck and sheet use the UI font in sentence case with rounded controls;
  previews are plain text; composer, command button and deck header use Capiz's line glyphs (`native/layout.mjs`
  `useLineIcons`).
- **Vocabulary**: routine chats group under "Routines", API-server chats under "API server"; Settings' cron card is
  "Routines for this agent"; Projects says chats and "Agent: <name>" (no host:port).

## S2.21 Fix round 2 (fix2)

- **Rename keeps the open chat** (recheck-1): see S2.10 `renameActiveProfile`; mock fidelity in S2.17.
- **Outside changes to the served agents** (recheck-2): the served-agents watch (S2.7), `hs:gateway-rediscovered`
  `added`/`removed` (S2.10) and `PageHandle.forgetAgents` (S2.4). The Agents page also re-identifies (at most every 5 s)
  when identify names an agent its roster no longer lists (deleted elsewhere), not only the other way round.
- **Rename grace** (recheck-3): S2.7 (until first served; `noteProfileRemoved` from the Agents delete flow).
- **Agents › Instructions** (recheck-4): `state.base` is always the saved text as last read (Revert target, "Not saved"
  comparison); a restored draft keeps the text it started from in `state.draftBase`, used only for Save's
  "Someone else changed these instructions" check and stored again with the draft.
- **Chat list empty line** (recheck-6): S2.10.
- **Kit sheets** (recheck-7): while an action's promise is pending, every other action **including Cancel** is held
  (`is-held`: refused by `run()`, `aria-disabled="true"`, the disabled look, no hover/press tint), Escape and a click
  outside are refused; the sheet re-enables when the promise settles (success, error, or the call's own timeout).
  Backstop: `sheet({holdLimitMs})` (default `SHEET_HOLD_LIMIT_MS` = 4 min, longer than every pending write in the
  pages: Agents rename 90 s / delete 120 s, the restart wait 180 s) releases Cancel again for a promise still pending,
  so a sheet can never stay locked. `handle.isBusy()`. A Cancel whose own handler returns a promise (Memory's "Discard
  your changes?") is the busy action itself: Save is held until it settles. `dismissSheets()` (the shell leaving the
  page) still closes a busy sheet; its call settles into the page it came from.

## S2.22 Fix round 3 (fix3)

- Read-only guard: WebRTC off + post-load probe (H1), `shell.openPath` / `shell.reveal` checks (M1), `refusedPolicy`
  (L1), `passedLocal` (L2), half-set switch quits (L3): all in S2.14. Guard tests (`tests/stage2/f0fix/tests/swift`)
  cover each with table checks and static checks.
- Dev harness: activity + common-mode poll + inbox watch (S2.15).
- Profile-or-all pages implement `forgetAgents` (S2.4). Mock: rename/remove join stopped turns first (S2.17).

## S2.19 Fix round (integ-fix)

- **AA contrast tuner** (`studio/contrast.mjs`, installed by the shell): after every appearance change it measures the
  resolved theme with hidden kit probes in `#hsPageHost` and writes `<style id="hsContrastTokens">` with `!important`
  custom properties on `html.hs-studio .hs-ui` and `html.hs-desktop #hsSidebar`: `--hs-text-2/-3`, `--hs-accent-text`,
  `--hs-ok/-ok-text`, `--hs-warn-text`, `--hs-danger-text`, `--hs-focus`, placeholders `--hs-ph-search/-input`,
  `--hs-mono-text`, `--hs-series-2` (System › Usage output), the primary fill (`--hs-primary-bg/-fg`, tiles) when it
  melts into the page, and sidebar `--hs-nav-text/-muted/-count-text/-accent-text/-warn-text`. Only tokens that miss
  4.5:1 (3:1 for the ring) on page, surface, sheet, hovered and selected rows are written; passing themes keep their
  design values. `planTokens(m)` is pure (node-testable). Harness: `__hsStudio.contrast()` → last plan,
  `__hsStudio.contrast({run:true})` re-measures. Disable `#hsContrastTokens` to see the plain recipes.
- **Custom themes**: every Stage 2 root (`.hs-ui`) re-derives the tokens from `ink` on `canvas`/`paper` (the pairs the
  custom-theme validator guarantees), page background = canvas; the chat shell keeps `primaryDeep` + `shellForeground`.
  Custom `--hs-ok` is a green, `--hs-warn` an amber (custom palettes have no status keys; the tuner fits them).
- **Native backdrop**: `window.setAppearance` also sets the sidebar material's and the toolbar title's appearance from
  the background's lightness (a custom light theme has a dark shell). The window appearance itself still follows the
  mode, so the web view's `prefers-color-scheme` never loops. `windowshot` draws the material in that appearance.
- **Nav badges**: count pills are opaque (tone over `--hermes-app-bg`); danger is a solid `--hs-danger-fill` pill with a
  white "!" + count. All pages and a folded caption carry the strongest tone of the pages that have no row of their own
  (danger, warn, accent, neutral); their tooltip and accessible name say which ones.
- **Kit**: `kit.windowVisible()` / `kit.onWindowVisible(fn)` (page polls pause while the window is hidden and refresh
  once on return: Messaging, MCP, Routines, Agents, Inbox, Local models; badges re-run on return);
  `kit.installTruncationTips()` (shell: cut-off text gets its full text as a tooltip on hover); `row({wrap:true})`
  (subtitle wraps; used for effect disclosures: System › Maintenance, Skills › Get more Updates); kv row labels wrap;
  pop-up buttons' accessible names include the visible value ("Agent: bumble", "Sort: Recommended"); docked
  inspectors close on Esc from the list (and with focus on `<body>`), and ↑/↓ on a kit row/card moves the selection
  while open; `secretInput.setDisabled(on, reason)` puts the reason on the field; disabled fields look disabled;
  `frame.setPrimary` keeps its tooltip through `setDisabled`.
- **Settings sheet**: while `#settingsDialog` is open the shell makes `main.shell` inert, wraps Tab inside the sheet,
  and in the read-only test adds a capsule to its header (chat-core emits `hs:settings-close` before returning focus).
- **Native ops**: `files.replace {id, base64, mime}` → `{id, name, mime, size}` (same id, atomic); `menu.popup` items'
  `toolTip` → `NSMenuItem.toolTip`; the Edit menu has no own "Emoji & Symbols" (AppKit adds its standard one).
  `Info.plist` ATS: only `NSAllowsLocalNetworking` (all http is loopback; outbound is https via NetworkPolicy).
  **Security round:** the ATS exception is gone (the gateway is an IP literal, outside ATS; S2.23).
- **Dev pages** (`_kit`, `_host`) resolve only when `__HS_BOOT.dev` is true (or outside the app, for node tests).
- **chat-core**: `studioToast({kind:'info'})` uses its own `info` tone (info glyph, 4 s).

## S2.23 Security round (sec-fix, 2026-12-22)

Threat model and every layer with its code location: `analysis/security/THREAT-MODEL.md`. Evidence and tests:
`tests/security/sec-fix/NOTES.md`. What changed in the contract:

**Builds.** `Capiz/build.sh` makes two bundles (a third only by name), all with Hardened Runtime (`codesign -o
runtime`, entitlements `Resources/Capiz.entitlements` = microphone only, `codesign --verify --strict --deep`) and a SHA-256
manifest of their own `Web/` compiled in (`WebManifest`, checked by `WebIntegrity`):
- `build/Capiz.app` (release, `app.capiz.mac`): no dev harness, no test switches, no read-only guard,
  no `native/selftest.html`, `*.md` or `studio/pages/_kit|_host`; it **refuses to start** when any `CAPIZ_*` or
  `HS_LIVE*` variable is set (`LAUNCH REFUSED: …` in its log and on stderr) and ignores `HERMES_HOME` (always
  `~/.hermes`). Symbols stripped.
- `build/dev/Capiz.app` (`-DHS_DEV`, `app.capiz.mac.dev`, shown as "Capiz Dev"): everything in
  S2.15 (harness, `CAPIZ_DATA|WEB_ROOT|INSPECT`, `HERMES_HOME`, the guard). **All tests launch this one**
  (replace `build/Capiz.app` with `build/dev/Capiz.app` in launch templates; the old path now refuses
  `CAPIZ_DEV=1`). With `CAPIZ_WEB_ROOT` the integrity check is off (the manifest describes the bundle).
- `build/try/Capiz Dev Build.app` (`-DHS_DEV`, `app.capiz.mac.try`): a dev build to try things in by hand, made only with
  `HS_BUILD_ONLY=try`. Data in `data/try` (`HS_TRY_DATA_DIR`). `LSEnvironment` in its Info.plist sets `HERMES_HOME` to the
  empty `data/try/hermes-home`, so after a double click it starts without Hermes; it can't start one either
  (`gateway.start` refuses an overridden home). `open --env HERMES_HOME=…` wins over that value. Started straight from its
  binary, without LaunchServices, it has no `HERMES_HOME` and refuses to start like every dev build. Without `CAPIZ_DEV=1` it
  uses the real panels, clipboard and notifications.
- `HS_BUILD_ONLY=release|dev|try`, `HS_SIGN_IDENTITY=<local identity>` (default ad-hoc), `HS_DATA_DIR=` (empty → Application
  Support, for a build you share). The build fails on a symlink in `Web/` or a vendored file whose hash differs from
  `Resources/vendor.sha256`; it writes the toolchain to `.cache/build/build-info.txt`.

**Launch checks (all builds, before any window/socket/request):** release + test switch → refuse; a guard look-alike
name (`HS_LIVE_READ_ONLY`, `hs_live_readonly`, `HS_LIVEREADONLY`, … any name that normalises to READONLY / LIVEREAD /
LIVE+READ+ONLY / RDONLY other than the two real ones) → `LIVE READ-ONLY GUARD NOT ON` + quit (recheck3-1);
`HS_EXPECT_GUARD=A|B1|B2|off` must equal the guard the app really has; a dev build whose Hermes home is the real
`~/.hermes` needs `HS_LIVE_READONLY=1` or an explicit `HS_LIVE_WRITES_OK=1`; the data folder must be this user's
(made 0700, files 0600, `umask 077`).

**Proxy contract (`__proxy/`).** Every proxied request must carry `X-HS-Proxy: <per-launch nonce>`. Only the preload's
`fetch` / `XMLHttpRequest` wrappers add it (the nonce is a parameter of the preload's own wrapper, never on `window`);
anything else (element loads, frames, workers, `sendBeacon`, navigations, another realm's fetch) gets 403 and a
`security proxy-nonce` line. `EventSource` to web addresses throws (use `fetch` and read the stream). Proxied responses
carry `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'` (the upstream policy is kept as a
second policy) and `X-Content-Type-Options: nosniff`. Gateway traffic uses a session with every proxy off (PAC/WPAD
included); public hosts: GET/HEAD only (the VS Code gallery query is the one POST), port 443 only,
`raw.githubusercontent.com/NousResearch/…` only as a general host, the name must resolve to public addresses only.
Image hosts are named one by one (no `.githubusercontent.com` suffix); pet spritesheets (`petdex.dev`, `*.petdex.dev`,
R2) are image-marked fetches (`X-Hermes-Studio-Image: 1`), validated by `isSafePetSpriteUrl`. A gateway restart answers
403 `hermes_studio_blocked` with `rediscover: true` (the page rediscovers) instead of retrying.

**Tickets (sec-local-1).** `ControlSocket.ticket` returns `{ticket, identity}`; the request URL is rebuilt from that
identity (`GatewayAuth.boundURL`: its host, its port, `http`/`ws`; another port → refused); before minting, the TCP
listener on the port must belong to the pid `identify` named (libproc, `ListenerOwner`); `stale runtime instance` →
identity refreshed, request refused (no silent retry); any control-socket failure clears the cached identity;
`getpeereid` failure and a non-private pointer folder fail closed. WebSocket upgrades never follow redirects and a
server-chosen ticket subprotocol is not shown to the page.

**Page CSP.** `sidepanel.html` meta: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src
'self'; object-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: data:; frame-src
'none'; worker-src 'none'; child-src 'none'; form-action 'none'; base-uri 'none'`. The scheme handler also sends a
stricter **header** policy on every bundled HTML response (`AppSchemeHandler.documentPolicy`): scripts only from
`sidepanel.js` (and other root `.js`), `lib/`, `studio/`, `native/`; styles from the root `.css` files and those
folders (+ inline); images only `assets/`, `data:`, `blob:`; fonts only `assets/`; no frames, workers, objects,
manifests; `frame-ancestors 'none'`. New bundled script/style folders must be added there. Every build reports each CSP
refusal to the native log (`security.report`, ≤ 50 per load); `window.__hsCspViolations` stays dev-only. The direct-load
content rule list (block `^https?://`, `^wss?://`) is installed in normal use too (`web-rules/` in the data folder).

**Navigation.** Main frame: only `hermes-studio://app/sidepanel.html` (fragments/queries fine). No frame ever shows
`__proxy/` or `__file/` (action and response checks), `data:`/`blob:` documents, other app paths, or about: in the main
frame; subframes may be about:blank / about:srcdoc only (and never reach the bridge). http(s)/mailto leave for the
browser only from a link the user activated (`navigationType == .linkActivated`) or a target=_blank link from the app
frame. The bridge also requires the calling main frame to show the app page. `allowsLinkPreview = false`; element
fullscreen off; alert/confirm/file panels only for the app frame.

**Browser opens (`shell.openExternal`, links, window.open).** `ExternalOpener` (`SecurityPolicy.swift`): user info,
non-web schemes → refused; this Mac, LAN/tailnet (RFC 1918, 100.64/10, link-local, ULA, single-label, .local/.lan/…),
raw IP literals and plain http → a native sheet with the full URL, **Cancel is the default**; named https → opens only
right after a click or key press in the window (≤ 10 s), else the sheet. The guard keeps its stricter refusal in front.
(Tightened by S2.24: names that point here, other ports and a DNS lookup first; by S2.25: every link that is not one
of Capiz's own help links asks; by S2.26: only Capiz's exact fixed addresses count as its own links.)
Dev builds never open the browser: they record (`externallast`) and answer as if opened; sheets are answered by
`confirmanswer` (default No) and recorded (`confirmlast`).

**Files.** `shell.openPath` uses the guard's document allowlist in every mode (pdf, pictures, text/markdown/json/csv/
yaml, office documents, audio/video); web pages, archives/installers, scripts/apps, Finder aliases and unknown types are
refused with "Use Reveal in Finder". Symlinks resolved, only regular files/folders of this user, dev/inode re-checked
just before the open, folders others can write into refused; missing and refused give one generic answer. Files saved
through `dialog.saveFile` and `gateway.download` get a `com.apple.quarantine` mark (`originURL` optional on saveFile).
(Changed by S2.24: which refusals name the type, and how the mark is written.)

**WebRTC / microphone.** Off in every frame by default (WebKit preference + removal script + post-load probe). The
user can allow GPT-Live voice: `voice.webrtc.set {enabled}` (enabling shows a native confirm; stored in
`hs.native.voiceWebRTC`, a key page `storage.set/remove/clear` can't touch; applies at the next launch). Then
`__HS_BOOT.voiceWebRTC` is true and the preload replaces `RTCPeerConnection` in the main frame with a guard: a 20 s lease
from `voice.begin` (native, only right after a click), no ICE servers (`iceServers` must be empty), one session at a
time, remote SDP/candidates only on public addresses (no loopback/LAN/tailnet/link-local/ULA/mDNS), refusals reported;
subframes still have no WebRTC. `lib/voice-live.mjs` asks for the lease (`beginSession`). Microphone capture: only the
app page's main frame, only after a click (≤ 10 s); camera always denied.

**New native ops.** `security.status` → `{counters, total, recent[], webRTC, voiceWebRTCAllowed, devBuild, readOnly}`
(changed by S2.25: no counters or events any more; `security.showLog` opens them natively);
`security.report {kind:'csp'|'webrtc', directive?, blocked?, detail?}`; `voice.webrtc.set {enabled}` →
`{allowed, relaunchRequired}`; `voice.begin` → `{ok, allowed, gesture}`. `log` lines are one line each (control
characters escaped, ≤ 2 KB, `[page]` prefix). New harness actions: `confirmanswer yes|no`, `confirmlast`, `usergesture`,
`externallast`, `security`.

**Web.** Markdown goes through `sanitizeMarkdownHtml` (strict profile; Vivid adds its chart SVG and buttons) in chat,
kit viewers (`kit.markdown`) and replies; `sanitizeHtml` (defaults) stays for app-built markup only. The inline-image
token is private-use characters stripped from input and restored only outside tags. Markdown containers are
`contain: paint`. `lib/text-safety.mjs`: `revealInvisibles`, `stripInvisibles`, `describeCommand`, `copyPreview`
(approval cards, Vivid copy buttons, chat titles, artifact names). Approval cards: hidden characters shown as ⟦U+…⟧,
blank-line runs collapsed, line count + warnings, long commands collapsed with "Show all N lines" (Allow off until then),
multi-line or hidden-character commands offer only Approve once / Reject (extended by S2.24: Unicode spaces, long
whitespace runs, a box that overflows; by S2.25: classification by Unicode property, markers drawn as chips). Settings › Hermes on this Mac has a "Network
protection" card (counters, GPT-Live voice opt-in/out). Memory › Settings: `unavailable` with dependencies installed
reads "Not loading" (live-A3). Agents renamed outside Capiz: the open chat follows; removed: busy ends, toast, new chat;
added: per-agent pages reload at once (recheck3-2/3; an add made outside Capiz is noticed by the S2.24 served-list
check). System's Reveal buttons are disabled in the read-only test
(recheck3-4).

## S2.24 Security round 2 (sec-fix2, 2026-12-22)

Fixes for sec-recheck's rck-1..8. Evidence and tests: `tests/security/sec-fix2/NOTES.md`; threat model updated
(`analysis/security/THREAT-MODEL.md` §1, §5, §6, §8). What changed in the contract:

**Approval cards (`lib/text-safety.mjs`, `lib/prompt-card.mjs`; rck-1; the character lists below were replaced by
classification by Unicode property in S2.25).** `revealInvisibles` also marks every
non-ASCII space (U+00A0, U+1680, U+2000-200A, U+202F, U+205F, U+3000), characters that draw nothing (U+034F,
U+115F/1160, U+17B4/17B5, U+2800, U+3164, U+FFA0) and tag characters / supplementary variation selectors
(U+E0000-E007F, U+E0100-E01EF). A run of 3+ of the same marked character is one marker `⟦U+3000 ×500⟧`; a mixed run of
8+ is `⟦500 hidden: U+2000 U+2001 …⟧`; `count` is still the number of characters. New `collapseSpaceRuns(text)` →
`{text, unusual}`: a run of 20+ whitespace characters on a line becomes `⟦540 spaces⟧` or `⟦500 spaces: U+3000⟧`.
`describeCommand` → `{display, lines, multiLine, hidden, longWhitespace, onceOnly, needsExpand}`: `longWhitespace` is
any run of 20+ whitespace characters but line breaks (Unicode spaces included); `hidden` counts Unicode spaces too;
`onceOnly` = more than one line, hidden characters or a long whitespace run → the card offers only Approve once /
Reject. The card also gives "Show all" (Allow off until opened) to a command box that is **drawn** taller than it is
(checked after render, on every size change through `ResizeObserver`, and again when an Allow button is pressed: an
unopened overflowing box opens the gate instead of allowing). `copyPreview` → `risky` also for long whitespace runs
(`longWhitespace` added). `stripInvisibles` (titles) removes the new invisible set and turns Unicode spaces into plain
spaces; native `DisplayText` drops the same new characters. Strings: `exec_approval.command_hidden`, `…command_spaces`,
`…once_only` reworded (en).

**Browser opens (`SecurityRules.swift` `ExternalOpenPolicy`, `SecurityPolicy.swift` `ExternalOpener`; rck-2).** Before
a named https link opens without a sheet: (1) names under `AddressClass.localResolvingDomains` (nip.io, sslip.io,
xip.io, nip.direct, localtest.me, lvh.me, vcap.me, lacolhost.com, localh.st, local.gd, traefik.me, fuf.me, rbndr.us,
1u.ms, rebind.it, rebind.network, lock.cmpxchg8b.com) → sheet; (2) any explicit port but 443 → sheet; (3) Capiz
resolves the name off the main thread (`AddressClass.lookup`, every address family, 3 s limit): any non-public address
→ sheet naming it; no answer → sheet ("could not check"); public only → opens if there was a click in the last 10 s
(the gesture counts from the request, not from when the lookup returns). Read-only guard: (1) and (2) refused in
`evaluateExternalOpen` (rules `local`, `port`); (3) non-public or no answer → refused (`checkExternalLookup`, rule
`lookup`, counted as refusedNative). The proxy's pre-connect check (`nonPublicResolution`) now uses the same
all-families lookup. New dev harness action `dnsfake {host, addresses[]}` (`hs-dev.sh dnsfake [host [addr…]]`; no
addresses = the name does not resolve; no host = clear): answers the lookup in tests, so they never query DNS.

**Saved files (`QuarantineMark` in `SecurityRules.swift`; rck-3).** The mark is the `com.apple.quarantine` extended
attribute written directly (`setxattr`, no symlink follow): `0081;<hex seconds>;Capiz;` with no event id. The
LaunchServices route used before added a row to `~/Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2`
for every save (outside the project folder); now only the file changes. `originURL` is accepted and ignored (no
"downloaded from" detail in the Gatekeeper dialog).

**`shell.openPath` answers (rck-4).** Refusals decided by the extension alone (web pages, archives/installers,
apps/scripts: `OpenPathRules.refusedTypeByName`) are answered from the path string as the page gave it, before anything
looks at the disk, with the type-specific "doesn't open … directly. Use Reveal in Finder" message. Every refusal that
depends on the disk (package, alias, unknown or no extension, executable, the type found after resolving a symlink,
not a plain file of this user, changed between check and open) and a missing path get the one generic answer ("can't
open this item … If it's there, use Reveal in Finder and open it yourself"); the specific reason goes to SecurityLog
only. Folders and allowed documents still open (visible to the user).

**Proxy paths (`NetworkPolicy.hasUnsafePath`; rck-5).** A public request whose path (as sent) has a `.` or `..`
segment, plain or percent-encoded (also double-encoded), an encoded `/` or `\` inside a segment, or a raw `\` is
refused (403, `proxy blocked` in SecurityLog) before the method/port/path rules; the same for image-marked requests,
image-only hosts and redirect targets. Note: the per-launch nonce stops markup (element loads, frames, navigations);
script running in the page can read it (e.g. by hooking `Headers.prototype.set`) — such script already has the bridge
(THREAT-MODEL §8), so the network policy, not the nonce, is the boundary for it.

**Agents changed outside Capiz (`lib/gateway-native.mjs`; rck-6).** `startStudioServedListWatch()` (started at module
load in Capiz): every `SERVED_LIST_CHECK_MS` (20 s) while the page is visible, and on window focus /
visibilitychange (at most every 5 s), `checkStudioServedList()` runs one `gateway.identify {refresh:true}` (control
socket only, no gateway request). A changed served list or listener starts `rediscoverStudioGateway({force:true})`,
which emits `hs:gateway-rediscovered` with `added` / `removed` as before; an unchanged list emits nothing. Expect about
3 identify calls a minute more on the control socket (the read-only tour saw 89 instead of 44).

**Starting Hermes (`GatewayService.runCLI`; rck-7).** The CLI runs as `/bin/bash -c '<prelude>' <cli> <args…>` where
the prelude defines `dirname` and `readlink` as functions calling `/usr/bin/dirname` / `/usr/bin/readlink` (not
exported) and sources the CLI (`. "$0"`: same `$0`, same arguments, its `exec` replaces the shell). PATH is unchanged
(Hermes copies it into the gateway's launchd job). `cli` must be absolute.

## S2.25 Security round 3 (sec-fix3, 2026-12-22)

Fixes for sec-recheck2's leftovers rck2-1..3. Evidence and tests: `tests/security/sec-fix3/NOTES.md`; threat model
updated (`analysis/security/THREAT-MODEL.md` §1, §5.4-§5.6, §5.8, §6, §7, §8).
What changed in the contract:

**Suspicious characters by Unicode property (`lib/text-safety.mjs`; rck2-1).** No list of known characters any more. A
code point is suspicious when it is `\p{Cc}` (but tab and line feed), `\p{Cf}`, `\p{Co}`, `\p{Cn}`, `\p{Cs}` (lone
surrogate), `\p{Zl}`, `\p{Zp}`, `\p{Zs}` (but U+0020), `\p{Default_Ignorable_Code_Point}`, `\p{Bidi_Control}`, or
U+2800 / U+1D159 (S2.26 adds U+FFFC / U+16910); combining marks five or more deep on one character count too. `compileClasses(RegExpImpl)` builds the
classes (fallback without property escapes: everything outside printable ASCII, fail closed); `UNICODE_PROPERTY_CLASSES`
says which is in use; `isSuspiciousCodePoint(cp)`. `revealInvisibles` / `hasInvisibles` / `stripInvisibles` /
`copyPreview` use it (same return shapes; titles turn Zs/Zl/Zp into one space and drop the rest, tab and line feed
stay). New `revealSegments(text)` → `{text, count, segments}` and `describeCommand(...).segments`: `[{text, chip}]`,
where chip segments are markers Capiz wrote. Padding: a run of blank characters of any kind (ASCII/Unicode spaces,
tabs, separators, with suspicious characters in between) of 20+ characters or 20+ columns (tab = 8) is one marker
(`⟦540 spaces⟧`, `⟦500 spaces: U+3000⟧`, `⟦120 spaces: TAB⟧`, `⟦540 blank or hidden: TAB U+206A⟧`); a line whose blank
runs of 2+ add up to 40 columns is padded as a whole (each such run becomes a marker, `longWhitespace` true).
`onceOnly` = multi-line, any suspicious character or padding. `collapseSpaceRuns` now also marks suspicious characters.
New `tools/unicode-suspicious-table.mjs` prints the expected table from node's own Unicode data (independent
implementation; used by the node tests and the guard test runner).

**Approval card (`lib/prompt-card.mjs`, `lib/agent-prompt-card.css`; rck2-1).** Markers are drawn as chips
(`span.agent-prompt-chip`: amber tint, border, bold); a "⟦…⟧" typed into a command stays plain text. Diff lines use
`revealSegments` (chips too; the clipped-line note is a chip). The command box and the diff draw tabs 8 wide
(`tab-size: 8`). Strings unchanged.

**Native mirror (`SecurityRules.swift`; rck2-1).** `UnicodeSafety.isSuspicious(scalar)` (Swift Unicode properties, same
rule), `UnicodeSafety.flags` (stacked marks), `DisplayText.strippingInvisibles` built on it (Zs/Zl/Zp → space; controls,
tab and line feed removed), new `DisplayText.singleLine` (breaks/tabs → space) for notification titles and context-menu
titles/headers; notification bodies are cleaned line by line. `SecurityLog.clean` escapes every suspicious character as
`\u{X}`.

**Security log stays native (`NativeBridge.swift`, `SecurityPolicy.swift`, `native/gateway-panel.mjs`; rck2-2).**
`security.status` → `{blockedLog: 'native', webRTC, voiceWebRTCAllowed, devBuild, readOnly}`: no counters, totals or
events for page script. New op `security.showLog` → `true` (only within 10 s of a click in the window, else refused):
native code shows the counts and the latest 12 events in a sheet (`SecurityLogSheet`); dev builds record it for the
harness instead (`confirmlast`, kind `security-log`, the text as `message`). Settings › Hermes on this Mac › Network
protection: the "Blocked this session"/"Latest" rows are gone; button "Show blocked attempts…". `shell.openPath` and
`shell.reveal`: every refusal (missing path included, guard refusals too) is noted once in SecurityLog and answered no
sooner than `openRefusalDelay` (150 ms) after the request (`NativeBridge.refuseOpen`); answers unchanged. Dev builds
record an allowed open/reveal for the harness instead of handing it to another app or Finder (`DevHarness.recordOpen`;
new harness action `openlast`, `hs-dev.sh openlast`), and answer `true` as before.

**Browser opens (`ExternalOpenPolicy` in `SecurityRules.swift`; rck2-3).** `afterLookup(url:_:)` replaces
`afterLookup(host:_:)`: after a public-only lookup only `isFirstPartyLink(url)` opens (with a click in the last 10 s, as
before): `firstPartyLinks` = `hermes-agent.nousresearch.com` under `/docs` (exact host, https, port 443, segment
boundary, no unsafe path). Every other link (chat links, target=_blank, `shell.openExternal` from any page: provider docs,
Market docs, MCP sign-in, connection portals, Telegram links, Library/Tools links) asks with
`untrustedLinkReason(url)` ("came from Hermes or a website … Site: <host>") and the full URL, Cancel default;
`embeddedLocalTarget(url)` adds a line when the link's path/query/fragment names a local address (percent-decoded up to
twice). Capiz never fetches the link itself. The read-only guard is unchanged (it refuses local targets before this).
Expect a sheet (in dev builds: `confirmanswer`/`confirmlast`) wherever a test opened a public link without one.
(Changed by S2.26: `firstPartyLinks` is gone; `firstPartyURLs` holds exact addresses.)

## S2.26 Security round 4 (sec-fix4, 2026-12-22)

Fixes for sec-recheck3's findings rck3-1..6. Evidence and tests: `tests/security/sec-fix4/NOTES.md`; threat model
updated (`analysis/security/THREAT-MODEL.md` header, §1, §5.4-§5.6, §6, §7, §8).
What changed in the contract:

**Characters that draw nothing (`lib/text-safety.mjs`, `SecurityRules.swift`; rck3-1).** U+FFFC OBJECT REPLACEMENT
CHARACTER and U+16910 BAMUM LETTER PHASE-D NGKEURI join U+2800 / U+1D159 as suspicious (`GLYPHLESS_CODE_POINTS`;
`UnicodeSafety.extraBlanks`; `tools/unicode-suspicious-table.mjs`), and all four count as blank in padding runs
(`⟦3000 spaces: U+FFFC⟧`). They were the only two of the 159,343 unmarked code points that leave no ink in the card's
font in the app's WebKit; after the fix the same exhaustive scan finds none. New options: `describeCommand(command,
{ blank })` and `revealSegments(text, { blank })` take a Set of one-character strings to treat the same way; new
`inkCheckCandidates(text, max)` lists the distinct non-ASCII, unmarked characters of a text. The approval card checks
those characters in the command box's real font with a canvas (`checkInk`: 16 px, each character clipped to its own
cell, alpha > 40 = ink; cached per font once web fonts have loaded; re-checked on `document.fonts` `loadingdone`) and
rebuilds with any that draw nothing marked; more than 2,048 distinct characters → the "Show all" step and once only.

**Allow needs the whole command on screen (`lib/prompt-card.mjs`, `lib/agent-prompt-card.css`; rck3-2).** "Show all"
no longer unlocks Allow by itself. Allow (every non-Reject choice) works only once every part of the command box has
been on screen: the part visible now (clipped by every clipping ancestor and the window; nothing while the document is
hidden) is recorded in the box's content coordinates as the person scrolls (`scroll`, `resize`, `visibilitychange`,
IntersectionObserver, ResizeObserver), and the buttons and a new note (`span.agent-prompt-scroll-hint`, string
`exec_approval.command_scroll_first`) are switched in place (`syncAllow`, no rebuild). A change of the box's width or
scroll height (reflow) resets what was seen. Pressing Allow re-checks (`allowReady`). A rebuilt card keeps the box's
scroll position. An opened box takes keyboard focus (`tabIndex 0`). Any command that needed "Show all" (long, overflowing
or too many distinct characters to check) offers only Approve once (`offeredChoices`). An edit approval's diff box
(14em, scrolls; edits were already once only) follows the same rule (`watchedBox`, string
`exec_approval.edit_scroll_first`; closing its `<details>` hides it). Without a layout engine (node tests) the old
behaviour stays. `exec_approval.once_only` reworded.

**Look-alike characters (`lib/text-safety.mjs`, new generated `lib/unicode-lookalikes.mjs`; rck3-3).** Characters that
look like shell punctuation (`` ' " ` # ; | & $ \ / ( ) = - < > ``) are marked wherever they stand (`⟦ʼ U+02BC⟧`,
`⟦＃ U+FF03⟧`, `⟦♯ U+266F⟧`); letters or digits of another script (or fancy Latin forms) that look like Latin ones are
marked in a word that also has ASCII letters or digits (`githubuserc⟦о U+043E⟧ntent`) or when every letter of the word is
such a look-alike and the token has ASCII letters (`⟦соса U+0441 U+043E U+0430⟧.com`). Plain one-script text (Greek,
Cyrillic, CJK, accents, emoji, Hebrew) is untouched. `describeCommand` adds `lookalikeSyntax`, `lookalikeLetters`,
`lookalikes`; `onceOnly` includes them; `copyPreview` adds `lookalikes` and counts them as risky; new exports
`shellLookalikeOf(cp)`, `isLetterLookalike(cp)`, `countLookalikes(text)`. Card warnings `exec_approval.command_lookalike_syntax`
/ `…_letters`. The table is generated by `tools/unicode-lookalikes.swift` from this Mac's ICU (UTS #39 confusables via
`uspoof_getSkeleton`, NFKC compatibility forms, 7 curated characters; confusables only count in Latin/Common/Inherited
Script_Extensions); `build.sh` compiles it and stops when the committed table differs (`--check`; refresh with `--write`).

**Capiz's own links (`SecurityRules.swift`, `SecurityPolicy.swift`, `AppDelegate.swift`, `ReadOnlyGuard.swift`;
rck3-4).** `ExternalOpenPolicy.firstPartyURLs` = exactly `https://hermes-agent.nousresearch.com/docs` (Help menu) and
`…/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser` (the page's `#webappDocsLink` /
`WEBAPP_DOCS_URL`); `isFirstPartyLink` compares the whole address (no query, port, user or embedded local target).
Every other link under `/docs` asks like any other. The Help menu opens through `ExternalOpener.openStudioLink(url, via:
"help")` (dev builds record it). Under the read-only guard, a link whose path, query or fragment names a local address
is refused outright (rule `embedded`).

**Opening and revealing files (`NativeBridge.swift`, `SecurityPolicy.swift`; rck3-5, rck3-6).** `shell.openPath` and
`shell.reveal` need a click: each activation in a Capiz window (mouse button released, key pressed, native menu item
chosen, harness `usergesture`) allows exactly one of them within 10 s (`UserIntent.takeActivation`, rule
`ActivationRule`), checked before anything looks at the disk; otherwise the answer is always "Capiz opens and
shows files only right after you click." after the usual 150 ms. `safeLocalItem` now enforces the owner rule its comment
promised (the item must belong to this user). Under the read-only guard, open/reveal refusals get the same answers as in
a normal launch (the by-name answer for types refused by name, otherwise the generic one); the guard's reason goes to
SecurityLog and its counters. Pages that open or reveal must do it from the click handler (all current callers do: Open /
Reveal in Finder buttons, artifact cards, Library, Skills, System, logs); a second call after the same click is refused.


## S2.27 Security round 5 (sec-fix5, 2026-12-22): the strict rule

Fixes for sec-recheck4's rck4-1..4. Evidence and tests: `tests/security/sec-fix5/NOTES.md`; threat model updated
(`analysis/security/THREAT-MODEL.md` header, §1, §5.4, §5.5, §7 rule 10, §8, §9). What changed in the contract:

**The strict rule (approval cards; ends the look-alike arms race).** In an approval card EVERY character outside
printable ASCII (U+0020-U+007E; tab and line feed are handled as before) in the command, an edit's file path, every diff
line and the request's description is drawn marked, and any such character makes the card offer only **Approve once /
Reject**. The decision depends on no list: `describeCommand(...).nonAscii > 0` → `onceOnly` (also `visibleNonAscii`,
`listedShell`, `listedLetters`); new `revealSegments(text, { strict: true, oneLine })` → adds `nonAscii`,
`lookalikeShell`, `lookalikeLetters` (`oneLine`: tab, line feed and CR are ⟦TAB⟧/⟦LF⟧/⟦CR⟧ chips, for a path); new
exports `isPrintableAscii(cp)`, `countNonAscii(text)`. Segments gain a third kind, **mark segments** `{ text, chip:
false, mark: true, codePoints: ['U+0430', …], lookShell, lookLetter, shellTargets }`: source characters drawn as
themselves (a combining mark after an ASCII character takes that character into its mark). Hidden characters keep their
chip segments; look-alike chips (`⟦ʼ U+02BC⟧`, word rule) stay as an extra explanation. `display` is unchanged for
marks (they hold the raw characters). `collapseSpaceRuns`, `copyPreview`, `revealInvisibles` and titles are unchanged
(not approval surfaces).

**Card (`lib/prompt-card.mjs`, `lib/agent-prompt-card.css`).** Marks are `span.agent-prompt-nonascii` (dashed violet
border, tint, wavy underline; `role="img"`, `title` = `aria-label` = "<chars>: not plain ASCII (U+…)." plus "Looks
like the shell character '…" / "Looks like a Latin letter or digit…" from the table; `dir="ltr"`, `unicode-bidi:
isolate`). The command box (`dir="ltr"`, `direction: ltr; unicode-bidi: isolate`, was `plaintext`), diff rows, the new
`span.agent-prompt-path` and `span.agent-prompt-reason` are drawn strictly left to right. The description is rendered
through the strict rule (was raw text); a non-ASCII or hidden character there also makes a command once only
(`describe(entry).reason`). **rck4-4:** the diff box's `<summary>` is now `t('exec_approval.edit_title')` + `': '` +
`span.agent-prompt-path` (strict, one line), never the raw path. Edit approvals get warnings too (hidden characters and
non-ASCII in path, diff or description; edits were already once only). Capiz's own text in the diff (a gap row's "…",
the "…" buildEditDiff adds to a clipped line) is not source text: it is neither marked nor counted. Strings: new `exec_approval.command_non_ascii`
(plural), `exec_approval.mark_label`, `exec_approval.mark_looks_shell`, `exec_approval.mark_looks_letter`,
`exec_approval.mark_looks_shell_some`, `exec_approval.mark_looks_letter_some`; reworded (now plural, "{count} of them …",
counted wherever they stand) `exec_approval.command_lookalike_syntax` / `_letters`, and `exec_approval.once_only`.
**rck4-2:** the word rule's tokens no longer end at a quote, so a quoted or variable-held look-alike word
(`https://"аррӏе".com`, `H='аррӏе'; … $H.com`) gets the same amber chip as a bare one; the warning counts look-alikes
anywhere.

**Native mirror (`SecurityRules.swift` `StrictText`, `NativeBridge.swift` `notify`, `sidepanel.js`).** The page's
approval notice now sends `kind: 'approval'` (clarify notices `kind: 'clarify'`); for `kind: 'approval'` native code
shows the title and body through `StrictText.marked`: every scalar outside printable ASCII (tabs and line breaks
included) becomes a visible marker (`⟦U+0430 U+0440⟧`, `⟦U+00A0 ×3⟧`, mixed runs capped at 6 names `… +N`); the marker
brackets are themselves non-ASCII, so a literal "⟦" in the text is marked (`⟦U+27E6⟧`). Dev builds keep the shown title
and body of the last approval notice in memory for the harness: `notifylast` → `approvalNotice {title, body, at}` (also
when the notice is suppressed because the window is in front). Other notices are unchanged.

**Activations (`SecurityPolicy.swift` `UserIntent`, `SecurityRules.swift` `ActivationRule`; rck4-3).** One open/reveal
per activation as before, but only real activations count: a mouse button released in a Capiz window; Return (36),
keypad Enter (76) or Space (49) without auto-repeat, without Command/Control/Option and not while a text field or editable
area has focus (`ActivationRule.keyActivates`; `UserIntent.textInputFocused(in:)` = the first responder has an input
context, which WebKit gives only while an editable element is focused); and a chosen native menu item
(`NSMenu.didSendActionNotification`, which covers keyboard shortcuts; `menu.popup` choices still mark it too). Typing,
held keys, Tab, arrows and Escape are still user input for `UserIntent.recent` (microphone, link opens) but not
activations. New read `UserIntent.hasActivation(_:)` (takes nothing). Keyboard users: Tab to the button, then Space or
Return (works as before).

**Dev harness (dev builds only).** New actions `keyevent` (`{keyCode, characters, repeat, modifiers}`: a synthetic
keyDown + keyUp posted into this app's own event queue with `NSApp.postEvent`, so it passes UserIntent's local monitor
and then reaches the focused element; answers `{activation, textInput}`) and `keyprobe` (`{textInput, firstResponder,
activation}`); `tools/hs-dev.sh keyevent <keyCode> [chars] [repeat] [mods]` / `keyprobe`. Nothing system-wide.

**Usability cost (by design):** any approval with a character outside plain ASCII (accents,
non-Latin words, emoji, curly quotes, CJK paths, non-English diffs) shows marks and a warning and can only be approved
once (no "This chat"/"Always"); plain-ASCII commands are unchanged. Approval notices show non-ASCII text as code points.

## S2.28 Security round 6 (sec-fix6, 2026-12-22): Hermes' display markers; show it all or reject it

Fixes for sec-recheck5's rck5-1..6. Evidence and tests: `tests/security/sec-fix6/NOTES.md`; threat model updated
(`analysis/security/THREAT-MODEL.md` header, §1, §5.4, §5.5, §7 rule 10, §8, §9).
What changed in the contract:

**Hermes' display markers (`lib/text-safety.mjs`; rck5-1, rck5-2).** Hermes 1.0.7 rewrites every approval command and
description before Capiz gets them (`redact_approval_display(force=True)`): secrets become `[REDACTED PRIVATE KEY]`,
`***`, `abcdef...wxyz` or `«redacted…»` (its rules can swallow shell code with them), hidden characters become ASCII
escapes (`\u202e`, `\x1b`, `\U000e0041`, `\r`). New export `countHermesMarkers(text)` → `{ redactions, escapes }`
(redactions: `[REDACTED…` / `«redacted` in any case, runs of 3+ `*`, runs of 3+ `.`; escapes: `\uXXXX`, `\UXXXXXXXX`,
`\xXX`, `\r`). `describeCommand` adds `redactions`, `escapes`, and `onceOnly` includes them; its `segments` gain a fourth
kind, **flag segments** `{ text, chip: false, flag: 'redacted' | 'escape', codePoint }` (only plain-text segments are
split; marks and chips stay). `revealSegments(text, { hermes: true })` (the card uses it for the description only; an
edit's path and diff arrive raw and are never searched) adds the same counts and flags. Text the agent typed with the
same shape is flagged the same way (Capiz can't tell them apart).

**Card (`lib/prompt-card.mjs`, `lib/agent-prompt-card.css`).** Flags are `span.agent-prompt-flag.is-redacted` (red solid
border, wavy underline) / `.is-escape` (amber dashed), `role="img"`, `title` = `aria-label` =
`exec_approval.flag_redacted` / `exec_approval.flag_escape` (`{text}`, `{code}`), `dir="ltr"`, isolated. Warnings
`exec_approval.command_redacted` and `exec_approval.command_escapes` (plural, counted over command + description) come
first; any flag makes the card once only (`describe(entry)`, `describeReason(entry)`). **Show it all or reject it
(rck5-5, rck5-3):** `cannotShowAll(entry)` → `offeredChoices` returns only `deny`, with `exec_approval.command_too_long`
(`{max}`) / `exec_approval.edit_too_long` (`{rows}`, `{chars}`) / `exec_approval.edit_paths_too_long` (`{chars}`,
`{count}`) and `exec_approval.deny_only`. The old `exec_approval.command_truncated` / `edit_truncated` strings are no
longer used. Diff: `buildEditDiff(old, new, { maxLines: MAX_DIFF_ROWS, maxLineLength: Infinity })` (every line whole);
`describeEdit` is cached per edit object and returns `files`, `tooLong`, `pathsCut`, `cut`. An edit of several files has
the summary `exec_approval.edit_files_title` (`{count}`) and one `.agent-prompt-diff-row.is-file` per file at the top of
the diff box (`.agent-prompt-file-label` = `exec_approval.edit_file_row` + `span.agent-prompt-path`, strict, one line),
inside the box the Allow gate watches; a single file keeps `summary` + `span.agent-prompt-path`. **Layout:** a field with
more than 128 marked pieces gets `is-dense` (`line-break: anywhere`): WebKit's layout of a long run with no break
opportunity over thousands of inline marks is quadratic (an agent could freeze the window). Strings: new
`exec_approval.command_redacted`, `command_escapes`, `flag_redacted`, `flag_escape`, `command_too_long`, `edit_too_long`,
`edit_paths_too_long`, `deny_only`, `edit_files_title`, `edit_file_row`; reworded `exec_approval.once_only`.

**Normalising (`lib/gateway-prompts.mjs`).** New exports `MAX_COMMAND_CHARS` (100,000: the command is kept whole up to
here; `commandTruncated` when longer), `MAX_EDIT_PATH_CHARS` (4,096), `MAX_EDIT_PATHS` (200), `MAX_DIFF_ROWS` (1,000),
`MAX_EDIT_CHARS` (200,000, now exported). `normalizeEdit` adds `files` (every entry of Hermes' authoritative `paths`, plus
`path` when it is neither one of them nor their `", "` join; each whole up to MAX_EDIT_PATH_CHARS) and `pathsCut`; `path`
stays (the single file, or the display string). `splitLines` (diffs) splits at `\n` only: a CR stays in its line and is
drawn as a ⟦CR⟧ chip (rck5-4; Windows line endings show one chip per line). Other fields keep MAX_FIELD_CHARS (20,000).

**Activations (rck5-6, documentation).** `ActivationRule.keyActivates` is unchanged; stated exactly: Return / keypad Enter
/ Space count whenever no text field or editable area has focus, which includes nothing focused (the page body): native
code can't tell that from a focused button, and page script could focus a button of its own anyway (comments in
`SecurityPolicy.swift`, `SecurityRules.swift`; THREAT-MODEL §5.4, §8).

## S2.29 Security round 7 (sec-fix7, 2026-12-22): silent-redaction sites; no "Always" for risky requests by default

Fixes for sec-recheck6's rck6-1 (medium) and rck6-2 (low). Evidence and tests: `tests/security/sec-fix7/NOTES.md`;
threat model updated (`analysis/security/THREAT-MODEL.md` header, §1, §5.5, §7 rule 10, §8, §9).
What changed in the contract:

**Sites (`lib/text-safety.mjs`; rck6-1).** Hermes 1.0.7 can delete a secret value with its quotes and line breaks and
leave no marker (`mask_secret` returns "" for a value made only of control characters; `_mask_flag_value` removes the
value span, quotes included). New exports: `findHermesSites(text)` → `[{ at, kind, key }]` (sorted UTF-16 offsets where
the deleted value would have been; one per position within two characters; `kind` ∈ `flag`, `argv`, `login`, `azure`,
`empty`, `auth`), `countHermesSites(text)`, `foldForSites(text)` (ASCII A-Z lowercased, U+0130/U+0131 → i, U+017F → s,
U+212A → k: Python IGNORECASE's extra matches, same length), `SITE_KEY_WORDS`, `SITE_CHIP_TEXT`
(`⟦Hermes may have hidden text here⟧`), `HERMES_SITE_PATTERNS` (the rules as data: kind, regex source, key group, tail;
the native mirror's parity test compares against it). Rules: a secret-flag name exactly as Hermes matches it
(`_CLI_SECRET_FLAG_NAMES` + its left-boundary rules; not when a quote follows, that is the argv form), a quoted argv flag
item, every `-p` after `docker|podman|nerdctl login` (and its argv form), an Azure key, a key holding a secret word
followed by `=` or `:` and an empty value (bare, quoted, escaped at any depth), a cookie assignment whose bare value is
gone, an Authorization header whose visible value is not a reference or a Hermes marker; a site right before a Hermes
marker (`***`, `[REDACTED`, `«redacted`, `abcdef...wxyz`) is left to that marker's flag. `describeCommand` adds `sites`
(the larger of the whole-text count and the chips placed) and `onceOnly` includes `sites > 0`; `revealSegments(text,
{ hermes: true })` adds `sites`. Segments gain **site chips** `{ text: SITE_CHIP_TEXT, chip: true, site: kind, key }`,
inserted into plain-text segments only (after `flagHermesMarkers`). Linear: keys and backslash runs are taken atomically
(`(?=(X))\N`), bounded scans are ASCII-only, a 100,000-character adversarial command takes milliseconds.

**Card (`lib/prompt-card.mjs`, `lib/agent-prompt-card.css`).** A site chip is `span.agent-prompt-chip.is-site` with
`t('exec_approval.site_chip')`, `role="img"`, `dir="ltr"`, `title` = `aria-label` = `exec_approval.site_label`
(`{key}`); CSS: amber 1.5px solid border, tint, italic UI font, wavy underline. Warning `exec_approval.command_sites`
(plural, command + description) comes first; a site in the description makes the card once only (`describeUncached`).
**rck6-2:** `cannotShowAll(entry)` is also true for `entry.descriptionTruncated` → Reject only, note
`exec_approval.description_too_long` (`{max}`) after the description.

**Risky requests (`lib/approval-policy.mjs`, new; `lib/gateway-prompts.mjs`; defence in depth).** `normalizeApprovalPrompt`
adds `riskKeys` (Hermes' `pattern_key` / `pattern_keys`, cleaned, unique, at most 32), `riskFlagged` (`riskKeys.length > 0`
or a non-empty description: the session-authority socket drops the keys and sends the danger class as the description),
`description` kept up to new export `MAX_DESCRIPTION_CHARS` (20,000) and `descriptionTruncated`. `approval-policy.mjs`:
`approvalPolicy()` → `{ offerAlwaysRisky }` (false until native code says otherwise), `setApprovalPolicy({ offerAlwaysRisky })`
(only `true` turns it on), `onApprovalPolicyChange(fn)` (the card redraws), `riskyNarrowsChoices(entry, policy)`,
`textOnceOnly(entry)`, `rejectOnly(entry)`, `choiceAllowed(entry, choice, policy)`. `offeredChoices` drops
session/always when `riskyNarrowsChoices(entry)`; the note is `exec_approval.risky_once_only` when only that rule applied,
else `exec_approval.once_only` (reworded: "a secret it replaced or removed"). `buildSignature` includes the policy.
**Controller (`lib/prompt-controller.mjs`):** `answerApproval` returns `{ ok: false, reason: 'not-offered' }` unless
`choiceAllowed(entry, choice)` (choice read trimmed and lower case, like the reply builders): the card offers a subset of
it, so its buttons always pass.

**Native (`NativeBridge.swift`, `SecurityRules.swift`).** New op `approvals.policy.set {offerAlwaysRisky}` → `{offerAlwaysRisky}`:
turning it on asks with `ConfirmPrompt` (kind `approvals-always`; the dev harness answers with `confirmanswer yes|no`,
default No) and is refused under the read-only guard; turning it off doesn't ask. Stored as
`hs.native.approvalsOfferAlwaysRisky` (native-only: `storage.set` filters `hs.native.*`). `security.status` adds
`offerAlwaysRisky`. `HermesSites` mirrors `findHermesSites` (same pattern sources; ICU gets `(?=(X))\N` as `(?>(X))`,
`icuSource`), `HermesSites.find(text)` → `[Site(at, kind)]`, `HermesSites.marked(text)`: the approval notice body with
`⟦Hermes may have hidden text here⟧` at each site and every piece between through `StrictText.marked`
(`notify` with `kind: "approval"`). Guard tests: `sec7-tests.swift` (examples, source parity with `HERMES_SITE_PATTERNS`,
the same sites on the 69,625-text fixture `tests/security/sec-fix7/tests/hermes-sites-fixture.json`, linear on long
input). Regenerate the fixture with `tests/security/sec-fix7/node/make-fixture.mjs` after changing a rule.

**Page wiring.** `native/boot.mjs` reads `security.status` once at start and calls `setApprovalPolicy`; `native/gateway-panel.mjs`
(Settings › Hermes on this Mac › Network protection) shows the fact "“Always” for risky commands", an explanation, and
the buttons "Offer “Always” for commands Hermes marks as risky…" (`data-hs-security="risky-on"`, hidden in the read-only
test) / "Stop offering “Always” for risky commands" (`risky-off`). Strings: new `exec_approval.site_chip`, `site_label`,
`command_sites`, `risky_once_only`, `description_too_long`; reworded `exec_approval.once_only`.

**Usability cost (by design):** with Hermes 1.0.7 every command approval carries a danger class,
so by default every command approval offers only Approve once / Reject (turn the setting on to get "This chat"/"Always"
back for cards without warnings); commands with a secret-flag name (`psql --password`, `docker build --secret`,
`openssl -pass`), an empty secret value or an Authorization header without a `$VARIABLE` are flagged and once only even
when nothing was hidden; descriptions over 20,000 characters can only be rejected.

---

# Part 3. Stage 3 — direct chats, rooms, agent card, composer and the Mac extras (merged by s3-integ, 2026-12-23)

Merged from DESIGN-3 §11-§13, EXTRAS §E7 and every Stage 3 unit's NOTES (`tests/stage3/<label>/NOTES.md`: s3-kit,
s3-model, s3-native1, s3-mock, s3-motif, s3-core1, s3-sidebar, s3-card, s3-native2, s3-core2, s3-composer, s3-rooms,
s3-native3, s3-core3, s3-adopt, s3-native4, their `-fix` passes and the four wave checks). Where Part 3 differs from
Part 1 or Part 2 it is current. The design is `analysis/stage3/DESIGN-3.md` and `analysis/stage3/EXTRAS.md`; this part
records what was built, what changed from the design and what other code and tests rely on. Low gaps and open questions
are in `tests/stage3/LEFTOVERS.md`, not here.

Contents: S3.1 Where things live · S3.2 Flags and page classes · S3.3 Layout slots, density and boot order ·
S3.4 `window.__hsApp` (Stage 3) · S3.5 Page events · S3.6 `window.__hsTeam` · S3.7 Composer view · S3.8 Commands
(native → page) · S3.9 Native ops (page → native) · S3.10 Drag and drop, capture and Quick Look · S3.11 Notifications
and `app.status` · S3.12 Unsaved changes · S3.13 Kit additions · S3.14 Strings · S3.15 Read-only guard (Stage 3) ·
S3.16 Real-input rules · S3.17 Dev harness · S3.18 Tests and static rows · S3.19 Not built (by design or deferred).

## S3.1 Where things live

- **Team modules** `Web/studio/team/` (loaded by `native/boot.mjs` `TEAM_MODULES` one at a time after `studioUi`
  settles: shelf, switcher, rooms-list, agent-card, room-bar, room-details, room-sheets; `<html data-hs-team=
  ready|partial>`): `shelf.mjs` (direct chats shelf, `modalDialogOpen()`, `registerTeam`), `switcher.mjs` (⌘J palette,
  New chat ▾), `rooms-list.mjs` (Rooms group), `agent-card.mjs` (+`card.css`), `room-bar.mjs` (room bar + the shared
  room reader), `room-details.mjs` (inspector), `room-sheets.mjs` (New room, Room settings), `identity.mjs` +
  `picture.mjs` (F2, pure: `resolvePicture`, `normalisePicture`, `renderMonogramPng`), `sidebar.css`, `rooms.css`,
  strings `strings-sidebar.mjs` / `strings-card.mjs` / `strings-rooms.mjs`. Team modules import only `studio/*.mjs`,
  `lib/*.mjs` and `studio/team/*`.
- **Native web** `Web/native/`: `composer.mjs` (+`composer.css`, `composer-strings.mjs`), `extras-panel.mjs`
  (Settings › Desktop, +`extras-strings.mjs`), `layout.mjs` (slots, density, ⌥⌘1…6, New chat ▾ wrapper,
  `#hsChatsScroll`), `studio.css`.
- **Pure lib** `Web/lib/`: `team-model.mjs`, `agent-identity-write.mjs` (CAS identity save), `composer-capsule.mjs`,
  `room-recipients.mjs`, `notify-text.mjs` (shared with `NotifyText.swift` through `tests/stage3/fixtures/
  notify-text.json`), `quick-ask-runner.mjs`, `studio-core-strings.mjs` (`tStudio`). `lib/pet-avatar.mjs` and
  `lib/pet-animation.mjs` are imported by no Web module (kept only for `security/sec-fix/tests/content-surfaces.test.mjs`).
- **Capiz kit** `Web/studio/kit.mjs`, `kit.css`, `icons.mjs`, `contrast.mjs`, `dirty.mjs` (registry); `_kit` gallery
  has a Stage 3 tab.
- **Swift** `Sources/App/`: `NotifyText.swift`, `NotifyGate.swift`, `Notifier.swift`, `ExtrasSettings.swift`
  (`hs.native.extras.v1`, `AppStatusIntake`), `AppLifetime.swift` (quit/close modes, unsaved check, `AlertPresenter`),
  `HotkeySpec.swift`, `HotkeyService.swift`, `QuickAskModel.swift`, `QuickAskPanel.swift`, `StatusMenuModel.swift`,
  `StatusItemController.swift`, `DropPolicy.swift`, `DropIntake.swift`, `StudioWebView.swift`, `CaptureService.swift`,
  `CapturePreviewSheet.swift`, `CaptureRetention.swift`; edited `NativeBridge.swift`, `AppDelegate.swift`,
  `MainWindowController.swift`, `AttachmentStore.swift`, `AppPaths.swift`, `NetworkPolicy.swift` (petdex hosts out),
  `DevHarness.swift`. Frozen and unchanged: the approval-card files and the security Swift files (static row N4-f).
- **Mock** `tools/mock-gateway/stage2/rooms.py` (groups.* with 1.0.7 shapes, room driver, admin `rooms …`), the team
  fixture (`--admin "agents team"`), `HERMES_MOCK_TAG_ROOT=data/mock/s3`.

## S3.2 Flags and page classes

| Flag (Capiz storage `hs.studio.flags.*`) | Page class | Off brings back |
|---|---|---|
| `directChats` | `html.hs-direct-chats` | the Bot Mode deck, Edit bot sheet, opening overlay and leave dialog (without pets) |
| `agentCard` | — (`__hsTeam.openAgentCard` registered only while on) | the Stage 2 Agents page and the Edit bot sheet |
| `composerV2` | `html.hs-composer-v2` (+ `hs-cmp-room`, `hs-cmp-narrow`, `hs-cmp-under`, `hs-cmp-listening`, `hs-cmp-writing`, `hs-cmp-unsaved`) | today's composer and keys (every composer id back inside `#composer`) |
| `orbitFrame` | `svg.startup-orbit-frame` | the Meander frame |

Rule (every flag): a stored boolean wins; otherwise **on in dev builds** (`__HS_BOOT.dev === true`) and off in release
unless a stored value turns them off. Each flag is followed live through `chrome.storage.onChanged`. Read through
`studioStore.get('flags.<name>')`; `pages/agents/logic.mjs flagOn(stored, dev)` is the pure form.

`isBotModeEngaged()` is the deck's mode only: false while `hs-direct-chats` is on. `body.bot-mode-engaged` is only the
storage of the open-conversation flag (written by `setOpenConversation(kind)`, read by `studioConversationKind`; raw
access in 4 accessors only, static row C3-b). With the flag on the deck is unreachable: `studioDeckReplaced(what)` sends
`deck` → switcher or Agents, `customise` → the agent card, `new-agent` → card create, `new-room` → New room,
`room-settings` → Room settings (markup and ids kept, hidden by Capiz CSS).

## S3.3 Layout slots, density and boot order

- Slots, created hidden by `layout.mjs` (the owner unhides one when it has content): `#hsShelfSlot` (after `#hsNav`),
  `#hsRoomsSlot` (inside `#hsChatsScroll`, before `#sessionMenuList`), `#hsChatTopSlot` (first child of `#appScroll`,
  sticky; the room bar), `#hsChatInspectorSlot` (last child of `main.shell`; Room details).
- `#hsChatsScroll` (C3, W2C-2): one scroll region wrapping `#hsRoomsSlot`, `#sessionMenuList` and `#projectsPanel`
  under Search and Recents | Projects. (`sidebar.css` rules on `#sessionMenu:has(> #hsRoomsSlot)` no longer match; low.)
- Inspector: when `#hsChatInspectorSlot` has children and is not hidden → `html.hs-inspector-open`; main column
  ≥ 1100 px → `html.hs-inspector-docked` (else overlay); `data-mode="docked|overlay"` on the slot; a `resize` is
  dispatched on change. `--hs-room-bar-lift` = 16 px (the transcript scroller's top padding).
- Density: `html.hs-density-compact` under 760 px of window height, else `hs-density-comfortable`
  (`data-hs-density`); window event `hs:density-changed {compact}`. `__hsLayout.state()` gains `density` and
  `inspector` (additive).
- Keys owned by layout: ⌥⌘1…⌥⌘6 (from `event.code`, never on repeat, IME or behind a sheet/palette/Settings) click
  `[data-hs-pin-index=n]`. New chat ▾ is `#hsNewChatMore` beside the unchanged `#hsNewChatButton`.
- Boot: team modules load after `studioUi` settles, one at a time, after the approval-policy loader; the composer view
  loads before the room modules. `native/boot.mjs` also imports `./extras-panel.mjs`.

## S3.4 `window.__hsApp` (Stage 3; chat-core; frozen object; check for existence first)

| Hook | Returns | Notes |
|---|---|---|
| `getTeam()` | `{agents:[{profile, title, description, picture, hue, state:{open, opening, working, waiting, available, lastActive, unseen}, directChat:{exists, id?, lastLine?}}], rooms:[{id, name, members, picture?:{src}, state:{working, open, members?}, sync:'saved'\|'local'\|'failed', threads:[{id, title, current?}]}], agentForNewChats}` | `picture` = F2 `resolvePicture` record (legacy shapes carry `src`); `lastLine` cleaned, markdown off, secrets masked, ≤ 120. **`rooms[open].state.members = [{profile, state}]`** (C3): open room only, ≤ 16, chat-core presence words `queued, working, typing, tool, replied, passed, failed, idle`, kept past the 2 s presence reset until the next turn starts, dropped when another room opens |
| `openDirectChat(profile)` | `Promise<boolean>` | no overlay; first open (creates the hidden Hermes session) only after the user's own click, toast once per agent; refused under the guard before anything changes |
| `openRoom(id, {thread?, newThread?})` | `Promise<boolean>` | `{newThread:true}` (or `thread:'new'` when no real thread has id `new`) starts a new thread |
| `createRoom({members, name})` | `Promise<{id, sync}>` | errors carry `code:'read_only'\|'invalid_members'`; refused under the guard |
| `updateRoom(id, {name?, picture?})` | `Promise<boolean>` | picture = raster data URL ≤ 24,000 chars or `null` |
| `stopRoom(id)` / `retryRoomAgent(id, profile)` | `Promise<boolean>` | `groups.stop` (open room or background turn) / `groups.retry` (open room only) |
| `conversationKind(sessionId?)` | `'direct'\|'room'\|'regular'` | **phase 2** (C3): room while a room projection is open, direct while the open-conversation flag is set without one; another id: room when listed, direct when it is an agent's canonical chat |
| `newChat({profile, draft, attachments?})` | as today | `attachments` = staged items (→ `files.get` → `attachFiles`, unsent) |
| `openAgents()` | `'switcher'\|'agents'` | switcher when the shelf setting is on, else the page Team (`agents`); never Settings or the deck |
| `unsavedChanges()` | `[{id, label, where}]` | `studio/dirty.mjs` `dirty.list()` (S3.12) |
| `refreshAgents()` | — | re-read the roster (the card calls it after a save) |
| `composerState()` | the last `hs:composer-state` detail (sync) | S3.5 |
| `composerAction(id)` | — | `send · steer · queue · btw · stop · stop_room · room_queue · new_chat`; read-only refusal first |
| `openModelMenu({x, y})` / `modelMenu()` | native menu / `{items, choose(id)}` | provider headers, friendly titles, raw-id subtitles, ✓, Effort Low/Medium/High, "More models…" past 30; refused under the guard; `null` model in rooms |
| `paletteCommands()` / `runPaletteCommand(id)` | `[{section, sectionTitle, id, token, title, run}]` / `{ok, code?}` | skills and word commands are inserted, never run; native/Capiz commands run only within 1.5 s of the user's own Return/click/menu pick, else `{ok:false, code:'needs_click'}`; rollback/quit left out |
| `addLink(url)` | `{ok, code?, secure, label}` | https; http = "Not secure"; codes `empty\|too_long\|invalid\|scheme\|credentials\|count`; IDN shown as punycode; never fetched; in a room the URL goes into the text |
| `attachFilesDialog()` / `attachFolderDialog()` | — | needs the user's click (`dialog.openFiles`, bytes only); folder = names-and-sizes flow |
| `removeAttachment(id)` / `previewAttachment(id)` | — | removal sends `capture.discard {id}` for captures; preview = `quicklook.preview {token}` for store items |
| `captureScreen()` / `stageCapture(item)` | `{ok, code}` | native `capture.start {for:'composer'}`; tile "Screen · {app}"; ≤ 4 per draft; refused (and discarded) in rooms |
| `dropTargetAt(x, y)` / `stageFiles({target, items})` | `{kind, agent?, sessionId?, label}\|null` / `Promise<{ok, staged, code?}>` | S3.10 |
| `quickAsk({id, text, agent, sessionId?, attachments})` / `stopQuickAsk(id)` / `releaseQuickAsk(id)` | `Promise<{ok, sessionId?, code?}>` | `lib/quick-ask-runner.mjs`: own session on the canonical client (`session.create {profile, follow_profile_config}` or `session.resume`), events reported with `quickask.event` (S3.9); never reads or writes chat-core settings; release detaches only a settled run |
| `setBotMode(on)`, `getState().botMode` | as today | the "Show direct chats in the sidebar" switch |

Not built (DESIGN-3 §11 optional hooks; UI shows the entry only when present): `deleteRoom`, `roomCapabilities`,
`generateRoomPicture` (W3C-3: `groups.disband` is not used by chat-core).

## S3.5 Page events (`window`, via `emitStudioEvent` unless noted)

- `hs:team-changed {reason:'roster'|'identity'|'rooms'|'state', profile?, source?}`: coalesced (≤ 4/s, 250 ms) and only
  when the model's signature changed; the card emits `{reason:'identity', profile, source:'card'}` after a save; every
  room activity emits `{reason:'rooms'}`.
- `hs:composer-state {capsule (full capsuleState incl. menu ids), recipient {kind:'agent'|'direct', profile, name,
  canChange} | {kind:'room', roomId, name, members, everyone, profiles, handles, thread, newThread}, model {id, raw,
  title, effort?}|null, contextPct|null, running, steerable, attachments:[{id, kind:'image'|'capture'|'file'|'link'|
  'folder'|'text', name, app?, size, thumb (data:image only), capsules:['from_internet'|'location_removed'|
  'not_secure'], error, canPreview, url?}], readOnly, canAttach, canCapture, roomQueued, v2}`: timer-coalesced.
- `hs:dirty-changed {count}` (`studio/dirty.mjs`).
- `hs:room-details-changed {open}` (room-details.mjs).
- `hs:extras-changed {state}`: fired by the extras panel after it re-reads `extras.get` on the `extras-changed`
  command (the payload is never trusted).
- `hs:sidebar-visible {visible}` (layout.mjs; a closed drawer counts as hidden); `hs:panel-changed` (shell.mjs, after every
  change of the page rows).
- `hs:density-changed {compact}` (layout.mjs); `hs:team-module {module, enabled}` (team modules).

## S3.6 `window.__hsTeam` (registered by the team modules themselves; no shell edit)

A plain extensible object; each module adds its keys through `registerTeam` (shelf.mjs) and they are read-only once
set. If it is ever frozen, the card replaces it with a merged copy.

| Key | Owner | Contract |
|---|---|---|
| `openSwitcher({mode:'go'\|'new-chat', section?})` | T1 | → `'open'\|'closed'` (same mode toggles)`\|'agents'` (flag off)`\|'blocked'` (a sheet is open) |
| `openAgentCard(name \| {name, focus} \| {create:true})` | T2 | → `Promise<{ok, saved?, created?, served?, navigated?, slow?, closedWith}>`; only while `agentCard` is on |
| `dropPicture({bytes\|base64\|file})` | T2 | → `{ok, code?}`; only while a card is open |
| `pictureOf(row, {asset?})` | T2 | picture record; pure, never fetches; always registered |
| `openNewRoom({members?})` | R1 | → `'open'\|'already'\|'blocked'\|'off'` |
| `openRoomSettings(id)` | R1 | → also `'missing'` |
| `toggleRoomDetails({open?, focus?})` / `roomDetailsOpen()` | R1 | → open afterwards (false outside a room) |
| `shelfState`, `switcherState`, `roomsState`, `agentCardState`, `roomBarState`, `roomDetailsState`, `roomSheetsState`, `roomPictureFromBytes` | T1/T2/R1 | harness snapshots (the room ones dev builds only) |

**Modal rule:** page shortcuts that change the chat are off behind any open modal: `modalDialogOpen()` (shelf.mjs;
`'[aria-modal="true"], dialog[open]'`, drawn and not hidden) and layout's mirror. `new-room` and
`toggle-room-details` are ignored behind a modal dialog.

## S3.7 Composer view (`native/composer.mjs`, behind `composerV2`)

- The view never owns logic: the control reads `__hsApp.composerState()` (fallbacks: the last `hs:composer-state`
  ≤ 10 min old, then the DOM chat-core keeps) and a click reads the capsule at that moment and runs
  `composerAction(capsuleClick(…))`, the same path as Return.
- DOM ids (never removed or renamed, DESIGN-3 §7.1): today's `#composer`, `#promptInput`, `#sendButton` (kept hidden as
  the form's submitter, `data-hs-capsule="<id>"`), plus `#hsComposerCard`, `#hsComposerTo`, `#hsComposerAction`
  (+`#hsComposerActionMore` ▾, `#hsComposerStop`), `#hsComposerPlus`, `#hsComposerNotices`, `#hsComposerShelf`,
  `#hsComposerDrop`; `[data-hs-composer]` marks view-owned nodes.
- Commands registered only here: `attach-files`, `add-link`, `capture-screen`, `open-model-menu`, `open-palette`,
  `dictate`. To take a key from the composer, `preventDefault` it in a capture-phase listener (chat-core's keydown leaves
  `defaultPrevented` events alone). The slash/skill pop-up is off with composerV2 (the room `@` list stays chat-core's
  `#skillMenu`).
- `window.__hsComposer` (non-enumerable, harness): `installed`, `state()`, `chatColumnRect()`, `openPalette(opts)`,
  `openLinkPopover()`, `validateLink(raw)`; dev builds add drawing helpers for screenshots (view only).
- Return mapping (C2, deliberate): ⏎ steer when running and steerable; ⌥⏎ = send after this reply (queue) while running,
  new line when idle; ⏎ in routine results = new chat with the draft; ⏎ with the read-only test = nothing (control
  disabled with the reason). Room answering + ⏎ = `room_queue`: the text waits and goes when the room's turn ends
  (`groupComposerHeld()` keeps `sending` true while a room turn holds the lease, W3C-1); the room queue is **dropped on
  any navigation** and its flush re-checks room + `studioNavGeneration` (H1).

## S3.8 Commands (native → page)

| Command | Payload | Handled by |
|---|---|---|
| `open-switcher` | `{mode:'go'\|'new-chat'}` (other keys ignored) | `__hsTeam.openSwitcher` (⌘J, ⇧⌘N) |
| `new-room` | — | room-sheets.mjs (⌥⌘N) |
| `toggle-room-details` | — | room-details.mjs (⌃⌘I) |
| `customise-agent` | — | agent-card.mjs (the card for `getState().profile`) |
| `attach-files`, `add-link`, `capture-screen`, `open-model-menu`, `open-palette`, `dictate` | — | `native/composer.mjs` (S3.7) |
| `stop` | existing | chat-core (⌘.) |
| `quick-ask.submit` | `{id, text, agent, sessionId?, attachments?:[{id, name, mime, size, kind}]}` | `__hsApp.quickAsk` |
| `quick-ask.stop` / `quick-ask.release` | `{id}` | `stopQuickAsk` / `releaseQuickAsk` (release may come with `{id}` only; native then sends `open-session`) |
| `drop.files` | `{target:{kind, agent?, sessionId?}, items:[StagedItem], refused:[{name, reason, listToken?}]}` | `__hsApp.stageFiles` + one refusal toast (first item named, "+n more") and the folder-list offer |
| `extras-changed` | `{state}` | extras panel → re-reads `extras.get` → `hs:extras-changed` |
| existing | `open-session`, `open-page`, `new-chat`, `open-settings {pane:'desktop'}` | as today; `open-session` for a quick-ask chat while the viewed reply runs → toast, opens when it settles |

Until a handler exists, preload holds a command for 60 s (quick ask checks `__hsApp.quickAsk` first, so it is never
held). The status menu's Direct chats ▸ / Rooms ▸ items call the allowlisted page hooks `openDirectChat` / `openRoom`
from native (arguments as values; `MainWindowController.callPageHook`), not a command.

## S3.9 Native ops (page → native), new or extended in Stage 3

Every op has a closed key set and size caps; refusals go to `SecurityLog` with a kind and a reason code, never text or
full paths. "Click" = `UserIntent.recent(10)` (a real mouse or key event in Capiz's windows, S3.16).

| Op | Payload | Answer | Gate / notes |
|---|---|---|---|
| `window.setTitle` | `{title ≤ 120, subtitle? ≤ 80}` | `true` | `NSWindow.title` and `.subtitle` (Window menu, Mission Control, VoiceOver); the title bar shows no text; cleaned with `NotifyText.clean` |
| `menu.popup` | items gain `subtitle? ≤ 120` | as today | `NSMenuItem.subtitle` (14.4+) else tooltip, never over a disabled reason |
| `app.status` | EXTRAS §E3.3 + DESIGN-3 §9.3 (gateway, agents (hue, state), currentAgent, running, prompts, inbox, readOnly, textZoom, appearance, rooms, `chat {running, inRoom, canAttach, canCapture, hasAgent}`) | `true` | `AppStatusIntake` validates, ≤ 4/s; chat-core coalesces ≤ 2/s and skips unchanged; drives menu states, the status menu and the quick-ask panel; the guard wins over the page's `readOnly` |
| `extras.get` | — | `ExtrasState {settings, runtime:{hotkey, lifetime, statusItem, notify, capture, estimates, dev}}` | `runtime.capture` filled by CaptureService |
| `extras.set` | `{patch}` | `ExtrasState` or `"Invalid setting: <field>"`; `{…, declined:true}` | loosening changes (background close mode, …) need a click and then a native confirm; a page-chosen shortcut is refused (only the recorder's key is stored, N2-fix) |
| `extras.recordShortcut` | — | `{shortcut, display, warning?}\|null` | click; stores the recorded key natively |
| `notify` | S2.11 + `kind?` | `true` | kinds `reply\|quickask\|prompt\|results\|kanban\|system` + `approval` (strict text); `clarify` → `prompt`; unknown → `reply` for a chat, else `results` |
| `notify.clear` | `{ids?, sessionId?, page?}` | `{removed}` | |
| `notify.status` / `notify.request` / `notify.openSystemSettings` | — | `{authorization, banners, sound, previews}` / `true` | request and System Settings need a click; dev records (`notifystats`, `externallast`), never touches `UNUserNotificationCenter` |
| `quickask.open` | `{text?, agent?}` | `true` | click |
| `quickask.event` | `{op, id, kind:'accepted'\|'delta'\|'done'\|'needs-you'\|'error', sessionId?, agent?, text?, title?, what?, code?, message?}` | `true` | any other key → the event is dropped whole (SecurityLog); ≤ 4 KB per event, ≤ 64 KB per answer; error codes `agent_unavailable, readonly, not_running/gateway_down, stopped`, else "Hermes didn't answer" |
| `capture.status` | — | `{available, permission, stored}` | |
| `capture.start` | `{for:'composer'\|'quickask'}` | capture item or `{ok:false, code}` | click; busy, active-app and ≤ 4-per-target checks; dev = harness fixture only (no ScreenCaptureKit compiled in) |
| `capture.discard` | `{id, sent?}` | `true` | `sent:true` with "Keep a copy: For 7 days" keeps it until the launch sweep; else deleted |
| `capture.clearAll` | — | `{removed}` | click + native confirm |
| `drop.folderList` | `{listToken}` | `{name, count, text}` | one-time 2-min token (dev/ino); **refused whole when a never-attach root sits inside** (N3S-4, N4) |
| `quicklook.preview` | `{token}` | `true` / `{ok:false, code}` | click (`takeActivation(10)`); token issued this launch, inside attachments/captures, regular file, **native-origin items only** (meta `origin` drop/paste/capture, which `files.put` can't set), never HTML/XML/SVG/webarchive; dev records (`quicklooklast`) |

No new network host, URL scheme, Apple Event, XPC service, login item or clipboard op. NetworkPolicy lost the petdex
hosts (`.petdex.dev`, `petdex.dev`, `.r2.dev`, `.r2.cloudflarestorage.com`; S11 hash `f763e1c5…`, `imageOnlySuffixes`
empty, `isAllowedRedirect` = `isAllowedExternal(target)`).

## S3.10 Drag and drop, capture and Quick Look

- **Drop targets** (DOM, DESIGN-3 §9.5): `[data-hs-drop="composer"]`, `[data-hs-drop="agent"][data-hs-agent]
  [data-hs-target="direct"|"new"]`, `[data-hs-drop="chat"][data-session-id]`, `[data-hs-drop="room"][data-hs-room]`
  (refuses files), `[data-hs-drop="picture"]` (the open card's well), `[data-hs-drop="code"]` (the message box of the
  Code section: never a chat's draft; it gets the event `hs:drop` with `{files:[{path, name, size, image}]}` as from
  `code.pick`, `{pictures:[File]}` or `{text}`); `data-hs-drop-label` names the action ("Send to
  {Name}"). The hovered target gets `.is-drop-target` + `data-hs-drop-over`.
- **File drops never reach the page.** `StudioWebView` asks `__hsApp.dropTargetAt(x, y)` (only when `stageFiles` exists
  too); no target → refused; else `DropIntake` (lstat → policy by name → `O_NOFOLLOW` open → fstat → real path vs
  sensitive roots → first 8 KB content check → per-drop caps → copy from that descriptor → re-check; quarantine value
  copied, never removed) → command `drop.files`. `DropCoordinator` validates targets (closed kinds composer|agent|chat|
  room|picture|code). For `code` nothing is copied: `drop.files` has `files` with their place on this Mac, because
  oh-my-pi reads them there; only pictures without a file (promises) come as copied `items`.
  Roots never attached: key folders, the Hermes homes in use, and Capiz's data folder entries
  (`studioDataDropRoots()`; `attachments/.incoming` stays open for file promises). Page-side file drops are refused
  while composerV2 is on, except on the card's picture well and the message box of the Code section; `dragover`/`drop` always `preventDefault`.
- **Navigation guard:** a main-frame navigation within 2 s of a drop is cancelled natively (SecurityLog kind `drop`).
- `StagedItem = {id, name, mime, size, kind:'image'|'file', token, fromInternet, origin:'drop'|'capture'|'paste'}`;
  token `<id>/<name>` (AttachmentStore form) or opaque `[A-Za-z0-9_-]{8,128}`; no path ever reaches the page.
- **Capture item** `{id, name, mime, size, width, height, token, source:{kind, app?}, kind:'image', origin:'capture',
  fromInternet:false}` (window app name only, never a title). Stored under `captures.noindex/` (0700, excluded from
  backup); launch sweep. Preview sheet: Crop / Hide area (black-out burned in), Retake / Cancel / Add to message.
- **Refusal reason codes** (`DropPolicy.Reason`, closed): `link, package, program, secret, icloud, too_large, count,
  type, unreadable, folder` (with `listToken`), `room`. Rooms: "Rooms take text only for now."
- Photo details: pictures re-encoded in the page when `drop.stripPhotoDetails` is on (captures kept as is).

## S3.11 Notifications and `app.status`

- Senders pass `kind`; text comes from `lib/notify-text.mjs` (`buildNotification(kind, …)`), mirrored by
  `NotifyText.swift` (shared fixture: 80/80 cases). Rules: invisible/direction characters removed, markdown off,
  secrets masked `•••` (any 32+ hex run is a secret), approval body = program only (a program name with a hidden or
  non-ASCII character is not named), ≤ 4000 body / 1000 title characters reach the regexes.
- Chat-core: reply "{Name} replied" (rooms "{Room}: {Name} replied") naming the chat the reply ran in; prompts keep
  `kind: clarify ? 'clarify' : 'approval'`; `notify.clear {ids:['prompt-<id>']}` when a prompt is answered/withdrawn/
  expired/cancelled and `{sessionId}` on opening a chat/room/direct chat; `system` "Hermes stopped"/"Hermes is back"
  ≤ 1 per 10 min each.
- Pages (D1): Inbox `inbox/watch.mjs noticeText` ("Routine result: {routine}", cleaned preview; batch count line);
  Routines badge notice "Routine failed: {routine}" / "{n} routines need attention" (first read = baseline, overdue
  alone never notifies, a routine that stays failed isn't announced twice); Kanban `kanbanNoticeText` ("Card done:" /
  "Card blocked:"). Inbox and Routines badges declare `watchWhileHidden: {kind:'results', intervalMs:120000}`.
- Gate (`NotifyGate.swift`): kind switches, mute (`mutedUntil`), focus, bucket (a prompt still gets through once per
  20 s during a reply flood), per-thread replace, duplicates, summary.

## S3.12 Unsaved changes

- Registry `studio/dirty.mjs`: `dirty.register({id, label, where, isDirty, review})`, `dirty.list()`, event
  `hs:dirty-changed`; `kit.sheet({isDirty, dirtyLabel, dirtyWhere})` registers as `sheet.<titleId>`. Every `isDirty` is
  false under the read-only guard.
- Ids in use: `card.<name>` ("{Name}'s card" / "Agents"), `agents.soul.<name>` ("{name}'s instructions"),
  `memory.settings.provider`, `market.installed.settings`, `sheet.<titleId>` for the editor sheets (memory note, graph
  SKILL.md and memory fallback, Skills SKILL.md, routine new/edit, Kanban new card, chat-app sheet, MCP add server),
  "New room" / "Rooms". **Label rule**: a singular noun phrase so "{where}: {label} isn't saved." reads well; names
  through `kit.cleanText(name, 24|32)`; native cleans again. A half-typed JSON textarea counts (ADS-1: compare the text).
- Native `AppLifetime`: quit, menu bar close and quit-mode close ask `__hsApp.unsavedChanges()` with a 1.5 s timeout
  (timeout → proceed); alert "You have {n} unsaved changes." with fixed buttons Review… (default) / Cancel / Quit
  Without Saving (or Close Without Saving); Review… focuses the editor and keeps the typing. Background-mode close runs
  no check (the page stays loaded). Closing the clean window quits (Q6). Page `alert()`/`confirm()` text goes through
  `NotifyText.clean(max: 300)`; dev records them (`js-alert`/`js-confirm`, `confirmlast`/`confirmanswer`).

## S3.13 Kit additions (`Web/studio/kit.mjs`; gallery on `_kit`)

- `agentAvatar({picture, size, state, label, open, interactive, seed})` → `{el, set({picture?, state?, open?, label?}),
  dispose(), state}`; sizes 16/20/24/28/32/44/64/96; states put words in the accessible name ("Bumble, working");
  `opening` spinner after 150 ms, kept ≥ 300 ms; images only `data:image/…` or `blob:` (`isSafeImageSrc`).
- `avatarStack({pictures, max = 4, size})`, `roomTile(…)`, `palette({title, placeholder, sections, onPick(item,
  {modifier}), hints, mode:'float'|'attached', anchor, emptyText, onClose, tabCompletes, maxRows})` →
  `{el, list, listId, open, close, isOpen, setQuery, query, setSections, setLoading, setTitle, setPlaceholder, handleKey,
  active, dispose}` (modifiers `'cmd'|'option'|'shift'|'control'|'tab'|null`), `popover({anchor, content, placement,
  width, onClose, role, label})` → `{el, body, close, reposition, isOpen}`, `splitButton({label, icon, kind, onClick,
  menu, disabled, disabledReason, size})`, `meter({value, max, tones, label, showValue})`, `attachmentTile({kind, name,
  size, thumb, capsules, error, onOpen, onRemove})`, `swatches({items, value, auto, onChange, columns, label})`,
  `glyphPicker({items, value, columns, onChange, label})`; `popup` items gain `subtitle`; `sheet` gains `isDirty`,
  `dirtyLabel`, `dirtyWhere`; `cleanText(value, max)`, `graphemes(text)`.
- `icons.mjs`: `room`, `thread`, `capture`, `at`, `slash`, `drop`, `direct`, `steer`, `queue` and the 16 `mark:` glyphs
  (`MARK_IDS`); `AVATAR_HUES` (12 named, contrast-checked).
- Known kit limit (low): a `kit.confirm` stacked on a kit sheet can't take keyboard focus (the lower sheet's focus hold
  wins).

## S3.14 Strings

- Stage 3 copy lives in its module tables (DESIGN-3 §13): `studio.team.*` (`team/strings-sidebar.mjs`),
  `studio.card.*` (`strings-card.mjs`), `studio.rooms.*` (`strings-rooms.mjs`), `studio.composer.*`
  (`native/composer-strings.mjs`), `studio.extras.*` (`native/extras-strings.mjs`), `studio.kit.*` (kit.mjs's inline
  `pageStrings('kit', {…})`), `studio.core.*` (`lib/studio-core-strings.mjs`, read by chat-core through
  `studioT(key, vars)` = `tStudio(key, vars, t)`: the catalog first, this table as the fallback) and the page tables.
  Native-only copy (quick ask, menus, alerts) stays in the Swift files.
- `en.mjs` holds them all in the one generated studio block (kept first so chat keys win the reverse lookup). To change
  copy: edit the module table, then run `node tests/stage3/s3-integ/merge-strings.mjs` (the Stage 2 path
  `tests/stage2/integ-merge/merge-strings.mjs` now runs the same code) and `node tests/stage3/s3-integ/
  check-strings.mjs` (checks A-F as Stage 2, plus translators bound under any name and in `Web/native`, G: every literal
  `studio.core.*` key exists, H: pet keys gone). The node suite runs it through `tests/stage2/integ-merge/tests` and
  `tests/stage3/s3-integ/tests`.
- The 13 pet-only keys (`bot_mode.animate_avatars`, `bot_mode.pet_*`) are gone from every locale. "Bot Chat ({agent})" is
  "Direct chat ({agent})" (Routines delivery, ADS-2). The 20 other locales fall back to English for Stage 3 copy
  (translation pass pending).

## S3.15 Read-only guard (Stage 3)

- Every Stage 3 write is refused by the guard (`profiles.configure`, `profiles.set_asset`, `profiles.create`, `groups.*`
  writes, `session.create`, `prompt.*`, attach RPCs) and the UI disables it first with "Read-only test: changes are
  turned off." / "Read-only test: chats can't be sent", so the Tier A tour keeps `refusedTotal` at 0.
- **Submit rule** (C3, C2S-4): chat-core's submit handler refuses first under the read-only test, whatever started it
  (chips, slash items, the room-queue flush, the old button); the text is kept. Local slash commands are refused too.
- Reads that are not Tier A are skipped under the guard: `listBotChatRowsViaGateway` / `refreshBotChatEarlier`
  (`/p/<agent>/api/sessions`), and `openBotGroupChat` does not `prepare`. Direct-chat first open, createRoom, updateRoom,
  retry, room sends and the card's writes refuse before anything changes. `plugins.manage` without an action is a list
  (Tier A).

## S3.16 Real-input rules (`navigator.userActivation` is not used)

- Native: `capture.start`, `quickask.open`, `quicklook.preview`, `extras.recordShortcut`, `notify.request`,
  `notify.openSystemSettings`, `capture.clearAll` and loosening `extras.set` changes need `UserIntent` (the last real
  mouse or key event in Capiz's windows; `SecurityPolicy.swift`). Harness stand-ins (`usergesture`,
  `UserIntent.markNow()`) exist only inside `#if HS_DEV`.
- Page (R1): Create room, Save, Try again and Delete need an `isTrusted` primary pointerup/click, Return, or Space
  outside a text field, in the last 1.5 s **inside the acting surface** (`takeIntent(scope)`); one input starts one
  write. Stop the room runs only from a native menu choice. Chat-core: direct-chat first open and `runPaletteCommand`
  use the same trusted-input stamp (1.5 s).

## S3.17 Dev harness (`tools/hs-dev.sh`; dev builds only)

- N1: `alertqueue`, `alertlast`, `alertshot`, `quitrequest`, `closewindow`, `lifetime [idleSeconds]`, `notifystats`,
  `notifytext`, `appstatus`; `notifylast` carries `kind` and `decision`; `menulast` carries `subtitles`.
- N2: `hotkey press|state|record|recordlast`, `quickask open|close|state|submit|stop|type|key|press|paste|shot`,
  `statusmenu`, `statusmenushot`, `statusinvoke <id>`.
- N3: `capturefake <png> [window|display] [app] [inactive]`, `capturesheet add|cancel|retake|undo|state|crop|hide|shot`,
  `capturelast`, `dropfiles '<json>'`, `droptext '<json>'` (also `probeNavigation`), `quicklooklast`,
  `quickask press screen|attach`. Paths limited to the data folder or `HS_DEV_FIXTURES`.
- N4: `confirmlast`, `confirmanswer`; `keyevent` refuses unknown modifier names (spell them out: `command`, `option`,
  `control`, `shift`; exit 2, nothing queued).
- Code: `openpanel <path…>` answers the next folder or file window; `click <x> <y>` clicks at a place of the window, also into the
  preview (call `usergesture` first for what needs a person's click, `menuselect` first where a Mac menu opens, else it waits for
  ever); `windowshot` has the preview in it (key `preview`). What stands in for oh-my-pi and oMLX: `DevCode` in `DevHarness.swift`.
- Dev builds never register a real hot key or `NSStatusItem` (`HS_DEV_REAL_HOTKEY` / `HS_DEV_REAL_STATUSITEM` are for
  the user only), never touch `UNUserNotificationCenter`, ScreenCaptureKit or TCC, never construct an `NSAlert` or open
  panel, record (never open) Settings links, Quick Look and Finder, and use a private pasteboard. Never `menuinvoke`
  App › Open Data Folder.
- Tips: settle animations before `windowshot`; reload after a read-only tour; cancel menus with `menuselect __none__`;
  re-run the mock's `--admin "agents team"` after each start; the mock's `rooms answering|fail|pass` take
  `profile=<hosting agent>` (chat-core hosts a room under the active agent's connection); flags-off checks open the deck
  through the Agents nav item (`#botModeButton` is never shown in Capiz's layout).

## S3.18 Tests and static rows

- `tests/stage3/tests/run-all.sh` runs everything: the full node suite (steerfix, every `stage2/*/tests`,
  `security/*/tests`, `stage3/*/tests`), the Stage 2 guard tests, the Stage 3 static runner
  (`tests/stage3/tests/static/run.sh`, S1-S17 + every unit's rows + later units' `tests/static-rows.sh`), the N1-N3
  Swift unit runners (N4's copies in `tests/stage3/s3-native4/tests/swift-units/`) and, with `--selftest`, the mock
  selftest on a throwaway home.
- Frozen files (static row N4-f + s3-integ's I3-c): the approval-card set, `Web/native/preload.js`, `build.sh` and the
  security Swift files stay identical to `.cache/pre-stage3`.

## S3.19 Not built (by design or deferred)

- Room delete / capabilities / generated room pictures (W3C-3); K1's `newChat({keepAttachments})`, `cancelDictation`,
  `hs:composer-action`; the first-run quick-ask tip, the "still in the menu bar" tip; Services menu entry (Q7 = no).
- Pets: no pet UI, store reads or petdex fetches; `pet: null` is still written on a picture choice (clears another app's
  pet). Everything else open is in `tests/stage3/LEFTOVERS.md` and the end-of-Stage-3 list.

## S3.20 W6 fixes (s3-fix, 2026-12-23)

- **One draft per conversation** (s3-rev-core-1, C2S-5). The composer shows the open conversation's own draft (text and
  tiles). Keys: `room:<roomId>`, `chat:<profile>:<sessionId>`, `new:<profile>` (an unsent new chat of that agent).
  chat-core's navigation primitives (`openHermesSession`, `beginHermesBrowserDraft`, `createHermesBrowserSession`,
  `openBotProfile`, `openBotGroupChat`, `applySelectedProfile`, `completeRegularProfileSwitch`) and Capiz's open paths
  (`studioOpenDirectChat`, `studioOpenRoom`, `studioOpenSessionWith`) start with one guard line that runs them through
  `studioWithDraftSwap` (Capiz only, after startup, outermost call only): the draft of the conversation left is parked,
  the one opened comes back. Only the To menu's `newChat({profile, draft})` (draft = the field's own text) carries the
  draft along; a page's seed starts the new chat clean. Parked drafts persist next to the composer's own draft
  (`lib/composer-draft.mjs`: `hermesBrowserComposerDraft:parked`, ≤ 24 drafts, ≤ 1.5 M chars; `…:owner` names whose
  draft the saved one is, so a relaunch shows it in that conversation only).
- **Composer drops** (N3S-6): `dropTargetAt` remembers whose draft a composer drop is for; `drop.files` for a composer
  target is refused ("Another chat opened before the files were ready…", `code: 'chat_changed'`) when another
  conversation opened in between. Pin, row and room targets are unchanged.
- **Room leave order** (s3-rev-core-3, C1S-2): `openDirectChat` / `openRoom` decide every refusal (finish-reply, the
  first-open click gate, read-only) before a still-answering room is left; an open that fails after the quiet leave goes
  back to that room (`studioBackToLeftRoom`), or to a clean new chat if the room can't be opened.
- **Composer "@" list** (s3-rev-a11y-4): in a room, "@" at a word start opens the members (then "Everyone in the room")
  in an attached kit palette: ↑/↓, ⏎ or ⇥ inserts "@handle ", Esc closes. `__hsComposer.state().mentionsOpen`. Pure
  helpers: `mentionQuery`, `insertMention`, `mentionSections` (exported from `native/composer.mjs`).
- **Palette field** (s3-rev-a11y-1): while the "/" palette or the "@" list is open, `#promptInput` has `role=combobox`,
  `aria-controls`, `aria-expanded=true` and `aria-activedescendant` (the highlighted option). `kit.palette` in attached
  mode finds the field as the element whose `aria-controls` names its list (the anchor or a field inside it).
- **Stacked kit sheets** (s3-rev-a11y-2): only the top sheet holds focus (`holdKitFocus(box, fallback, isTop)`), so a
  `kit.confirm` over the agent card or a D1 editor is reachable by keyboard.
- **Rooms look** (s3-rev-orig-1, DESIGN-3 §15 row 36; behind `directChats`): `native/studio.css` gives room replies the direct-chat reply
  surface, a 24 px circular avatar in a left gutter with the agent colour only as a 2 px ring, the name in `--hs-text`.
- **Wording** (s3-rev-orig-2): `modelRuntimeStatus().detail` has Capiz sentences; About & diagnostics leaves out the
  five browser-only capability rows (`STUDIO_HIDDEN_CAPABILITY_ROWS`).

## S3.21 Closing fixes (s3-fix2, 2026-12-23)

- **Leaving an answering room** (rc-1): before the quiet leave, `openDirectChat` / `openRoom` keep only the click,
  read-only and unserved refusals. A room keeps the last chat's `settings.sessionId`, so `localRunIsViewed()` could name
  an old, finished direct-chat run; the check after the leave (and `studioBackToLeftRoom`) still refuses a real viewed
  turn.
- **Drafts** (rc-2, rc-4): `studioFollowSeededDraft` (the Stage 2 seeded-draft follower) stands down once the per-chat
  drafts are in charge (Capiz after startup, or inside a swap): a page seed is the unsent chat's own draft and parks with
  it. An explicit new chat (New chat / ⌘N through the button handlers, `newChat({profile})`, `newChat({profile, draft})`)
  marks its opening navigation fresh (`studioSetDraftFresh`): it starts clean, dropping the `new:<profile>` slot's old
  draft and tiles, and a page seed is placed on its own. The To menu's carry is unchanged; a new chat reached another
  way (an agent switch, leaving a room) still gets the slot back.
- **Combobox attributes** (rc-3): `releaseFieldPopup` removes `aria-expanded` and `aria-autocomplete` with the role.
- **Room presence from Hermes** (matrix-a M1): the hosted runtime has `readPresence({roomId})` (groups.state only, a Tier A
  read; `member_activity` → queued/working, a retry action → failed, an approval → working; null before the room
  started on Hermes from this Mac) and `watchChanges(handler)` (groups.changed on its own client; returns the
  unsubscribe). `studioWatchRoomPresence()` runs on every room open (`studioOpenRoom`, `finishHostedGroupOpen`): one read
  now, one per groups.changed burst (at most every 1.5 s) and every 4 s while the window is visible. The result feeds
  `studioRoomPresence` (`fromHermes`, `running`); a turn this window follows wins for 3 s after each live frame, and a
  Hermes-reported running turn also marks the open room answering (`studioWorkingRoomIds`).
- **Custom light themes** (matrix-b H1, matrix-a M4): `.hs-cmp-card`, `.hs-cmp-notices-more` and `.hs-cmp-drop-card`
  join the `.hs-ui` roots in the custom-theme token blocks of `studio/shell.css` (ink on paper), and `contrast.mjs`
  `cssFor` writes the content tokens on them too.
- **Marks tuned by `contrast.mjs`** (matrix-a M2, M4): `--hs-on-warn` (the waiting dot's "!", white or `#1d1d1f`, whichever
  reads better on the amber; root and `.hs-ui`), `--hs-danger-mark` (the room fail dot, ≥ 3:1), `--hs-shell-accent-text`
  (direct-start links, ≥ 4.5:1 on the chat column). The "new" dot uses `--hs-ring`. `ringTone(accent, bgs, min)` takes an
  optional threshold; `onTone(fill)` is exported. The reply rail's `#6e6e73` is not used in custom themes, and
  `.room-event-line` uses `rgba(fg, .72)`.
- **Native** (matrix-b M1, M2): from macOS 26 the title and subtitle labels follow the window's appearance (the toolbar
  draws its own capsule behind them); before 26 they keep the backdrop's. The quick-ask hint line uses
  `secondaryLabelColor`.
