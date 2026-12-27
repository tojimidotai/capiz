#!/usr/bin/python3 -IB
"""Plays a recorded frame file as if it were omp. For tests and the dev harness; no model, no network.

  mock_omp.py --make DIR --scene edit [options]        writes the program DIR/omp and prints its path; it takes omp's own arguments
  mock_omp.py --scene edit [options] -- --mode rpc-ui  the same without the program file

Options
  --scene NAME     a file of ../fixtures/frames without ".jsonl", or a path. Several times: the first file gives the hello, and each
                   further request (after the first file is over) plays the next one; then it starts again with new ids.
  --part 2         the part after the "second start" note of a recording (scene reopen)
  --speed N        N times faster than recorded, no pause longer than 0.2 s (default 20; 1 = as recorded; 0 = no pauses)
  --log FILE       one JSON line at the start (arguments, folder, umask, environment: names, and the values of PI_*, and models.yml as it
                   is then), one per command
  --no-files       does not make the recorded changes in the project (--cwd)
  --do WHAT@WHEN   something the real omp can't be made to do; several times. WHEN: start (instead of "ready"), hello (after "ready"),
                   prompt (three frames after the first request), or a number of frames. WHAT:
                     crash      a line on stderr, exit code 1          kill      ends itself with SIGKILL
                     hang       says and reads nothing any more, ignores the end of its input and SIGTERM
                     child      starts a program in a process group of its own, as omp does for commands; it stays when omp is killed
                     huge       one frame of 60 MiB in rpc_chunk pieces  chunks    every later frame over 500 bytes comes in pieces
                     too-long   one line of 2 MiB                        broken    a sequence of rpc_chunk with a piece missing
                     garbage    a line that is not JSON, one that is not UTF-8, an empty one
                     unknown    a frame of an unknown type and one with unknown fields
                     noise      1 MiB on stderr

How it plays: omp's frames come in the recorded order. At a command of the window that changes something (prompt, answer, stop, goal ...)
it waits until such a command arrives and puts its id into the frames that follow. What the answer says does not matter: the recorded
story goes on. Questions about the state, model and thinking level are answered at once, at any time. A stop, a refused prompt or a
queued prompt that is not in the recording gets the answer that the real omp gives.
"""
import argparse, base64, json, os, queue, re, shlex, signal, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.realpath(__file__))
FRAMES = os.path.join(os.path.dirname(HERE), "fixtures", "frames")
PLACE, STATE = "/Users/me/Projects/shop", "/Users/me/Library/Application Support/Capiz/code"   # as in record.py
AT_ONCE = {"negotiate_protocol", "set_event_filter", "set_subagent_subscription", "get_state", "get_available_models",
           "get_available_commands", "get_available_thinking_levels", "get_branch_messages", "get_subagents", "set_model",
           "set_thinking_level", "set_session_name", "set_todos", "get_session_stats", "get_entries"}


def load(name, part=1):
    path = name if os.path.isfile(name) else os.path.join(FRAMES, name + ".jsonl")
    with open(path, encoding="utf-8") as f:
        lines = [json.loads(line) for line in f][1:]
    for i, line in enumerate(lines):
        if "second start" in line.get("note", ""):
            return lines[:i] if part == 1 else lines[i + 1:]
    return lines


class Player:
    def __init__(self, a, omp):
        self.a, self.omp = a, omp
        self.names = a.scene or ["answer"]
        self.round, self.inbox, self.out = 0, queue.Queue(), sys.stdout.buffer
        self.latest = {}                               # kind of command -> the recorded answer that is true now
        self.ids, self.calls = {}, {}                  # recorded id -> id of this run; step -> its arguments
        self.said = {}                                 # recorded message -> what the window really sent: omp repeats that
        self.waiting, self.early, self.next, self.working = [], [], None, False
        self.sent = self.since = self.sequences = 0
        self.model, self.level, self.pieces, self.deaf = None, None, False, False
        self.todo = [x.split("@", 1) if "@" in x else [x, "prompt"] for x in a.do]
        self.log = open(a.log, "a") if a.log else None

    # --- small things ---
    def note(self, **what):
        if self.log:
            self.log.write(json.dumps(what) + "\n")
            self.log.flush()

    def line(self, data):
        self.out.write(data + b"\n")
        self.out.flush()

    def say(self, frame):
        data = json.dumps(frame, ensure_ascii=False).encode()
        if len(data) >= 1 << 20 or self.pieces and len(data) > 500:
            self.chunks(data, 300 if self.pieces else 700000)
        else:
            self.line(data)
        self.sent += 1
        self.misbehave(str(self.sent))

    def chunks(self, data, size, leave_out=-1):
        self.sequences += 1
        parts = [data[i:i + size] for i in range(0, len(data), size)]
        for i, part in enumerate(parts):
            if i != leave_out:
                self.line(json.dumps({"type": "rpc_chunk", "chunkId": "rpc-%d" % self.sequences, "index": i, "count": len(parts),
                                      "byteLength": len(data), "data": base64.b64encode(part).decode()}).encode())

    def reply(self, command, ok=True, **data):
        frame = {"type": "response", "command": command["type"], "success": ok}
        if "id" in command:
            frame = dict({"id": command["id"]}, **frame)
        if ok and data:
            frame["data"] = data
        elif not ok:
            frame.update(data)
        self.say(frame)

    def misbehave(self, when):
        for item in [t for t in self.todo if t[1] == when]:
            self.todo.remove(item)
            getattr(self, "do_" + item[0].replace("-", "_"))()

    # --- bad behaviour ---
    def do_crash(self):
        sys.stderr.write("mock omp: made to crash\n")
        sys.stderr.flush()
        os._exit(1)

    def do_kill(self):
        os.kill(os.getpid(), signal.SIGKILL)

    def do_hang(self):
        self.deaf = True
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        while True:
            time.sleep(60)

    def do_child(self):
        child = subprocess.Popen(["/bin/sleep", "600"], start_new_session=True, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.note(child=child.pid)

    def do_huge(self):
        text = "0123456789abcdef" * (60 << 16)
        self.chunks(json.dumps({"type": "tool_execution_update", "toolCallId": "call_huge", "toolName": "bash",
                                "partialResult": {"content": [{"type": "text", "text": text}]}}).encode(), 700000)

    def do_chunks(self):
        self.pieces = True

    def do_too_long(self):
        self.line(b'{"type":"notice","level":"info","message":"' + b"x" * (2 << 20) + b'"}')

    def do_broken(self):
        self.chunks(json.dumps({"type": "notice", "level": "info", "message": "y" * 3000}).encode(), 1000, leave_out=1)

    def do_garbage(self):
        self.line(b"this is not JSON")
        self.line(b'{"type":"notice","level":"info","message":"\xff\xfe"}')
        self.line(b"")

    def do_unknown(self):
        self.say({"type": "weather_changed", "sky": ["blue"]})
        self.say({"type": "notice", "level": "info", "message": "known type, unknown field", "mood": {"good": True}})

    def do_noise(self):
        for _ in range(1 << 10):
            sys.stderr.write("noise " * 170 + "\n")
        sys.stderr.flush()

    # --- answers that do not come from the story ---
    def at_once(self, c):
        kind = c["type"]
        if kind == "negotiate_protocol":
            return self.reply(c, protocolVersion=2)
        if kind == "set_event_filter":
            return self.reply(c, events=c.get("events"), messageUpdates=c.get("messageUpdates", "full"))
        if kind == "set_subagent_subscription":
            return self.reply(c, level=c.get("level"))
        if kind == "set_model":
            models = [m for m in self.latest.get("get_available_models", {}).get("models", []) if m["id"] == c.get("modelId")]
            if not models:
                return self.reply(c, False, error="Model not found: %s/%s" % (c.get("provider"), c.get("modelId")))
            self.model = models[0]
            self.say({"type": "model_changed"})
            return self.reply(c, **self.model)
        if kind == "set_thinking_level":
            self.level = {"max": "xhigh"}.get(c.get("level"), c.get("level"))
            self.say({"type": "thinking_level_changed", "thinkingLevel": self.level})
            return self.reply(c)
        data = dict(self.latest.get(kind, {}))
        if kind == "get_state":
            data.update(sessionId=self.omp.session_id or data.get("sessionId"), isStreaming=self.working, isSettled=not self.working)
            if self.model:
                data["model"] = self.model
            elif self.omp.model and self.omp.model.startswith("omlx/") and data.get("model"):       # the one of --model, as the real omp
                data["model"] = dict(data["model"], id=self.omp.model[len("omlx/"):])
            if self.level:
                data["thinkingLevel"] = data["configuredThinkingLevel"] = self.level
        self.reply(c, **data)

    def stop(self, c):
        """A stop that is not in the recording ends the request, as the real omp does."""
        steer = [{"text": w["message"]} for w in self.waiting if w.get("streamingBehavior") == "steer"]
        after = [{"text": w["message"]} for w in self.waiting if w.get("streamingBehavior") != "steer"]
        if self.waiting:
            self.say({"type": "queue_update", "steering": [], "followUp": [], "liveSteered": 0})
        if self.working:
            self.say({"type": "agent_end", "messages": [], "isTerminal": True, "yielded": True, "messageCount": 0})
        self.reply(c, steering=steer, followUp=after)
        if self.working:
            for number in [w.get("id") for w in self.waiting] + [self.working]:
                self.say({"type": "prompt_result", "id": number, "agentInvoked": True, "status": "aborted", "sessionSettled": True})
            self.say({"type": "session_settled"})
        self.waiting, self.working = [], False

    def queued(self, c):
        """A prompt while it works: refused twice under one id, or put into the queue."""
        if c.get("streamingBehavior") not in ("steer", "followUp"):
            error = "Agent is already processing. Use steer() or followUp() to queue messages, or wait for completion."
            self.reply(c, False, error=error)
            self.reply(c)
            return self.say({"type": "prompt_result", "id": c.get("id"), "agentInvoked": False, "status": "error", "sessionSettled": False,
                             "error": {"message": error, "retryable": False}})
        self.waiting.append(c)
        self.show_queue()
        self.reply(c)

    def show_queue(self):
        self.say({"type": "queue_update", "liveSteered": 0,
                  "steering": [w["message"] for w in self.waiting if w["streamingBehavior"] == "steer"],
                  "followUp": [w["message"] for w in self.waiting if w["streamingBehavior"] != "steer"]})

    def unqueue(self, c):
        hit = next((w for w in self.waiting if w["message"] == c.get("message")), None)
        if hit:
            self.waiting.remove(hit)
            self.show_queue()
        self.reply(c, removed=bool(hit))

    def deliver(self):
        """At the end of the story everything that still waits counts as read."""
        waiting, self.waiting = self.waiting, []
        if waiting:
            self.show_queue()
        for w in waiting:
            text = {"role": "user", "content": [{"type": "text", "text": w["message"]}], "attribution": "user", "timestamp": int(time.time() * 1000)}
            self.say({"type": "message_start", "message": text, "messageId": "msg-q%s" % w.get("id")})
            self.say({"type": "message_end", "message": text, "messageId": "msg-q%s" % w.get("id")})
            self.say({"type": "prompt_result", "id": w.get("id"), "agentInvoked": True, "status": "completed", "sessionSettled": False})

    # --- the story ---
    def fits(self, wanted, c):
        """Is this the command the story waits for? An answer must belong to the same question, a message while it works must be of
        the same kind (now, after)."""
        if c.get("type") != wanted["type"]:
            return False
        if c["type"] == "extension_ui_response":
            return c.get("id") == wanted.get("id")
        return c["type"] != "prompt" or not self.working or c.get("streamingBehavior") == wanted.get("streamingBehavior")

    def handle(self, c, wanted=None):
        """Deals with one command. True when it is the one the story waits for, "stop" when the story is over."""
        self.note(command=c)
        kind = c.get("type")
        if wanted and self.fits(wanted, c):
            if "id" in wanted and "id" in c:
                self.ids[wanted["id"]] = c["id"]
            if kind == "prompt":
                self.said[wanted.get("message")] = c.get("message")
            if kind in ("prompt", "goal") and not self.working:
                self.working = c.get("id") or True
            if kind == "remove_queued_message":
                self.waiting = [w for w in self.waiting if w["message"] != c.get("message")]
            return True
        if kind in AT_ONCE:
            self.at_once(c)
        elif kind in ("abort", "abort_and_restore_queue"):
            self.stop(c)
            return "stop"
        elif kind == "prompt" and self.working:
            self.queued(c)
        elif kind == "prompt":
            return "next"
        elif kind == "remove_queued_message":
            self.unqueue(c)
        elif kind != "extension_ui_response":       # omp ignores answers to questions it does not know
            self.reply(c)
        return False

    def take(self, seconds):
        try:
            c = self.inbox.get(timeout=seconds) if seconds > 0 else self.inbox.get_nowait()
        except queue.Empty:
            return None
        if c is None:
            sys.exit(0)                             # the input was closed: omp ends itself
        return c

    def pause(self, seconds, wanted):
        """Waits, and answers what comes in meanwhile; what the story needs next is kept. False when the story is over."""
        limit = time.time() + seconds
        while True:
            c = self.take(limit - time.time())
            if c is None:
                return True
            if c.get("type") not in AT_ONCE and (self.early or wanted and self.fits(wanted, c)):
                self.early.append(c)                # and everything after it, so that the order stays
            else:
                got = self.handle(c)
                if got:
                    self.next = c if got == "next" else None
                    return False

    def play(self, lines, first=None):
        """Plays the lines. `first` = a prompt that already came. Returns a prompt that belongs to the next story, or None."""
        at, answered, self.early, self.next = None, set(), [first] if first else [], None
        wanted_at = [i for i, x in enumerate(lines) if "in" in x and x["in"]["type"] not in AT_ONCE]
        for i, line in enumerate(lines):
            wanted_at = wanted_at if not wanted_at or wanted_at[0] >= i else wanted_at[1:]
            if "in" in line:
                wanted = line["in"]
                at = line["at"]
                if wanted["type"] in AT_ONCE:
                    answered.add(wanted.get("id"))
                    continue
                while True:
                    c = self.early.pop(0) if self.early else self.inbox.get()
                    if c is None:
                        sys.exit(0)
                    got = self.handle(c, wanted)
                    if got is True:
                        break
                    if got:
                        return c if got == "next" else None
                continue
            if "files" in line:
                self.write_files(line["files"])
            if "out" not in line:
                continue
            if line["out"]["type"] == "response" and line["out"].get("id") in answered:
                self.learn(line)
                continue
            wait = 0 if not self.a.speed or at is None else min(0.2 if self.a.speed != 1 else 1e9, max(0, line["at"] - at) / 1000 / self.a.speed)
            at = line["at"]
            if not self.pause(wait, lines[wanted_at[0]]["in"] if wanted_at else None):
                return self.next
            self.tell(line["out"])
        return None

    def learn(self, line):
        """Keeps recorded answers about the state for the questions of this run."""
        f = line.get("out", {})
        if f.get("type") == "response" and f.get("success") and f["command"] in AT_ONCE:
            self.latest[f["command"]] = f.get("data") or {}
        if f.get("type") == "available_commands_update":
            self.latest["get_available_commands"] = {"commands": f["commands"]}

    def tell(self, frame):
        kind = frame["type"]
        if kind in ("response", "prompt_result") and frame.get("id") in self.ids:
            frame = dict(frame, id=self.ids[frame["id"]])
        message = frame.get("message")
        if isinstance(message, dict) and message.get("role") == "user" and isinstance(message.get("content"), list):
            parts = [dict(p, text=self.said[p["text"]]) if p.get("text") in self.said else p for p in message["content"]]
            frame = dict(frame, message=dict(message, content=parts))
        if kind == "agent_start":
            self.working = self.working or True
        if kind == "session_settled":
            self.deliver()
            self.working = False
        if kind == "tool_execution_start":
            self.calls[frame["toolCallId"]] = frame.get("args") or {}
        if kind == "tool_execution_end":
            self.write_plan(frame)
        self.say(frame)
        if kind == "response" and frame["command"] == "prompt" and (frame.get("data") or {}).get("agentInvoked") is False:
            self.working = False
        if kind == "prompt_result" and frame.get("agentInvoked") is False and frame["status"] != "error":
            self.working = False
        if self.working:
            self.since += 1
            if self.since == 3:
                self.misbehave("prompt")

    def write_files(self, files):
        for name, text in files.items():
            path = os.path.normpath(os.path.join(self.omp.cwd or "", name))
            if self.a.no_files or not self.omp.cwd or not path.startswith(self.omp.cwd + "/"):
                continue
            if text is None:
                os.path.exists(path) and os.remove(path)
                continue
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)

    def write_plan(self, frame):
        """omp keeps plans in its own session folder; the window reads the file from there."""
        path, text = ((frame.get("result") or {}).get("details") or {}).get("resolvedPath") or "", self.calls.get(frame["toolCallId"], {}).get("content")
        if self.omp.session_dir and path.startswith(self.omp.session_dir + "/") and isinstance(text, str):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)

    def here(self, lines):
        """The recording with the places of this run, and with ids of its own when it is played again."""
        text = json.dumps(lines, ensure_ascii=False)
        for old, new in ((STATE + "/sessions/omp", self.omp.session_dir), (PLACE, self.omp.cwd), (STATE, self.omp.state)):
            if new:
                text = text.replace(json.dumps(old)[1:-1], json.dumps(new, ensure_ascii=False)[1:-1])
        if self.round:
            text = re.sub(r'"(call_\d+|msg-|1601[0-9a-f]{6}(?=[0-9a-f]{6}"))', r'"r%d-\1' % self.round, text)
        return json.loads(text)

    def read(self):
        for data in sys.stdin.buffer:
            if self.deaf:
                return
            if not data.strip():
                continue
            try:
                self.inbox.put(json.loads(data))
            except ValueError as e:
                self.line(json.dumps({"type": "response", "command": "parse", "success": False, "error": "Failed to parse command: %s" % e}).encode())
        self.inbox.put(None)

    def run(self):
        self.misbehave("start")
        threading.Thread(target=self.read, daemon=True).start()
        lines = self.here(load(self.names[0], self.a.part))
        hello = next((i for i, x in enumerate(lines) if "in" in x and x["in"]["type"] not in AT_ONCE), len(lines))
        for x in reversed(lines):                   # so that the first answer of each kind is the one that counts now
            self.learn(x)
        for x in lines[:hello]:
            if x.get("out", {}).get("type") not in (None, "response"):
                self.say(x["out"])
                if x["out"]["type"] == "ready":
                    self.misbehave("hello")
        story, first = lines[hello:], None
        while True:
            first = self.play(story, first)
            self.working = False
            while first is None:                    # the story is over: the next request starts the next one
                c = self.inbox.get()
                if c is None:
                    sys.exit(0)
                if c.get("type") in ("prompt", "goal"):
                    first = c
                else:
                    self.handle(c)
            self.round += 1
            again = self.here(load(self.names[self.round % len(self.names)]))
            start = next((i for i, x in enumerate(again) if x.get("in", {}).get("type") == first["type"]), len(again))
            story = again[start:] or story


def main():
    argv, omp = sys.argv[1:], []
    if "--" in argv:
        argv, omp = argv[:argv.index("--")], argv[argv.index("--") + 1:]
    p = argparse.ArgumentParser()
    p.add_argument("--make")
    p.add_argument("--scene", action="append", default=[])
    p.add_argument("--part", type=int, default=1)
    p.add_argument("--speed", type=float, default=20)
    p.add_argument("--log")
    p.add_argument("--no-files", action="store_true")
    p.add_argument("--do", action="append", default=[])
    a = p.parse_args(argv)
    if a.make:
        os.makedirs(a.make, exist_ok=True)
        path, at = os.path.join(a.make, "omp"), argv.index("--make")
        rest = argv[:at] + argv[at + 2:]
        with open(path, "w") as f:
            f.write("#!/bin/sh\nexec /usr/bin/python3 -I -B %s -- \"$@\"\n" % " ".join(shlex.quote(x) for x in [os.path.realpath(__file__)] + rest))
        os.chmod(path, 0o755)
        return print(path)
    if "--version" in omp:
        return print("omp/19.8.14")
    q = argparse.ArgumentParser(allow_abbrev=False)
    for name in ("--mode", "--cwd", "--config", "--session-dir", "--session-id", "--model", "--thinking"):
        q.add_argument(name)
    q, _ = q.parse_known_args(omp)
    q.state = os.path.dirname(q.config) if q.config else None
    q.cwd = q.cwd and os.path.realpath(q.cwd)
    player = Player(a, q)
    umask = os.umask(0o22)
    os.umask(umask)
    models = os.path.join(os.environ.get("PI_CODING_AGENT_DIR", ""), "models.yml")
    models = open(models, encoding="utf-8").read() if os.path.isfile(models) else None
    player.note(start=os.getpid(), args=omp, folder=os.getcwd(), umask="%03o" % umask, has_key=bool(os.environ.get("CAPIZ_OMLX_KEY")),
                names=sorted(os.environ), env={k: v for k, v in os.environ.items() if k.startswith("PI_")}, models=models)
    try:
        player.run()
    except BrokenPipeError:
        os._exit(1)


if __name__ == "__main__":
    main()
