#!/usr/bin/python3 -IB
"""A fake OpenAI-compatible model that plays a script. For tests only.

  /usr/bin/python3 -I -B mock_model.py --script S.json --log L      prints {"port": N}
  --omlx    also answers what Capiz asks of oMLX (/health and /v1/models/status, as fake_omlx.py does)

S.json is a list; each chat request takes the next item, and after the last one every answer is "done".
An item may have:
  "text": "..."                                       normal answer text
  "thinking": "..."                                   thinking before the answer
  "tool_calls": [{"name": "bash", "args": {...}}]     tool calls ("args" may also be a raw string, for broken JSON)
  "if": "..."                                         only for a request whose body contains this text; other requests skip the
                                                      item (needed when helper agents and the main agent ask at the same time)
  "delay": 1.5                                        seconds to wait before answering
  "pace": 0.05                                        seconds between two pieces of the answer
  "why": "length"                                     another finish reason than "stop" or "tool_calls"
  "end": "ok" | "hang" | "flood" | "drop" | "error"   ok: finish normally (default)
                                                      hang: send the text, then never finish
                                                      flood: send the text again and again, without end
                                                      drop: send the text, then cut the connection
                                                      error: answer HTTP 500, nothing else
The log gets one JSON line per request: path, whether an Authorization header came (never its value), and the body.
"""
import argparse, json, os, socket, struct, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

p = argparse.ArgumentParser()
p.add_argument("--script", required=True)
p.add_argument("--log", required=True)
p.add_argument("--model", default="mock-coder")
p.add_argument("--omlx", action="store_true")
a = p.parse_args()
if a.omlx:
    sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
    import fake_omlx  # noqa: E402
script = json.load(open(a.script))
lock = threading.Lock()
log = open(a.log, "a")
answered = 0


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def note(self, **kw):
        kw.update(time=round(time.time(), 3), path=self.path, authorization="Authorization" in self.headers)
        with lock:
            log.write(json.dumps(kw) + "\n")
            log.flush()

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.note()
        path = self.path.split("?")[0]
        if a.omlx and path == "/health":
            self.send_json(200, fake_omlx.health(os.getpid()))
        elif a.omlx and path == "/v1/models/status":
            self.send_json(200, fake_omlx.status())
        elif path == "/v1/models":
            self.send_json(200, {"object": "list", "data": [{"id": a.model, "object": "model", "owned_by": "mock"}]})
        else:
            self.send_json(404, {"error": {"message": "not found"}})

    def do_POST(self):
        global answered
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            body = json.loads(raw)
        except ValueError:
            body = {"unreadable": len(raw)}
        self.note(body=body)
        if self.path.split("?")[0] != "/v1/chat/completions":
            return self.send_json(404, {"error": {"message": "not found"}})
        with lock:
            n, answered = answered, answered + 1
            at = next((i for i, x in enumerate(script) if x.get("if", "").encode() in raw), None)
            item = {"text": "done"} if at is None else script.pop(at)
        time.sleep(item.get("delay", 0))
        end = item.get("end", "ok")
        if end == "error":
            return self.send_json(500, {"error": {"message": "mock failure"}})
        text, calls = item.get("text", ""), [
            {"index": i, "id": "call_%d_%d" % (n, i), "type": "function", "function": {
                "name": c["name"], "arguments": c["args"] if isinstance(c["args"], str) else json.dumps(c["args"])}}
            for i, c in enumerate(item.get("tool_calls", []))]
        why = item.get("why") or ("tool_calls" if calls else "stop")
        size = len(json.dumps(calls)) + len(text)
        usage = {"prompt_tokens": len(raw) // 4, "completion_tokens": max(1, size // 4),
                 "total_tokens": len(raw) // 4 + max(1, size // 4)}
        head = {"id": "mock-%d" % n, "created": int(time.time()), "model": a.model}

        if not body.get("stream") and end == "ok":
            message = {"role": "assistant", "content": text or None}
            if calls:
                message["tool_calls"] = calls
            return self.send_json(200, dict(head, object="chat.completion", usage=usage, choices=[
                {"index": 0, "message": message, "finish_reason": why}]))

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def chunk(delta, finish=None, **extra):
            obj = dict(head, object="chat.completion.chunk",
                       choices=[{"index": 0, "delta": delta, "finish_reason": finish}], **extra)
            self.wfile.write(b"data: " + json.dumps(obj).encode() + b"\n\n")
            self.wfile.flush()

        try:
            chunk({"role": "assistant", "content": ""})
            for key, whole in (("reasoning_content", item.get("thinking", "")), ("content", text)):
                for i in range(0, len(whole), 40):
                    chunk({key: whole[i:i + 40]})
                    time.sleep(item.get("pace", 0))
            if end == "hang":
                self.connection.settimeout(600)
                self.connection.recv(1)  # returns when the client goes away
                return
            while end == "flood":
                chunk({"content": text or "again "})
                time.sleep(0.005)
            if end == "drop":  # reset, so the client sees a broken connection and not a clean end
                self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                self.connection.close()
                return
            if calls:
                chunk({"tool_calls": calls})
            chunk({}, why, usage=usage)
            self.wfile.write(b"data: [DONE]\n\n")
        except OSError:
            pass


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass


server = Server(("127.0.0.1", 0), Handler)
print(json.dumps({"port": server.server_address[1]}), flush=True)
server.serve_forever()
