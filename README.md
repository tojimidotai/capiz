<p align="center"><img src="docs/icon.png" width="112" alt="The Capiz icon: a window of shell panes, half open, with the sun over the sea behind it"></p>

<h1 align="center">Capiz</h1>

<p align="center"><b>One Mac window for your agents, your chat and your code.</b></p>

<p align="center">Chat with an AI model that runs on your own Mac. Say what you want built and watch it appear.<br>Hand over work to Hermes Agent, if you use it. One click in the app sets up the local AI.</p>

<p align="center"><a href="#one-click-sets-up-the-local-ai">One-click setup</a> · <a href="#say-what-you-want-built-watch-it-appear">Code</a> · <a href="#a-chat-that-is-separate-from-hermes">Chat</a> · <a href="#a-home-for-your-hermes-agents">Agents</a> · <a href="#build-it">Build it</a></p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/hero-poster.webp">
    <source type="image/avif" srcset="docs/readme/hero.avif">
    <img src="docs/readme/hero.gif" width="830" alt="Capiz in motion: the Code section with the finished page of a coffee roastery, then the Chat section, then the Agents section">
  </picture>
</p>

<p align="center"><sub>For Macs with Apple silicon. There is no ready-made app to download yet: you <a href="#build-it">build it with one script</a>, on macOS 26.2 or newer.<br>Unofficial: not made or endorsed by Nous Research. The pictures show made-up sample data.</sub></p>

## Why one window

Agents in one app, chats in another, coding in a terminal. Capiz puts the three side by side in one window.

It began as a small Mac window for Hermes. Then came a chat and a coding agent, both with a model on your own Mac. When you quit Capiz, the engine
and the model it started stop too, and your Mac gets the memory back.

## One switch, three sections

![The side panel three times: Agents with inbox, routines and team, Chat with temporary and saved chats, Code with projects](docs/layout.jpg)

| | What it is for | What it needs |
|---|---|---|
| **Agents** | Hand over work: chats, schedules, a team, an inbox for the results | Hermes Agent on your Mac |
| **Chat** | Ask, think, read your documents | A model on your Mac |
| **Code** | Say what you want, watch it being built | The same model and oh-my-pi |

The side panel changes with the section, and each section opens the way you left it. The keys ⌘1, ⌘2 and ⌘3 switch, too. In all three, a small number
at the message field shows how fast the model writes.

**Chat and Code work without Hermes**, so they come first here. Already using Hermes? [Go straight to Agents](#a-home-for-your-hermes-agents).

## One click sets up the local AI

![The first start: three cards for Agents, Chat and Code, each with its button. The Chat card says 6 GB, about 16 minutes](docs/setup.jpg)

Once Capiz is built and open, one click gets you:

1. **The engine**, [oMLX](https://github.com/jundot/omlx), made for Apple silicon.
2. **A model** that fits your Mac's memory. Take the one Capiz suggests, or pick another from a list of 19.
3. **The coding agent**, oh-my-pi, when you set up Code.

You see the size and the time before you click, and you need no API key. You can stop and go on later. Every file is checked before it is used. You can
type your first question while the model is still loading.

It needs macOS 15 or newer and about 10 GB of free space. The suggested model is small, so that your first answer comes soon. For bigger projects choose
a bigger one. Your Mac's memory sets the limit: with 8 GB, only three small models fit.

Already have LM Studio, Ollama or llama.cpp? Capiz can [use their models](docs/engines-and-models.md#another-inference-engine) instead. This is new,
and not yet tried with the real programs.

## Say what you want built. Watch it appear.

Code is driven by [oh-my-pi](https://github.com/can1357/oh-my-pi), a powerful open-source coding agent that normally lives in the terminal. Its makers
count 31 built-in tools, from language servers to a debugger. Capiz keeps them, though not every one has been tried here. What Capiz adds is a window:

- **See it live.** The page appears beside the conversation and reloads as the agent works.
- **Point at it.** Click a part of the page and say what should change.
- **Get a second look.** After each request Capiz itself checks that the page opens, its files load, no script fails and it fits a phone.
- **Follow the helpers.** For a bigger job the agent can split the work. You see what each helper does, and can write to it or stop it.
- **Keep what works.** Save a version with a name. It stays on your Mac, in your project's own git history.

![A request in progress: lines lead from the agent to five helpers, each with its task, its steps and its time. Below them the plan with its five steps](docs/helpers.jpg)

**You decide how much it asks:** before every change, only before commands, or not at all. If a project folder brings programs or settings for the
agent, Capiz leaves them out until you say yes.

![A card asks "May it run this command?" and shows the whole command, with the buttons Yes, go ahead, Yes to all commands in this conversation, and No](docs/approve.jpg)

**Not what you meant? Go back.** Capiz saves a copy of your project before every request, if the project is on your Mac's own disk. You see what would
change, then the files and the conversation return to that moment.

![Saved copies: a timeline of the project, and a card that lists what going back to an earlier time would change](docs/go-back.jpg)

> [!WARNING]
> The agent has your full rights, like any program you start. It can reach files outside the project and the internet. The settings decide when it
> asks. They do not lock anything. [What it can reach, and what going back can't undo](docs/code.md#what-the-agent-can-reach)

## A chat that is separate from Hermes

Not every question is a job for an agent. Chat has its own history and its own model, and Capiz passes none of it to Hermes.

![An answer in Chat with a tip and a flowchart that decides between a day trip and the aquarium, depending on the weather](docs/chat.jpg)

Drop in a PDF, a Word file or a picture. Answers come back with tables, charts and diagrams, not only text. Web search is off until you turn it on
in a chat, and then the answer names its sources.

A long text that you paste counts as somebody else's: Capiz does not open its links or search with its words. If you wrote it yourself, one click on
**This is my own text** changes that for this message.

### Temporary chats, for what you don't want to keep

![A temporary chat about a medical appointment. Below the message field: Not saved. It is gone when you erase it or quit Capiz](docs/temporary.jpg)

A temporary chat is never added to your history. Erase it or quit Capiz, and it is gone. If it turns out to be useful, **Keep this chat** saves it.
(Your own oMLX app or another engine [may keep parts in its cache](docs/chat.md#limits).)

## A home for your Hermes agents

[Hermes Agent](https://github.com/NousResearch/hermes-agent) is an open-source AI agent by Nous Research. It keeps a memory and can work on a schedule.
If it runs on your Mac, Capiz finds it and shows it in this window.

![The Team page: two agents, and for one of them its instructions, model, memory, skills, tools and what needs attention](docs/team.jpg)

- **Build a team.** Each agent gets its own instructions, model and abilities. Up to six can share one group chat, called a room.
- **Let them work while you don't.** Routines run on a schedule, and the results wait in the inbox.
- **Stay in charge.** When Hermes asks before a command, you see the command as Hermes shows it. Unusual characters are marked, because they can hide
  what it really does.
- **Keep the list tidy.** Archive a chat and bring it back later, or [delete it for good](docs/agent-pages.md#your-chats).
- **Ask from any app.** While Capiz is open, Control-Shift-Space opens a small panel on top.

<p align="center">
<a href="docs/routines.jpg"><img src="docs/routines.jpg" width="410" alt="Routines: scheduled prompts, with three that need attention at the top"></a>
<a href="docs/kanban.jpg"><img src="docs/kanban.jpg" width="410" alt="Kanban: a board of cards that agents pick up"></a>
</p>

Kanban, skills, memory, connections and more: [all twelve pages](docs/agent-pages.md). Your chats, memories and routines stay in Hermes' own folder, and
Hermes keeps running when you quit Capiz. The official app is [Hermes Desktop](https://hermesagent.com/desktop). Capiz is an independent alternative,
with a separate local chat and a coding agent in the same window.

## 13 themes, each in light and dark

![The same window in five dark themes, in slanting strips: green, violet, red, teal and gray](docs/themes.jpg)

The picture shows five of the dark ones in one window. You can also import a theme file or let an agent design one.

## What stays on your Mac, and what can leave

| | Stays on your Mac | Can leave |
|---|---|---|
| **Chat** | Questions, files and answers | Search words and page visits, if you turn on web search |
| **Code** | Requests and code, with the model on your Mac | What the agent looks up or sends. Your text too, if you set up a cloud key or agree to a project's settings that name another model. With **Only this Mac** on, only models on your Mac answer |
| **Agents** | Your chats, memories and routines, in Hermes' own folder | Whatever Hermes sends, for example to a cloud model. Live voice, if you allow it, goes straight to OpenAI |
| **Capiz itself** | Its settings. It has no account and collects no usage statistics | Downloads you click, and the lists of plugins and models |

An engine that you add yourself follows its own rules. How Capiz protects Hermes and your files, and where that protection ends:
[Security and your data](docs/security.md).

## Where it stands

Capiz is young, version 0.7.0. Good to know before you build it:

- Code and Chat were tried on one Mac with macOS 27. LM Studio, Ollama and llama.cpp were tested only with programs that imitate them.
- Local models make mistakes. Check what matters.
- It works with a Hermes on the same Mac, not with a remote one. It was written against Hermes 1.0.7. Newer versions may behave differently.
- Chat and Code speak English only. The chats with Hermes have 20 more languages.
- The app is not notarized by Apple, and updates mean building again.

[All known limits](docs/security.md#known-limits)

## Build it

There is no installer yet, and Capiz contains neither Hermes nor an AI model. You build it on your own Mac with one script, which downloads no
packages. You need Apple's Command Line Tools with the macOS 26 SDK or newer (`xcode-select --install`). Apple offers them for macOS 26.2 and newer.
The finished app is made for macOS 14 and newer, but so far it was only tried on macOS 27.

```sh
git clone https://github.com/tojimidotai/capiz.git
cd capiz
./Capiz/build.sh
open "build/Capiz.app"
```

If it stops at "out of date for this Mac's Unicode data", one more command helps. You find it in [Build and test](docs/build.md), with the requirements,
the tests, and a way to try Capiz with a fake Hermes.

Capiz is written in Swift. Its pages are plain JavaScript, HTML and CSS, shown by the web view that comes with macOS. There is no Electron in it.

This page is the only official source of Capiz. If somebody offers you a finished app, it is not from here.

## More to read

[Agents](docs/agent-pages.md) · [Chat](docs/chat.md) · [Code](docs/code.md) · [Engines and models](docs/engines-and-models.md) · [Security and your data](docs/security.md) · [Build and test](docs/build.md) · [Version history](docs/history.md) · [Report a security problem](SECURITY.md)

## Credits

Capiz stands on other people's work:

- Much of the web interface comes from [Hermes Browser Extension](https://github.com/abundantbeing/hermes-browser-extension) by Jon Komet (MIT).
- **Hermes Agent** by Nous Research (MIT) runs the agents.
- **oh-my-pi** by Can Bölük and Stencil Labs, Inc. (MIT), a fork of Pi by Mario Zechner, does the coding.
- **oMLX** by Jun Kim and the oMLX contributors (Apache 2.0) runs the models, on Apple's MLX.

None of them makes, endorses or supports Capiz. Their names only say what it works with.

## Licence

The new code and artwork of Capiz are under the [MIT License](LICENSE): use it, change it, share it, and keep the notice. The parts by others keep their
own licences. They are all listed in [LICENSES.md](LICENSES.md). If you publish a changed version, please give it its own name and icon.

## Why it is called Capiz

![The Capiz opening: a purple window of shell panes slides open on a low sun over the sea](docs/opening.jpg)

Capiz is the thin, translucent shell that houses in the Philippines use as window panes. Each time you start the app, such a window slides open, and
the light comes in. Mabuhay.
