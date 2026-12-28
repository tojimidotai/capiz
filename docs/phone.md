# Chat on the owner's phone

Capiz can show its Chat to the phone of its owner, through the owner's own Tailscale network. It is off until it is turned on in the window "Chat on Your Phone": the row above Models in Chat opens it, and the menu Capiz. The page can only open that window, once for each real click; what is done in it stays out of its reach. Agents, Code and Hermes are not part of it.

```
iPhone (Safari or the Home Screen)
  → https://<this Mac>.<tailnet>.ts.net:8444      only devices of the tailnet, encrypted by Tailscale
  → tailscale serve on this Mac                   writes who it is into the request
  → 127.0.0.1:48444, PhoneServer in Capiz         only this Mac can reach it
  → PhoneDoor → PhoneAccess → ChatRule.phone → ChatBridge → ChatCenter
```

## Who comes in

Every request has to pass all of these, and each is enough to be refused.

1. **The way.** The listener is bound to 127.0.0.1 only. Capiz looks at Tailscale before it opens the port, every 10 minutes, and when a phone signs in: with no entry of its own, with an entry of somebody else, with Funnel on for this port, or with Tailscale off, nobody is answered. While the entry may still lead here, Capiz keeps the port taken all the same, so that no other program can sit down there and pass for Capiz.
2. **The door** (`PhoneDoor`). The exact host name with its port, the login of the owner of this Mac as Tailscale wrote it, no Funnel header; for commands also the exact origin, a request of the page itself, and a header that no form can send. It looks as soon as the first part of a request is there: a stranger is refused before the rest of it is waited for. Unfinished requests have 5 seconds for the first part and 15 for all of it, and only 32 places, where the oldest one makes way.
3. **The key** (`PhoneAccess`). Being in the tailnet is not enough: the phone has to be paired. Its key (ECDSA P-256) is made on the phone and cannot be read out there. Capiz keeps only the public half, in `phone/access.json` (0600). Pairing needs the code that the Mac shows: 8 letters, one phone, 10 minutes, five tries. The icon on the Home Screen keeps the address of the day it was made, with the code of that day in it. So a phone that was paired before starts with an empty field, and a code that Capiz calls gone leaves the field and the address.
4. **The pass.** The phone signs a number that is good once and for a minute, together with the address. It gets a pass for 12 hours, which Capiz knows only as a hash and only until it quits.
5. **The list** (`ChatRule.phone`). The commands a phone may use: read, ask, stop, try again, choose a model, web search on or off, rename, recognise the text of a scan, and delete only a chat that is not saved. Not: files of the Mac, the clipboard, keys, other apps, the microphone, windows.

A phone is removed in the same window. Its lines end at once. One that was not used for 90 days is forgotten. Turning off and removing work even when nothing can be stored: then `access.json` goes, and Capiz starts without any phone.

When Capiz's window is closed, Capiz goes on in the menu bar as long as a paired phone can use it.

## The page

`Capiz/Web/studio/pages/local-chat/phone.html` runs the same modules as Chat on the Mac (engine, talk, composer, list, rich answers), so theme, format and answers are the same. `phone.mjs` adds the frame, `phone-line.mjs` the way to the Mac: commands as `POST /api/call`, events as one long answer of `POST /api/events`.

- Only the files of an allowlist are served, each checked against the manifest of the build (`PhoneFiles`), under a path that changes with every build.
- The policy allows scripts and connections only to its own address: no frames, no forms, no other servers.
- A link that the model wrote shows its whole address before it opens, as on the Mac.
- When the network breaks, the page says hello anew on the next line and asks for the whole chat again. Words that were typed meanwhile are sent then. If it broke while a question was on its way, the page looks whether the question is in the chat before it gives the words back, so that nothing is asked twice.
- The phone keeps the key, the size of the letters, and Safari's copy of the page. No chats.

## Photos and files of the phone

The + in the field opens the phone's own list: photos, camera, files. Each file goes to Capiz in pieces of at most 1 MB (`POST /api/file`), one file at a time for each phone, 25 MB at most (20 MB for a picture).

- The pieces pass the same door, key and pass as a command, and belong to an open line. They stay in memory (`PhoneParcels`) until the last one is there. After 90 seconds without a new one, or when the phone is removed or the feature is turned off, they are gone.
- Then Chat takes the file as if it was dropped on the Mac (`ChatDocs`, `DropIntake`): names of keys and passwords, programs, and files whose content is not what the name says are refused, most of them with the first piece already. The copy lies in the folder of its chat, can't be run, and is marked like a download, so macOS looks at it before another app opens it. The reading itself happens in the helper without rights, as always.
- 1 GB of the disk stays free.
- A photo is drawn anew on the phone before it goes: it gets smaller, and the place where it was taken stays on the phone. GIFs go as they are.
- A piece that arrives twice changes nothing, so a broken network only costs time.

There are no notifications: Capiz would have to send them through Apple.

## What it cannot protect from

Somebody who holds the unlocked phone; a program that runs on this Mac as its owner, which can read the chats anyway; and whoever controls the owner's Tailscale account together with a paired phone.

If Capiz is killed, it can't take its entry in Tailscale away. Until it is opened again, the address leads to a port where nobody listens. If another program sits there when Capiz comes back, Capiz takes the entry away and says so.

## Tailscale

One entry, and nothing else is ever changed. The first time, the "Connect…" button adds it after a question. From then on it exists only while the phone is turned on and Capiz is open: Capiz takes it away when the owner turns this off or quits, and adds it again when it is on. If somebody else takes it away meanwhile, Capiz leaves it so and asks again.

    tailscale serve --bg --https=8444 http://127.0.0.1:48444
    tailscale serve --https=8444 off          # takes away only this one

Opening the address on the Mac itself does not work: Tailscale does not say who asks there.

## Tests

`tests/chat/swift/phone.sh` (parts: reading, files, tailscale, commands, parcels, keys, through, limits). To look at the page with sample chats: `phone.sh serve 48555` and `node tests/chat/web/phone-way.mjs 48556 48555`, then http://localhost:48556/.

## Two Capizes on one Mac

The port and the entry in Tailscale are there once, so one Capiz at a time has the phone: the one that came first. The window of the other one says who has it. "Use It Here" asks first, then the other Capiz quits as with Command-Q, takes its entry away and frees the port, and this one goes on within seconds. A phone is paired with each Capiz on its own, and a code counts only for the Capiz that shows it. "Pair a Phone" is always in the window, but works only while a phone can come in.
