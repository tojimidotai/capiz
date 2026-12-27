"""The engine inside the stand-in oMLX.app that fake_setup.py builds. No model behind it. It is started as Capiz starts the real one:

  Contents/MacOS/omlx-cli serve --headless --base-path BASE

Like oMLX 0.8.9 it reads host, port, keys and the folders of models from BASE/settings.json. Without a key every address but /health, /docs and /openapi.json says 401; the main
key opens all, a sub key only models and chat. Models: <folder>/<name> or <folder>/<owner>/<name> with a config.json, found at the start and at POST /admin/api/reload, which also
throws all out of the memory. An answer to a chat comes in pieces and repeats the question. It leaves BASE/logs/server.log and a file in BASE/cache for each answer, as oMLX does.

Stricter than oMLX, to find mistakes: with a settings.json that is missing or incomplete it ends at once (oMLX would go on without a key at port 8000), and also if HOME is
the owner's home, where oMLX would write into ~/.omlx.
"""
import argparse, json, os, pwd, sys, threading, time
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import fake_omlx  # noqa: E402

MODELS = fake_omlx.MODELS


def scan(folders):
    found = []
    for folder in folders:
        names = [n for n in sorted(os.listdir(folder) if os.path.isdir(folder) else []) if not n.startswith(".")]
        for path in names + [f"{n}/{m}" for n in names for m in sorted(os.listdir(f"{folder}/{n}") if os.path.isdir(f"{folder}/{n}") else []) if not m.startswith(".")]:
            name = path.split("/")[-1]
            if os.path.isfile(f"{folder}/{path}/config.json") and name not in [m["id"] for m in found]:
                found.append(fake_omlx.model(name, "vlm", max_context_window=131072, estimated_size=6 << 30, reasoning_levels=[]))
    return found


class Engine(fake_omlx.Handler):
    def key(self):
        given = self.headers.get("Authorization", "").replace("Bearer ", "", 1) or self.headers.get("x-api-key", "")
        return "none" if not given else "right" if given in self.server.keys else "wrong"

    def do_POST(self):
        self.body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.answer("POST")

    def answer(self, method):
        s, path = self.server, self.path.split("?")[0]
        if method == "GET" and path in ("/docs", "/openapi.json"):
            return self.send(200, {})
        if method == "POST" and path == "/admin/api/reload":
            if self.headers.get("Authorization") != "Bearer " + s.a.key:
                return self.error(401, "Admin authentication required")
            MODELS[:] = scan(s.folders)
            return self.send(200, {"status": "ok", "message": "Reloaded", "model_count": len(MODELS)})
        if method == "POST" and path == "/v1/chat/completions" and self.key() == "right":
            return self.chat()
        super().answer(method)

    def chat(self):
        try:
            body = json.loads(self.body)
            name, last = body["model"], body["messages"][-1]["content"]
        except (ValueError, KeyError, IndexError, TypeError):
            return self.error(422, "body -> messages: Field required")
        found = next((m for m in MODELS if m["id"] == name), None)
        if not found:
            return self.error(404, f"Model '{name}' not found.")
        found["loaded"] = True                  # as oMLX does
        if isinstance(last, list):
            last = " ".join(p.get("text", "") for p in last if isinstance(p, dict))
        text = f"This is the stand-in for oMLX. You wrote: {str(last)[:200]}"
        with open(f"{self.server.base}/cache/{time.time_ns()}.bin", "w") as f:
            f.write(text)
        usage = {"prompt_tokens": 12, "completion_tokens": len(text.split()), "total_tokens": 12 + len(text.split()), "generation_tokens_per_second": 50.0}
        if not body.get("stream"):
            return self.send(200, {"id": "chatcmpl-stand", "object": "chat.completion", "created": int(time.time()), "model": name, "usage": usage,
                                   "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}]})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def line(choices, **more):
            value = dict({"id": "chatcmpl-stand", "object": "chat.completion.chunk", "created": int(time.time()), "model": name, "choices": choices}, **more)
            self.wfile.write(b"data: " + json.dumps(value, separators=(",", ":")).encode() + b"\n\n")
            self.wfile.flush()
        try:
            line([{"index": 0, "delta": {"role": "assistant", "content": ""}, "finish_reason": None}])
            for word in text.split(" "):
                line([{"index": 0, "delta": {"content": word + " "}, "finish_reason": None}])
                time.sleep(0.03)
            line([{"index": 0, "delta": {}, "finish_reason": "stop"}])
            line([], usage=usage)
            self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError, ConnectionResetError):
            pass



def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["serve"])
    p.add_argument("--headless", action="store_true")
    p.add_argument("--base-path", required=True)
    a = p.parse_args()
    base = a.base_path
    if os.path.realpath(os.environ.get("HOME", "/")) == os.path.realpath(pwd.getpwuid(os.getuid()).pw_dir) or "HOME" not in os.environ:
        sys.exit("stand-in: HOME must be a folder of Capiz")
    try:
        with open(base + "/settings.json") as f:
            cfg = json.load(f)
        host, port, key = cfg["server"]["host"], cfg["server"]["port"], cfg["auth"]["api_key"]
        subs, folders = [k["key"] for k in cfg["auth"].get("sub_keys", [])], cfg["model"]["model_dirs"]
    except (OSError, ValueError, KeyError, TypeError) as e:
        sys.exit(f"stand-in: settings.json: {type(e).__name__}")
    if host != "127.0.0.1" or port in (0, 8000) or min(map(len, [key] + subs)) < 32 or cfg["auth"].get("skip_api_key_verification") or cfg["auth"].get("allow_unauthenticated_inference"):
        sys.exit("stand-in: settings.json is not safe")
    for name in ("logs", "cache"):
        os.makedirs(f"{base}/{name}", exist_ok=True)
    with open(f"{base}/logs/server.log", "a") as f:
        f.write(f"INFO stand-in started, pid {os.getpid()}\n")
    MODELS[:] = scan(folders)
    server = ThreadingHTTPServer((host, port), Engine)
    server.daemon_threads, server.lock, server.pid = True, threading.Lock(), os.getpid()
    server.a = argparse.Namespace(key=key, log=None, load="ok", slow=0.3, **{"as": "omlx"})
    server.keys, server.folders, server.base = [key] + subs, folders, base
    server.serve_forever()


main()
