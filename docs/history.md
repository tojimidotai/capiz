# Version history

[Back to the README](../README.md)

Capiz began as a small window for Hermes Agent. These are its steps so far. Versions 0.8.0 and 0.9.0 are release candidates, the ones before them are
developer previews.

The versions before 0.4.0 were made in a private repository. They are not offered for download, because 0.4.0 also closes weak spots that they still
had.

| Version | Date | In one line |
| --- | --- | --- |
| [0.9.0](#090) | January 2, 2027 | Chat looks things up properly, on Reddit and X too, from the Mac and from your phone |
| [0.8.0](#080) | December 28, 2026 | Chat on your phone, and chats with your agents that open at once |
| [0.7.0](#070) | December 28, 2026 | Code: safer with folders from others, and you see and steer more of what the agent does |
| [0.6.0](#060) | December 27, 2026 | Archive or delete the chats with your agents |
| [0.5.0](#050) | December 27, 2026 | See how fast the model writes, and say when a pasted text is your own |
| [0.4.0](#040) | December 26, 2026 | One click sets up the local AI, and one switch leads to Agents, Chat and Code |
| [0.3.0](#030) | December 25, 2026 | Chat: talk to a model on your own Mac |
| [0.2.0](#020) | December 25, 2026 | Code: say what you want built |
| [0.1.1](#011) | December 24, 2026 | A cleaner title bar |
| [0.1.0](#010) | December 24, 2026 | The first version: a Mac window for Hermes |

## 0.9.0

![An answer in Chat in version 0.9.0: the verdict, a table, what comes up on Reddit, and the line that tells what was searched and read](research.jpg)

- **Chat does research.** Up to 10 searches and 14 pages for one answer, instead of 3 and 4. If the model wants to answer before it has read enough, Capiz
  sends it back. With a file, a picture, pasted text or a private link in the chat the old, smaller limits stay, for your
  privacy.
- **Reddit and X.** A search can be meant for one of them, or for GitHub, Hacker News or Stack Overflow.
- **Your own search keys.** Tavily, Firecrawl or both, and you choose which one is asked first. The other one steps in when the first finds nothing, fails or
  is used up.
- **Sites that know the subject first.** Capiz puts well-known sites on top and tells the model which ones nobody has checked.
- **Honest about its sources.** You see who was given which words, and which pages were never opened.
- **On the phone too.** The same research, and the menu of the model shows who searches. A page that stayed open loads itself anew after an update.
- **Answer now.** One click ends the research, and the model answers with what it has.
- **Repaired.** Some pages were read as empty, sign-in pages counted as read, and a name from an earlier question could block every later search.

## 0.8.0

![The same chat twice in version 0.8.0: in the Capiz window on the Mac, and on a phone beside it](history/0.8-phone.jpg)

- **Chat on your phone.** Read your chats and go on with them on an iPhone. The model on your Mac answers. It is off until you turn it on, needs Tailscale
  on both devices, and lets in only phones that you pair with a code. It was tried with one iPhone. [How it works](phone.md)
- **Photos and files from the phone.** They go through the same checks as a file that you drop on the Mac. The place where a photo was taken stays on the
  phone.
- **Capiz can go on without its window.** When a paired phone can use Chat, closing the window leaves Capiz in the menu bar.
- **Agents: chats open at once,** and the list keeps its order. Opening a chat no longer moves it to the top.
- **New greetings.** An empty chat greets you differently each time.
- **A new icon,** flat, in black on white, for the Dock and the phone.
- **Gone.** The transit map is no longer among the backgrounds.

## 0.7.0

![Code in version 0.7.0: lines lead from the agent to five helpers, each with its task, its steps and its time](history/0.7-helpers.jpg)

- **Safer with folders from others.** A project folder can hold programs, settings and connected tools for the agent. Up to 0.6.0 they could start by
  themselves when you worked in that folder in Code. Now Capiz leaves them out until you choose **Use them**, and asks again when they change. If you use
  Code, please update, and until then open only folders that you trust.
- **Abilities.** One window for the agent's skills, connected tools, your own rules, running servers with a Stop button, memory and settings.
- **Only this Mac.** With this switch only models on your Mac can answer in Code. Without it, Capiz shows it when a model on the internet answers.
- **See the helpers work.** Lines lead from the agent to its helpers, and each one shows what it is doing. The preview shows when a page is being changed.
- **Save version.** Keep a state that works, with a name. Versions use git and stay on your Mac.
- **Say more than no.** "No, because…" tells the agent what you want instead. "Have it checked" lets it look over its own work again.
- **Search and copy.** Command-F searches all your conversations in Code. Answers and code have a copy button.
- **Typed commands ask.** Commands that delete, share or open something ask before they run.

## 0.6.0

![The list Archived chats in version 0.6.0: six chats, each with the button Bring Back and a small trash can](history/0.6-archived.jpg)

- **Archive a chat.** Right-click a chat in Agents and choose Archive. It leaves the list, and nothing in it is lost. **Archived**, below the list, shows
  these chats and brings them back.
- **Delete a chat.** Capiz asks first, because it can't be undone. Hermes deletes the whole chat, so Hermes Desktop no longer shows it either. What the
  agent already saved to its memory stays, and so do files that it made in your folders.
- **Careful by design.** A chat whose agent is still working can't be archived or deleted. If something new arrives in a chat while Capiz asks you,
  nothing is deleted.

## 0.5.0

![Chat in version 0.5.0: above a pasted text stands "its links stay closed, and its words are not searched", with the button This is my own text. At the top right of the message field: 42 tok/s](history/0.5-own-text.jpg)

- **Writing speed.** A small number at the message field of Agents, Chat and Code shows how many tokens per second the model writes. Afterwards it is
  the average of the conversation. In Agents it is an estimate, marked with "~", because Hermes does not tell its speed. You can hide it in Settings,
  under Appearance.
- **"This is my own text".** Capiz treats a long pasted text as somebody else's, so it does not open its links or search with its words. If the text is
  yours, you can now say so with one click, before you send it or beside the answer. It counts for that one message. Passwords, codes, e-mail
  addresses, long numbers and links that look private are still kept back, as far as Capiz recognises them.
- **The real reason.** When a link was not opened or a search was held back, the line at the answer says why. The model is told, too, so that it does
  not write as if it had looked.
- **Medium thinking in Chat,** for models that offer it.
- **A calmer message field.** With web search on, the long note about where your words go is now in the hint of the switch.

## 0.4.0

![The side panel three times in version 0.4.0: Agents, Chat and Code, each with its own list](history/0.4-layout.jpg)

- **One switch for three sections.** Agents, Chat and Code stand at the top of the side panel, and the panel changes with them.
- **One-click setup.** Capiz downloads the oMLX engine, a model that fits your Mac's memory and, for Code, oh-my-pi. You see the size and the time
  first, and every file is checked before it is used.
- **The page Models.** Get more models, remove them, or start the engine again.
- **Other engines.** Chat and Code can also use LM Studio, Ollama, llama.cpp and others that run on your Mac.
- **Safer.** Before each request in Code, Capiz checks again that the port still belongs to your oMLX app. If that app quits, the agent stops.
- **Gone.** Themes can no longer be downloaded from the VS Code Marketplace. You can still import a theme file.
- **A licence.** Capiz's own code and artwork are under the MIT License.

## 0.3.0

![Chat in version 0.3.0, dark: an answer with a flowchart that helps to decide about a trip](history/0.3-chat.jpg)

- **Chat,** a new section for a model that runs on your own Mac, separate from Hermes and its agents.
- **Answers that are more than text:** tables, flowcharts, timelines, charts, small drawings, colored words and tip boxes.
- **Files:** PDFs, Word documents, text files and pictures.
- **Web search,** only when you turn it on. The answer names its sources.
- **Temporary chats,** which are never saved.
- **Voice,** a window of its own, and a search through all chats.

## 0.2.0

![Code in version 0.2.0, dark: a request for a tea shop's page, the finished answer, and the page beside it](history/0.2-code.jpg)

- **Code,** a new section. The coding agent oh-my-pi builds what you ask for, with a model on your Mac. It works without Hermes.
- **See the result right away.** Point at a part of the page and say what should change.
- **Go back.** Capiz saves a copy of the project before each request.
- **You choose how much it asks,** and you can let it plan first.
- **Changes and checks.** You see what changed, and Capiz checks whether the page opens.

## 0.1.1

- A cleaner title bar, and the window can be moved by it again.

## 0.1.0

![The first screen of version 0.1: Welcome to Capiz, with greetings in seven languages](history/0.1-welcome.jpg)

- **A native Mac window for Hermes Agent:** chats, approvals, agents, routines, inbox, boards, memory, skills and connections.
- **Mac extras:** a quick-ask panel, a menu bar icon, notifications and screen capture with a preview.
- **The opening:** a shell window that opens on a low sun over the sea.
