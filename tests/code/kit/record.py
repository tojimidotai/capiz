#!/usr/bin/python3 -IB
"""Records real frames of omp for tests/code/fixtures/frames: the real omp in the trial's box, a mock model, throwaway projects.

  record.py [--work DIR] [--out DIR] [scene ...]      without names: every scene of scenes.py

Needs the trial folder (.cache/omp-trial two levels above the repository, or CAPIZ_OMP_TRIAL; it is not part of the repository) with bin/omp and kit/box.py. Normal tests do
not run this: they read the recorded files. A file has one JSON object per line:

  {"scene", "about", "omp", "asks"?}         first line; "asks" = the mock model's script
  {"at": ms, "in": {...}}                    what the window sent
  {"at": ms, "out": {...}}                   what omp wrote, whole and in order (rpc_chunk already joined)
  {"at": ms, "files": {"path": "text"|null}} what changed in the project since the last such line (null = gone)
  {"at": ms, "note": "..."}                  something the window did that is not a frame (new settings file, second start)

Real places, ports and names are replaced (see clean). Long texts that no window needs are cut (see slim).
"""
import argparse, base64, json, os, queue, re, shutil, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
TRIAL = os.environ.get("CAPIZ_OMP_TRIAL") or os.path.join(os.path.dirname(os.path.dirname(ROOT)), ".cache", "omp-trial")
sys.path[:0] = [HERE, os.path.join(TRIAL, "kit")]
import box  # noqa: E402  (the trial's box.py)

SESSION = "3f1c0a52-7c1e-4b7e-9d55-0c0de0000001"
PLACE, STATE = "/Users/me/Projects/shop", "/Users/me/Library/Application Support/Capiz/code"


class Omp:
    """One omp with its mock model, and the file its frames go to."""

    def __init__(self, scene, work):
        self.scene, self.work = scene, os.path.realpath(os.path.join(work, scene["name"]))
        caches = [os.path.realpath(os.path.join(HERE, up, ".cache")) for up in ("../../..", "../../../../..")]
        if not any(self.work.startswith(c + "/") for c in caches):      # the folder is deleted, so only in a .cache of this project
            sys.exit("the work folder must be inside " + caches[0])
        shutil.rmtree(self.work, ignore_errors=True)
        self.project, self.box = self.work + "/project", self.work + "/box"
        os.makedirs(self.project)
        os.makedirs(self.box + "/agent", mode=0o700)
        for name, text in scene.get("files", {}).items():
            self.write(name, text)
        self.lines, self.seen, self.number, self.t0 = [], [], 0, time.time()
        self.files = self.look()
        with open(self.work + "/script.json", "w") as f:
            json.dump(scene.get("asks", []), f)
        self.model = subprocess.Popen(["/usr/bin/python3", "-I", "-B", HERE + "/mock_model.py", "--script", self.work + "/script.json",
                                       "--log", self.work + "/model.log"], stdout=subprocess.PIPE)
        self.port = json.loads(self.model.stdout.readline())["port"]
        self.settings(scene.get("mode", "write"))
        size = scene.get("context", 131072)
        with open(self.box + "/agent/config.yml", "w") as f:      # as section 4 of the plan, plus what a scene needs
            json.dump(dict({"tools": {"intentTracing": True, "approvalMode": "write"},
                            "goal": {"continuationModes": ["interactive", "rpc"]}}, **scene.get("config", {})), f)
        with open(self.box + "/agent/models.yml", "w") as f:
            json.dump({"providers": {"omlx": {
                "baseUrl": "http://127.0.0.1:%d/v1" % self.port, "apiKey": "CAPIZ_OMLX_KEY", "api": "openai-completions", "type": "mlx-lm",
                "models": [{"id": n, "reasoning": True, "input": i, "contextWindow": size, "maxTokens": min(16384, size // 4),
                            "compat": {"maxTokensField": "max_tokens", "supportsStore": False}}
                           for n, i in (("mock-coder", ["text"]), ("mock-eyes", ["text", "image"]))]}}}, f)
        self.start()

    # --- the project and the settings ---
    def write(self, name, text):
        path = os.path.join(self.project, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)

    def settings(self, mode):
        path = self.box + "/capiz.yml"
        with open(path + ".new", "w") as f:
            json.dump({"startup": {"checkUpdate": False, "setupWizard": False, "quiet": True}, "update": {"auto": False},
                       "providers": {"streamFirstEventTimeoutSeconds": 0, "streamIdleTimeoutSeconds": 0},
                       "modelRoles": {"default": "omlx/mock-coder"}, "tools": {"approvalMode": mode}}, f)
        os.rename(path + ".new", path)

    def look(self):
        found = {}
        for top, dirs, names in os.walk(self.project):
            dirs[:] = [d for d in dirs if d not in (".git", ".omp")]
            for n in names:
                path = os.path.join(top, n)
                with open(path, "rb") as f:
                    found[os.path.relpath(path, self.project)] = f.read(200000).decode(errors="replace")
        return found

    def note_files(self):
        now = self.look()
        changed = {n: t for n, t in now.items() if self.files.get(n) != t}
        changed.update({n: None for n in self.files if n not in now})
        self.files = now
        if changed:
            self.put(files=changed)

    # --- the process ---
    def start(self):
        omp = ["-c", 'cd "$HOME" && exec "$0" "$@"', box.real(box.OMP), "--mode", "rpc-ui", "--cwd", self.project,
               "--config", self.box + "/capiz.yml", "--session-dir", self.box + "/sessions/omp", "--session-id", SESSION,
               "--model", "omlx/mock-coder", "--thinking", "low"]
        self.stderr = open(self.work + "/stderr.txt", "ab")
        self.process = box.run(self.project, self.box, self.port, omp, program="/bin/sh", stderr=self.stderr,
                               extra_env={"CAPIZ_OMLX_KEY": "mock-key"})
        self.inbox = queue.Queue()
        threading.Thread(target=self.read, args=(self.process.stdout, self.inbox), daemon=True).start()
        self.wait("ready")
        self.ask("negotiate_protocol", protocolVersion=2)
        self.ask("set_event_filter", events=None, messageUpdates="delta")
        self.ask("set_subagent_subscription", level="progress")
        self.ask("get_state")
        self.ask("get_available_models")

    @staticmethod
    def read(source, inbox):
        parts = []
        for line in source:
            frame = json.loads(line)
            if frame.get("type") == "rpc_chunk":
                parts.append(base64.b64decode(frame["data"]))
                if len(parts) < frame["count"]:
                    continue
                frame, parts = json.loads(b"".join(parts)), []
            inbox.put((time.time(), frame))
        inbox.put((time.time(), None))

    def put(self, at=None, **line):
        self.lines.append(dict({"at": round(((at or time.time()) - self.t0) * 1000)}, **line))

    def send(self, frame):
        self.put(**{"in": frame})
        self.process.stdin.write(json.dumps(frame).encode() + b"\n")
        self.process.stdin.flush()

    def take(self, limit):
        at, frame = self.inbox.get(timeout=max(0.01, limit - time.time()))
        if frame is None:
            raise EOFError("omp ended")
        self.put(at, out=frame)
        self.seen.append(frame)
        if frame.get("type") == "tool_execution_end":
            self.note_files()
        return frame

    def wait(self, what, seconds=20, **fields):
        """The next frame of a type (or that a function accepts), with these fields. Questions of omp are "extension_ui_request"."""
        fits = what if callable(what) else (lambda f: f.get("type") == what and all(f.get(k) == v for k, v in fields.items()))
        limit = time.time() + seconds
        while True:
            try:
                frame = self.take(limit)
            except queue.Empty:
                raise TimeoutError("%s: no %s %s; last frames: %s" % (self.scene["name"], what, fields, [f.get("type") for f in self.seen[-8:]]))
            if fits(frame):
                return frame

    def rest(self, seconds):
        """Everything that comes in the next seconds."""
        limit = time.time() + seconds
        try:
            while True:
                self.take(limit)
        except queue.Empty:
            pass

    def command(self, kind, **fields):
        self.number += 1
        frame = dict({"id": "c%d" % self.number, "type": kind}, **fields)
        self.send(frame)
        return frame["id"]

    def ask(self, kind, **fields):
        number = self.command(kind, **fields)
        return self.wait("response", id=number)

    def prompt(self, text, **fields):
        return self.ask("prompt", message=text, **fields)

    def answer(self, question, **fields):
        self.send(dict({"type": "extension_ui_response", "id": question["id"]}, **fields))

    def question(self, method=None, seconds=20):
        return self.wait(lambda f: f.get("type") == "extension_ui_request" and f.get("method") == method, seconds) if method else \
            self.wait("extension_ui_request", seconds)

    def settled(self, seconds=30):
        self.wait("session_settled", seconds)
        self.rest(0.3)
        self.note_files()

    def quit(self):
        self.process.stdin.close()
        try:
            self.process.wait(8)
        except subprocess.TimeoutExpired:
            self.put(note="omp did not end within 8 s after its input was closed")
        try:
            self.rest(0.3)
        except EOFError:
            pass
        return box.stop(self.process, 1)

    def end(self):
        left = self.quit()
        self.model.terminate()
        self.model.wait(5)
        self.stderr.close()
        if left:
            print("left running:", left)

    # --- the file ---
    def save(self, folder):
        head = {"scene": self.scene["name"], "about": self.scene["about"], "omp": "19.8.14", "asks": self.scene.get("asks", [])}
        if not self.scene.get("commands"):
            short_commands(self.lines)
        # Names first, then cutting: a name that is cut in half would not be found any more.
        lines = [json.loads(clean(json.dumps(line, ensure_ascii=False), self.project, self.box, self.work, self.port)) for line in [head] + self.lines]
        text = "\n".join(json.dumps(slim(line), ensure_ascii=False) for line in lines) + "\n"
        with open(os.path.join(folder, self.scene["name"] + ".jsonl"), "w") as f:
            f.write(text)
        return len(text)


def clean(text, project, box_dir, work, port):
    """No real place, port or name of this Mac may stay in a fixture."""
    for old, new in ((os.path.realpath(project), PLACE), (os.path.realpath(box_dir), STATE), (os.path.realpath(work), "/Users/me/Projects"),
                     (box.TRIAL, "/Users/me/omp-trial"), (os.path.expanduser("~"), "/Users/me"), (os.uname().nodename, "mac"),
                     (os.uname().nodename.split(".")[0], "mac")):
        for form in {old, old.replace("/", "\\/"), old.replace("/", "-").strip("-")}:
            text = text.replace(form, new if "/" in form else new.replace("/", "-").strip("-"))
    text = re.sub(r"(127\.0\.0\.1|localhost):%d\b" % port, r"\1:8000", text)
    return text.replace(os.path.basename(os.path.expanduser("~")), "me")


def cut(text, size):
    return text if len(text) <= size else text[:size] + " [%d more]" % (len(text) - size)


def without_trace(value):
    """bash steps carry a "trace" of every single command: up to 1 MB for one loop, and nothing for a window."""
    if isinstance(value, dict):
        return {k: without_trace(v) for k, v in value.items() if k != "trace"}
    return [without_trace(v) for v in value] if isinstance(value, list) else value


def slim(line):
    """Takes out what no window reads: the system prompt, tool descriptions, repeated messages, hidden texts, traces."""
    f = line.get("out")
    if not f:
        return line
    f = without_trace(f)
    if isinstance(f.get("messages"), list) and f.get("type") == "agent_end":
        f["messageCount"], f["messages"] = len(f["messages"]), []        # what omp itself does when they are too long
    data = f.get("data")
    if isinstance(data, dict) and "systemPrompt" in data:
        data["systemPrompt"] = []
        data["dumpTools"] = [{"name": t.get("name")} for t in data.get("dumpTools", [])]
    for m in [f.get("message")] + (f.get("toolResults") or []):
        if isinstance(m, dict) and (m.get("role") == "custom" or m.get("attribution") == "agent" or f.get("type") == "turn_end"):
            for c in m.get("content") if isinstance(m.get("content"), list) else []:
                if isinstance(c.get("text"), str):
                    c["text"] = cut(c["text"], 200)
            if isinstance(m.get("content"), str):
                m["content"] = cut(m["content"], 200)
    return dict(line, out=f)


def short_commands(lines):
    """The whole catalog is 20 KB; only the scene "commands" keeps it."""
    for line in lines:
        f = line.get("out") or {}
        for place in (f, f.get("data")):
            if isinstance(place, dict) and isinstance(place.get("commands"), list):
                place["commands"] = [c for c in place["commands"] if c.get("name") in ("plan", "compact", "goal", "usage") or c.get("source") != "builtin"][:12]


def main():
    from scenes import SCENES
    p = argparse.ArgumentParser()
    p.add_argument("--work", default=os.path.join(os.path.dirname(TRIAL), "code-build", "record"))
    p.add_argument("--out", default=os.path.join(os.path.dirname(HERE), "fixtures", "frames"))
    p.add_argument("scene", nargs="*")
    a = p.parse_args()
    os.makedirs(a.work, exist_ok=True)
    os.makedirs(a.out, exist_ok=True)
    bad = 0
    for scene in [s for s in SCENES if not a.scene or s["name"] in a.scene]:
        t, omp = time.time(), None
        try:
            omp = Omp(scene, a.work)
            scene["play"](omp)
        except Exception as e:
            bad = 1
            print("FAILED %s: %s: %s" % (scene["name"], type(e).__name__, e))
        finally:
            if omp:
                omp.end()
        if omp:
            print("%-14s %4d lines %6d bytes %5.1f s" % (scene["name"], len(omp.lines), omp.save(a.out), time.time() - t), flush=True)
    sys.exit(bad)


if __name__ == "__main__":
    main()
