# Security and your data

[Back to the README](../README.md)

## How it protects you

This part is about Capiz itself, Chat and your Hermes chats. The agent in Code has your full rights, see [Code](code.md#what-the-agent-can-reach). The page
[Chat](chat.md#what-can-leave-this-mac) says what Chat can send out, and how it treats [text from other people](chat.md#text-from-other-people).

- **Few places to connect to.** The app's page can reach the Hermes gateway on this Mac and a short list of
  public sites (plugin and model catalogs, and their pictures). Everything else is refused, including
  other services on your Mac. The list is in `Capiz/Sources/App/NetworkPolicy.swift`. For Code and Chat, Capiz itself also talks to oMLX, or
  the other engine that you chose, on this Mac. When you click to download something, it talks to GitHub (oMLX and oh-my-pi) and to Hugging Face (models). For Chat it opens
  public web pages when web search is on, and if you saved a key for Tavily or Firecrawl, it sends the search words to `api.tavily.com` or `api.firecrawl.dev`; if one finds nothing or fails, they can go to the other one, and through oMLX as well if none of them could search. If you have a key for Tavily, searches on Reddit go to Tavily and through oMLX at the same time, unless Firecrawl has found something. If you turn on [Chat on your phone](phone.md), it also asks the Tailscale program on this Mac. The preview and the agent make their own connections, and Capiz does not limit them.
- **Your phone has to be let in.** Chat on your phone is off until you turn it on in a window of the Mac. No page and no model can do that. Capiz then
  listens only on this Mac itself (127.0.0.1), and Tailscale passes your phone on to it. Capiz refuses everybody who is not the owner of this Mac in
  Tailscale, and every phone that was not paired with a code. A paired phone can use Chat and nothing else. [All steps, and what they
  can't stop](phone.md#what-a-stranger-could-try-and-what-stops-them)
- **Short-lived access to Hermes.** Each request or connection uses a one-time ticket that lasts about 30
  seconds. First the app checks that the gateway's port really belongs to the Hermes process.
- **Its own files are checked.** The app holds a fingerprint of every file of its interface. A changed file is
  not loaded. Scripts from websites can't run in the app's own page. The preview in Code is a separate view. It runs the scripts
  of your project's page and loads what that page asks for, but it can't use Capiz's own functions.
- **Its own oMLX is closed off.** The oMLX that Capiz downloads can be reached only from this Mac and only with a key that is new each time.
  It ends with Capiz. Before its first start in each run, Capiz checks that nobody changed the downloaded models: the small files completely, the big ones by their size.
- **Approvals show odd characters.** In Hermes chats, every character outside plain ASCII is marked in a command, and that
  command can only be approved once. "This chat" and "Always" are not offered for commands Hermes marks as
  risky, unless you turn that on in Settings.
- **Hidden parts of a command are marked.** Hermes removes passwords and keys from a command before Capiz gets it, and sometimes it removes more
  than that. The command that runs can then do more than the one you see. Capiz marks the places where this may have happened, and such a
  command can only be approved once. If you did not expect a password there, say no.
- **A folder's own programs wait for you.** A project folder can hold settings, programs and connected tools that the agent in Code would start by
  itself. Capiz leaves them out until you choose **Use them**, and asks again when they change. This is a question, not a lock: the agent itself has your
  full rights.
- **Links ask first.** A web link from a chat shows its address before it opens in your browser (a very long one is cut after 600 characters). Cancel is
  the default.
- **Files are handled with care.** After a click, the app opens documents, pictures, sound and video from your chats. It does
  not open apps, scripts, archives or web pages from there. Files you save get the same mark as a browser download. In Code, a
  click can open a page of your project in the browser, run its tests or build, and, after a question, open an app that was built there.
- **Microphone and screen.** The microphone is allowed only right after you click or type in the app. The camera
  is always refused. Screen capture uses Apple's picker, takes one picture and shows it to you first.
- **Live voice is off until you allow it.** It connects directly to OpenAI's voice service, outside the list above, and while
  a live voice chat runs macOS opens a network port for it on all of this Mac's network interfaces.

These steps lower the risk. They do not remove it. The app does not run in Apple's App Sandbox. It can't protect
you from other software that already runs under your account, from a command you approve, from what the agent in Code
does, or from somebody who holds your unlocked, paired phone. Hermes and Tailscale make their own connections, and this app does not control them.

You found a hole? [How to report it](../SECURITY.md).

## Where your data lives

Your Hermes chats, memories and routines belong to Hermes and stay in `~/.hermes`. Capiz's own pages change them only by
asking Hermes. Conversations in Code and Chat are kept in Capiz's folder, and your projects stay where they are. The release app keeps its own files in `~/Library/Application Support/Capiz`, in a folder that only
your account can open:

| File or folder | What it holds |
|---|---|
| `storage-local.json` | Settings, drafts and small caches |
| `attachments/` | Copies of files you attach, and the Library's index |
| `captures.noindex/` | Screen captures, deleted once Hermes has them unless you choose to keep them for 7 days |
| `chat/` | Everything of Chat: your conversations as plain text, their files, what was read from the web, and the keys for Tavily and Firecrawl, if you saved them (`tavily.key`, `firecrawl.key`, plain text) |
| `phone/` | Whether Chat on your phone is on, the address of this Mac in Tailscale, and the paired phones: name, public key, Tailscale login, and when each was last used |
| `code/` | Everything of Code: oh-my-pi and its settings, your rules, connected tools and the agent's memory, your conversations as plain text, the saved copies of your projects, and the oMLX key (`omlx.key`, plain text) |
| `engine.noindex/` | The oMLX that Capiz downloaded, and its working files while it runs |
| `models.noindex/` | The models that Capiz downloaded, several GB each |
| `setup.json` | Which oMLX you use, and a download that is not finished |
| `engines.json` | Another engine that you added: its port, where its program is, and which of its models you used |
| `logs/` | The app's log |
| `secrets.key` | A random key for saved connection secrets, made when first needed |

To use another folder, give its full path when you build: `HS_DATA_DIR="/full/path" ./Capiz/build.sh`.
The developer copy always uses `data/dev/` in the repository. Only one copy of the app can use a folder at a time. To remove the app's data, quit the app and
delete its folder. macOS may keep small files of its own: preferences, and a graphics cache with the
compiled startup picture.

If you used Code, some things stay: your project folders, a keychain entry named `sh.omp.agent` that oh-my-pi made (an
oh-my-pi you use in the Terminal shares it), oh-my-pi's browser engine in `~/.o2/lib`, and servers or other programs the agent
left running. If you used Chat on your phone, turn it off while Tailscale is on, before you delete Capiz, so that its entry leaves Tailscale. Delete the icon on
the phone yourself. Models that Capiz downloaded are in its folder and go with it. The models of your own oMLX app belong to that app.

## Known limits

- Code and Chat need oMLX or another engine that runs models, and everything else needs Hermes. All of them run on the same Mac as Capiz.
  Capiz can download oMLX, but no other engine and not Hermes.
  A remote or cloud Hermes does not work. Other Hermes versions than 1.0.7 may behave differently.
- Code and Chat are new. They were tried on one Mac with macOS 27, not yet on older versions.
- Chat on your phone is the newest part. It was tried with one iPhone, not with other phones. Capiz asks for no code or Face ID of its own there.
- A text with hidden orders can still mislead a model, in Chat, in Code and in Hermes.
- When you agree to what a project folder brings along, Capiz remembers the state of those files. It does not notice a change in a file elsewhere that
  they point to. New extensions that the agent itself writes in such a folder can be used at once.
- Other engines than oMLX were tested only with programs that imitate them, not yet with the real ones.
- The chats in Agents have translations for 20 languages. The other pages, also Chat and Code, are in English only.
- The key in `secrets.key` sits next to the data it protects. It is not in the macOS Keychain. The key of your own
  oMLX app is a plain text file too. Only your account can open it, but programs the agent starts can read the key.
- With your own oMLX app, Capiz checks before each request in Code that the port still belongs to that app, but not
  again while a request runs. If the app's server stops in that time and another program on this Mac takes the port, the
  agent can send it the key and your text.
- There is no installer and no automatic update. To update, get the new code and build again. oh-my-pi is updated
  separately, in Code's set-up, and oMLX on the page Models. Both only when you click.
