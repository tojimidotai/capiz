# Code page: contract between the frame and its views

The frame is `index.mjs`, `glue.mjs`, `model.mjs`, `parts.mjs`, `place.mjs`, `scroll.mjs`, `over.mjs`, `motion.mjs`, `page.css`, `strings.mjs`, `strings-page.mjs`. Each part of the page is a view with files, classes and texts of its own:

| View | Files | CSS classes | String keys |
|---|---|---|---|
| conversation | `talk.mjs`, `talk-*.mjs`, `talk.css`, `strings-talk.mjs` | `hs-code-talk-…` | `talk…` |
| composer | `composer.mjs`, `composer-*.mjs`, `composer.css`, `strings-composer.mjs` | `hs-code-comp-…` | `composer…` |
| questions | `asks.mjs`, `asks-*.mjs`, `asks.css`, `strings-asks.mjs` | `hs-code-ask-…` | `asks…` |
| start, set-up | `start.mjs`, `start-*.mjs`, `start.css`, `strings-start.mjs` | `hs-code-start-…` | `start…` |
| side panel | `side.mjs`, `side-*.mjs`, `side.css`, `strings-side.mjs` | `hs-code-side-…` | `side…` |
| sheet "Abilities", search | `abilities.mjs`, `abilities-*.mjs`, `abilities.css`, `strings-abilities.mjs` | `hs-code-abil-…` | `abilities…` |

`engine.mjs` is the page's side of the bridge. A view never imports it. `form.mjs` reads the forms of oh-my-pi (`kind: 'form'`), the questions use it.

## A view

```js
export function create(ctx) {
  return { el, update(state, change) {}, show() {}, hide() {} /* , extras below */ };
}
```

- `create` runs once, before there is data. `el` stays the same element for ever; the frame sets `el.hidden`. Give a view of the column the class `hs-code-view` (children 12 px apart).
- `update(state, change)` runs at most once per animation frame, only while the page and the view are on screen. After a time out of sight it comes with `change.all`. `state.open` may be null or have changed to another session: compare `state.open.id` and start over.
- Do not rebuild what did not change: focus, open folds, text selection and the scroll position live in the DOM.
- Drops: the composer's card carries `data-hs-drop="code"`. In the app files never reach the page: Capiz sends them with their place on this Mac (like `code.pick`) or copied pictures, and dropped text, as the event `hs:drop` on that element (`sidepanel.js`).
- `hide()`: stop timers and observers; `show()`: start them again. Nothing may move or poll behind a hidden page. `parts.mark` takes care of itself.

Extras that the frame or other views call:

| View | Extra |
|---|---|
| composer | `focus()`, `compose({ text, append, point })` puts it into the field and focuses, never sends; `open('project' \| 'model' \| 'mode' \| 'add' \| 'when' \| 'slash')` opens that menu |
| talk | `reveal(request)` unfolds that request and scrolls to it |
| asks | `front`: the question on show as `{ el, heading, id }`, or null. The frame keeps its title in sight and leads to it |
| side | `back(request)` in the history: shows what going back would do (`restoreLook`), before anything happens; `offer()` opens the preview by itself when there is room and a page (resolves true when it did); `chosen(open)` hears that the person opened or closed the panel; `escape()` is true when the view on show used the key itself (pointing ends) |
| start | `foot` (element or null): the row of ideas; the frame puts it above the composer |

The questions sit inside the conversation: `ctx.slots.asks` holds the element of `asks.mjs`. The conversation places the slot after the working card and before the queue, and folds the working card to one line while `state.open.asks.length > 0`. `ctx.slots.top` stands above the scrolling conversation: what has to stay in sight the whole time (a model on the internet answers).

The two sheets are no views of the column: `createAbilities(ctx)` and `createSearch(ctx)` give `open(…)`, and the frame calls `update(change)` of the first. A part of the sheet is `{ el, byProject?, alone?, ask?(projectId), draw(answer, project), news?(change) }` (head of `abilities.mjs`); its lists, switches and pop-ups come from `abilities-rows.mjs`, which puts a control back and says so when Capiz refused.

## ctx

`{ kit, h, t, fmt, store, parts, act, model, state, scroll, place, slots, page }`

- `t('talkSteps', { count: 5 })`: your texts, see below. `fmt`, `kit`: `studio/format.mjs`, `studio/kit.mjs`. `store`: `await store.get(key, fallback)`, `store.set(key, value)`, `store.remove(key)`; start keys with your view's name (`composer.draft.<session>`). The frame uses `open` and `side`.
- `model`: pure helpers (`isBusy, canStop, isSteering, isRunning, statusOf, setupOf, lastRequest, byRequest, resultOf, countChecks, todosOf, sortSessions, seesPictures, cloudOf, shortText, diffRows`). Use them, so that all views agree.
- `scroll` (conversation): `el`, `atEnd` (it follows), `follow()` after something changed its height (does nothing when the person scrolled away), `toEnd()` after the person did something whose result stands there, `keep(change, anchor?)` runs `change` and keeps what the person reads in place (older items, unfolding above). The frame follows the end by itself. A question that does not fit is held at its title instead, with a button to its end; after the answer it follows the end again.
- `place` (side panel): `place.set(element)` puts the real preview exactly over that empty element, `place.set(null)` takes it away. It hides by itself under menus, sheets and toasts and while the divider moves. The radius comes from the element's `border-bottom-left-radius`. Nobody else calls `previewPlace`.
- `page`: `openAbilities(part)` (the sheet with `skills | servers | rules | project | running | memory | settings`), `openSearch(text)` (all conversations), `spot(name)` (the header's button for `preview | changes | checks`, the goal of `parts.flow`, or null), `openSession(id)`, `goStart({ project })`, `newSession(project, { name })` (resolves the id or null), `addProject()` (the Mac's folder window, picks it), `pickProject(id)`, `openSide(tab, { request })`, `closeSide()`, `goBack(request)`, `reveal(request)`, `compose({…})`, `openMenu(name)` (a menu of the composer), `errorText(error)` gives `{ code, text, button }`, `fail(error, { again, title })` shows a toast, `say(text, { detail, kind, action })`, `copy(text)` (to the Mac's clipboard; rejects when that did not work), `narrow()`, `redraw()` (something changed that only the view knows), `leave(id)` (another page of Capiz).

## state

Shapes exactly as CODE-PLAN.md 7.3. Read only.

```
phase 'waiting' | 'ready' | 'failed', error
omp, omlx, key, prefs, projects[], sessions[], asks[] (all sessions), preview, point | null
open  null | { id, loading, session, items[], find(itemId), older, asks[], live, aside | null }
ui    { screen: 'waiting' | 'failed' | 'start' | 'session', setup: null | { step, done[] },
        side: { open, tab: 'preview' | 'changes' | 'checks' | 'history', request | null }, project | null, narrow }
```

- `open.loading`: the session is chosen and its content is on the way. Show that it is coming, not that there is nothing; the side panel is not drawn until then.
- `takeDraft(sessionId)`: `{ text, images }` that Capiz wants in the composer (from oh-my-pi, a request that was set back, or messages that the agent never read). It is given once; only the composer takes it.
- `ui.narrow`: the side panel lies over the conversation. The frame then puts a bar on top of it (`over.mjs`): the way back, and a question or an end that the panel hides. Escape closes the panel from anywhere on the page, after menus, sheets and pointing.
- `ui.side.request` null means the newest result. `ui.project` is the project picked for a new session on the start page.
- `ui.setup.step`: `omp`, `omlx`, `key`, `model` (a newer oh-my-pi that is being loaded is no reason for the set-up); the composer is hidden while it is set. When projects exist, the start page still lists them below the set-up card, so that old conversations stay readable. What Capiz can bring itself (`logic.sharedState`) is shown by the card of `mac-models.mjs` in the place of the steps; without a state of that module, and with the oMLX app, the steps are there; beside an app that does not answer the card shows the job for Capiz's own. `omlx.own`: Capiz's own oMLX, never a key, never "Open oMLX". `page.other()`: the name of another engine that answers (`omlx.other`, cleaned), or `''`: its name stands where "oMLX" would, there is no step `key`, nothing is loaded from here, `page.errorText` has its words, and "Choose engine" is `page.leave('models')`.
- A changed item is a new object in `items`; the same `id` keeps its place.

`change`: `change.has('items', 'live')` is true when one of these changed or everything has to be drawn. Keys: `omp omlx key prefs projects sessions asks preview point` · `open` (another session, or none) · `session` (the open one) · `items` · `text` · `out` · `live` · `aside` · `commands` · `restore` · `ui` · `abilities` (skills, connected tools, rules or running servers are not what they were: whoever shows them asks again). `change.items` is the set of changed item ids. `change.texts` maps an id to the text that was added to it. If `items` is there but `change.items` is empty, look at the whole list.

## act

Every command of CodeRule.all (CodeTypes.swift), named without `code.`, dots become capitals: `act.send({ session, text, when })`, `act.queueRemove({ session, id })`, `act.prefsSet({ mode })`, `act.restoreLook({ project, request })`. Each returns a promise of the command's answer and rejects with an `Error` whose `message` is a code of section 8.

Every request has a waiting, an empty and an error state: `parts.waiting(text)`, `parts.nothing({ text })`, `parts.failed(page.errorText(error), again)`. For a click with no place of its own: disable the button while it runs, then `page.fail(error, { again })`. An answer can come after the view went on: check that session and request are still the same. After `act.answer` the buttons stay off until the ask is gone; on an error they come back.

## Look

`page.css` has the resets, tokens and shared classes, your file comes after it. Every rule starts with `html.hs-studio .hs-code-…`. Colours only from `--hs-*` and `--code-*`; sizes `calc(13px * var(--hs-z))`. Text needs 4.5:1 in dark and light; `demo/audit.js` measures every text of every scene. No plain element selectors, no `!important`, no style sheets from JavaScript. Dynamic values: CSS variables through `el.style.setProperty`.

- Widths: `@container hs-code-talk (max-width: …)` for the conversation and the composer (from 330 px). The side panel is 330 to 720 px wide.
- Shared classes: `hs-code-card` (`data-tone` work, wait, done, bad, rest) with `hs-code-hero` (mark, `div > h2 + p`, button), `parts.line`, `hs-code-card-body`, `hs-code-actions`; `hs-code-steps > li.is-done | .is-now` with `i.hs-code-dot` and `b`; `hs-code-tiles > button.hs-code-tile[.is-open]` with `span`, `b`, `small`; `hs-code-caption`; `hs-code-unseen` (only for screen readers).
- `parts`: `mark({ size, mood })`, `line({ total, done, mood })`, `pick`, `round`, `suggest`, `status`, `bubble`, `fold` with `disclose(button, panel)`, `menuHead`, `menuLine`, `menuRow`, `command(text)` (whole command, odd characters marked), `plain(text)`, `diff(text)`, `waiting`, `nothing`, `failed`. Those with `{ el, set }` change through `set({…})`; the others are elements (`command` gives `{ el, odd }`).
- `parts` for movement (`motion.mjs`): `flow(from, to, { tone, arrive, delay })` sends a dot to where a result stays, `pulse(el)`, `rise(el, i)`, `unveil(el)`, `stamp(el)`, `countUp(el, from, to, write)`. They do nothing with reduced motion or behind a hidden page, and `arrive` and `write` are called in any case. Do not write others like them. The numbers on the header's buttons count up by themselves; while it works the dot of a changed file makes the ring around "Changes".
- Icons: `kit.icon(name)` from `studio/icons.mjs`, or the page's own `code:…` in `parts.mjs` (`ICONS`). More of your own: `kit.registerIcons({ 'code:talk-x': '<path…>' })`. No emoji.
- Menus: a plain list is `kit.showMenu(items, event)` (the Mac's own menu). A list with descriptions or choices is `kit.popover({ anchor, content })`; its content sits outside the page, so its outer element needs the class `hs-code-pop`. Dialogs: `kit.confirm`, `kit.sheet` (in a sheet the resets for texts and lists do not work, because they leave out the kit: `abilities.css` has its own). Capiz itself asks before `sessionDelete` and `projectRemove`, and before it opens an app that was built; do not ask twice. It does not ask before `restoreGo`: the list of what will change in the history (`side-history.mjs`) is that question.
- Animations stop under `html.hs-reduced-motion` and the system setting; `parts.still` tells scripts.

## Words and safety

- All texts in your `strings-*.mjs`; every key starts with your view's name. A value is a string or `{ one, other }` with `{count}`. Texts of errors, phases and the header are in `strings-page.mjs`.
- Data only as text nodes (`h(…, { text })`). Answers, summaries and plans through `kit.markdown(text)`. Commands, output, diffs, file names and page text never through markdown, never as HTML.
- An answer to a question needs a real click or key press of the person: never answer from code, never put the focus on an "allow" button.
- A title in the agent's words has "The agent asks" above it. What a yes is about is never exchanged for a text that does not go on from it (`asks-logic.mjs`, `wholeAsk`); while a part is unseen there is no "yes to all" and no strong yes.
- The fixed rules of CODE-DESIGN.md count for every view: fixed result titles, "In its own words" over the summary, whole commands, no promise of protection.

## Demo, pictures, checks

`tests/code/web/demo/` mounts these real files with the real engine; `tests/code/web/mock-bridge.mjs` takes the place of Capiz, sample data for all scenes is in `samples.mjs`.

```
cd tests/code/web/demo
./shot.sh <out.png or -> <width> <height> <scene[,light][,still][,slow][,fail=code]> ['javascript; return value']
./shot.sh /…/shots/b1-working.png 992 768 working,light
./shot.sh - 992 768 ask-command "document.querySelector('.hs-k-btn').click(); return demo.calls()"
./shot.sh - 720 640 working,light "$(cat audit.js)"
node check.mjs
node --test ../page.test.mjs
```

It prints console errors, missing files and violations of the content policy. `demo` in the page: `page`, `state`, `act`, `views`, `go` (= `ctx.page`), `calls()` (names), `bridge.calls` (with payloads), `bridge.emit([…events of 7.4…])`, `badges`, `sidebars`. `await demoPress('Tab', 'shift+Tab', 'cmd+Enter')` presses real keys in that window. `audit.js` lists controls without a name or a visible focus, weak contrast, and what is cut or outside the window. `page.test.mjs` runs it for every scene and plays the page: a whole request, keys alone, `hide()`, 10,000 items, refusals. `slow`: no command is ever answered (hello and watch are). `fail=busy`: every other command is refused with that code. 992 × 768 is the page in a 1280 × 820 window; test 720 × 640 as well.

Scenes with another engine: `other…`, `other-error-<code>`, `setup-other-…` (states in `demo/others.mjs`). Scenes: `loading`, `failed`, `setup-download`, `setup-downloading`, `setup-checking`, `setup-download-failed`, `setup-omlx`, `setup-key`, `setup-bad-key`, `setup-model`, `setup-mac`, `setup-mac-loading`, `setup-mac-failed`, `setup-mac-stopped`, `setup-mac-no-space`, `setup-omp-failed`, `setup-start-failed`, `setup-app`, `setup-app-gets-own`, `setup-own-off`, `own-off` (with a state of the set-up: `demo.mac.push(state)`, `demo.mac.calls`), `start`, `start-empty`, `start-many`, `empty`, `working`, `working-aside`, `working-preview`, `working-start`, `writing`, `background`, `saving`, `ask-command`, `ask-odd`, `ask-cut`, `ask-inside`, `ask-edit`, `plan`, `question`, `question-many`, `question-form`, `question-text`, `question-long`, `question-secret`, `question-confirm`, `done`, `done-closed`, `done-checking`, `stopped`, `error`, `broken`, `copy-failed`, `notices`, `changes`, `changes-none`, `checks`, `history`, `going-back`, `went-back`, `restoring`, `no-copies`, `phone`, `point`, `pointed`, `preview-pages`, `no-preview`, `preview-failed`, `goal`, `goal-paused`, `menu-project`, `menu-model`, `menu-mode`, `menu-slash`, `long`, `elsewhere`, `folder-gone`, `tight`. Abilities, control and motion: `crew`, `crew-many`, `building`, `building-empty`, `page-check`, `pictures`, `shortened`, `cloud`, `only-mac`, `trust`, `trust-session`, `trust-no`, `abilities`, `abilities-servers`, `abilities-rules`, `abilities-project`, `abilities-running`, `abilities-memory`, `abilities-settings`, `abilities-empty`, `search`, `versions`, `versions-none`, `versions-blocked`.

What no scene shows, `bridge.emit` can play.

## The engine

`index.mjs` makes it (`createEngine({ call })`, the call goes through `HSNative`) and gives it to `glue.mjs`: `connect(engine, { draw, heard, paused })` collects the engine's notes into one `change` for each picture. While the page is hidden nothing is drawn or kept, and the open conversation is not watched (`watch({ session: null })`; an answer on the side is waited for first). `show()` watches it again, with the requests that were loaded before, and draws everything once; `openSession` behind a hidden page only remembers. So `state.open` is null in `hide()` and after it: a view must not need it there. `heard` gets every note, also behind a hidden page: the badge listens, and the page for the end of an answer on the side. What was looked at Capiz decides itself (`unread`): the watched conversation, while Capiz is in front. `mountWith(root, ctx, engine)` mounts the page with another engine; the demo and the tests use it with the real engine on `tests/code/web/mock-bridge.mjs`.
