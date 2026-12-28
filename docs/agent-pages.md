# Agents

[Back to the README](../README.md)

Agents is the window for the Hermes that runs on this Mac. Replies appear as they are written. You can stop a reply, or add a message while it runs.

## Your chats

Right-click a chat in the sidebar to rename it, move it to a project, archive it or delete it.

- **Archive** takes a chat off the list and keeps everything in it. **Archived**, below the list, shows these chats and brings them back.
- **Delete** asks first, because it can't be undone. Hermes deletes the chat, so Hermes Desktop no longer shows it either. What the agent already saved to
  its memory stays, and so do files that it made in your folders. A chat whose agent is still working can't be archived or deleted.

## The pages

Agents also has the pages for Hermes. The sidebar shows Inbox, Routines and Team at first, and **All pages** opens the rest.
There you can pin a page to the sidebar, or turn on **Show all pages in the sidebar**.

- **Approvals.** When Hermes asks before running a command, the app shows the command and waits for you.
- **Team.** Create agents and change their instructions, model and abilities.
- **Routines and Inbox.** Run prompts on a schedule and read the results in one place.
- **Kanban.** Boards of cards that agents pick up and work on.
- **Hermes Market, Skills, Tools and Connections.** Add plugins and skills, switch tools on or off, and
  connect apps, MCP servers and chat apps.
- **Memory and Library.** See what an agent remembers, and the files, images and links from your chats.
- **System and Models for Hermes.** Check Hermes' health, usage, logs and backups, and run models for Hermes on this Mac.
- **Mac extras.** A quick-ask panel (Control-Shift-Space), a menu bar icon, notifications, drag and drop,
  and screen capture with a preview.

## Connecting to Hermes

The app looks for a running Hermes in `~/.hermes`. If none is running, it can start
one when you ask. For that, `Hermes Agent.app` must be in `/Applications`. Quitting Capiz does not stop Hermes.
It does stop the oMLX that Capiz downloaded and the agent in Code. Capiz asks first if the agent is working or a download is
running, and what is here so far stays. Your own oMLX app or another engine goes on. Servers or other programs that the agent started may keep running.
