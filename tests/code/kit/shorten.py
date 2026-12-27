#!/usr/bin/python3 -IB
"""Makes ../fixtures/recordings from the first trial's recordings with the real model: smaller, and without the owner's names.

  shorten.py [--out DIR] [RESULTS]        RESULTS: the trial's folder "results" (default: the one of this workspace)

What stays: every kind of frame, the order, the times and every word of the texts. What changes: names and places of this Mac and the name of
the model; clock times in the output of programs become UTC, so that they do not tell the time zone; long runs of text pieces (from the 21st piece of a block on, 40 pieces become one); `turn_end` without the messages that came before it;
what `slim` in record.py takes out.
A file has the form of ../fixtures/frames, but no "in" lines: the trial did not keep them.
"""
import argparse, glob, json, os, re, sys, time

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import record

FIRST, GROUP = 20, 40
KINDS = ("thinking_delta", "text_delta", "toolcall_delta")


def delta(frame):
    event = frame.get("assistantMessageEvent") or {}
    return event if frame.get("type") == "message_update" and event.get("type") in KINDS else None


def pieces(text, sizes):
    """Cuts the text again into about the same pieces; the last one takes the rest."""
    out = []
    for i, size in enumerate(sizes):
        out.append(text if i == len(sizes) - 1 else text[:size])
        text = text[size:]
    return out


def merge(lines, tidy):
    """One run = all pieces of one block of one message. Its text is cleaned as a whole, because a name can lie across two pieces."""
    runs = {}
    for line in lines:
        event = delta(line["out"])
        if event:
            runs.setdefault((line["out"].get("messageId"), event["contentIndex"], event["type"]), []).append(line)
    keep = {}
    for run in runs.values():
        groups = [[x] for x in run[:FIRST]] + [run[i:i + GROUP] for i in range(FIRST, len(run), GROUP)]
        texts = ["".join(delta(x["out"])["delta"] for x in group) for group in groups]
        for group, text in zip(groups, pieces(tidy("".join(texts)), [len(t) for t in texts])):
            delta(group[-1]["out"])["delta"] = text
            keep[id(group[-1])] = True
    return [x for x in lines if not delta(x["out"]) or id(x) in keep]


def utc(text, begin):
    """Clock times of the day of the recording (`ls -l`, log lines) in UTC. Stops when the date would change: do those by hand."""
    day, shift = time.localtime(begin), time.localtime(begin).tm_gmtoff // 60

    def move(found):
        minutes = int(found[2]) * 60 + int(found[3]) - shift
        if not 0 <= minutes < 1440:
            raise SystemExit("another day in UTC: " + found[0])
        return "%s%02d:%02d" % (found[1], minutes // 60, minutes % 60)
    days = "%s %2d|%s" % (time.strftime("%b", day), day.tm_mday, time.strftime("%Y-%m-%d", day))
    return re.sub(r"((?:%s) )(\d\d):(\d\d)" % days, move, text)


def shorten(folder, name):
    with open(os.path.join(folder, "out", "events.jsonl"), encoding="utf-8") as f:
        frames = [json.loads(line) for line in f]
    begin = frames[0]["_at"]
    port = next((int(m["baseUrl"].rsplit(":", 1)[1].split("/")[0]) for x in frames if x.get("command") == "get_available_models"
                 for m in x["data"]["models"] if "127.0.0.1" in m.get("baseUrl", "")), 1)

    def tidy(text):
        return record.clean(text, os.path.join(folder, "project"), os.path.join(folder, "box"), folder, port)

    lines = [{"at": round((x.pop("_at") - begin) * 1000), "out": x} for x in frames]
    record.short_commands(lines)
    for x in lines:
        if x["out"]["type"] == "turn_end":
            x["out"].update(message={"role": "assistant", "content": []}, toolResults=[])
        if "model" in (x["out"].get("message") or {}):
            x["out"]["message"].update(provider="omlx", model="local-coder")
    lines = merge(lines, tidy)
    head = {"scene": name, "about": "Recording with a real model: " + os.path.basename(folder), "omp": "19.8.14", "asks": []}
    text = "".join(json.dumps(record.slim(json.loads(tidy(json.dumps(x, ensure_ascii=False)))), ensure_ascii=False) + "\n" for x in [head] + lines)
    return utc(text, begin)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", default=os.path.join(os.path.dirname(record.HERE), "fixtures", "recordings"))
    p.add_argument("results", nargs="?", default=os.path.join(record.TRIAL, "results"))
    a = p.parse_args()
    os.makedirs(a.out, exist_ok=True)
    for folder in sorted(glob.glob(os.path.join(a.results, "*", "*", ""))):
        if os.path.isfile(os.path.join(folder, "out", "events.jsonl")):
            folder = folder.rstrip("/")
            name = "%s-%s" % (os.path.basename(os.path.dirname(folder)), os.path.basename(folder))
            text = shorten(folder, name)
            with open(os.path.join(a.out, name + ".jsonl"), "w", encoding="utf-8") as f:
                f.write(text)
            print(name, len(text) >> 10, "KB")


if __name__ == "__main__":
    main()
