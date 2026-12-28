# Engines and models

[Back to the README](../README.md)

![The set-up: Capiz says what it gets, how big it is and how long it takes, before you click](setup.jpg)

## What the one click loads

| Part | From | Size |
|---|---|---|
| oMLX 0.8.9, the engine that runs the models | GitHub | about 400 MB, about 1.9 GB unpacked |
| A small first model: Gemma 4 E2B with 8 GB of memory, Gemma 4 E4B with 16 GB or more | Hugging Face | 3.9 GB or 5.6 GB |
| oh-my-pi 19.8.14, for Code only | GitHub | 363 MB |

Capiz shows the size first and loads only what is missing. You can stop, or quit, and go on later. Every file is compared with a size and a
SHA-256 fingerprint. oMLX and oh-my-pi must also carry the signature of their makers. If you choose a newer oh-my-pi than the tested one, its
fingerprint comes from GitHub and not from Capiz.

The first model is small on purpose, so that you get a first answer soon. For bigger projects choose a bigger one with **Select model** or later
under **Models**. Which one Capiz recommends for your memory is a judgement from size and experience of others, not a measurement.

![The set-up while it runs: which part is loading, how much is here and how long it takes](setup-progress.jpg)

## The page Models

**Models**, at the foot of the side panel, is about Chat and Code. Under **Inference engine** you see the program that runs the models: your own
oMLX app, the oMLX that Capiz has downloaded, or [another one](#another-inference-engine). You also see the models that Capiz has downloaded and
how much space they take. There you can download more, remove one, or start oMLX again.

![The list of models. Each has a line about what it is good for, its size, and whether it fits this Mac](models.jpg)

The list of 19 models is part of Capiz. Each one says whether it fits: "Fits", "Fits, but other apps may slow down", or "Too big" with the memory it
needs. One is marked as recommended. It first shows the seven most downloaded ones that fit your Mac's memory (numbers of December 2026).
All of them are free and need no account. The makers of two of them, Inkling 2 Mini and Muse Glimmer 1.5, have rules for their use, and whoever
downloads the model accepts them. Capiz says so and shows a link to the rules before the download, and it never recommends these two by itself.
Some other popular ones are missing on purpose, for example because they are too big or have a licence of their own.
With 8 GB of memory only three small models fit, and other apps may slow down.

A [paired phone](phone.md) can choose among the models that are on your Mac. It can't download any. A model in Capiz's own oMLX that nobody asks for ten
minutes leaves the memory.

## Another inference engine

Chat and Code can also use a program other than oMLX, if it runs models on this Mac: LM Studio, Ollama, llama.cpp, or one that speaks the same
language ("OpenAI-compatible"). Choose **Models**, then **Add engine**, or **Use another engine** where Chat or Code offers to set up oMLX. Capiz looks for the three it knows and says how to turn on their
servers. For any other one you enter its port. One engine is in use at a time, and you can change back at any time.

- Capiz uses only programs on this Mac, and only with your click. It has no key for them, so one that asks for a key does not work.
- It opens, stops and changes nothing in them. Models are added there, not in Capiz.
- Models that such a program says it runs on its maker's servers are left out. Capiz can't see what the program itself does with your questions.
- Web search in Chat, and the choice of how long a model thinks, work with oMLX only.
- For Code a model has to read at least 16,384 tokens at once, better 32,768. Some programs start with less. Capiz says so before the agent starts.
  Where a program does not tell this number, you enter it. You can change it later under **Add engine**.
- When you start a program again that runs from a script, Capiz asks you to choose it once more, because it can't know that it is the same one.
