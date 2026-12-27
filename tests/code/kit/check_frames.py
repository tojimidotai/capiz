#!/usr/bin/python3 -IB
"""Checks the fixtures: mock_omp.py can play every file of fixtures/frames to its end, and no fixture names a real place of a Mac.

  check_frames.py [scene ...]
"""
import concurrent.futures, glob, json, os, queue, re, subprocess, sys, tempfile, threading

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import mock_omp

FIXTURES = os.path.join(os.path.dirname(HERE), "fixtures")
SESSION = "11111111-1111-4111-8111-111111111111"


def play(name, part, folder):
    """Sends the recorded commands and expects the recorded frames, in their order. Returns what went wrong, or None."""
    project = os.path.join(folder, "project")
    os.makedirs(project)
    p = subprocess.Popen(["/usr/bin/python3", "-I", "-B", os.path.join(HERE, "mock_omp.py"), "--scene", name, "--part", str(part), "--speed", "0", "--",
                          "--mode", "rpc-ui", "--cwd", project, "--config", os.path.join(folder, "capiz.yml"),
                          "--session-dir", os.path.join(folder, "omp"), "--session-id", SESSION],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    got = queue.Queue()
    threading.Thread(target=lambda: [got.put(json.loads(x)) for x in p.stdout] + [got.put(None)], daemon=True).start()
    ids, at_once = {}, set()
    try:
        for i, line in enumerate(mock_omp.load(name, part)):
            if "in" in line:
                command = dict(line["in"])
                if command["type"] in mock_omp.AT_ONCE:
                    at_once.add(command.get("id"))
                elif command["type"] != "extension_ui_response" and "id" in command:
                    ids[command["id"]] = command["id"] = "x%d" % i
                p.stdin.write(json.dumps(command).encode() + b"\n")
                p.stdin.flush()
            want = line.get("out")
            if not want or want["type"] == "response" and want.get("id") in at_once or want["type"] in ("model_changed", "thinking_level_changed"):
                continue
            while True:
                frame = got.get(timeout=10)
                if frame is None:
                    return "ended too early, line %d" % i
                if not (frame["type"] == "response" and frame.get("id") in at_once or frame["type"] in ("model_changed", "thinking_level_changed")):
                    break
            if frame["type"] != want["type"] or want["type"] in ("response", "prompt_result") and frame.get("id") != ids.get(want.get("id"), want.get("id")):
                return "line %d: %s %s instead of %s %s" % (i, frame["type"], frame.get("id"), want["type"], want.get("id"))
        p.stdin.close()
        return None if p.wait(5) == 0 else "exit code %d" % p.returncode
    except (queue.Empty, OSError, subprocess.TimeoutExpired) as e:
        return "%s, line %d" % (type(e).__name__, i)
    finally:
        if p.poll() is None:
            p.kill()
        p.wait()


def names(path):
    """Text can be spread over several pieces, so the pieces are joined first."""
    with open(path, encoding="utf-8") as f:
        text = f.read()
    runs = {}
    for line in text.splitlines():
        frame = json.loads(line).get("out") or {}
        event = frame.get("assistantMessageEvent") or frame
        if isinstance(event.get("delta"), str):
            runs.setdefault((frame.get("messageId"), event.get("contentIndex"), event["type"]), []).append(event["delta"])
    text += "\n".join("".join(r) for r in runs.values())
    return sorted(set(re.findall(r"/Users/(?!me\b)[^/\"\\ ]*|/private/var/[^\"\\ ]*|/var/folders/[^\"\\ ]*", text)))


def main():
    scenes = sys.argv[1:] or sorted(os.path.basename(f)[:-6] for f in glob.glob(os.path.join(FIXTURES, "frames", "*.jsonl")))
    bad = 0
    with tempfile.TemporaryDirectory() as folder, concurrent.futures.ThreadPoolExecutor(8) as pool:
        jobs = {}
        for name in scenes:
            for part in (1, 2) if name == "reopen" else (1,):
                jobs[pool.submit(play, name, part, os.path.join(os.path.realpath(folder), "%s-%d" % (name, part)))] = "%s, part %d" % (name, part)
        for job, name in jobs.items():
            if job.result():
                bad += 1
                print("✗ %s: %s" % (name, job.result()))
    for path in sorted(glob.glob(os.path.join(FIXTURES, "*", "*.jsonl"))):
        if names(path):
            bad += 1
            print("✗ %s names a real place: %s" % (os.path.basename(path), names(path)[:3]))
    print("✗ frames: %d problems" % bad if bad else "✓ frames: %d scenes can be played, no real places" % len(scenes))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
