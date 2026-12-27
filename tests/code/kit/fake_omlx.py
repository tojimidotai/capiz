#!/usr/bin/python3 -IB
"""A stand-in for oMLX on 127.0.0.1. For tests; no model behind it.

  fake_omlx.py [--host 127.0.0.1] [--port 0] [--key KEY] [--as KIND] [--load OUTCOME] [--slow SECONDS] [--log FILE]

Prints {"port": N}. Answers in the same form as oMLX (its addresses, field names and short messages; the code is our own): /health without a key, /v1/models, /v1/models/status and
/v1/models/{id}/load with "Authorization: Bearer KEY" (default key: test-key; --key "" = a server that asks for none).

  --as omlx       the normal server (default)
       loading    /health says 503 "loading": the port is open, the models are not ready
       starting   503 "Server not initialized" for the models
       other      another program: a web page for every address. It must never get the key
       other-json another program that speaks JSON and has a /health of its own
       hang       takes the connection and never answers
       redirect   sends every request on to another address
  --load ok       after --slow seconds the model is loaded (default)
         memory   507         busy   409         gone   404         error   500
  --host all      every address of this Mac, but only from this Mac itself
The log has one JSON line per request: method, path and whether a key came with it ("none", "right", "wrong"), never the key itself.
"""
import argparse, json, os, socket, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LEVELS = ["off", "low", "medium", "high"]


def model(name, kind="llm", loaded=False, **more):
    return dict({"id": name, "model_type": kind, "loaded": loaded, "is_loading": False, "estimated_size": 20 << 30, "pinned": False, "is_helper": False,
                 "engine_type": {"llm": "batched", "vlm": "vlm"}.get(kind, kind), "max_context_window": 1048576, "max_tokens": 32768,
                 "reasoning_levels": LEVELS, "is_favorite": False, "is_hidden": False}, **more)


MODELS = [model("mock-coder", loaded=True), model("mock-eyes", "vlm", max_context_window=32768, reasoning_levels=[]),
          model("mock-huge", max_context_window=262144), model("mock-search", "embedding", reasoning_levels=[]),
          model("mock-hidden", is_hidden=True)]


def health(pid, ready=True):
    loaded = sum(m["loaded"] for m in MODELS)
    return {"status": "healthy" if ready else "loading", "default_model": "mock-coder", "mcp": None, "pid": pid,
            "engine_pool": {"model_count": len(MODELS), "loaded_count": loaded, "final_ceiling": 32 << 30, "current_model_memory": loaded * (20 << 30)}}


def status():
    return {"final_ceiling": 32 << 30, "current_model_memory": 20 << 30, "model_count": len(MODELS),
            "loaded_count": sum(m["loaded"] for m in MODELS), "models": MODELS}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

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

    def error(self, status, text):
        self.send(status, {"error": {"message": text, "type": "invalid_request_error", "param": None, "code": None}})

    def key(self):
        given = self.headers.get("Authorization", "").replace("Bearer ", "", 1) or self.headers.get("x-api-key", "")
        return "none" if not given else "right" if given == self.server.a.key else "wrong"

    def do_GET(self):
        self.answer("GET")

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.answer("POST")

    def answer(self, method):
        a, path = self.server.a, self.path.split("?")[0]
        if a.log:
            with self.server.lock, open(a.log, "a") as f:
                f.write(json.dumps({"method": method, "path": path, "key": self.key(), "host": self.headers.get("Host")}) + "\n")
        kind = getattr(a, "as")
        if kind == "hang":
            time.sleep(600)
        if kind == "redirect":
            return self.send(302, b"", Location="http://127.0.0.1:9/elsewhere")
        if kind == "other":
            return self.send(200, b"<!doctype html><title>Another program</title><p>Hello", "text/html")
        if kind == "other-json":
            return self.send(200, {"status": "ok", "service": "another program"})
        if method == "GET" and path == "/health":
            ready = kind != "loading"
            return self.send(200 if ready else 503, health(self.server.pid, ready))
        if a.key and self.key() != "right":
            return self.error(401, "API key required" if self.key() == "none" else "Invalid API key")
        if kind == "starting":
            return self.error(503, "Server not initialized")
        if method == "GET" and path == "/v1/models":
            return self.send(200, {"object": "list", "data": [{"id": m["id"], "object": "model", "owned_by": "omlx"} for m in MODELS if not m["is_hidden"]]})
        if method == "GET" and path == "/v1/models/status":
            return self.send(200, status())
        if method == "POST" and path.startswith("/v1/models/") and path.endswith("/load"):
            return self.load(path[len("/v1/models/"):-len("/load")])
        self.error(404, "Not found")

    def load(self, name):
        a = self.server.a
        found = next((m for m in MODELS if m["id"] == name), None)
        if not found or a.load == "gone":
            return self.error(404, "Model not found: " + name)
        if a.load == "memory":
            return self.error(507, "Insufficient memory to load " + name)
        if a.load == "busy":
            return self.error(409, "Model is busy: " + name)
        found["is_loading"] = True
        time.sleep(a.slow)
        found["is_loading"] = False
        if a.load == "error":
            return self.error(500, "loading failed")
        text = "Already loaded: " if found["loaded"] else "Loaded "
        found["loaded"] = True
        self.send(200, {"status": "ok", "model_id": name, "message": text + name})


class Server(ThreadingHTTPServer):
    def server_bind(self):
        if not self.server_address[0]:
            self.socket.setsockopt(socket.IPPROTO_IP, 25, socket.if_nametoindex("lo0"))     # IP_BOUND_IF
        super().server_bind()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1", "all"])
    p.add_argument("--port", type=int, default=0)
    p.add_argument("--key", default="test-key")
    p.add_argument("--as", default="omlx", choices=["omlx", "loading", "starting", "other", "other-json", "hang", "redirect"])
    p.add_argument("--load", default="ok", choices=["ok", "memory", "busy", "gone", "error"])
    p.add_argument("--slow", type=float, default=0.3)
    p.add_argument("--log")
    a = p.parse_args()
    server = Server(("" if a.host == "all" else a.host, a.port), Handler)
    server.daemon_threads, server.a, server.lock, server.pid = True, a, threading.Lock(), os.getpid()
    print(json.dumps({"port": server.server_address[1]}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
