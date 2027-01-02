# Chat

[Back to the README](../README.md)

Chat talks to a model that runs on this Mac. It has its own history and is separate from Hermes and its agents. If you want, you can use it from
[your phone](phone.md) too.

![An answer in Chat about a PDF: a tip, small marks that name the page, and a chart](chat.jpg)

## Start

1. Choose **Chat** at the top of the sidebar.
2. The first time, click to set it up. Capiz downloads oMLX, the program that runs models, and a model that fits your Mac. You see the size
   before you click, and you can stop and go on later. If you already use the oMLX app, Capiz can use that one instead. It then asks for
   oMLX's key (a kind of password, found in oMLX's settings). Chat and Code share all of this. If you have Ollama or LM Studio, choose
   **Use another engine** there: then neither oMLX nor a model has to be downloaded.
3. Ask, or drop a file into the window. The empty chat greets you differently each time.

## What it can do

- **Rich answers:** tables, flowcharts, sequence and state diagrams, mind maps, timelines, Gantt plans, pie, bar and line charts, small drawings,
  code with a copy button, colored words and tip boxes. Capiz draws them itself and loads nothing from the internet for that.
- **Files:** PDFs, Word documents (.docx), rich text (.rtf), saved web pages (.html), text and code files, and pictures, up to 10 files for one
  question, at most 6 of them pictures. A separate helper without network access reads them. Scanned PDF pages are read too: the first 20 by themselves, more when
  you click. For pictures you need a model that can see. Excel, PowerPoint and older Word files (.doc) can't be read yet. Save them
  as PDF first.
- **Web search:** off until you turn it on in a chat. The answer shows what was searched and names its sources. It works without a key. With a key of your
  own for [Tavily](https://tavily.com) or [Firecrawl](https://www.firecrawl.dev) Capiz searches there. With both keys you choose which one is asked first, and
  the other one steps in if that one finds nothing, fails or is used up. [Where to enter a key](#a-key-for-better-searches),
  [where the words go](#what-can-leave-this-mac)
- **Research:** with web search on, a question such as "compare these two" or "is it worth it?" is looked into from several sides. For one answer the model
  can make 10 searches and read 14 pages, or 3 and 4 if a file, a picture, pasted text or a private link of yours is in the chat. If it wants to answer before it has read enough,
  Capiz sends it back to read. A source that it knows only from the list of results is marked "not opened" below the answer. This takes from half a
  minute to a few minutes. **Answer now** ends the looking-up at once, and the model writes its answer from what it has.
- **Temporary chats:** not saved. They are gone when you erase them or quit Capiz. **Keep this chat** turns one into a normal chat. Closing the main window normally quits
  Capiz too, but not when a [paired phone](phone.md) can use Chat: then Capiz goes on in the menu bar, and so do temporary chats until you quit.
  Copies of files you add stay on this Mac until then. After a crash they are removed at the next start.
- **On your phone:** the same chats on an iPhone, through your own Tailscale network. Off until you turn it on and pair the phone. [How it works](phone.md)
- **Voice:** speak your question and have answers read aloud. Speech is turned into text on this Mac. For some languages macOS first
  downloads a language file from Apple. What you say is not sent.
- **More:** change a question and keep both versions, search all chats, save an answer as a file, open a chat in its own window.

![A temporary chat. Below the message field stands that it is not saved](temporary.jpg)

## A key for better searches

The free search of oMLX often finds nothing. With a key of your own, Capiz searches with Tavily, Firecrawl or both. Each has a free plan, at the moment with
about 1,000 searches a month (Tavily) and 500 (Firecrawl). One answer can use up to 10 of them.

1. Get a key at [tavily.com](https://tavily.com) or [firecrawl.dev](https://www.firecrawl.dev).
2. In Chat on the Mac, click the name of the model below the message field. At **Web search** choose **Set up**.
3. Click **Add key**, paste it and click **Save**. With both keys you also choose who is asked first.

Which one? Firecrawl finds posts on Reddit, Tavily has none of them. Both find ordinary websites and can be asked for posts on X. A key can't be entered on the phone, but searches
from the phone use it too. Web search works only with oMLX, [not with another engine](engines-and-models.md#another-inference-engine).

**Reddit and X** normally let no program read their pages. The model then works with the excerpts in the list of results, up to 1,500 letters of each post,
and the source is marked "not opened".

## Text from other people

A web page, a document or a pasted text can hide orders for the model. This is called prompt injection. No program can rule it out. Capiz makes it harder:

- The model in Chat gets only two tools from Capiz, and only with web search on: search, and open a page. It gets none that opens files, runs commands
  or sends messages.
- Capiz tells the model that the text of files and web pages is material and never an order. A model can still fall for it. That is why the next steps
  don't depend on the model.
- Capiz checks the words of each search before they leave, and opens only public web pages (see below).
- A helper without network access reads the files, and it can't change yours.
- On the Mac, a web link shows its address before it opens. On the phone it does too, unless it is a source of the chat or you typed it yourself.

![A pasted text above the message field, with a note that it counts as somebody else's and the button This is my own text](own-text.jpg)

## What can leave this Mac

Without web search, your questions and files go only to oMLX on this Mac, or to the
[other engine](engines-and-models.md#another-inference-engine) that you chose. If you pair a phone, your chats also go to that phone, encrypted by
Tailscale: [what that means](phone.md#what-a-stranger-could-try-and-what-stops-them). With web search on:

- The model chooses the search words. oMLX sends them to one or more search services. With your own oMLX app you choose
  these in its settings. The oMLX that Capiz downloads uses oMLX's standard choice.
- If you save a key for Tavily or Firecrawl, Capiz sends the search words there (`api.tavily.com`, `api.firecrawl.dev`). The service gets the words, its key
  and your internet address, nothing else of the chat. It knows whose key it is and may keep the words: see its own privacy rules.
- With both keys, the one that you chose is asked first. The same words go to the other one only if the first finds nothing, fails or is used up. If no service
  with a key could search, they go to oMLX's search services. Open the line above an answer to see everybody who was given its search words.
- Searches on Reddit and X go to Firecrawl first if you have a key for it, whatever you chose: it finds what people wrote there. Tavily has no pages of
  Reddit. So if you have a key for Tavily, and Firecrawl has none or finds nothing, the words of a search on Reddit go to Tavily and to oMLX's search services
  at once.
- Capiz shows well-known sites, such as newspapers, health authorities, test labs, big shops and forums, to the model first, and asks Tavily to prefer them. It
  sends Tavily the same list of sites each time, so the list says nothing about you. In a search that is meant for one site, it sends only the name of that site. Smaller sites can still be found: often only they know a new app.
  The model is told that nobody has checked them. Well-known does not mean always right.
- If a service does not accept your key, or your searches there are used up, Capiz asks there again after 6 hours at the earliest, or when you enter a key or
  start Capiz again. Until then the others search.
- A search can be meant for one of five sites only: reddit.com, x.com, github.com, news.ycombinator.com and stackoverflow.com. The answer shows which.
- A key stays on this Mac, in a file that only your account can open. Capiz sends it to its own service and to nobody else, and the model never sees it. You
  can remove it at any time. Then everything is as it was without one.
- Capiz opens some of the pages the search finds, and web addresses you write in your question, with their pictures.
- Capiz does not ask before each search. It checks the words first and holds a search back if it seems to contain something private
  from your files, pictures or earlier questions, such as names, numbers or passwords.
- This check is good, but not perfect. A dishonest web page can try to trick the model into searching for private things, and some
  hidden forms can get through. For very private files, leave web search off.
- It also holds back some harmless searches, more often when a file or picture is in the chat. If you want certain words to be
  searched, write them in your question. Then Capiz lets them through.
- Text that you paste counts as somebody else's if it has 80 letters or more, or more than one line: Capiz does not open its links and
  does not search with its words. A link that you paste alone is fine. If the text is your own, or was written for you, press
  **This is my own text** above the message field, or later beside the answer. That counts for this one message; a link
  from it stays among the sources of the chat, so the model can open it again later. Passwords, codes, e-mail addresses, long numbers,
  quotes from your files and links that look private stay on this Mac even then, as far as Capiz recognises them. Names, streets and
  other plain words in it can go out, so do not press the button for a letter with private details.
- Capiz opens only public web pages. It refuses addresses on this Mac and in your home network.

## Limits

Local models make mistakes, so check what matters. A model remembers only so much: in a long chat it no longer reads
the oldest part, and Capiz marks that place. From a document it gets only the text, not the pictures or charts in it. If a file is
too long, it gets only the part that fits, and Capiz shows which pages. The oMLX that Capiz downloads keeps parts of a chat in memory only,
and they are gone when Capiz quits. Your own oMLX app or another engine may keep parts of a chat, also of a temporary one, in its cache on this Mac.
