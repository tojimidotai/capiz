# Build and test

[Back to the README](../README.md)

## What you need

- A Mac with Apple silicon. To build: macOS 26.2 or newer, because Apple offers the tools below only from there on. The finished app is made for
  macOS 14 and newer, but so far it was only tried on macOS 27.
- Apple's Command Line Tools with the macOS 26 SDK or newer. Install them with `xcode-select --install`.
  The build downloads no packages.
- Hermes Agent, for everything except Code and Chat. The app was written against version 1.0.7.
- For Chat: oMLX with a model. Capiz downloads both when you click and checks that the files are the ones it was made for. This needs macOS 15 or newer
  and about 10 GB of free space at first (8 GB on a Mac with 8 GB of memory). Or use your own oMLX app with a model in it. Capiz was tested with version 0.8.9.
  Or use [another engine](engines-and-models.md#another-inference-engine) with a model in it.
- For Code: the same, and oh-my-pi. Capiz downloads oh-my-pi when you click (363 MB, keep about 2.4 GB free) and checks that
  the file is the author's. It was tested with version 19.8.14. If Python 3.10 or newer and Apple's tools are there, Code uses them for its checks.
- For [Chat on your phone](phone.md): Tailscale on the Mac and on the phone. Capiz doesn't download it. The build and the tests don't need it.
- Python 3, only for the fake gateway and the tests. The fake gateway is written for Python 3.12. The
  `python3` in Apple's tools may be older.
- Node 22 or newer, only for the tests.

## Build and open

Run this in the repository folder:

```sh
./Capiz/build.sh
open "build/Capiz.app"
```

It makes two apps:

- `build/Capiz.app` is the release app. Use this one.
- `build/dev/Capiz.app` is a developer copy with test switches. It refuses to start on its own, so that it
  can't change your real Hermes by accident.

`HS_BUILD_ONLY=try ./Capiz/build.sh` makes a third one, `build/try/Capiz Dev Build.app`, to try things in. It keeps its data in
`data/try` and does not use your real Hermes. The agent in its Code section still has your full rights.
`HS_BUILD_ONLY=chat-try ./Capiz/build.sh` makes the same kind of copy for Chat, `build/chat-try/Capiz Chat Test.app`, with its data in
`data/chat-try`.

### What macOS will do

The app is signed "ad hoc". It has no Apple Developer ID, and Apple has not checked it.

- A copy you built on this Mac should open normally, because macOS did not mark it as a download.
- A copy that came from the internet, a message or AirDrop will be blocked the first time. You can allow it in
  System Settings > Privacy & Security. Do that only if you trust where it came from. Building it yourself is safer.
- Each new build has a new signature. macOS may then ask again for the microphone or screen recording.

### If the build stops at "out of date for this Mac's Unicode data"

The app keeps a table of look-alike
characters, made from the Unicode data in macOS. Another macOS version can have different data. Make the table
again, then build again:

```sh
.cache/tmp/hs-unicode-lookalikes --write Capiz/Web/lib/unicode-lookalikes.mjs
```

## Try it without Hermes

A fake gateway in `tools/mock-gateway` plays scripted answers. It uses no AI model and runs no commands.

1. Start the fake gateway in the repository folder and leave it running:

   ```sh
   python3 tools/mock-gateway/mock_gateway.py
   ```

2. In a second Terminal window, in the same folder, open the developer copy:

   ```sh
   open -n --env HERMES_HOME="$PWD/data/mock/home" "build/dev/Capiz.app"
   ```

You will see two sample agents with sample chats. Some words in a message pick a script: `tool`, `approve`,
`clarify`, `slow` or `error`. Press Control-C in the first window to stop the gateway. Both programs save their
files in `data/` in the repository. The developer copy leaves out screen capture. If the gateway says the socket
path is too long, move the repository to a folder with a shorter path. `tools/mock-gateway/README.md` has all
the options.

## Run the tests

```sh
zsh tests/run-all.sh                 # node, guard and swift
zsh tests/run-all.sh --only guard    # one part
zsh tests/run-all.sh --selftest      # also the fake gateway's own test, about 3 minutes
zsh tests/run-all.sh --real          # also Code with the real oh-my-pi, about 90 seconds
```

`node` checks the interface code. `guard` checks the security rules. `swift` checks notifications, quick ask,
drag and drop, screen capture, the app's data folder, the startup opening, the set-up of the local AI, Code, Chat and Chat on your phone (with a stand-in for Tailscale). The tests don't open the app and don't
contact a real Hermes. The results are in `.cache/test-out/`. `--real` needs the oh-my-pi program for Macs with Apple chips,
exactly version 19.8.14: name its file in `CAPIZ_OMP_FILE`. Without it this part is skipped, and the run still says that all parts passed. oh-my-pi then contacts public servers for its model lists and leaves a keychain entry.

## Project layout

```
Capiz/Sources/App/   the Mac app, in Swift
Capiz/Web/           the interface, in plain JavaScript, HTML and CSS
Capiz/Web/studio/    the pages around the chat (Inbox, Code, Chat, Skills, Memory and so on)
Capiz/Resources/     icon, Info.plist, permissions, library checksums and the startup picture (Opening.metal)
Capiz/build.sh       the build script
tools/               the fake gateway, icon and artwork makers, and test helpers
tests/               the automated tests
docs/                these pages and the pictures
build/, data/        made on your Mac, not part of the repository
.cache/              all build caches and test results, also not part of the repository
```
