# Chat on your phone

[Back to the README](../README.md)

Capiz can show its Chat on your phone. The model on your Mac still does the answering. It is off until you turn it on, and so far it was tried
with **one iPhone**. Agents, Code and Hermes are not part of it.

![The same answer twice, with its searches and sources: in the Capiz window on the Mac, and on a phone beside it. Made-up sample data](phone.jpg)

## What you need

- Capiz on your Mac, with Chat [set up](chat.md#start). The Mac has to be awake and Capiz open. When you close its window, Capiz goes on in the menu bar.
- [Tailscale](https://tailscale.com) on the Mac **and** on the phone, signed in with the same account. It is a program by another company that joins your own
  devices to a private network. Capiz neither contains nor installs it.
- An iPhone with Safari. The page may work on other phones, but it was not tried there.

## Set it up

![The window Chat on Your Phone on the Mac: a QR code, three steps, and a code of eight letters and digits](phone-pair.jpg)

1. Install Tailscale on your Mac and on your phone, and sign in on both with the same account.
2. In Capiz, choose **Chat**, then **Chat on your phone** at the foot of the side panel. It is in the menu Capiz too. Turn on the switch.
3. The first time, one step is missing: press **Connect…**, then **Add Entry**. That puts one entry into Tailscale on this Mac, so that your phone can find
   Capiz. The question names the address, and your yes counts only for that one. If you change the Tailscale account or the name of the Mac, Capiz asks
   again. If Tailscale does not take the entry, look in Tailscale's admin page whether HTTPS certificates are on for your network, then try again.
4. When the window says **Ready**, press **Pair a Phone…**. A picture and a code appear. They are good for ten minutes and for one phone.
5. Point the camera of your iPhone at the picture and open the link.
6. In Safari tap **Share**, then **Add to Home Screen**. Open Capiz there and type the code from your Mac.

You can also use it in Safari itself. Safari and the icon on the Home Screen count as two phones, so pair the one that you want to keep. Up to five can be
paired.

## What it can do

- Show all your chats, also the temporary ones that are open, and search them. Ask, stop an answer, try again, change a question.
- **Look things up.** Turn on **Web search** in a chat and ask, for example in a shop or on the sofa. Your Mac searches, reads and compares, on
  [Reddit and X](chat.md#a-key-for-better-searches) too. You see each search and each page while it happens, who was given the words, and below the answer
  its sources, with "not opened" at those that were not read. **Answer now** ends the looking-up. The menu of the model shows who searches; a key for it is
  entered on the Mac.
- Start new and temporary chats, rename and pin chats, and choose the model.
- Send photos and files with **+**: up to 10 for one question, at most 6 of them pictures. A file can have 25 MB, a picture 20 MB. Capiz checks them like files that you drop on the
  Mac. A photo is drawn anew on the phone first, so it gets smaller, and the place where it was taken stays on the phone. GIFs go as they are.
- It wears the theme of your Mac. The size of the letters is the phone's own.

If the connection breaks, the page finds its way back by itself, and no question is asked twice.

## What it can't do

- Delete a saved chat. That works only on the Mac. A temporary chat can be erased on the phone.
- Open or save files on the Mac, use its microphone, or read answers aloud. To speak a question, use the microphone key of the phone's keyboard.
- Download models or change the set-up, enter a search key, or choose which service is asked first.
- Send notifications. Capiz would have to send them through Apple.
- Work without the Mac. The phone keeps no chats.

## What a stranger could try, and what stops them

| Who | What stops them |
|---|---|
| Somebody on the internet | The address leads only to devices in your Tailscale network. If Tailscale's *Funnel*, which opens a port to the whole internet, is on for this port, Capiz answers nobody |
| Somebody else in your Tailscale network, or somebody you share this Mac with there | They can reach the port, but Capiz compares who Tailscale says is asking with the owner of this Mac, and refuses everybody else |
| A device with your account that you did not pair | It needs the code from your Mac: eight letters and digits, ten minutes, one phone, five tries |
| Somebody who wants to copy the phone's key | The phone makes the key itself, and the page can't read it out. Capiz stores only the public half |
| A website that is open in the same browser | Capiz takes commands only from its own page |
| Another program that sits down at Capiz's place on this Mac | Capiz writes down each entry that it makes, and keeps its place until the entry is gone. If a stranger is there first, Capiz takes its entry away and says so. If a phone brings back a script that isn't from Capiz, all phones are removed and the window tells you |
| A Tailscale that does not say who asks (userspace networking) | Capiz sees it, and answers nobody |
| A text in a chat with hidden orders | No page and no model can turn this on, see the code or pair a phone. That works only in a window of the Mac |

A paired phone can use only a short list of commands, the ones above. It never gets files of the Mac outside your chats, and no keys.

**What Capiz can't protect you from:**

- Somebody who holds your unlocked phone. Capiz asks for no code or Face ID of its own.
- Another program that runs on this Mac under your account. It can read the chats anyway.
- Programs of **another** account on this Mac can reach Capiz's place too. They can't read a chat, because they have no paired phone. But they can get in
  the way of pairing, or make Capiz remove your phones. And while Capiz is closed and its entry could not be taken away, one of them could pass for Capiz.
- Somebody who controls your Tailscale account and also has a paired phone.

**What you trust Tailscale with.** The connection between phone and Mac runs through Tailscale, which encrypts it. Capiz relies on that and can't check it.
Tailscale has its own account, apps and rules, and it knows which devices you have. For the HTTPS address, the name of your Mac in Tailscale is entered
in public lists of certificates and stays there for good, so give the Mac a name that says nothing private before you press Connect.

## Turn it off, or remove a phone

Open the same window. The switch turns everything off at once and takes the entry out of Tailscale. **Remove** beside a phone ends its connection at
once, and that phone needs a new code to come back. **Lost your phone?** Remove it here. A phone that was not used for 90 days is forgotten by itself.
Your other entries in Tailscale are never changed.

If Tailscale is off at that moment, or signed in with another account, the entry can't be taken away yet. The window says so, and Capiz does it as soon as it
can, also after its next start. To do it by hand: `tailscale serve --https=8444 off`.

After a phone was removed, delete the icon on its Home Screen yourself.

After Capiz was updated on the Mac, a page that stayed open on the phone loads itself anew as soon as it reaches Capiz again. If something is being written
or sent there, it waits for the next time. (An update from a version before 0.9.0: close the page on the phone once and open it again.)

## Good to know

- While the page is open on the phone, the Mac does not go to sleep by itself. If it sleeps already, or is closed, the phone can't wake it.
- Normally Capiz quits when you close its window. With a paired phone it stays in the menu bar. To end it, choose Quit there, or press Command-Q.
- If Capiz crashes, or Tailscale is off when you quit, the entry in Tailscale stays until Capiz is opened again. Until then the address leads to a place on
  this Mac where normally nobody answers.
- The address does not open in a browser on the Mac itself, because Tailscale does not say who asks there.
- Only one Capiz on a Mac can have the phone. The window of the other one says so, and **Use It Here…** moves it. If two people use this Mac with accounts
  of their own, only one of them can use this at a time.

## How it is built

This part is for people who read the code. It starts at `Capiz/Sources/App/PhoneServer.swift`.

```
iPhone (Safari or the Home Screen)
  → https://<this Mac>.<tailnet>.ts.net:8444      only devices of the tailnet, encrypted by Tailscale
  → tailscale serve on this Mac                   writes who it is into the request
  → 127.0.0.1:48444, PhoneServer in Capiz         only this Mac can reach it
  → PhoneDoor → PhoneAccess → ChatRule.phone → ChatBridge → ChatCenter
```

Every request has to pass all of these, and each is enough to be refused:

1. **The way.** The listener is bound to 127.0.0.1. Capiz looks at Tailscale before it opens the port, every 10 minutes, and when a phone signs in. With no
   entry of its own, an entry of somebody else, Funnel on for this port, or Tailscale off, nobody is answered.
2. **The door** (`PhoneDoor`). The exact host name with its port, the login of the owner of this Mac as Tailscale wrote it, no Funnel header. For commands
   also the exact origin and a header that no form can send. It looks as soon as the first part of a request is there. Unfinished requests have 5 seconds
   for the first part and 15 for all of it, and only 32 places.
3. **The key** (`PhoneAccess`). ECDSA P-256, made on the phone and marked as not readable. The public half is in `phone/access.json` (0600).
4. **The pass.** The phone signs a number that is good once and for a minute, together with the address. It gets a pass for 12 hours, which Capiz knows only
   as a hash and only until it quits.
5. **The list** (`ChatRule.phone`). The commands a phone may use.

The page, `Capiz/Web/studio/pages/local-chat/phone.html`, runs the same modules as Chat on the Mac. Only the files of an allowlist are served, each checked
against the manifest of the build. Its policy allows scripts and connections only to its own address. A link that the model wrote shows its whole
address before it opens, unless it is a source of the chat or you typed it yourself.

Files come in pieces of at most 1 MB. They stay in memory until the last one is there, or for 90 seconds without a new one. Names of keys and passwords,
programs, and files whose content is not what the name says are refused. The copy is marked like a download, and 1 GB of the disk stays free.

The entry in Tailscale is there while the phone part is on and Capiz is open. Before Capiz adds one it writes the address into `phone/access.json`, and it
crosses it out only when Tailscale says that the entry is gone. Until then it keeps the port and answers nobody. If somebody else takes the entry away
meanwhile, Capiz leaves it so and asks again.

Capiz has no service worker. A request for one, from the owner's phone and to the right address, means that something else was served there once. Capiz answers
with an empty one that removes itself, and removes all paired phones.

    tailscale serve --bg --https=8444 http://127.0.0.1:48444
    tailscale serve --https=8444 off          # takes away only this one

**Tests:** `zsh tests/chat/swift/phone.sh`. To look at the page with sample chats: `phone.sh serve 48555` and `node tests/chat/web/phone-way.mjs 48556 48555`, then
http://localhost:48556/.
