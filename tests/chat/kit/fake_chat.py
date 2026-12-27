#!/usr/bin/python3 -IB
"""A stand-in for oMLX on 127.0.0.1. For tests; no model behind it, nothing is asked anywhere else.

  /usr/bin/python3 -I -B fake_chat.py [--scene NAME]... [--key KEY] [--log FILE] [--time FACTOR] [--slices BYTES] [--stdin]
  /usr/bin/python3 -I -B fake_chat.py --list            names of all scenes and what they do

The first line it prints is {"port": N, "pid": P}. It ends by itself when the program that started it is gone.

  --scene    from scenes/*.json, or a path to such a file with one scene in it; the turns of several scenes follow each other. Each chat request takes the next turn,
             after the last one it is given again. Without --scene: "normal"
  --key      the made-up key it wants (default: made-up-key-0000); "" = a server that asks for none
  --time     all waits of the scenes times this; 0.02 turns 25 s into half a second
  --slices   the answer is sent in pieces of this many bytes, whatever the scene says: lines and letters are cut in the middle
  --stdin    lines like {"scene": "flood"} on its standard input start another scene while it runs

It answers what Capiz asks of oMLX 0.8.9, in the same form: /health (no key), /v1/models/status, /v1/models/ID/load, /v1/chat/completions and
/v1/web/search; /v1/models/ID/unload is only there so that the log can show it. Like oMLX it loads a model that a chat request names.

A scene:
  "about"     one line for people
  "turns"     for the chat requests, see below
  "models"    {"ID": {changes} or null}      changes the list of models from the start; null takes one out
  "status"    [ {"ID": {changes} or null} ]  one for each time the list is asked for, the last one stays: models that vanish or get loaded
  "health"    "healthy" (default), "loading" (503) or "other" (another program)
  "load"      {"wait": 1, "status": 507, "message": "..."}    without a status it works
  "search"    [ answers ]                    one for each search, the last one stays: a body, or {"status": 503, "body": {...}}
A turn: {"wait": seconds before anything, "status": 400, "body": {...}, "headers": {...}} is an HTTP error, else {"say": [steps], "slices": bytes}.
Steps, each one line of the stream, exactly as oMLX 0.8.9 with Splash 1.9.1 sends them:
  {"keep": 2, "every": 10}        keep-alives as oMLX sends them (an empty content), before each one the wait     {"comment": 1}  ": keep-alive"
  {"role": 1}                     {"progress": [total, cached, processed, processed ...]}
  {"think": "...", "in": 5}       {"text": "...", "in": 5}      in so many pieces; with "every": seconds between them
  {"file": "sample/rich.md", "in": 5}                           the same with the text of a file of this folder
  {"call": [{"id", "name", "arguments"}]}                       {"finish": "stop"}      {"usage": [prompt, answer, cached]}
  {"error": {...}}                an error line                  {"raw": "...", "short": 2}  these letters as they are, without the last 2 bytes
  {"wait": 5}                     {"done": 1}  "data: [DONE]"    {"drop": 1}  cuts the connection      {"hang": 1}  silence until the other side goes
  {"flood": "text" or "think", "of": "words "}                   without end, about 1 MB in a second
Without "keep" at its start a stream begins with one keep-alive, like the real one. {key} in a text becomes the key that came.

The log, one JSON line each:
  {"event": "request", "n": 1, "method", "path", "key": "none|right|wrong", "leak": false, "body": {...}, "unloaded": true if the model was not loaded}
             `leak`: the key stands somewhere else than in its header; it is taken out of the body. The key itself is never written.
  {"event": "answered", "n": 1, "status": 200}      {"event": "closed", "n": 1, "sent": bytes}      the other side went away before the end
"""
import argparse, glob, json, os, re, socket, sys, threading, time

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
from stand import Gone, Log, announce, closed, fail, listen, pause, stay  # noqa: E402

QWEN = "Sample-35B-A3B-Quality-oQ4-mtp"
CREATED, ID = 1798156800, "chatcmpl-ab12cd34"


def model(name, kind="vlm", loaded=False, context=1048576, levels=("off", "low", "high", "xhigh"), **more):
    return dict({"id": name, "model_type": kind, "loaded": loaded, "is_loading": False, "estimated_size": 18 << 30, "pinned": False, "is_helper": False,
                 "engine_type": "vlm" if kind == "vlm" else "batched", "max_context_window": context, "max_tokens": 32768, "reasoning_levels": list(levels),
                 "is_favorite": False, "is_hidden": False}, **more)


def all_models():
    return [model(QWEN, loaded=True, pinned=True), model("Demo-24B-4bit", context=262144, levels=("off", "medium")),
            model("small-text-model", "llm", loaded=True, context=32768, levels=()), model("loading-model", is_loading=True),
            model("hidden-model", is_hidden=True), model("search-model", "embedding", levels=())]


def scenes():
    found = {}
    for path in sorted(glob.glob(os.path.join(HERE, "scenes", "*.json"))):
        with open(path, encoding="utf-8") as f:
            for name, scene in json.load(f).items():
                if name in found:
                    fail("two scenes are called " + name)
                found[name] = scene
    return found


def scene_named(name):
    known = scenes()
    if name in known:
        return known[name]
    if name.endswith(".json") and os.path.isfile(name):
        with open(name, encoding="utf-8") as f:
            return json.load(f)
    fail("no scene " + name)


def sample(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as f:
        return f.read()


class State:
    """What is played. One lock for everything: several requests can come at once."""

    def __init__(self, names):
        self.lock = threading.RLock()
        self.play(names)

    def play(self, names):
        found = [scene_named(n) for n in names]
        with self.lock:
            self.turns = [t for s in found for t in s.get("turns", [])] or scene_named("normal")["turns"]
            self.searches = [t for s in found for t in s.get("search", [])] or scene_named("web")["search"]
            self.statuses = [t for s in found for t in s.get("status", [])]
            self.load, self.health = {}, "healthy"
            self.models = all_models()
            for s in found:
                self.load = s.get("load", self.load)
                self.health = s.get("health", self.health)
                self.change(s.get("models", {}))

    def change(self, changes):
        with self.lock:
            for name, change in changes.items():
                if change is None:
                    self.models = [m for m in self.models if m["id"] != name]
                elif self.find(name):
                    self.find(name).update(change)
                else:
                    self.models.append(model(name, **change))

    def find(self, name):
        return next((m for m in self.models if m["id"] == name), None)

    def next(self, which):
        """The next one; the last one stays."""
        with self.lock:
            queue = getattr(self, which)
            return queue.pop(0) if len(queue) > 1 else queue[0] if queue else None


# The lines of the stream. Most are written without blanks; progress and errors come from other code in oMLX and have them.
def tight(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def chunk(name, choices, **more):
    return dict({"id": ID, "object": "chat.completion.chunk", "created": CREATED, "model": name, "choices": choices}, **more)


def delta(name, d, **more):
    return "data: " + tight(chunk(name, [dict({"index": 0, "delta": d}, **more)]))


def keep(name):
    return delta(name, {"role": "assistant", "content": ""}, finish_reason=None)


def split(text, pieces):
    pieces = max(1, min(int(pieces), len(text) or 1))
    size = -(-len(text) // pieces) or 1
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


def usage(name, prompt, answer, cached):
    return "data: " + tight(chunk(name, [], usage={
        "prompt_tokens": prompt, "completion_tokens": answer, "total_tokens": prompt + answer, "input_tokens": prompt, "output_tokens": answer,
        "prompt_tokens_details": {"cached_tokens": cached}, "completion_tokens_details": {"reasoning_tokens": 30}, "time_to_first_token": 0.31,
        "time_to_first_visible_token": 0.31, "total_time": 1.12, "prompt_eval_duration": 0.31, "generation_duration": 0.81,
        "prompt_tokens_per_second": 3593.55, "generation_tokens_per_second": 51.85}))


class Talk:
    """One request and its answer."""

    def __init__(self, connection, server):
        self.c, self.s = connection, server
        self.sent, self.given, self.slices = 0, "", 0

    # Reading
    def read(self):
        data = b""
        while b"\r\n\r\n" not in data:
            more = self.c.recv(65536)
            if not more or len(data) > 1 << 20:
                return False
            data += more
        head, body = data.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        self.method, self.path = lines[0].split(" ")[:2]
        self.headers = {k.strip().lower(): v.strip() for k, v in (l.split(":", 1) for l in lines[1:] if ":" in l)}
        length = int(self.headers.get("content-length", 0))
        while len(body) < length:
            more = self.c.recv(1 << 20)
            if not more:
                return False
            body += more
        self.body = body[:length]
        return True

    def note_request(self):
        key, bearer = self.s.a.key, self.headers.get("authorization", "")
        self.given = bearer[7:] if bearer.startswith("Bearer ") else bearer or self.headers.get("x-api-key", "")
        self.right = not key or self.given == key
        text = self.body.decode("utf-8", "replace")
        where = [self.path, text] + [v for k, v in self.headers.items() if k not in ("authorization", "x-api-key")]
        forms = [f for f in {self.given, key, json.dumps(self.given)[1:-1], json.dumps(key)[1:-1], json.dumps(key)[1:-1].replace("/", "\\/")} if len(f) > 3]
        leak = any(f in t for f in forms for t in where)
        for f in forms:
            text, self.path = text.replace(f, "[key]"), self.path.replace(f, "[key]")
        try:
            self.json = json.loads(self.body) if self.body else None
            body = json.loads(text) if text else None
        except ValueError:
            self.json, body = None, text[:2000]
        more = {}
        if self.path == "/v1/chat/completions" and isinstance(self.json, dict):
            found = self.s.state.find(self.json.get("model"))
            more = {"unloaded": not (found and found["loaded"] and not found["is_loading"])}
        self.s.log.note("request", n=self.n, method=self.method, path=self.path, key="none" if not self.given else "right" if self.given == key else "wrong", leak=leak, body=body, **more)

    # Writing
    def raw(self, data):
        if closed(self.c):
            raise Gone()
        try:
            self.c.sendall(data)
        except OSError:
            raise Gone()
        self.sent += len(data)

    def wait(self, seconds):
        pause(self.c, seconds * self.s.a.time)

    def fill(self, text):
        return text.replace("{key}", self.given)

    def send(self, status, body, headers=None):
        data = self.fill(json.dumps(body)).encode()
        head = {"Content-Type": "application/json", "Content-Length": str(len(data)), "Connection": "close", **(headers or {})}
        self.raw((f"HTTP/1.1 {status} -\r\n" + "".join(f"{k}: {v}\r\n" for k, v in head.items()) + "\r\n").encode() + data)
        self.s.log.note("answered", n=self.n, status=status)

    def error(self, status, text, kind="server_error", code=None, headers=None):
        self.send(status, {"error": {"message": text, "type": kind, "param": None, "code": code}}, headers)

    def piece(self, data):
        """One chunk of the body; in slices each slice is its own chunk and its own packet."""
        size = self.slices or len(data) or 1
        for i in range(0, len(data), size):
            part = data[i:i + size]
            self.raw(b"%x\r\n%s\r\n" % (len(part), part))

    def line(self, text):
        self.piece((text + "\n\n").encode())

    # Answering
    def answer(self):
        self.note_request()
        state, path = self.s.state, self.path.split("?")[0]
        if state.health == "other":
            return self.send(200, {"status": "ok", "service": "another program"})
        if self.method == "GET" and path == "/health":
            ready, loaded = state.health == "healthy", sum(m["loaded"] for m in state.models)
            return self.send(200 if ready else 503, {"status": state.health, "default_model": QWEN, "mcp": None, "pid": os.getpid(),
                             "engine_pool": {"model_count": len(state.models), "loaded_count": loaded, "final_ceiling": 39 << 30, "current_model_memory": loaded * (18 << 30)}})
        if not self.right:
            return self.error(401, "Invalid API key" if self.given else "API key required", "authentication_error")
        if self.method == "GET" and path == "/v1/models/status":
            state.change(state.next("statuses") or {})
            return self.send(200, {"final_ceiling": 39 << 30, "current_model_memory": 33 << 30, "model_count": len(state.models),
                                   "loaded_count": sum(m["loaded"] for m in state.models), "models": state.models})
        if self.method == "POST" and path == "/v1/chat/completions":
            return self.chat()
        if self.method == "POST" and path == "/v1/web/search":
            return self.search()
        found = re.fullmatch(r"/v1/models/([^/]+)/(load|unload)", path)
        if self.method == "POST" and found:
            return self.load(found.group(1), found.group(2) == "load")
        self.error(404, "Not found", "not_found_error")

    def load(self, name, on):
        state = self.s.state
        found = state.find(name)
        if not found:
            return self.error(404, f"Model '{name}' not found. Available models: " + ", ".join(m["id"] for m in state.models), "not_found_error")
        found["is_loading"] = on
        try:
            self.wait(state.load.get("wait", 0))
        finally:
            found["is_loading"] = False
        if on and "status" in state.load:
            return self.error(state.load["status"], state.load.get("message", "-"))
        found["loaded"] = on
        self.send(200, {"status": "ok", "model_id": name, "message": ("Loaded " if on else "Unloaded ") + name})

    def search(self):
        if not isinstance(self.json, dict) or not isinstance(self.json.get("query"), str):
            return self.error(422, "body -> query: Field required", "invalid_request_error")
        found = self.s.state.next("searches")
        self.wait(found.get("wait", 0))
        self.send(found.get("status", 200), found["body"] if "body" in found else {k: v for k, v in found.items() if k != "wait"})

    def chat(self):
        body = self.json
        if not isinstance(body, dict) or not isinstance(body.get("messages"), list) or not isinstance(body.get("model"), str):
            return self.error(422, "body -> messages: Field required", "invalid_request_error")
        self.model = body["model"]
        found = self.s.state.find(self.model)
        if not found:
            return self.error(404, f"Model '{self.model}' not found. Available models: " + ", ".join(m["id"] for m in self.s.state.models), "not_found_error")
        found["loaded"] = True                  # as oMLX does; the log has said `unloaded`
        turn = self.s.state.next("turns")
        self.wait(turn.get("wait", 0))
        if "status" in turn:
            return self.send(turn["status"], turn.get("body", {}), turn.get("headers"))
        self.slices = self.s.a.slices or turn.get("slices", 0)
        head = {"Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no", "X-oMLX-Request-ID": f"req-{self.n}",
                "Transfer-Encoding": "chunked", "Connection": "close", **turn.get("headers", {})}
        self.raw(("HTTP/1.1 200 OK\r\n" + "".join(f"{k}: {v}\r\n" for k, v in head.items()) + "\r\n").encode())
        steps = turn["say"]
        if steps and not {"keep", "comment", "raw"} & set(steps[0]):
            self.line(keep(self.model))
        for step in steps:
            if not self.step(step):
                return self.s.log.note("answered", n=self.n, status=200, cut=True)
        self.raw(b"0\r\n\r\n")
        self.s.log.note("answered", n=self.n, status=200)

    def step(self, step):
        """False: the connection is to be cut now."""
        name, every = self.model, step.get("every", 0)
        if "keep" in step or "comment" in step:
            for _ in range(int(step.get("keep", step.get("comment")))):
                self.wait(every)
                self.line(keep(name) if "keep" in step else ": keep-alive")
        elif "role" in step:
            self.line(delta(name, {"role": "assistant"}))
        elif "progress" in step:
            total, cached, *processed = step["progress"]
            for i, done in enumerate(processed):
                self.wait(every)
                self.line("data: " + json.dumps(chunk(name, [{"index": 0, "delta": {"role": "assistant", "content": ""}}], prompt_progress={
                    "total": total, "cache": cached, "processed": done, "time_ms": i * 310}), ensure_ascii=False))
        elif "think" in step or "text" in step or "file" in step:
            thinks = "think" in step
            for part in split(self.fill(step["think"] if thinks else sample(step["file"]) if "file" in step else step["text"]) * int(step.get("times", 1)), step.get("in", 1)):
                self.wait(every)
                self.line(delta(name, {"reasoning_content" if thinks else "content": part}))
        elif "call" in step:
            for i, call in enumerate(step["call"] * int(step.get("times", 1))):
                self.line(delta(name, {"tool_calls": [{"index": i, "id": call.get("id", f"call_{i + 1}"), "type": "function",
                                                      "function": {"name": call["name"], "arguments": call["arguments"]}}]}))
        elif "finish" in step:
            self.line(delta(name, {}, finish_reason=step["finish"]))
        elif "usage" in step:
            self.line(usage(name, *step["usage"]))
        elif "error" in step:
            self.line("data: " + self.fill(json.dumps({"error": step["error"]}, ensure_ascii=False)))
        elif "raw" in step:
            data = self.fill(step["raw"]).encode()
            self.piece(data[:len(data) - step.get("short", 0)])
        elif "wait" in step:
            self.wait(step["wait"])
        elif "done" in step:
            self.line("data: [DONE]")
        elif "hang" in step:
            while True:
                pause(self.c, 3600)
        elif "flood" in step:
            words = split(step.get("of", "word ") * 200, 1)[0]
            line = delta(name, {"content" if step["flood"] == "text" else "reasoning_content": words})
            while True:
                self.line(line)
                pause(self.c, 0.001)
        elif "drop" in step:
            return False
        else:
            raise ValueError("unknown step " + repr(step))
        return True


class Server:
    def __init__(self, a):
        self.a, self.log, self.state = a, Log(a.log), State(a.scene or ["normal"])
        self.count, self.lock = 0, threading.Lock()

    def handle(self, connection):
        talk = Talk(connection, self)
        with self.lock:
            self.count += 1
            talk.n = self.count
        try:
            if talk.read():
                talk.answer()
        except Gone:
            self.log.note("closed", n=talk.n, sent=talk.sent)
        except Exception as problem:            # a mistake in a scene must not look like a broken connection
            self.log.note("mistake", n=talk.n, text=repr(problem))
            raise

    def orders(self):
        for line in sys.stdin:
            order = json.loads(line)
            names = order["scene"] if isinstance(order["scene"], list) else [order["scene"]]
            self.state.play(names)
            self.log.note("scene", names=names)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--scene", action="append")
    p.add_argument("--key", default="made-up-key-0000")
    p.add_argument("--log")
    p.add_argument("--time", type=float, default=1.0)
    p.add_argument("--slices", type=int, default=0)
    p.add_argument("--stdin", action="store_true")
    p.add_argument("--list", action="store_true")
    a = p.parse_args()
    if a.list:
        for name, scene in scenes().items():
            print(f"{name:20} {scene['about']}")
        return
    parent, server = os.getppid(), Server(a)
    announce(port=listen(server.handle))
    if a.stdin:
        threading.Thread(target=server.orders, daemon=True).start()
    stay(parent)


if __name__ == "__main__":
    main()
