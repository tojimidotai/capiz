# Code

[Back to the README](../README.md)

You say what you want built. The coding agent [oh-my-pi](https://github.com/can1357/oh-my-pi) works in a folder you choose, with a model
that runs on this Mac. Code is only on the Mac. [Chat on your phone](phone.md) does not show it.

![Several helpers build the small game Paper Boat, each with its task and its steps. Beside them the game runs in the live preview](helpers.jpg)

## Start

1. Choose **Code** at the top of the sidebar.
2. The first time, click to set it up. Capiz downloads what is missing: oh-my-pi, oMLX and a model. With your own oMLX app it asks for
   oMLX's key (a kind of password, found in oMLX's settings) and lets you choose the model.
3. Choose a folder as your project and say what you want.
4. Capiz saves a copy of the project, then the agent works. You see each step, and the page it makes in a preview.
5. At the end you see what changed and what Capiz checked. If you don't like it, go back to before the request.

**Without Hermes:** on the first start, choose **Chat** or **Code** on the screen "What would you like to do first?". Later you find both at the top of the sidebar.
If Hermes is on this Mac but does not answer, the start screen has **Open Code** and **Open Chat** too.

## More ways to work

- **Point at a part.** Click a part of the page in the preview, and it goes into your message.
- **Plan first.** The agent writes a plan and waits for your yes. At the setting Full speed it can already run commands while it plans.
- **A goal instead of a task.** It works until it thinks the goal is met, you press Stop, or it reaches the limit you set.
- **Write while it works.** Your message counts after this step or when everything is done. You choose.
- **Ask on the side.** While it works, ask what it is doing or why. The answer stands beside the work, changes nothing, and the work goes on. Files and
  pictures can't go along.
- **It can ask you.** When the agent needs to know something, its question appears as a card. You answer or skip it.
- **Helpers.** For bigger jobs the agent can use several helpers at once. You can message or stop each one.
- **Have it checked.** One click after a request, and the agent looks over its own work with fresh eyes.
- **No, because…** On a question you can say no and add what you want instead.
- **Search.** Press Command-F to search all your conversations in Code.
- **Commands.** Type `/` for oh-my-pi's commands and skills. Those that delete, share or open something ask first. Not every one was tried
  in Capiz.
- **Pictures and files.** Paste, drop or pick them. For pictures you need a model that can see.

## Abilities

![The window Abilities with its parts Skills, Connected tools, My rules, This project, Running, Memory and Settings. Skills is open and shows three skills, each with a switch](abilities.jpg)

The button **Abilities** at the top of a conversation shows what the agent can use, and lets you change it:

- **Skills.** Instructions the agent opens when a task fits. Switch each one on or off.
- **Connected tools.** Add tools (MCP servers) by address or by program. They run with your rights, so add only those you trust.
- **My rules.** What the agent should always follow, for all projects or for one.
- **This project.** What the folder brings along (see below).
- **Running.** Servers the agent started that still run, each with a Stop button.
- **Memory.** Off at first. When it is on, the agent keeps notes about a project between conversations. You can read and delete each one.
- **Settings.** Only this Mac, web search, number of helpers and more.

## Folders that bring their own things

A project folder can contain settings, programs and connected tools for oh-my-pi that would start by themselves. Capiz looks for them
before the agent starts, and leaves them out until you choose **Use them**. If one of these files changes, Capiz asks again. Without
your yes, the agent works normally, only without these things.

This is a question, not a lock: with your yes they run with your full rights. The agent also reads texts in the project, like `AGENTS.md`, and
they can influence what it does.

## How much it asks

You choose this below the message field:

![The menu "How much to ask" with its three choices: Ask me first, Ask before commands, Full speed](full-speed.jpg)

| Setting | What happens |
|---|---|
| Ask me first | Asks before it changes a file or runs a command |
| Ask before commands (standard) | Changes files without asking. Asks before it runs a command. Connected tools (MCP servers), and helper agents you said yes to, may act without asking |
| Full speed | Does not ask. Capiz still saves a copy before each request, if the project's disk allows it |

**Before you choose Full speed:** the agent then does everything that your account may do, without a question. Use it for projects where a saved copy is
enough to get back, and not in folders from strangers. [Going back](#going-back) does not undo what a command did elsewhere on your Mac.

The button **Yes to all commands in this conversation** on a card ends the questions before commands for that conversation.

## What the agent can reach

It runs with your full rights, like a program you start yourself. It can read and change every file your
account can, also outside the project, also `~/.hermes` and saved keys, and it can use the internet. The settings above only
decide when it asks. They do not lock anything, and it can read files without asking in all three. Texts in a project can
change how the agent behaves, so be careful with folders from strangers.

A server that the agent starts can be reachable for other devices in your network, and it can go on running after Capiz quits. Capiz tells the
agent to keep servers on this Mac, but can't enforce it. You find such servers under **Abilities**, **Running**, and can stop them there.

## Going back

Capiz keeps up to 20 saved copies of each project. Going back restores the files of the project and the conversation.
It does not undo anything outside the project: a file changed elsewhere, a program installed, something sent. Going back works only if the project is on the same disk as Capiz's data, normally the
Mac's own disk (APFS), and has no more than 200,000 files and folders. Otherwise Code still works, but you can't go back. Copies
also hold files with passwords. Files that are only in iCloud or that can't be read are left out.

**Versions** are something else: they are for good and use git, in the folder `.git` of your project. Choose **Save version** when something works, and
give it a name. In a new project the first one begins the versions, so the whole project goes in. Capiz never sends them anywhere. Files with passwords
like `.env` are left out, unless git already knew them. Versions need Apple's Command Line Tools.
Capiz lists your versions, but has no button to return to one: that takes git. To undo a request, use the saved copies.

## What can leave this Mac

Normally your requests go only to the model on this Mac. If you have set up keys for cloud AI
services in the Terminal, or a project's settings name other models, oh-my-pi can use those, and your text then goes there.
If a model on the internet answers, Capiz shows it above the conversation. With **Only this Mac** (in Abilities, Settings) only models on this Mac can
answer. Web searches, web pages, connected tools, oh-my-pi's model lists and its own browser engine (downloaded at the first use) also use the internet.

## Checks by Capiz

After a request, Capiz checks whether the page opens, whether all its files load, whether a script on it fails and whether it
fits a phone. The agent can use the same check while it works. It also checks whether JSON, Python and Swift files have errors that show without running them. It does not check that the program does what you asked. Local models make mistakes, so try the result
yourself. Capiz runs the project's own tests and builds only when you click. The agent can also run them as commands.

## Limits

Up to three projects can work at the same time, with one conversation each. Your home folder or a whole disk can't be a project. Searching your
conversations needs macOS 14.4 or newer.
