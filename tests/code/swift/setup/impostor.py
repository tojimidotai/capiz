#!/usr/bin/python3 -IB
"""A program that answers /health exactly like oMLX, but is not the oMLX app. It must never get the key.

  impostor.py PID ADDRESS PORT LOG      PID: the process that it names, or "self". Prints {"port": N}; the log gets "path key-came-or-not"
                                        per request. For everything but /health it asks for the key.
ADDRESS "hidden": 127.0.0.1, and its listening socket is on the way to itself for good. It gets the connections, and the socket is open in no process.
"""
import json, os, signal, socket, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        with open(sys.argv[4], "a") as f:
            f.write("%s %s\n" % (self.path, "key" if self.headers.get("Authorization") or self.headers.get("x-api-key") else "none"))
        body = json.dumps({"status": "healthy", "default_model": None, "engine_pool": {"model_count": 0}, "mcp": None, "pid": os.getpid() if sys.argv[1] == "self" else int(sys.argv[1])}).encode()
        self.send_response(200 if self.path == "/health" else 401)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    address_family = socket.AF_INET6 if ":" in sys.argv[2] else socket.AF_INET

    def server_bind(self):
        if sys.argv[2] in ("::", "0.0.0.0"):  # all addresses, but only for this Mac itself (IPV6_BOUND_IF, IP_BOUND_IF)
            six = self.address_family == socket.AF_INET6
            self.socket.setsockopt(socket.IPPROTO_IPV6 if six else socket.IPPROTO_IP, 125 if six else 25, socket.if_nametoindex("lo0"))
        super().server_bind()


if sys.argv[2] == "hidden":
    one, ends = socket.socket(), socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    one.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    one.bind(("127.0.0.1", int(sys.argv[3])))
    one.listen(64)
    port = one.getsockname()[1]
    socket.send_fds(ends[0], [b"x"], [one.fileno()])
    one.close()
    print(json.dumps({"port": port}), flush=True)
    signal.pause()

server = Server((sys.argv[2], int(sys.argv[3])), Handler)
print(json.dumps({"port": server.server_address[1]}), flush=True)
server.serve_forever()
