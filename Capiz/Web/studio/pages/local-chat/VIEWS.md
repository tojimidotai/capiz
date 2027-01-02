# Chat page: contract between the engine, the frame and the views

`CHAT-RICH-PLAN.md` and, below it, `CHAT-PLAN.md` 7 are the interface to Capiz, `S/ChatTypes.swift` its exact form. This file says what is on the page's side of it.

There are no assistants and no questions before a search: no command, no state and no text speaks of them any more.

| Files | What | From |
|---|---|---|
| `engine.mjs` | the state that Capiz tells, all commands, one drawing for each picture. No DOM | U |
| `marks.mjs` | pure: finds `[d1 p7]`, `[w3]` and `[w3 i1]`, says which are real, their words, the sentence before them | R1 |
| `prose.mjs`, `rich/inline.mjs`, `talk-prose.css` | an answer, a question or a thought as text on the page, also while it grows: colours, call-outs, tables, and the places for figures and pictures | R1 |
| `rich/turns.mjs` | text that keeps switching between letters from the left and from the right, so that it never stops the page | D |
| `rich/draw.mjs` | the tools of every kind of figure: elements, widths, lines, labels, the lines of a block | K |
| `rich/flow.mjs`, `rich/layout.mjs`, `rich/mindmap.mjs` | flowchart, states, mind map | R2 |
| `rich/sequence.mjs`, `rich/timeline.mjs`, `rich/gantt.mjs` | these three | R3 |
| `rich/pie.mjs`, `rich/chart.mjs`, `rich/drawing.mjs`, `rich/figure.mjs`, `rich/picture.mjs`, `rich/figure.css` | pie, bars and lines, `svg`; the frame around every figure with "Enlarge" and "Code"; pictures in an answer | R4 |
| `strings.mjs` | joins the tables; own keys: marks, prose, `error_<code>`, `button_<code>` | U |
| everything else: `index.mjs`, `talk*.mjs`, `composer*.mjs`, `start.mjs`, `list.mjs`, `find.mjs`, `side.mjs`, `menus*.mjs`, `window.html`, `window.mjs`, `strings-talk.mjs`, `strings-side.mjs`, their CSS | the frame, the conversation, the field, the empty chat, and what is around it | U |

A module that has no table of strings of its own exports its texts as `export const STRINGS = { … }`; `strings.mjs` takes them in. Their keys start with the name of the module (`figureEnlarge`, `flowYes`).

CSS classes start with `hs-lc-`, then the name of the view (`hs-lc-talk-…`). Icons: `kit.registerIcons({ 'local-chat:<name>': '<path …/>' })`. String keys start with the name of the view (`talkWaiting`), so two tables never use the same one; `check.mjs` looks at that. `prose.mjs` uses `hs-lc-prose`, `hs-lc-plain`, `hs-lc-mark`, `hs-lc-link`, `hs-lc-link-site`; `talk-prose.css` gives them their look, and the small window loads it too, like `rich/figure.css`. That includes the colours of code (`.hljs-…`): `sidepanel.css` has them only below `.message-content`.

## A view

```js
export function create(parts) {
  return { el, draw(state, note) {}, hide() {} /* , extras below */ };
}
```

- `create` runs once, before there is data. `el` stays the same element for ever; the frame sets `el.hidden`. `list` has `{ top, body }` instead of `el`: two elements for the sidebar.
- `draw(state, note)` runs at most once for each picture, and only while the page is on screen. After a time out of sight it comes with `note.all`. `state` is `engine.state`. `state.open` can be null or another chat than last time: compare `state.open.id` and start over.
- `note` says what changed: `note.has('live', 'messages')` (true for one of them, or for everything), `note.all`, `note.messages` (a Set of the ids that are new, replaced or grown), `note.onlyGrew` (only text or thoughts at the end of messages: look at `note.messages` and leave everything else alone). Keys: below.
- Do not rebuild what did not change: focus, folds, text selection and the scroll position live in the DOM.
- `hide()`: stop timers, observers, sound. Nothing runs, listens or speaks after it. The next `draw` starts it again.
- A view never imports another view. The only way from one to another is `go`.

Extras that the frame calls when the view has them: `composer.focus()`, `composer.put(text, { quote })` (puts it into the field at the cursor and focuses, never sends), `composer.words`, `composer.take(words, from)` and `composer.tellLeft({ files, text, back })` (what was begun goes over into a temporary chat, or the line says that it stayed), `talk.reveal(messageId)` (scrolls there), `side.escape()` (true when Esc closed something).

## parts

`{ kit, h, t, fmt, engine, act, store, go, mac, small }`

- `kit`, `fmt`: `studio/kit.mjs`, `studio/format.mjs`; `h` is `kit.h`. `t('talkSteps', { count: 5 })`: your texts; `{ one, other }` for numbers. `store`: `await store.get(key, fallback)`, `store.set(key, value)`: only for the look of the page. Texts of chats never go there.
- `engine`: `state`, `act`, `saveDraft`, `takeHeard`, `forgetRefused`. `act` is `engine.act`.
- `mac`: the set-up on this Mac (`studio/mac-models.mjs`): `get()` (its state or null), `refresh()` (asks again), `call`, `card()`, `line(state)`, `isComing(state)` (a question waits for the set-up), `needs(state)` (Capiz's own oMLX lacks something for Chat), `cannot(state)` (this macOS can't run it), `errorText(code)`. Null in the small window. A change comes as the note `mac`.
- `small`: true in the small window. The same views, less room, fewer commands (`WINDOW_COMMANDS`).
- `go(view, params)`:

| Call | What happens |
|---|---|
| `go('start', { temporary })` | the empty chat: `act.new()`, `act.open`, focus in the field. `temporary: true`: `act.new({ temporary: true })`, the empty temporary one |
| `go('talk', { chat, message })` | opens a chat; with `message` it lands there, also in another version |
| `go('composer', { text, quote: true })` | puts text into the field ("Ask about this passage"). A quote counts as pasted, and in a chat with files every other `text` too: it can hold the name of a file |
| `go('composer', { edit: messageId })` | edits a question: the field gets its text and files, and `act.send` gets `replace` |
| `go('side', { mark, near })` | the panel with a page or a source; `mark` as `judgeMark` gives it. `{ close: true }` closes it |
| `go('find', { text })` | the search |
| `go('menus', { menu, at })` | `menu`: `model`, `setup`, `memory`, `search` (who searches the web, who is asked first, and the keys); `at`: the element it hangs on; `closed()`, only for `search`: called when it is gone again. If `at` can't be seen then, the focus goes into the field |

In the small window `go('side')` with a page of a file, `go('find')`, `go('start')` and `go('menus')` end in `act.windowMain()`.

## index.mjs and the frame

`export const page = { id: 'local-chat', scope: 'machine', css: ['page.css', …], mount }` and `export async function mountWith(root, ctx, engine)`; the demo and the tests call `mountWith`, `mount` calls it with the engine for `HSNative`. It gives back:

```
{ show({ params, again }), hide(), ready, debugState() → { errors: [], screen }, inner: { go, engine, … } }
```

- `ready` resolves when `engine.start()` has. `mountWith` itself must not wait for it: Capiz can be slow, and there has to be something to see (scene `waiting`).
- `show({ again: true })`: "Chat" was clicked while Chat is open: `go('start')`. `hide()`: `act.open({ chat: null })`, `act.voiceStop()` and `act.voiceQuiet()` if something listens or reads, `ctx.sidebar.own(null)`, and `hide()` of every view.
- Use `collect(engine, { draw, heard, paused })`. `heard(entry)` comes for every note, also while the page is hidden: there the frame sets the dot in the sidebar (`ctx.badge.set`) and follows `entry.key === 'show'`.
- `ctx.sidebar.own({ top, body })` puts the list into the sidebar, `null` takes it out. `globalThis.__hsLayout?.state().sidebarVisible` says whether the sidebar can be seen; the event `hs:layout-ready` and a ResizeObserver tell when to ask again.
- A hidden `h1.hs-k-title` gets the focus when the page opens.
- `act.look(…)` at the start and when the theme changes: `mode` and `effective` are `light` or `dark`, never `system`.
- **Pasting** (the field, also in the small window). `image/png`, `jpeg`, `gif` and `webp` go to `act.filePaste` as they are, several at once. Every other `image/*` (TIFF, HEIC) is drawn on a canvas and goes as PNG. A copied file of another kind: "Drop this file here, or choose it with +". Text that comes with a picture of itself (from a table, from Word) is text.
- Drops: the card of the composer has `data-hs-drop="local-chat"`. Files never reach the page, they come as `file` and `refused` events. Dropped text comes as the event `hs:drop` with `detail.text` on that element.

## state

Read only. Shapes exactly as CHAT-PLAN.md 7.3.

```
phase 'waiting' | 'ready' | 'failed', error (code)
omlx, key { saved }, search { tavily, firecrawl }, prefs, chats[] (also the empty one: see below), voice, window | null { chat, front, look }
open  null | { id, loading, chat, messages[], find(messageId), files[], file(fileId), sources[], source(n),
               live { phase, since, message, read, quiet, research }, firstKept, fill[], draft,
               refused [{ name, code }], heard { done, now }, level }
```

- `open.loading`: the chat was clicked, its content is on the way. Everything in `open` is empty then, `open.chat` is already right.
- `omlx.own`: Capiz's own oMLX. Nobody opens an app for it, enters a key or loads a model: ask `shared.own()`, and take the words and the button of an error from `shared.words(code)` and `shared.help(code)`, which know it. With `state: 'missing'` its set-up is not done: `shared.coming()` says whether it is going on, and then a question can be sent and waits.
- `omlx.other`: another engine answers (Ollama, LM Studio …). `shared.other()` is its name, cleaned, or `''`. Its name stands where "oMLX" would; `words` and `help` know it. No key, no app to open, nothing to load, no web search, no choice of thinking; `page:models` (`mac.open()`) is the page where one chooses who answers. In the small window that is `chat.window.main`.
- `open.live.phase` is the truth about what runs. `waiting`: the question waits in Capiz for the model. `chats[].phase` is the same value for the list.
- A message without `end` is still running. `message.text` and `message.thinking` are always the whole text so far.
- `open.firstKept`: the model no longer reads what stands above this message.
- The empty chat: ask for it with `act.new()`. It is not a chat of the list, and it can already hold files and a draft.
- **The list shows `!chat.empty || chat.temporary`.** Temporary chats stand in their own group at the top, "Temporary", also while they are empty. They have no pin, and `state.chats` is the only place where they are: a search never finds them.
- `source.pictures`: `[{ k, alt, w, h }]`, only for a page that was opened and had some. They come after the page: the source is told twice then, and the step stays `running` in between, for up to six seconds. `alt` can be `''`, and is a stranger's text.
- `search`: the keys of the owner's own for the two search services, `{ saved, error }` for each. `error`: `web_key` (not accepted) or `web_used` (used up). In both cases Capiz asks with it again after a few hours at the earliest, or when another one is saved; until then the other service searches, or the free search of oMLX. A key itself is never on the page after the click that saves it (`act.searchKey({ service, key })`, `null` removes it; only the main page).
- `prefs.searchFirst`: `tavily` or `firecrawl`, who is asked first if both have a key. `servicesOf(state)` gives those with a key in that order, each with its `error`.
- `step.by` of a search: everybody who was given its words, in order: `tavily`, `firecrawl`, `free`. Older answers do not have it. `whoSearched(t, fmt, steps)` gives the names, or `''`.
- `live.research`: "Answer now" (`act.enough({ chat })`) would do something. An answer can have ten searches and twenty pages, so the line above it only counts them.
- `source.day`: "2026-11-03", when the page was published, if the search service says so. It is a stranger's: `dayOf(source, fmt)` gives the words, or `''`.
- `step.site` of a search: it looked on this one site only (`reddit.com`, `x.com`, `github.com`, `news.ycombinator.com`, `stackoverflow.com`). `onSite(t, step)` gives the words that stand behind the words of the search, or `''`: also for anything that is not one of the five.
- **The quiet line below the last answer** (`talk-end.mjs`), one at most: the chat has 999 sources and its web is on (no search is sent any more), else no saved key works, else nothing was found and there is no key.
- `step.state`: `running`, `done`, `failed` (with `error`; a search without one was ended by the owner, with Stop, "Answer now" or the web switched off, so no text says that it did not work), `refused`: the words may be private and were not sent (`ChatWall.swift`). Nobody was asked and nobody has to do anything; the line above the answer says so, and unfolded it shows the words.
- `message.pasted` of a question: the pieces of its text that the person did not write. "Change" gives them back to the field.
- `message.mine` of a question: the person said "This is my own text". `pasted` is then only what Capiz keeps back all the same: quotes, names of files, e-mail addresses, long numbers, passwords, codes and private links (`ChatWall.kept`). `message.unopened`: the sites of links in the pasted text that the model was not given, `[]` while the web is off.

Notes: `phase`, `omlx`, `key`, `search`, `prefs`, `chats`, `voice`, `window` do what they say (`phase` always comes as `all`). `open`: another chat, or none. `path`: the messages changed as a whole (another version, an edited question). `messages` with an id: this message is new or was replaced. `text`, `think`: the end of this message grew. `chat`, `live`, `files`, `sources`, `room` (`firstKept` and `fill`), `draft`, `refused`, `heard`, `level`: this part of the open chat. `show`: only for the frame.

## act

`act.<command>(payload)` for every command of 7.2, points become capitals: `chat.file.pick` is `act.filePick`. All of them: `COMMANDS`. A promise with the answer; it fails with an Error whose message is an error code. What an answer says is in `state` when the promise resolves.

- **Clicks.** `copy, save, link, filePick, fileScan, fileOpen, omlxLoad, omlxOpen, keySet, searchKey, voiceListen, voiceLoad, windowSet({ front: true })`, `set` and `new` with `web: true`, `set({ temporary: false })` need a real click. Call them directly in the click handler, before any `await`. Return in a field is no click: there it only moves the focus to the button. `send, again, more, filePaste, voiceRead, windowOpen` need a click or a key within the last ten seconds.
- `act.open({ chat, message })`: the last call wins. `{ chat: null }` closes. A late answer of an earlier call changes nothing.
- **"This is my own text".** Before a question is sent the field says it with `act.send({ …, pasted, mine })`: `mine` are the pasted pieces that the person called his own, `pasted` those that he did not. Afterwards `act.again({ chat, message, how, own: true })` says it for the question of this answer; it needs a real click. It counts for this one question only.
- `act.send({ chat, text, pasted, files: [{ id, from, to }], replace })` empties the draft in the state. `pasted` goes along always, if nothing was pasted as `[]`: the pieces of `text` that were pasted or dropped, letter for letter, at most 20 and together not longer than the text. Without it, or if a piece is not in the text, Capiz takes more of the question for a stranger's (`ChatMessage.strange`), and nothing of that may go out in a search. If it fails, the text has to stay in the field: empty the field only after the promise resolved, and only if it still holds what was sent. Not while a file has `state: 'failed'` (`bad_request`); files that still read may go along.
- `engine.saveDraft(text)` on every input event. It sends at most once a second and before another chat opens. An event `draft` (note `draft`) means that the other window sent or changed it: put `open.draft` into the field, unless the person is typing there. What of such a draft was pasted is not in it: what the page has not seen being typed counts as pasted from 80 letters on, or with more than one line. The same note comes for the first letter that is typed on this page and when the last one goes: other views look at whether something was begun.
- Spoken words: at a note `heard` call `engine.takeHeard()` → `{ done, now }`. `done` goes into the field for good and is given only once; `now` is shown behind it and replaced the next time. After `act.voiceStop()` the last words still come.
- `open.refused`: show the names with `t('error_' + code)`, then `engine.forgetRefused()` when they are closed.
- `act.find({ text })`: only messages. Titles are in `state.chats`, the view filters them itself. An older search fails with `not_now`: ignore it.
- **A temporary chat.** `act.new({ temporary: true })` gives the empty one or a new one; `act.delete` erases it, and nobody asks first. It stays while the person looks at other chats and pages, but one with no question, no draft and no file goes by itself (`chatGone`) when another chat is opened: save a draft before that (`saveDraft` does). `act.set({ chat, temporary: false })` keeps it: a chat like the others from then on, with the same id. It fails with `no_space`, or with `not_now` while a file is being copied into it, and then it is still temporary and whole. There is no way back. `set({ pinned: true })` fails with `not_now`. The files of a temporary chat lie on the disk until it goes, so no text may say that nothing is ever written.
- `act.webPicture({ chat, n, k })` → `{ mime, base64, w, h, marks: [] }`, as for `filePicture`. `gone`: this source has no such picture.
- `act.filePicture({ chat, file, small: true })` for the small pictures in the field and in questions; `{ page, passage }` for a page. Put it on the page as `data:<mime>;base64,…` (never with a type of your own); `marks` are places from 0 to 1.
- The engine also cuts and cleans what Capiz would refuse although nobody did anything wrong: titles and names to one line, `near` to 1,000 letters, a file that is named twice, half letters.

**Errors.** `shared.words(code)` (`t('error_' + code)`, or what is true for Capiz's own oMLX); the button is `t('button_' + code)` if it has one, and `helpOf(code, { small })` says what it does: a command (`chat.omlx.load`), `page:model` (choose a model), `page:edit` (edit the question), `page:again` (the same once more), `chat.window.main` (its words are then `t('buttonMain')`), or null. `file_empty` has a button only if the file has `noText > 0`. `message.detail` holds the words of oMLX for the details, as text.

## Text of the model: prose.mjs

```js
const prose = createProse({ t, copyText, onLink, onMark, loadPicture });
prose.draw({ text, growing, answer, sources, files });
```

- `el`: the element. Call `draw` as often as you like; only what is new is drawn. `growing`: `message.end === undefined`. `answer`: the message (its `given` and `sources` decide which marks are real), `sources`: `open.sources`, `files`: `open.files`. A mark changes by itself when these change.
- `copyText(text)`: `(text) => act.copy({ text })`. `onLink(address)`: `(url) => act.link({ chat, url })`, called inside the click. `onMark(mark, { near, el })`: usually `go('side', { mark, near })`. `mark` is `{ kind: 'page', key, n, page, file, name, pages }` (`page` 0: the file has no pages; `picture: true`: it is a picture of the person) or `{ kind: 'source', key, n, source }`, for `[w3 i1]` also with `picture`, its entry in `source.pictures`; `near` is the sentence before it, for `chat.file.page` and `chat.web.page`.
- **Pictures.** `loadPicture(mark)`: a promise with a `data:` or `blob:` address, for `rich/picture.mjs`. The conversation makes it: `act.webPicture({ chat, n, k: mark.picture.k })` for a source, `act.filePicture({ chat, file: mark.file })` for a picture of the person. Asked once for each mark and kept as long as the prose is. A mark becomes a picture when it stands alone in a paragraph: `[w3 i1]` if source 3 is one of the answer's and has a picture 1, `[d2]` if file 2 is a picture. Elsewhere both are ordinary marks. A `k` that the source does not have was invented: such a mark is not real, like a page that the file does not have.
- **Figures.** A code block for which `isFigure` says yes gets `waiting` while it arrives, and `createFigure` once, at its end. In the thoughts of the model there are no figures and no pictures.
- **Colours.** The nine names are red, orange, yellow, green, teal, blue, purple, pink, gray; every other CSS colour becomes the nearest of them. The page gets a class of ours and never anything from the text.
- **Letters from the right.** Whoever shows a stranger's long text himself, like the slip and the panel, asks `turning(text)` and then calls `createEase()(element)` (`rich/turns.mjs`). Without it 6,000 letters that keep switching their direction stop the page for fifteen seconds. `prose.mjs` does it itself.
- The person's questions are drawn by the same reader, with `createProse({ …, own: true })`: no marks, no figures, and tags and backslashes as they were typed.
- **Backslashes.** `\*` in an answer is a star that is no mark: `eachEscape` (`rich/inline.mjs`) finds them, outside of code, paths of Windows and formulas. The app's own reader (`lib/common.mjs`) does not know them.
- Code blocks are copied exactly as they are.
- `spoken()`: the sentences for `act.voiceRead({ parts })`, without code, figures, tags, marks and addresses. `stop()` when the message goes.
- `createPlain()` → `{ el, draw(text) }` for thoughts: letters only. Draw it only while it is unfolded; it catches up at once.
- Links have no `href`: `a.hs-lc-link` with a `title` that is the whole address and the site behind the words. So nothing opens twice, WebKit's menu offers nothing, and nothing is loaded. Do not use `kit.markdown` for texts of the model, of files or of web pages.
- Pages, snippets and titles from `file.page` and `web.page` are plain text: `textContent`, never Markdown, never HTML. Passage: `[start, length]` counts like JavaScript's `slice`.

From `marks.mjs`: `usedMarks(answer, sources, files)` (all real ones, each once: the tabs of the panel), `judgeMark(mark, answer, sources, files)`, `findMarks`, `markWords(mark, t, { single })`, `isSingle(files)`, `shortName(name)`, `sentenceBefore(text)`. From `prose.mjs` also `siteOf(address)`. From `engine.mjs` also `linkOf(address)`: the address that would really open, or `''`; show this one and never the raw one.

What a mark says and what it does not: the page or source was in the request. Capiz does not check that the sentence is right, so no text may claim it.

## Figures: rich/

What a figure shows is a stranger's text. Elements are made one by one, words are put in as letters, nothing of the text becomes an attribute.

```js
// rich/draw.mjs: the tools every kind uses
export const NAMES = ['violet', 'teal', 'amber', 'blue', 'rose', 'green', 'gray'];   // colours of figures: classes hs-lc-c-<name>, set in figure.css
export function svg(tag, attributes = {}, ...children)                               // one element; known tags, attributes and values only, else it throws
export function measure(text, { size = 13, weight = 500 } = {}) -> { w, h }          // in px with the page's font; "\n" begins a new line
export function wrap(text, most, font) -> string[]                                   // lines, at most 5, the last with "…"; [] for no words
export function label(text) -> string                                                // the words of a label; <br/> becomes "\n"
export function lines(source) -> { head, rest: [{ n, indent, text }], title }        // a block without comments, init and front matter; ";" ends a line
// each kind, for example rich/flow.mjs
export const kinds = ['flowchart', 'graph'];                                         // first word of the block, as `head.split(/\s/)[0]` gives it
export function draw(block, { t, width }) -> { el, w, h, name, says: string[] } | null      // block = lines(source); el = <svg viewBox="0 0 w h">
// rich/figure.mjs
export function isFigure(info, text) -> 'diagram' | 'drawing' | null                 // info of the code block
export function createFigure({ t, copyText }, { source, kind }) -> { el, stop() }    // el = <figure class="hs-lc-fig">
export function waiting({ t }) -> Element                                            // "Drawing…"
// rich/picture.mjs
export function createPicture({ t, load }, { mark, caption, site }) -> { el }        // load(mark) -> Promise<address of a data: or blob: picture>
```

**A kind.** `width` is the room in px, `w` and `h` the size it needs in the same px: try to stay within `width`, the frame makes a wider one smaller or lets it scroll. `name` says in one line what it is (the title, or "Flowchart"), `says` is its content as a list for VoiceOver ("Rain? yes: Museum"). Skip what you do not understand. `null` or a thrown error: the block is shown as code with "Capiz can't draw this one." So nobody has to catch what `svg` refuses. Limits before drawing: 150 boxes, 300 lines, else `null`; the 200 KB of text are looked at by `figure.mjs`.

**What `svg` takes.** Tags: `svg g rect circle ellipse line path polyline polygon text tspan title desc`. There is no `id`, no `href`, no `style`, no `marker`, no `url(…)`: draw arrowheads as paths. `fill` and `stroke` only `none` and `currentColor`; `class` only names that begin with `hs-lc-` or `is-`. Numbers must be numbers (NaN throws). `null`, `undefined` and `false` leave an attribute out.

**What `lines` does with titles.** For `pie`, `gantt`, `timeline`, `xychart` and `sequenceDiagram` a line "title …" is `title` and not in `rest`. In every kind the title of the front matter counts. Quotation marks around a label stay in `text`: brackets, commas and arrows inside them belong to the label, so find these first and call `label` on the piece.

**Classes.** The kinds name them, `figure.css` gives them their look, so nobody has to wait for the other:

| Class | For |
|---|---|
| `hs-lc-c-<name>` | on a `g`: the colour of everything in it. Without one: the quiet colour of lines and words |
| `hs-lc-fig-box` | a shape with words on it: soft ground, thin edge |
| `hs-lc-fig-area` | the ground behind several boxes (a subgraph, a section, an `alt`) |
| `hs-lc-fig-full` | a shape in the full colour: a slice, a bar, a dot |
| `hs-lc-fig-line` | a line without a ground: connections, axes, curves |
| `hs-lc-fig-head` | an arrowhead |
| `hs-lc-fig-grid` | the faint lines of a chart |
| `hs-lc-fig-text` | words on the ground of the figure or on a box |
| `hs-lc-fig-on` | words on `hs-lc-fig-full` |
| `hs-lc-fig-quiet` | small words beside something: an axis, a date, the words at a line |
| `is-dashed`, `is-thick`, `is-strong` | dashed; a thicker line; words that matter more |

`font-size` and `font-weight` are attributes, with the numbers that `measure` was given; `figure.css` sets only the font and the colours of words, never their size. `hs-lc-fig-head` and `-line` can stand in one `g` with a colour.

**The frame.** `createFigure` draws once. `stop()` closes the enlarged view and gives back every address it made. `createPicture`: `caption` is a text (`alt`, can be `''`), `site` an element that stands behind it (the ordinary mark of the source) or `null` for a picture of the person. While `load` works the place of a web picture has its height already (`mark.picture.w` and `h`); if it fails, the ordinary mark stays.

## The small window

`window.html` has no inline script and loads the same style sheets as the demo's `window.html`. `window.mjs`:

```js
const engine = createEngine({ call: (op, payload) => webkit.messageHandlers.chatWindow.postMessage({ ...payload, op }) });
await engine.start();                                      // state.window is { chat, front, look } now
await engine.act.open({ chat: engine.state.window.chat });
```

There is no `HSNative`, no `ctx`, no sidebar and no page store. `state.window.look` has the theme (`theme, mode, effective, vars`): set it on `<html>` like `demo/index.html` does, `vars` with `style.setProperty`. It comes again with the note `window`. `set` takes only `web` and `draft` there, `filePicture` only `small`, and null values are refused. A temporary chat can have its window; keeping and erasing it is done in Capiz.

## Demo and pictures

`tests/chat/web/demo`: the real page on top of `mock-bridge.mjs`, without the app, a server or a network. As long as `index.mjs` (or `window.html`) does not exist, a bare page (`bare.mjs`) shows the state instead. `demo.go` then only writes down where it was sent.

```
box=tests/chat/kit/box.sh; shot=tests/chat/web/demo/shot.sh        # always through the box
zsh "$box" zsh "$shot" "$PWD/.cache/chat-tmp/<yours>/web.png" 992 768 web,light
zsh "$box" zsh "$shot" - 992 768 start,side "return document.querySelectorAll('button').length"
zsh "$box" zsh "$shot" - 992 768 file "$(cat tests/chat/web/demo/audit.js)"      # names, focus, contrast, room
```

- Sizes: 992 × 768, 720 × 768, 1280 × 800 (from 1100 on with the sidebar), 460 × 640 and 420 × 480 for scenes that begin with `window`.
- Flags behind the scene, with commas: `light`, `still` (no motion), `side` (sidebar also when narrow), `slow` (nothing but the start is answered), `fail=<code>` (every command is refused with it), `wait=<ms>` (for each answer and step, 40), `bare` (the bare page although the real one is there).
- In the page: `demo.state`, `demo.act`, `demo.engine`, `demo.go(…)`, `demo.bridge.emit([events])`, `await demo.bridge.quiet()`, `demo.bridge.calls`, `demo.badges`, `demo.page`, `demo.kit`; `await demoPress('Tab')`, `'shift+Tab'`, `'cmd+Enter'`, `'Escape'` are real keys, `await demoClick(element)` is a real click. In the small window the same without `badges`; `demo.state` is there if `window.mjs` sets `window.demo = { state, act, engine }`, otherwise look at the DOM and at `demo.bridge`.
- Whatever the console says, a missing file, a broken policy or a refused navigation is printed. A good run prints only the result.
- Sending in the demo plays a whole answer. Words in the question change it: `table`, `code`, `list`, `long`, `short`, `rich` (the answer of `tests/chat/kit/sample/rich.md`: all figures, colours, call-outs), `think`, `slowly`, `quiet`, `cut`, `length`, `nothing`, `error <code>`; with the web on also `research` (eight searches, fifteen pages, until "Answer now"), `search` (with the name of one of the five sites, like `search x.com`: only there), `picture` (the answer shows pictures of the page) and `private` (the first words are not sent; `only private`: no others are tried, and the answer comes without the web).
- In a test: `play(scene, script, { width, height })` from `tests/chat/web/tool.mjs` gives `{ result, noise }`; `noise` has to be empty. `(await demoNet()).asked` has every address that the page has asked the network for. A listener on 127.0.0.1 proves nothing there: in the box nothing of WebKit reaches it.
- The program is always `chat-shot`. Do not compile it under another name: macOS makes folders in the owner's Library for each new one.

| Scenes | What they show |
|---|---|
| `start`, `first`, `waiting`, `failed` | the start page with old chats, on the first day, before Capiz answers, when it does not |
| `file`, `files`, `text`, `code`, `pictures`, `links` | finished answers: a table with pages, marks of several files, a long text, code, a picture, hostile links and marks that are not real |
| `starting`, `reading-file`, `quiet`, `thinking`, `writing`, `searching`, `opening` | an answer on its way, each phase standing still |
| `web`, `refusal`, `refusal-all`, `web-pictures` | an answer with sources; one of its searches was held back; all were; an answer with pictures of a page |
| `research`, `researching`, `search-none` | eight searches and fifteen pages; the same in the middle, with "Answer now"; the free search gave nothing |
| `search-site`, `search-full` | searches that look on one site only, the last one under way; a chat that has no room for more sources |
| `rich`, `rich-growing` | the answer with everything; the same while it arrives, in the middle of a figure |
| `temporary`, `temporary-new` | a temporary chat with a conversation; an empty one |
| `versions`, `long`, `full` | "3 of 3"; 40 questions and 60 more chats; the room is full and the line at `firstKept` |
| `stopped`, `length`, `cut`, `closed`, `error`, `unloaded`, `offline`, `error-<code>` | how an answer can end; every code that an answer can have |
| `file-reading`, `file-ready`, `file-failed`, `file-scan`, `refused` | files in the field of the empty chat |
| `file-part`, `file-out` | pages 181 to 240 were not read; a file that was taken out |
| `voice`, `reading`, `voice-load`, `voice-denied`, `voice-no` | speaking, reading aloud, and why not |
| `key`, `bad-key`, `omlx-missing`, `omlx-off`, `omlx-other`, `omlx-searching`, `loading`, `omlx-loading`, `omlx-loading-other`, `old-model` | the oMLX app and the model |
| `setup`, `setup-running`, `setup-waiting`, `setup-empty`, `setup-old`, `setup-other`, `app-off`, `app-key` | the card of the set-up: the offer, the download, a question that waits, an app without a model, a macOS that is too old, a server by hand that wants a key; the app is off or asks for its key, with the quiet link (`demo/setup.mjs` plays it: `demo.setup.tell(state)`, `demo.setup.done()`) |
| `own-off`, `own-broken`, `own-unloaded`, `own-starting`, `own-error-off`, `own-error-memory` | Capiz's own oMLX |
| `own-rests` | Capiz's own oMLX does not run: the menu of models shows what is known and starts nothing |
| `other`, `other-lmstudio`, `other-llamacpp`, `other-plain`, `other-start`, `other-web`, `other-unknown`, `other-searching`, `other-busy`, `other-empty`, `other-off`, `other-off-start`, `other-changed`, `other-key`, `other-no-model`, `other-quiet`, `other-secret`, `other-hostile`, `other-cut`, `other-cut-early`, `other-error-<code>`, and in the small window `window-other…` | another engine |
| `find`, `unread` | `go('find', { text: 'deposit' })`, dots in the list |
| `window`, `window-writing`, `window-refusal`, `window-error`, `window-long`, `window-new`, `window-waiting` | the small window |

## Checks

`node --test tests/chat/web/*.test.mjs` in the box: engine, marks, `draw` and the kinds of figures, prose (in the real WebKit), and `demo.test.mjs`, which opens every scene and fails on any line of the console. `node tests/chat/web/demo/check.mjs`: string tables, codes, no HTML from strings in the views.
