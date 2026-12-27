#!/usr/bin/python3 -IB
"""Plays another engine than oMLX on 127.0.0.1. For tests; no model behind it, and no real program was ever asked: the answers have the form that the programs' own
documents and sources give (.cache/engines/apis.md).

  fake_engine.py --as KIND [--away] [--folder DIR] [--host 127.0.0.1] [--port 0] [--about FILE] [--log FILE]

Prints {"port": N, "pid": P}. --away: it belongs to launchd and not to the caller, as a program that a person has opened. Else it is a child, and Capiz never takes one of its
own children for an engine. --folder: where it works.

  --as ollama     GET /, /api/tags, /api/ps, POST /api/show. Two of its models run on somebody's servers
       old        an Ollama whose list does not say what a model can do
       mute       the same, and it does not say it either when it is asked about one
       lmstudio   GET /api/v1/models. Says 200 to every address, as LM Studio was seen to do
       llamacpp   GET /health with "Server: llama.cpp", one model
       router     a llama.cpp with several models
       plain      only /v1/models. One entry is a service on the internet, as Jan shows them
       bare       only /v1/models, and nothing in it but names
       key        LM Studio that wants a key          key-plain  another program that wants one
       omlx       /health of an oMLX that somebody started by hand
       other      a web page for every address        forbidden  403 for every address
       loading    llama.cpp: 503 "Loading model"      hang       takes the connection and never answers
       huge       10 MB of models    many  5,000 of them         redirect  sends every request on to another address
       hostile    names with line breaks, hidden letters and tags, sizes that can't be, and it says that it is oMLX
--about: a JSON file that is read again for each request: {"running": {"llama3.2:3b": 32768}} is what is loaded, {"as": KIND} plays something else from now on.
  {"loads": {"llama3.2:3b": 32768}}: a question to this model takes it into the memory with this size, also if it is there with another one, as Ollama does it. That holds
  until the file says something else. {"slow": 2}: which takes so many seconds. {"refuses": [500, "words"]}: a question is refused.
POST /v1/chat/completions repeats the last question, in pieces, and thinks before that in the words of the kind. Without "stream" the answer comes in one piece.
The log has one JSON line per request: method, path, what was asked for, and whether any key came ("none", "key"), never the key itself.
"""
import argparse, json, os, socket, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LLAMA, EYES = "llama3.2:3b", "gemma4:12b"


def tag(name, able, **more):
    return dict({"name": name, "model": name, "size": 2 << 30, "digest": "sum-of-" + name, "details": {"format": "gguf", "context_length": 131072}, "capabilities": able}, **more)


TAGS = [tag(LLAMA, ["completion", "tools"]), tag(EYES, ["completion", "vision"]), tag("nomic-embed-text:latest", ["embedding"]),
        tag("tiny:1b", ["completion"], details={"context_length": 2048}),
        tag("glm-5.2:cloud", ["completion"]), tag("qwen4-coder:480b-cloud", ["completion"]),
        tag("my-helper:latest", ["completion"], remote_host="https://ollama.com:443", remote_model="gpt-oss:120b"),
        tag("half:latest", ["completion"], remote_model="gpt-oss:20b")]


def studio(running):
    def one(key, name, kind="llm", sees=False):
        size = running.get(key)
        return {"type": kind, "publisher": key.split("/")[0], "key": key, "display_name": name, "format": "mlx", "max_context_length": 262144,
                "loaded_instances": [{"id": key, "config": {"context_length": n}} for n in (size if isinstance(size, list) else [size] if size else [])],
                "capabilities": {"vision": sees, "trained_for_tool_use": True}}
    return [one("qwen/qwen3.6-27b", "Qwen3.6 27B", sees=True), one("google/gemma-4-e4b", "Gemma 4 E4B"), one("nomic/embed", "Nomic Embed", "embedding")]


def gguf(path, **more):
    return dict({"id": path, "object": "model", "owned_by": "llamacpp", "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]}}, **more)


HOSTILE = ["good", "good", "", " blank", "line\nbreak", "\u202egnp.exe", "zero\u200bwidth", "x" * 301, "-x", "../x", 7, None, "<img src=x onerror=alert(1)>", "it's \"quoted\": yes", "nul\x00", "é" * 300]


def listed(kind, running):
    if kind == "llamacpp":
        return [gguf("/models of mine/gemma-4-12B-it-Q4_K_M.gguf", meta={"n_ctx": 32768, "n_ctx_train": 262144})]
    if kind == "router":
        return [gguf("big", status={"value": "loaded"}, context_length=65536), gguf("small", status={"value": "unloaded"}, context_length=131072),
                gguf("speaks", status={"value": "loaded"}, architecture={"input_modalities": ["text"], "output_modalities": ["audio"]})]
    if kind == "plain":
        return [{"id": "Qwen3_5-9B-Q4", "object": "model", "owned_by": "llama.cpp", "max_model_len": 32768}, {"id": "gpt-6", "owned_by": "remote", "max_model_len": 400000}, {"id": "sonnet", "owned_by": "Remote"}]
    if kind == "bare":
        return [{"id": "mlx-community/Qwen3-8B-4bit", "object": "model", "created": 1}, {"id": "other", "object": "model"}]
    if kind == "many":
        return [{"id": "m%d" % i, "max_model_len": 32768} for i in range(5000)]
    if kind == "hostile":
        return [{"id": name, "owned_by": "omlx", "context_length": size, "display_name": "oMLX"} for name, size in zip(HOSTILE, [10 ** 15, -5, 0, 1.5, "x", None, True, 8, -10 ** 15, 10 ** 18, 1, 1, 0, 1, 1, 20000])]
    return []


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "stand-in/1", ""

    def version_string(self):
        return "llama.cpp" if self.kind in ("llamacpp", "router", "loading") else self.server_version

    def log_message(self, *_):
        pass

    def send(self, status, body, kind="application/json", **headers):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.take("GET", None)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            self.take("POST", json.loads(body))
        except ValueError:
            self.send(400, {"error": "no JSON"})

    def take(self, method, body):
        a, path = self.server.a, self.path
        about = {}
        if a.about and os.path.exists(a.about):
            with open(a.about) as f:
                words = f.read()
            about = json.loads(words)
            with self.server.lock:
                if words != self.server.said:
                    self.server.said, self.server.loaded = words, {}
        self.kind = about.get("as", getattr(a, "as"))
        if a.log:
            given = self.headers.get("Authorization") or self.headers.get("x-api-key")
            with self.server.lock, open(a.log, "a") as f:
                f.write(json.dumps({"method": method, "path": path, "key": "key" if given else "none", "model": (body or {}).get("model"), "origin": self.headers.get("Origin"),
                                    "size": len(json.dumps(body or {})), "stream": (body or {}).get("stream"), "most": (body or {}).get("max_tokens")}) + "\n")
        if method == "POST" and self.kind == "lmstudio" and self.headers.get("Content-Type") != "application/json":
            return self.send(400, {"error": "'messages' field is required"})
        if method == "POST" and path == "/v1/chat/completions" and self.kind not in ("key", "key-plain"):
            if "refuses" in about:
                return self.send(about["refuses"][0], {"error": {"message": about["refuses"][1], "type": "api_error"}})
            if body["model"] in about.get("loads", {}):
                time.sleep(about.get("slow", 0))
                self.server.loaded[body["model"]] = about["loads"][body["model"]]
        self.answer(self.kind, method, path, body, dict(about.get("running", {}), **self.server.loaded))

    def answer(self, kind, method, path, body, running):
        if kind == "hang":
            time.sleep(600)
        if kind == "redirect":
            return self.send(307, b"", Location="http://127.0.0.1:%d/elsewhere" % self.server.server_address[1])
        if kind == "other":
            return self.send(200, b"<!doctype html><title>Another program</title><p>Hello", "text/html")
        if kind == "forbidden":
            return self.send(403, b"")
        if kind in ("key", "key-plain"):
            if kind == "key" and path != "/api/v1/models":
                return self.send(200, {"error": "Unexpected endpoint or method. (%s %s)" % (method, path)})
            words = "An LM Studio API token is required to use this server" if kind == "key" else "Invalid or missing authorization token"
            return self.send(401, {"error": {"message": words, "type": "invalid_request_error", "param": None, "code": "invalid_api_key"}}) if kind == "key" else self.send(401, words.encode(), "text/plain")
        if method == "POST" and path == "/v1/chat/completions":
            return self.chat(kind, body)
        if kind == "omlx" and path == "/health":
            return self.send(200, {"status": "healthy", "engine_pool": {"model_count": 1}, "pid": os.getpid()})
        if kind in ("ollama", "old", "mute"):
            tags = [{k: v for k, v in t.items() if kind == "ollama" or k not in ("capabilities", "remote_host", "remote_model")} for t in TAGS]
            if path == "/":
                return self.send(200, b"Ollama is running", "text/plain; charset=utf-8")
            if path == "/api/tags":
                return self.send(200, {"models": tags})
            if path == "/api/ps":
                return self.send(200, {"models": [{"name": n, "model": n, "context_length": size} for n, size in running.items()]})
            if method == "POST" and path == "/api/show" and kind == "mute":
                return self.send(500, {"error": "no"})
            if method == "POST" and path == "/api/show":
                found = next((t for t in TAGS if t["name"] == body.get("model")), None)
                return self.send(200, {k: found[k] for k in ("details", "capabilities", "remote_host", "remote_model") if k in found}) if found else self.send(404, {"error": "model not found"})
        if kind == "lmstudio":
            if path == "/api/v1/models":
                return self.send(200, {"models": studio(running)})
            return self.send(200, {"error": "Unexpected endpoint or method. (%s %s)" % (method, path)})
        if kind == "loading":
            return self.send(503, {"error": {"code": 503, "message": "Loading model", "type": "unavailable_error"}})
        if kind == "huge" and path == "/v1/models":
            return self.send(200, {"object": "list", "data": [{"id": "x" * 100000} for _ in range(100)]})
        if path == "/health" and kind != "hostile":
            return self.send(200, {"status": "ok"})
        if path == "/v1/models" and kind in ("llamacpp", "router", "plain", "bare", "many", "hostile"):
            return self.send(200, {"object": "list", "data": listed(kind, running)})
        self.send(404, {"error": {"message": "Not found", "type": "not_found_error"}})

    def chat(self, kind, body):
        last = body["messages"][-1]["content"]
        words = last if isinstance(last, str) else " ".join(p.get("text", "") for p in last)
        if not body.get("stream"):
            return self.send(200, {"object": "chat.completion", "model": body["model"], "choices": [{"index": 0, "message": {"role": "assistant", "content": "You"}, "finish_reason": "length"}],
                                   "usage": {"prompt_tokens": 12, "completion_tokens": 1, "total_tokens": 13}})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def line(delta, end=None, **more):
            self.wfile.write(b"data: " + json.dumps(dict({"object": "chat.completion.chunk", "model": body["model"], "choices": [{"index": 0, "delta": delta, "finish_reason": end}]}, **more)).encode() + b"\n\n")
            self.wfile.flush()
        line({"role": "assistant", "content": ""})
        line({"reasoning" if kind in ("ollama", "old", "mute", "plain", "bare") else "reasoning_content": "Let me see."})
        for piece in ("You said: " + words).split(" "):
            line({"content": piece + " "})
        line({}, "stop")
        self.wfile.write(b"data: " + json.dumps({"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 5, "total_tokens": 17}}).encode() + b"\n\ndata: [DONE]\n\n")


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *_):
        pass                # somebody hung up in the middle of an answer


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--as", required=True, choices=["ollama", "old", "mute", "lmstudio", "llamacpp", "router", "plain", "bare", "key", "key-plain", "omlx", "other", "forbidden", "loading", "hang", "huge", "many", "redirect", "hostile"])
    p.add_argument("--away", action="store_true")
    p.add_argument("--folder")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=0)
    p.add_argument("--about")
    p.add_argument("--log")
    a = p.parse_args()
    if a.port in (1234, 8000, 8080, 9931, 11434):
        sys.exit("a real engine can be there: take another port")
    if a.folder:
        os.chdir(a.folder)
    if a.away:
        if os.fork():
            os._exit(0)
        os.setsid()
        if os.fork():
            os._exit(0)
        while os.getppid() != 1:
            time.sleep(0.002)
    Server.address_family = socket.AF_INET6 if ":" in a.host else socket.AF_INET
    server = Server((a.host, a.port), Handler)
    server.a, server.lock, server.said, server.loaded = a, threading.Lock(), "", {}
    print(json.dumps({"port": server.server_address[1], "pid": os.getpid()}), flush=True)
    if a.away:
        # Nobody may wait for the end of what this one prints.
        null = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(null, fd)
    server.serve_forever()


main()
