# How to help

Thanks for looking in. Capiz is a hobby project by one person, so answers can take a few days.

## What helps most right now

- **Build it and say how it went.** So far Capiz was tried on one Mac. "It built and opened on an M1 with 16 GB" is useful, too.
- **Try the new parts.** Chat on your phone was tried with one iPhone. LM Studio, Ollama and llama.cpp were tested only with programs that imitate them.
- **Say what confused you.** If you had to stop and think, the app can probably do better.

All of this goes into the [issues](https://github.com/tojimidotai/capiz/issues). Take a quick look first: somebody may have written the same thing already.

## Report a bug

One bug per issue, please. These things make it quick to find:

1. What you did, step by step, what happened, and what you expected.
2. Your version of Capiz (menu Capiz > About Capiz) and of macOS, your Mac's chip and its memory.
3. The section: Agents, Chat, Code, the set-up or the phone. If it matters, also the model and the version of Hermes, oMLX or oh-my-pi.
4. If the build stopped: the last lines from the Terminal.

**Everybody can read an issue.** Before you send a picture or text, take out names, keys, private chats, the address of your Mac in Tailscale, and
your user name in file paths. Please don't attach apps or other programs.

Did you find a way to get at somebody's data, or to make Capiz run something without a yes? Please don't open an issue for it. Use the private form in
[Security](SECURITY.md).

## Suggest an idea

Say what you wanted to do and where you got stuck. That helps more than a finished design. Not every idea will fit: Capiz should stay one calm window.

## Change the code

Pull requests are closed for now. The people who use Capiz build it from this code, and every change has to be read with care first. That takes time
that one person doesn't always have.

- **Do you want to work on something?** Open an issue and say what and how. If it fits, we find a way.
- **Do you want to go your own way?** Fork it. The [MIT License](LICENSE) allows that. Please give a changed version its own name and icon, and keep the
  notices in [LICENSES.md](LICENSES.md).

[Build and test](docs/build.md) says how to build Capiz, how to try it with a fake Hermes, how to run the tests, and what is in which folder.
