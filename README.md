<p align="center"><img src="docs/icon.png" width="112" alt="The Capiz icon: a window with four panes and a rising sun, in black on white"></p>

<h1 align="center">Capiz</h1>

<p align="center"><b>One Mac window for your agents, your chat and your code.</b></p>

<p align="center">A new look for your Hermes agents. Chats with an AI model on your own Mac that looks things up for you, also from your phone.<br>Powerful coding with oh-my-pi: you describe it, it builds it. One click in the app sets up the local AI.</p>

<p align="center"><b>No Hermes? Chat and Code work without it.</b></p>

<p align="center"><a href="#a-new-look-for-your-hermes-agents">Agents</a> · <a href="#casual-chats-on-your-mac-and-your-phone">Chat</a> · <a href="#say-what-you-want-built-watch-it-appear">Code</a> · <a href="#one-click-sets-up-the-local-ai">One-click setup</a> · <a href="#how-it-protects-you">Safety</a> · <a href="#build-it">Build it</a></p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/hero-poster.webp">
    <source type="image/avif" srcset="docs/readme/hero.avif">
    <img src="docs/readme/hero.gif" width="830" alt="Capiz in motion: the team of agents, a chat on the Mac and on the phone, and a small game that is built in Code">
  </picture>
</p>

<p align="center"><sub>Release Candidate 0.9.0, for Macs with Apple silicon. There is no ready-made app to download yet: you <a href="#build-it">build it with one script</a>, on macOS 26.2 or newer.<br>Unofficial: not made or endorsed by Nous Research. The pictures show made-up sample data.</sub></p>

## One window instead of three

Agents in one app, chats in another, coding in a terminal. Capiz puts the three side by side.

![The side panel three times: Agents with inbox, routines and team, Chat with its list of chats, Code with projects](docs/layout.jpg)

| | What it is for | What it needs |
|---|---|---|
| **Agents** | Hand over work: chats, schedules, a team, an inbox for the results | Hermes Agent on your Mac |
| **Chat** | Ask, think, read your documents, on the Mac or on your phone | A model on your Mac |
| **Code** | Say what you want, watch it being built | The same model and oh-my-pi |

Each section opens the way you left it, and ⌘1, ⌘2 and ⌘3 switch between them. When you quit Capiz, the engine and the model it started stop as well,
and your Mac gets the memory back.

## A new look for your Hermes agents

[Hermes Agent](https://github.com/NousResearch/hermes-agent) is an open-source AI agent by Nous Research. It keeps a memory and can work on a schedule.
If it runs on your Mac, Capiz finds it and shows it in this window.

![The Team page: the agents on the left, and for one of them its instructions, model, abilities and what needs attention](docs/team.jpg)

**Set up an agent on one card.** Give it a name, a picture and a line about its job. Start blank, or with a copy of an agent you already have. Later you
change its instructions, its model and its abilities on the page Team.

![The card for a new agent, with its name, its picture and what it starts from, and a preview of how it will look](docs/agent-new.jpg)

- **Let them work while you don't.** Routines run on a schedule, and the results wait in the inbox.
- **Put them in one room.** Up to six agents can share a group chat.
- **Go back and forth.** A chat you click opens at once, and the list keeps its order.
- **Ask from any app.** While Capiz is open, Control-Shift-Space opens a small panel on top.

<p align="center">
<a href="docs/routines.jpg"><img src="docs/routines.jpg" width="410" alt="Routines: prompts that run on a schedule"></a>
<a href="docs/kanban.jpg"><img src="docs/kanban.jpg" width="410" alt="Kanban: a board of cards that agents pick up"></a>
</p>

Skills, memory, connections and more: [all the pages](docs/agent-pages.md). Your chats, memories and routines stay in Hermes' own folder, and Hermes
keeps running when you quit Capiz. The official app is [Hermes Desktop](https://hermesagent.com/desktop). Capiz is an independent project.

## Casual chats, on your Mac and your phone

Not every question is a job for an agent. Chat talks to a model on your own Mac. It has its own history, and Capiz passes none of it to Hermes.

![An answer in Chat about a PDF: a tip, small marks that name the page, and a chart](docs/chat.jpg)

Drop in a PDF, a Word file or a picture. Answers come with tables, charts and diagrams.

### It looks things up, on Reddit and X too

"Which local model is best for my Hermes agent? What do people on Reddit say?" Turn on **Web search** in a chat, and the model on your Mac does the
homework before it answers, and names its sources. It is off until you turn it on.

![An answer in Chat with web search on: the verdict, a table, what comes up on Reddit, and above it the line that tells what was searched and read](docs/research.jpg)

<sub>Made-up sample data, like in all pictures here. It is no advice about these models.</sub>

- **It asks people, not only websites.** A search can be meant for Reddit, X, GitHub, Hacker News or Stack Overflow.
- **Sites that know the subject come first:** newspapers, test labs, health authorities, big shops. Small sites keep a few places, because often only
  they know a new app.
- **It reads before it answers.** Up to 10 searches and 14 pages for one answer. If the model wants to answer too early, Capiz sends it back to read.
- **You see what it did.** One line above the answer shows each search, who was given the words, and which pages were opened and which were not.

It works without a key, but the free search often finds nothing. For good results add a key of your own for [Tavily](https://tavily.com),
[Firecrawl](https://www.firecrawl.dev) or both. Both have a free plan. Firecrawl is the one that finds Reddit. [Where to enter a
key](docs/chat.md#a-key-for-better-searches), and [where your words go](docs/chat.md#what-can-leave-this-mac).

### The same chats on your phone

![The same answer twice, with its searches and sources: in the Capiz window on the Mac, and on a phone beside it](docs/phone.jpg)

Read on, ask, or send a photo from the sofa. The model on your Mac answers, so the Mac has to be awake and Capiz open. **Web search works there too**: you
ask in the shop, your Mac searches, reads and compares, and the answer is in the same chat when you are back at your desk.

This is off until you turn it on. Your phone then comes in through [Tailscale](https://tailscale.com), a private network between your own devices, which
you need on both. Being in that network is not enough: you also pair the phone with a code that your Mac shows. So far it was tried with one iPhone.
[Set it up, and see what stops a stranger](docs/phone.md)

### Temporary chats

A temporary chat is never added to your history. Erase it or quit Capiz, and it is gone. Turns out useful? **Keep this chat** saves it.
(Your own oMLX app or another engine [may keep parts in its cache](docs/chat.md#limits).)

## Say what you want built. Watch it appear.

Code is driven by [oh-my-pi](https://github.com/can1357/oh-my-pi), an open-source coding agent that normally lives in the terminal. Its makers count
31 built-in tools. Capiz keeps them, though not every one has been tried here, and puts a window around them.

![Several helpers build the small game Paper Boat, each with its task and its steps. Beside them the game runs in the live preview](docs/helpers.jpg)

- **See it live.** The page appears beside the conversation and reloads as the agent works.
- **Follow the helpers.** For a bigger job the agent can split the work. You see what each helper does, and can write to it or stop it.
- **Point at it.** Click a part of the page and say what should change.
- **Get a second look.** After each request Capiz checks that the page opens, its files load, no script fails and it fits a phone.
- **Save a version.** Give a state that works a name, and it stays in your project's own git history, on your Mac.

### Full speed, and the way back

You choose how much the agent asks: before every change, only before commands, or not at all. The last one is **Full speed**: pick it in the menu below
the message field, and the agent builds without waiting for you.

![The menu "How much to ask" with its three choices: Ask me first, Ask before commands, Full speed](docs/full-speed.jpg)

> [!WARNING]
> At Full speed the agent does not ask first, and it has your full rights, like any program you start. It can reach files outside the project, and the
> internet. The other two settings only decide when it asks. They do not lock anything. [What it can reach](docs/code.md#what-the-agent-can-reach)

**Your safety net is a saved copy.** Capiz makes one before every request, if the project is on your Mac's own disk. You see what would change, then the
files and the conversation return to that moment. Going back can't undo what happened outside the project, such as a file changed elsewhere, a program
installed or something sent.

![Saved copies: a timeline of the project, and a card that lists what going back to an earlier time would change](docs/go-back.jpg)

## One click sets up the local AI

![The set-up: Capiz says what it gets, how big it is and how long it takes, before you click](docs/setup.jpg)

Once Capiz is built and open, one click in Chat or Code gets you what is missing:

1. **The engine**, [oMLX](https://github.com/jundot/omlx), made for Apple silicon.
2. **A model** that fits your Mac's memory.
3. **The coding agent**, oh-my-pi, when you set up Code.

You need no API key, and every file is checked before it is used. It takes macOS 15 or newer and about 10 GB of free space.

**Which model is right for this Mac?** The list has 19. Each one says whether it fits your memory, and one is marked as recommended. The first one is
small on purpose, so that you get an answer soon. For bigger projects choose a bigger one. With 8 GB of memory only three small ones fit.

![The list of models. Each has a line about what it is good for, its size, and whether it fits this Mac](docs/models.jpg)

Already have LM Studio, Ollama or llama.cpp? Capiz can [use their models](docs/engines-and-models.md#another-inference-engine) instead. This is new,
and not yet tried with the real programs.

## How it protects you

**It asks before it acts.** In the [standard setting](docs/code.md#how-much-it-asks) the agent in Code changes files by itself, but shows you a command
before it runs. When Hermes asks before a command, Capiz marks unusual characters in it, because they can hide what it really does. If a project folder
brings programs or settings for the agent, Capiz leaves them out until you say yes.

![A card asks "May it run this command?" and shows the whole command, with buttons to say yes or no](docs/approve.jpg)

**You can ask, too.** Not sure what the agent in Code is doing? Ask it on the side. The answer changes nothing, and the work goes on.

![A question on the side, with its answer, while the agent goes on working](docs/aside.jpg)

**Chat is careful with other people's text.** A web page or a document can hide orders for the model. This is called prompt injection, and Capiz makes it
harder:

- Capiz gives the model in Chat two tools, and only with web search on: search, and open a page. It gets none to run commands or change your files.
- Before a search, Capiz checks the words and holds back what looks private. It opens only public web pages.
- A long text that you paste counts as somebody else's, so its links stay closed. If it is yours, click **This is my own text**.

These steps lower the risk. They do not remove it. [Security and your data](docs/security.md) says where each one ends.

## The tour, in about a minute

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/tour-poster.webp">
    <source type="image/avif" srcset="docs/readme/tour.avif">
    <img src="docs/readme/tour-poster.webp" width="830" alt="A longer tour of Capiz: the agents, a chat on the Mac and the phone, a game built by several helpers, the one-click setup, and the ways Capiz protects you">
  </picture>
</p>

## 13 themes, each in light and dark

![The same window in five themes, in slanting strips](docs/themes.jpg)

You can also import a theme file or let an agent design one. The phone takes the theme of your Mac.

## What stays on your Mac, and what can leave

| | Stays on your Mac | Can leave |
|---|---|---|
| **Chat** | Questions, files and answers | Search words and page visits, if you turn on web search. With a key for Tavily or Firecrawl, the words go there, and some also to the free search. If you pair your phone: all your chats, to that phone, through Tailscale |
| **Code** | Requests and code, with the model on your Mac | What the agent looks up or sends. Your text too, if you set up a cloud key or agree to a project's settings that name another model. With **Only this Mac** on, only models on your Mac answer |
| **Agents** | Your chats, memories and routines, in Hermes' own folder | Whatever Hermes sends, for example to a cloud model. Live voice, if you allow it, goes straight to OpenAI |
| **Capiz itself** | Its settings. It has no account and collects no usage statistics | Downloads you click, and the lists of plugins and models |

An engine that you add yourself follows its own rules, and so does Tailscale.

## Where it stands

Capiz is young, version 0.9.0. Good to know before you build it:

- Code and Chat were tried on one Mac with macOS 27, the phone part with one iPhone. LM Studio, Ollama and llama.cpp were tested only with programs that
  imitate them.
- Local models make mistakes. Check what matters.
- It works with a Hermes on the same Mac, not with a remote one. It was written against Hermes 1.0.7. Newer versions may behave differently.
- Chat and Code speak English only. The chats with Hermes have 20 more languages.
- The app is not notarized by Apple, and updates mean building again.

[All known limits](docs/security.md#known-limits)

## Build it

There is no installer yet. You build Capiz on your own Mac with one script, which downloads no packages. You need Apple's Command Line Tools with the
macOS 26 SDK or newer (`xcode-select --install`). Apple offers them for macOS 26.2 and newer. The finished app is made for macOS 14 and newer, but so far
it was only tried on macOS 27. It contains neither Hermes nor an AI model.

```sh
git clone https://github.com/tojimidotai/capiz.git
cd capiz
./Capiz/build.sh
open "build/Capiz.app"
```

If it stops at "out of date for this Mac's Unicode data", one more command helps: see [Build and test](docs/build.md), also for the tests and a way to
try Capiz with a fake Hermes.

Capiz is written in Swift. Its pages are plain JavaScript, HTML and CSS in the web view that comes with macOS, without Electron.

This page is the only official source of Capiz. A finished app that somebody offers you is not from here.

## More to read

[Agents](docs/agent-pages.md) · [Chat](docs/chat.md) · [Chat on your phone](docs/phone.md) · [Code](docs/code.md) · [Engines and models](docs/engines-and-models.md) · [Security and your data](docs/security.md) · [Build and test](docs/build.md) · [Version history](docs/history.md) · [How to help](CONTRIBUTING.md) · [Report a security problem](SECURITY.md)

## Credits

Capiz stands on other people's work:

- Much of the web interface comes from [Hermes Browser Extension](https://github.com/abundantbeing/hermes-browser-extension) by Jon Komet (MIT).
- **Hermes Agent** by Nous Research (MIT) runs the agents.
- **oh-my-pi** by Can Bölük and Stencil Labs, Inc. (MIT), a fork of Pi by Mario Zechner, does the coding.
- **oMLX** by Jun Kim and the oMLX contributors (Apache 2.0) runs the models, on Apple's MLX.

None of them makes, endorses or supports Capiz, and neither does Tailscale. Their names only say what it works with.

## Licence

The new code and artwork of Capiz are under the [MIT License](LICENSE). The parts by others keep their own licences, all listed in
[LICENSES.md](LICENSES.md). If you publish a changed version, please give it its own name and icon.

## Why it is called Capiz

![The Capiz opening: a purple window of shell panes slides open on a low sun over the sea](docs/opening.jpg)

Capiz is the thin, translucent shell that houses in the Philippines use as window panes. Each time you start the app, such a window slides open, and
the light comes in. Mabuhay.
