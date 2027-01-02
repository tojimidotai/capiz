# Security

## Report a problem

Please do not open a public issue for a security problem. Use the private form:
<https://github.com/tojimidotai/capiz/security/advisories/new>

Say what you did, what happened, what you expected, and your versions of Capiz, macOS and Hermes. Leave out real passwords, keys and private chats.
Please don't attach programs. Text is enough.

Capiz is a hobby project by one person. You get an answer as soon as possible, but without a promise of a time, and there is no reward. Please give it
a fair chance to be repaired before you write about it.

Only the newest version gets repairs.

## What counts

For example:

- A web page, a file or a chat makes Capiz run, open or send something without your click.
- Opening a project folder in Code starts a program from that folder before you said yes.
- The app's page reaches a server that is not on its list.
- An approval card in Capiz shows a command wrongly and gives no warning.
- A website, or another user of the Mac, gets at Capiz's data or keys, or at Hermes through Capiz.
- Somebody gets into Chat on your phone without a phone that you paired, or a paired phone reaches more than Chat.

## Known limits

These are described in [Security and your data](docs/security.md), [Code](docs/code.md), [Chat](docs/chat.md) and [Chat on your phone](docs/phone.md):

- The agent in Code has your full rights. The settings decide when it asks. They do not lock anything.
- If you choose **Use them** for a project folder in Code, its own programs and connected tools run with your full rights, too.
- The check of search words in Chat can be tricked. For very private files, leave web search off.
- With a key for Tavily or Firecrawl, the search words go to that service, which knows whose key it is and may keep them. If it finds
  nothing, the same words can go to the other service, and if none of them could search, to the free search too. Searches on Reddit and X go to Firecrawl
  first. If Firecrawl has no key or finds nothing on Reddit, Tavily and the free search are asked at the same time. Open the line above an answer to see
  everybody who was given its search words.
- Whoever holds a paired, unlocked phone can read and use your chats. Remove a lost phone in the window "Chat on Your Phone".
- Hermes shortens commands before Capiz gets them. Capiz marks the places where something may be missing.
- Capiz does not run in Apple's App Sandbox. It can't protect you from other software that already runs under your account.

Problems in Hermes Agent, oh-my-pi, oMLX or Tailscale themselves belong to those projects.
