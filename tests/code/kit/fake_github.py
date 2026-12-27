#!/usr/bin/python3 -IB
"""A stand-in for GitHub's release pages on 127.0.0.1. For tests of the omp download; nothing leaves this Mac.

  fake_github.py [--port 0] [--file FILE] [--size BYTES] [--version 19.9.0] [--do WHAT ...] [--slow BYTES] [--log FILE]

Prints {"port": N, "sha256": "...", "size": N} (of the file that is offered). Without --file it offers made-up bytes (--size, default 3 MB).
One server plays all three hosts; the first part of the path says which one is meant:
  /api.github.com/repos/can1357/oh-my-pi/releases/latest                               the release data
  /github.com/can1357/oh-my-pi/releases/download/v<version>/omp-darwin-arm64           302 to the next line
  /release-assets.githubusercontent.com/<number>/omp-darwin-arm64?sp=r                 the file, also in parts (Range: 206, 416)
The addresses inside the answers have the same form (http://127.0.0.1:N/github.com/...). A test must map the three hosts to it: only the
real rule "https and these hosts" is not tested by it. With --real-urls the release data names the real https addresses instead.

--do (several are possible)
  cut:N         closes the connection after N bytes of the file, once       cut-always:N   every time
  no-range      ignores Range and sends the whole file with 200             changed        another file (and ETag) at the second request
  wrong-hash    one byte of the file is different, same size                short / long   100 bytes missing / too many, honest length
  no-digest     the release data has no SHA-256                             bad-digest     "digest": "md5:..."
  no-asset      the release has no file for this Mac                        old            the latest version is 19.8.14
  busy          403 with "x-ratelimit-remaining: 0"                         busy-429       429 with "Retry-After: 60"
  away          the redirect goes to another host                           plain          the redirect goes to an http address
  loop          the redirect goes to itself                                 not-json       the release data is a web page
  gone          404 for the file of every version                           gone:V         only for version V
"""
import argparse, hashlib, json, os, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPO, NAME = "can1357/oh-my-pi", "omp-darwin-arm64"
API, SITE, FILES = "/api.github.com", "/github.com", "/release-assets.githubusercontent.com"


def made_up(size, seed=b"capiz"):
    block, out = seed, bytearray()
    while len(out) < size:
        block = hashlib.sha256(block).digest()
        out += block * 64
    return bytes(out[:size])


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def on(self, what):
        return what in self.server.do

    def send(self, status, body=b"", kind="application/json", **headers):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        s, path = self.server, self.path.split("?")[0]
        with s.lock:
            s.count[path] = s.count.get(path, 0) + 1
            if s.a.log:
                with open(s.a.log, "a") as f:
                    f.write(json.dumps({"path": self.path, "range": self.headers.get("Range"), "if_range": self.headers.get("If-Range"),
                                        "cookie": self.headers.get("Cookie"), "authorization": bool(self.headers.get("Authorization"))}) + "\n")
        if path.startswith(API):
            return self.release(path)
        if path.startswith(SITE):
            return self.redirect(path)
        if path.startswith(FILES) and "gone" not in s.a.do:
            return self.file(path)
        self.send(404, b"Not Found", "text/plain")

    def release(self, path):
        s = self.server
        if self.on("busy"):
            return self.send(403, b'{"message":"API rate limit exceeded"}', x_ratelimit_remaining="0", x_ratelimit_reset=str(int(time.time()) + 600))
        if self.on("busy-429"):
            return self.send(429, b'{"message":"Too many requests"}', Retry_After="60")
        if self.on("not-json"):
            return self.send(200, b"<!doctype html><title>Unicorn!</title>", "text/html")
        if path != API + "/repos/%s/releases/latest" % REPO:
            return self.send(404, b'{"message":"Not Found"}')
        base = "https://github.com" if s.a.real_urls else "http://127.0.0.1:%d%s" % (s.server_address[1], SITE)
        asset = {"name": NAME, "size": len(s.data), "state": "uploaded", "content_type": "application/octet-stream", "digest": "sha256:" + s.sha,
                 "browser_download_url": "%s/%s/releases/download/v%s/%s" % (base, REPO, s.version, NAME)}
        if self.on("no-digest"):
            asset["digest"] = None
        if self.on("bad-digest"):
            asset["digest"] = "md5:0123456789abcdef0123456789abcdef"
        other = dict(asset, name="omp-linux-x64", browser_download_url=asset["browser_download_url"].replace(NAME, "omp-linux-x64"))
        self.send(200, json.dumps({"tag_name": "v" + s.version, "name": "v" + s.version, "draft": False, "prerelease": False,
                                   "html_url": "%s/%s/releases/tag/v%s" % (base, REPO, s.version),
                                   "assets": [other] if self.on("no-asset") else [other, asset]}).encode())

    def redirect(self, path):
        s, here = self.server, "http://127.0.0.1:%d" % self.server.server_address[1]
        if not path.startswith(SITE + "/%s/releases/download/v" % REPO) or not path.endswith("/" + NAME) or "/v%s/" % s.gone in path:
            return self.send(404, b"Not Found", "text/plain")
        to = here + FILES + "/1234/%s?sp=r&sig=example" % NAME
        to = "https://example.com/" + NAME if self.on("away") else "http://release-assets.githubusercontent.com/" + NAME if self.on("plain") else to
        self.send(302, Location=here + path if self.on("loop") else to, Set_Cookie="_gh_sess=example; path=/")

    def file(self, path):
        s, data, tag = self.server, self.server.sent, '"one"'
        if self.on("changed") and s.count[path] > 1:
            data, tag = made_up(len(data), b"another"), '"two"'
        begin, asked = 0, self.headers.get("Range")
        if asked and not self.on("no-range") and self.headers.get("If-Range", tag) == tag:
            begin = int(asked.split("=")[1].split("-")[0])
            if begin >= len(data):
                return self.send(416, Content_Range="bytes */%d" % len(data))
            self.send_response(206)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (begin, len(data) - 1, len(data)))
        else:
            self.send_response(200)
        for name, value in (("Content-Type", "application/octet-stream"), ("Content-Length", str(len(data) - begin)), ("Accept-Ranges", "bytes"), ("ETag", tag)):
            self.send_header(name, value)
        self.end_headers()
        if self.command == "HEAD":
            return
        end = len(data)
        with s.lock:
            if s.cut and (s.always or not s.was_cut):
                end, s.was_cut = min(end, begin + s.cut), True
        try:
            for i in range(begin, end, 65536):
                self.wfile.write(data[i:min(i + 65536, end)])
                if s.a.slow:
                    time.sleep(65536 / s.a.slow)
        except (BrokenPipeError, ConnectionResetError):
            pass
        if end < len(data):
            self.close_connection = True


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=0)
    p.add_argument("--file")
    p.add_argument("--size", type=int, default=3 << 20)
    p.add_argument("--version", default="19.9.0")
    p.add_argument("--do", action="append", default=[])
    p.add_argument("--slow", type=int, default=0, metavar="BYTES", help="bytes per second")
    p.add_argument("--real-urls", action="store_true")
    p.add_argument("--log")
    a = p.parse_args()
    s = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    s.daemon_threads, s.a, s.lock, s.count, s.was_cut = True, a, threading.Lock(), {}, False
    s.do = {d.split(":")[0] for d in a.do}
    s.cut = next((int(d.split(":")[1]) for d in a.do if d.startswith("cut")), 0)
    s.always = "cut-always" in s.do
    s.gone = next((d.split(":")[1] for d in a.do if d.startswith("gone:")), None)
    s.version = "19.8.14" if "old" in s.do else a.version
    if a.file:
        with open(a.file, "rb") as f:
            s.data = f.read()
    else:
        s.data = made_up(a.size)
    s.sha = hashlib.sha256(s.data).hexdigest()
    s.sent = s.data
    if "wrong-hash" in s.do:
        s.sent = s.data[:-1] + bytes([s.data[-1] ^ 1])
    if "short" in s.do:
        s.sent = s.data[:-100]
    if "long" in s.do:
        s.sent = s.data + b"x" * 100
    print(json.dumps({"port": s.server_address[1], "sha256": s.sha, "size": len(s.data)}), flush=True)
    s.serve_forever()


if __name__ == "__main__":
    main()
