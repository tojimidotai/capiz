# Chat on the owner's phone

Capiz can show its Chat to the phone of its owner, through the owner's own Tailscale network. It is off until it is turned on in Capiz > Chat on Your Phone. Agents, Code and Hermes are not part of it.

```
iPhone (Safari or the Home Screen)
  → https://<this Mac>.<tailnet>.ts.net:8444      only devices of the tailnet, encrypted by Tailscale
  → tailscale serve on this Mac                   writes who it is into the request
  → 127.0.0.1:48444, PhoneServer in Capiz         only this Mac can reach it
  → PhoneDoor → PhoneAccess → ChatRule.phone → ChatBridge → ChatCenter
```

## Who comes in

Every request has to pass all of these, and each is enough to be refused.

1. **The way.** The listener is bound to 127.0.0.1 only. Capiz looks at Tailscale before it opens the port, every 10 minutes, and when a phone signs in: with no entry of its own, with an entry of somebody else, with Funnel on for this port, or with Tailscale off, the port is closed.
2. **The door** (`PhoneDoor`). The exact host name with its port, the login of the owner of this Mac as Tailscale wrote it, no Funnel header; for commands also the exact origin, a request of the page itself, and a header that no form can send.
3. **The key** (`PhoneAccess`). Being in the tailnet is not enough: the phone has to be paired. Its key (ECDSA P-256) is made on the phone and cannot be read out there. Capiz keeps only the public half, in `phone/access.json` (0600). Pairing needs the code that the Mac shows: 8 letters, one phone, 10 minutes, five tries.
4. **The pass.** The phone signs a number that is good once and for a minute, together with the address. It gets a pass for 12 hours, which Capiz knows only as a hash and only until it quits.
5. **The list** (`ChatRule.phone`). The commands a phone may use: read, ask, stop, try again, choose a model, web search on or off, rename, and delete only a chat that is not saved. Not: files of the Mac, the clipboard, keys, other apps, the microphone, windows.

A phone is removed in the same window. Its lines end at once. One that was not used for 90 days is forgotten.

## The page

`Capiz/Web/studio/pages/local-chat/phone.html` runs the same modules as Chat on the Mac (engine, talk, composer, list, rich answers), so theme, format and answers are the same. `phone.mjs` adds the frame, `phone-line.mjs` the way to the Mac: commands as `POST /api/call`, events as one long answer of `POST /api/events`.

- Only the files of an allowlist are served, each checked against the manifest of the build (`PhoneFiles`), under a path that changes with every build.
- The policy allows scripts and connections only to its own address: no frames, no forms, no other servers.
- A link that the model wrote shows its whole address before it opens, as on the Mac.
- The phone keeps the key, the size of the letters, and Safari's copy of the page. No chats.

## What it cannot protect from

Somebody who holds the unlocked phone; a program that runs on this Mac as its owner, which can read the chats anyway; and whoever controls the owner's Tailscale account together with a paired phone.

## Tailscale

One entry, added by the "Connect…" button after a question, and nothing else is ever changed:

    tailscale serve --bg --https=8444 http://127.0.0.1:48444
    tailscale serve --https=8444 off          # takes away only this one

Opening the address on the Mac itself does not work: Tailscale does not say who asks there.

## Tests

`tests/chat/swift/phone.sh` (parts: reading, files, tailscale, commands, keys, through, limits). To look at the page with sample chats: `phone.sh serve 48555` and `node tests/chat/web/phone-way.mjs 48556 48555`, then http://localhost:48556/.
