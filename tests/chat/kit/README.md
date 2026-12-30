# Test kit of Chat

Contract: `Capiz/Sources/App/ChatTypes.swift` (types, limits, command table, events, protocols) and the examples in `tests/chat/contract/`.
Check both: `zsh tests/chat/swift/contract.sh` (15 s, several at the same time are fine) and `node --test 'tests/chat/contract/*.test.mjs'`.

## Compile and run

    K="${0:A:h}/../kit"; source "$K/../../../tools/env.sh"
    zsh "$K/build.sh" small mystore ChatStore "${0:A:h}/store/"*.swift          || exit 1
    zsh "$K/run.sh" mystore 60 "$HS_ROOT/.cache/test-bin/chat-mystore/mystore"  || exit 1

- `build.sh [-O] [--dev] <set> <output> <files...>`. A name without a slash is `Capiz/Sources/App/<name>.swift` or a file of this folder. `Check.swift` always
  comes along. The output goes to `.cache/test-bin/chat-<name>/<name>`; a path must also be below `.cache/test-bin`. The program needs `@main` or a `main.swift`.
- Sets: `small` = CodeTypes, CodeStore, ListenerOwner, OmlxClient, ChatTypes. `wide` = small and all of `tests/code/swift/joined.sh` with its stubs, DropPolicy,
  DropIntake. No HS_DEV, as in joined.sh; `--dev` works with `small` only (`wide` would need MainWindowController).
- `AppSchemeHandler` compiles on top of `wide`: add `AppSchemeHandler NetworkProxy WebIntegrity` and in your test
  `extension AppPaths { static var webRootOverridden: Bool { false } }` and `enum WebManifest { static let files: [String: String] = [:] }`.
- `run.sh <package> <seconds> <program> [arguments...]`: empty environment, HOME, CFFIXED_USER_HOME and TMPDIR inside the project, a time limit (exit code 124).
  Exit code 3: the program left something with its name in the real `~/Library`. Never start a compiled program without it.
- `box.sh <command>` (or a script on standard input): the command and all it starts can write only in this checkout, reach only 127.0.0.1 and there not the real oMLX (8000)
  and Hermes (8080, 8642, 9119), and can't read keys. `run.sh` uses it by itself. **Start everything through it**: compilers, node, python, pictures. Only a program that starts
  `sandbox-exec` itself (the reader) needs `run.sh --own-box`. A refused step says "Operation not permitted": then the step is wrong, not the box.
- **Never `NSTemporaryDirectory()` or `FileManager.temporaryDirectory`**: macOS ignores TMPDIR there and gives a folder in `/var/folders`, outside the
  project. `run.sh` can't see that, so `build.sh` refuses such files. Tests take `Kit.work`, the app a folder of its store.

## Helpers

- `Check.swift`: `check(ok, "what")`, `same(a, b, "what")`, `finish("name")` (last line, ends the program), `await until(3) { ... }`, `text(json)` (sorted keys),
  `decode(json, Type.self)`, `Kit.work` (an empty folder for this run), `Contract.shape("Chat", 0)` (an example as a value), `Contract.read("refused.json")`.
- `StandIn.omlx("web", "normal", time: 0.02)`, `StandIn.web()` and `StandIn("fake_tavily.py", ["--stdin"])` start the servers below: `.port`, `.pid`, `.first`, `.play("cut")`, `.events("closed")`,
  `.requests("/v1/chat/completions")`, `.stop()`. Real `OmlxClient`: `places: .init(app: { s.pid }, installed: { true }, standardPort: s.port)`, `find(port: nil)`.
  Its `CodeStore(data:)` needs a folder that exists. Give the key with `store.setKey("made-up-key-0000")`.
- `Stand.swift`: `FakeStore` (all in memory, real tree of versions, temporary chats with `createTemporary` and `keep`; only their files are on the disk; `full = .no_space`
  stops everything but temporary chats), `FakeOmlx` (`next.other`: another engine instead of oMLX), `FakeAsker` (`turns`, `FakeAsker.call(...)`, `.hold` then, when `isOpen`, `say`/`end`; `bodies`, `stopped`; `results` for
  the search), `FakeFinder` (the search service with a key: `key`, `results`, `words`, `before`), `FakeReader` (`slow`, `done(file)`, `refuse`, `web` for a page, `webImage` for a picture), `FakeWeb` (`pages`, among them `FakeWeb.kitchen` with five pictures;
  `pictures`, `beforePicture` for one that is late, `looked`: the addresses that were asked for), `FakeVoice`, `FakeDesk` (`says`), `FakeOutlet` (`events("text")`, `gone`,
  `fails`, `slow`). They note calls: `took()` gives the list and empties it. Use them on the main thread.
- `StandPure.swift`: `ChatRequest` and `ChatPassage` in a simple form, for the tests of the contract and the window without the real ones (same names). Not with the texts of the plan.
- `sample/`: the files of the tests. `rich.md` is an answer with everything that an answer can have (all kinds of figures, colours, call-outs, tables, a broken diagram and a
  colour that is never closed); the page gets it from `tests/chat/web/rich.mjs`, the same text line by line. After a change write that one again; `contract.test.mjs` compares
  them. `kitchen.jpg` is a drawn photo of 1,200 x 800 with a place, a device and a remark in it: none of that may be in what Capiz keeps.

## Contract files

- `"=Chat"` = first example in `shapes.json`, `"=Chat/1"` = the next one, also inside others. `{"=repeat": ["x", 9]}` = 9 letters, `{"=list": [v, 9]}` = 9 times v, `{"=units": [97, 55357]}` =
  a text from its UTF-16, for half letters.
- `commands.json`: `from` both, main or window; `gate` none, here or click. In an example `gate` overrides that, `window: false` = refused in a small window,
  `only: "window"` = this is what a small window gets. `errors.json`: `do` = a command, or `page:model`, `page:edit`, `page:again` for the page itself.
- `old/chat/`: a data folder that the version before this one wrote (assistants, `askWeb`, a chat whose search still asks). `old.swift` reads it with the shapes of today:
  everything opens, nothing of it needs to be changed. Copy it before a test writes.
- `stand.test.mjs`: the stand-in of the page (`tests/chat/web/mock-*.mjs`) against all this.
- `refused.json`: `window` = comes from the small window of that chat (`ChatRule.fromWindow(...) == nil`), else `!ChatRule.accepts(..., window: false)`.

## What the parts have to know

The page, before it sends:
- Never a payload key `op`. The same file only once in a question. Look values without `src(`, `image(`, `image-set(`, `/*`, `<!--`.
- Every text through `text.toWellFormed()`: `slice` can leave half a letter, and that is refused.
- One-line fields (a title, the name of a model) without control characters.
- Links as `new URL(href).href`; one with a user name in it is refused. Show what that gives, not the text of the link: a look-alike letter then shows as `xn--`.
- A picture in the composer and in the question: `chat.file.picture` with `small: true`.

The page, from the events:
- The phase comes from `live`. `chat` comes only when something else of the chat changed. `sources`, `room`, `draft` and `file` change what `path` or the snapshot gave.
- A file that the page knows already is newer than the one in the answer of `chat.file.pick`: its events can be faster than the answer.
- The empty chat is not taken from `chats` but asked for with `chat.new`. A temporary one stands in `chats` from the start, also while `empty` is true. `chat.find` looks through messages only, titles are filtered by the page.

The center and the bridge:
- Events go through `ChatEvent.seen`, the hello through `ChatHello.seen`. Nothing else reaches a view. The hello of the main page leaves out empty chats of windows.
- `voice.stop` and `voice.quiet` from a small window count only for its own chat; its answers go through `ChatVoiceState.seen(from:)`.
- `message` again when thinking ends (`thinkMs`), when the pages of the question are known, and at the end, also after an error. `file` for the files of a new
  question (`sent`), and for new files to the other view. `room` after planning and after the end. `sources` before the `message` that names them.
- `path` after another version, an edit, a try again, and a removed file. `room` may differ from a new snapshot while an answer is being written.
- Search words from the model through `ChatText.words`, then `ChatWall`: what may be private is not sent, the step ends `refused`, and the model reads why. Nobody is asked.
- `chat.send` says in `pasted` what the person did not write himself. The wall treats it like a file. If a piece is not in the text, all of the text counts as pasted. A question brings it back (`Question.pasted`), so that "Change" can send it again.
- `mine` in `chat.send`, or `own` in `chat.again` (a real click): the person says that a pasted text is his own. Then only what `ChatWall.kept` finds in it stays pasted, and its other links become sources.
- A temporary chat is deleted when nothing is in it (no question, no draft, no file) and another chat is opened, and at the end of Capiz every one of them.
- Pictures of a page: all addresses of `ChatPage.pictures` at the same time, each through `ChatReading.webPicture`, the first three good ones in the order of the page, and the
  answer goes on after 6 s with what is there.
- Texts from outside of Swift through `ChatText.whole`, else `JSONSerialization` can't write the request.
- No model chosen yet (`prefs.model` empty): the first loaded one.

Files and web: a helper that runs can't be stopped. `remove` and `stop` must make sure that its result is thrown away.
oMLX: never follow a redirect. `URLSession` does it by itself and sends the whole chat along (scene `http-moved`: `/elsewhere` must not be in the log).

## fake_chat.py: oMLX

`/usr/bin/python3 -I -B fake_chat.py --scene web --log FILE --time 0.02`. First line `{"port", "pid"}`. Everything about options, steps and the log: head of the file.
Waits below are for `--time 1`. A chat request takes the next turn; the last one stays.

- answers: normal, letters (cut in the middle), nothink, doubled, doubled-length, rich (sample/rich.md), quiet, quiet-comment, quiet-inside, cold (12 s silence), cached, slow (60 s), marks,
  links (hostile markdown), long-think (62,000 characters), other-model, two-answers (try again, edit)
- ends: noend, cut, cut-line, cut-letter (in the middle of an "ö"), cut-early, nodone, length-think, length-text, length-call (must not run), cancelled, hang, hang-early, flood, flood-think, rubbish
- http: http-moved, http-401, -404, -507, -409, -409-failed, -400-long, -400, -422, -413, -503, -503-queue, -500, echo-key (repeats the key, HTTP and stream)
- lines (an error inside the stream; with `-after`: after text): line-picture, line-long, line-busy, line-engine, line-tool, line-cut (broken inner JSON),
  line-after-call (must not run)
- tools: web (search, page, answer), web-only-search, web-again (the second search has a name and a number: not sent), web-private (an e-mail address, then general
  words), web-from-file (words of the lease), web-pictures (shows `[w1 i1]`, names `[w1 i2]`, invents `[w1 i9]`), two-calls, unknown-tool, broken-arguments, bad-source, long-words, endless-calls,
  many-calls, call-without-finish, text-and-call, search-limited, -none, -failed, -setup, -funds, -full, -rubbish, -hostile, -http, -slow
- models: unloaded, loading, gets-loaded, vanish, pushed-out, no-models, load-memory, load-refused, load-slow, starting-up, other-program (never gets the key)

**URLSession ends a broken answer (scene `cut`) without an error.** Only the missing finish line tells it from a whole one: end the stream without `.end`.
In the log `key` is none, right or wrong, `leak: true` means the key stood in a body, `unloaded: true` that a request made oMLX load a model.

## fake_web.py: the internet

`/usr/bin/python3 -I -B fake_web.py --work FOLDER --log FILE`. First line `{"port", "counter", "cert", "stranger", "pid"}`. TLS for one.example, two.example,
three.example and www.; `wrong.example` shows a certificate nobody trusts. The test's resolver gives 127.0.0.1 for these names and lets it pass only with this port.
`{"event": "counted"}` must never be in the log: somebody followed a redirect to this Mac. `fake_web.py --list` shows all 78 pages, among them:

- good: /, /deposit, /back?id=7, /plain, /markdown, /json, /latin1, /chunked, /close, /redirect, /redirect-relative, /redirect-1, -2, -3, /late, /long, /cookie
- refuse: /pdf, /picture, /notype, /empty, /404, /500, /gzip, /not-http, /short, /chunked-broken, /chunked-huge, /headers (1 MB), /big, /big-chunked, /endless,
  /drip, /silent, /stops, /redirect-4, -loop, -http, -this-mac, -this-mac-http, -localhost, -number, -ipv6, -ipv6-v4, -port, -private, -user, -file, -none
- pictures: /kitchens (one to share, three large ones, a small one, and a logo, a pixel, an SVG, a banner, a `data:` one that nobody wants), /kitchens-hard (private, broken,
  too big, on this Mac, and two that are good), /img/... by themselves: share.jpg (kitchen.jpg), window, shelf, table, small, logo, banner, plan.svg, broken, huge (30,000 x 30,000
  in 0.5 MB), heavy (over 4 MB), page (HTML), late (10 s), home (leads to this Mac), moved
- hostile text: /hostile (orders to the model), /loading (everything that could load something while it is read)

## fake_tavily.py: the search services with a key

`/usr/bin/python3 -I -B fake_tavily.py --scene normal --key KEY --log FILE --time 0.02`. First line `{"port", "elsewhere", "pid"}`. A dev run takes the port as `CAPIZ_CHAT_SEARCH`;
without it a dev run asks where nobody listens. `{"event": "elsewhere"}` must never be in the log: somebody followed a redirect with the key. It plays Tavily (`/search`) and Firecrawl (`/v2/search`);
a scene is for both, `play("firecrawl:used")` for one of them. Scenes (`--list`):
normal, none, nodata, failed, hostile, ads, many, refused, forbidden, used, paid, busy, bad, down, moved, rubbish, list, wrong, half, letters, cut, huge (6 MB), slow (60 s).
