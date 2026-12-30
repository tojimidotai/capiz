#!/usr/bin/python3 -IB
"""A stand-in for the internet: a TLS server on 127.0.0.1 with a certificate made for the test. For ChatWeb; nothing real is asked.

  /usr/bin/python3 -I -B fake_web.py --work FOLDER [--log FILE] [--time FACTOR]
  /usr/bin/python3 -I -B fake_web.py --list             all addresses and what they do

The first line it prints is {"port": N, "counter": N, "cert": "FOLDER/web-PID.der", "stranger": "FOLDER/stranger-PID.der", "pid": P}. It ends by itself when the
program that started it is gone. FOLDER: for the certificates, inside the project. The private keys are deleted as soon as they are read.

  port       https for every name. The test's resolver gives 127.0.0.1 for the names and lets that address pass only here
  cert       the certificate (DER) that the test trusts. It is good for one.example, two.example, three.example and "www." before them
  stranger   what wrong.example shows (the certificate of one.example is what every unknown name shows): made by somebody else, never to be trusted
  counter    a plain listener on 127.0.0.1 that only counts. Pages lead there; the log must never have a line {"event": "counted"}

The pages stand in pages.json, by "host/path" or "/path" for every host:
  "about"     one line for people
  "status"    default 200           "headers"   {...}, instead of the usual ones if "bare" is true
  "body"      the text; "repeat": n  that many times; "latin1": true  in that encoding; "hex": "..."  bytes instead of a text
  "file"      a file of this folder instead     "png": [width, height, "rrggbb"]  a picture in one colour; without the colour in black and white, so
              that a very large one is small to send     "part": n  only its first n bytes
  "send"      "length" (default), "chunked", "close" (no length, ends with the connection), "short" (says more than comes)
  "slices"    bytes of one chunk or packet     "every": seconds between them     "wait": seconds before the first byte     "stop": silence after the headers
  "then"      {...}, all of the above: what the same name gives from the second time on
  "endless"   the body again and again         "raw": these letters instead of a whole answer     "padding": so many more headers of 1,000 letters
{port} and {counter} in headers and texts become the numbers above.

The log: {"event": "request", "n", "name": the name in the TLS greeting, "host", "path", "headers": {...}}, {"event": "answered", "n", "sent"},
{"event": "closed", "n", "sent"} when the other side went away, {"event": "refused", "name"} when it did not like the certificate, {"event": "counted"}.
"""
import argparse, json, os, select, ssl, struct, subprocess, sys, threading, time, zlib

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
from stand import Gone, Log, announce, fail, listen, stay  # noqa: E402

GOOD = [w + n + ".example" for n in ("one", "two", "three") for w in ("", "www.")]


def pages():
    with open(os.path.join(HERE, "pages.json"), encoding="utf-8") as f:
        return json.load(f)


def png(width, height, colour=None):
    """Written row by row: 30,000 x 30,000 dots are 112 MB before they are packed."""
    row, deep, kind = (b"\0" + bytes.fromhex(colour) * width, 8, 2) if colour else (b"\0" + b"\xff" * ((width + 7) // 8), 1, 0)
    pack = zlib.compressobj(1)
    data = b"".join(pack.compress(row) for _ in range(height)) + pack.flush()

    def part(name, content):
        return struct.pack(">I", len(content)) + name + content + struct.pack(">I", zlib.crc32(name + content))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", width, height, deep, kind, 0, 0, 0)) + part(b"IDAT", data) + part(b"IEND", b"")


def content(page, fill):
    if "file" in page:
        with open(os.path.join(HERE, page["file"]), "rb") as f:
            data = f.read()
    elif "png" in page:
        data = png(*page["png"])
    elif "hex" in page:
        data = bytes.fromhex(page["hex"])
    else:
        data = fill(page.get("body", "")).encode("latin-1" if page.get("latin1") else "utf-8")
    return data[:page.get("part")] * page.get("repeat", 1)


def certificate(work, name, names):
    """A new one for each run, two days long, with LibreSSL of macOS."""
    base = os.path.join(work, f"{name}-{os.getpid()}")
    config, key, pem, der = base + ".cnf", base + ".key", base + ".pem", base + ".der"
    old = os.umask(0o077)
    try:
        with open(config, "w") as f:
            f.write("[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=" + names[0] + "\nO=Capiz test\n[v3]\nbasicConstraints=critical,CA:TRUE\n"
                    "extendedKeyUsage=serverAuth\nsubjectAltName=" + ",".join("DNS:" + n for n in names) + "\n")
        for command in (["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2", "-config", config, "-keyout", key, "-out", pem],
                        ["x509", "-in", pem, "-outform", "der", "-out", der]):
            done = subprocess.run(["/usr/bin/openssl"] + command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                  env={"PATH": "/usr/bin:/bin", "HOME": work})
            if done.returncode:
                fail("openssl: " + done.stderr.decode("utf-8", "replace")[-300:])
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(pem, key)
        context.set_alpn_protocols(["http/1.1"])
    finally:
        os.umask(old)
        for path in (config, key, pem):
            if os.path.exists(path):
                os.unlink(path)
    return context, der


class Web:
    def __init__(self, a):
        self.a, self.log, self.pages, self.count = a, Log(a.log), pages(), 0
        self.good, self.cert = certificate(a.work, "web", GOOD)
        self.other, self.stranger = certificate(a.work, "stranger", ["wrong.example"])
        self.good.sni_callback = self.greet
        self.mine, self.lock, self.seen = threading.local(), threading.Lock(), set()

    def greet(self, connection, name, _):
        self.mine.name = name or ""
        if name == "wrong.example":
            connection.context = self.other

    def counted(self, connection):
        self.log.note("counted")

    def fill(self, text):
        return text.replace("{port}", str(self.port)).replace("{counter}", str(self.counter))

    def handle(self, plain):
        plain.settimeout(20)
        self.mine.name = ""
        try:
            c = self.good.wrap_socket(plain, server_side=True)
            asked = self.read(c)
        except OSError:                         # also every ssl.SSLError
            asked = None
        if not asked:                           # greeted, but nothing asked: the certificate was not good enough
            return self.log.note("refused", name=self.mine.name)
        self.count += 1
        n, sent, (path, headers) = self.count, 0, asked
        host = headers.get("host", "").split(":")[0]
        self.log.note("request", n=n, name=self.mine.name, host=headers.get("host"), path=path, headers=headers)
        page = self.pages.get(host + path) or self.pages.get(path) or {"status": 404, "body": "<title>Not found</title><p>Not here"}
        with self.lock:
            page = page["then"] if "then" in page and (host, path) in self.seen else page
            self.seen.add((host, path))
        try:
            for part, wait in self.parts(page):
                self.rest(c, wait)
                c.sendall(part)
                sent += len(part)
        except (Gone, OSError):
            return self.log.note("closed", n=n, sent=sent)
        self.log.note("answered", n=n, sent=sent)
        c.unwrap()                              # says good-bye, so that an end without a length is a proper end
        c.close()

    def read(self, c):
        data = b""
        while b"\r\n\r\n" not in data:
            more = c.recv(65536)
            if not more or len(data) > 1 << 20:
                return None
            data += more
        lines = data.split(b"\r\n\r\n")[0].decode("latin-1").split("\r\n")
        return lines[0].split(" ")[1], {k.strip().lower(): v.strip() for k, v in (l.split(":", 1) for l in lines[1:] if ":" in l)}

    def rest(self, c, seconds):
        """Waits, and raises Gone as soon as the other side closes. It has said all it had to say, so anything that comes is the end."""
        until = time.monotonic() + seconds * self.a.time
        while time.monotonic() < until:
            if select.select([c], [], [], min(0.5, max(0, until - time.monotonic())))[0] and c.recv(1) == b"":
                raise Gone()

    def parts(self, page):
        """Pieces of the whole answer, each with the wait before it."""
        wait, every = page.get("wait", 0), page.get("every", 0)
        if "raw" in page:
            yield self.fill(page["raw"]).encode("latin-1"), wait
            return
        body = content(page, self.fill)
        how = page.get("send", "length")
        head = {} if page.get("bare") else {"Content-Type": "text/html; charset=utf-8", "Connection": "close"}
        head.update({k: self.fill(v) for k, v in page.get("headers", {}).items()})
        head.update({f"X-Pad-{i}": "a" * 1000 for i in range(page.get("padding", 0))})
        if how == "chunked" or page.get("endless"):
            head["Transfer-Encoding"] = "chunked"
        elif how != "close":
            head["Content-Length"] = str(len(body) * (2 if how == "short" else 1))
        yield (f"HTTP/1.1 {page.get('status', 200)} -\r\n" + "".join(f"{k}: {v}\r\n" for k, v in head.items()) + "\r\n").encode("latin-1"), wait
        if page.get("stop"):
            yield b"", 3600
        size = page.get("slices") or len(body) or 1
        slices = [body[i:i + size] for i in range(0, len(body), size)]
        chunked = "Transfer-Encoding" in head
        while True:
            for part in slices:
                yield (b"%x\r\n%s\r\n" % (len(part), part) if chunked else part), every
            if not page.get("endless"):
                break
        if chunked:
            yield b"0\r\n\r\n", 0


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--work")
    p.add_argument("--log")
    p.add_argument("--time", type=float, default=1.0)
    p.add_argument("--list", action="store_true")
    a = p.parse_args()
    if a.list:
        for name, page in pages().items():
            print(f"{name:28} {page['about']}")
        return
    if not a.work or not os.path.isdir(a.work):
        fail("--work FOLDER is missing")
    parent, web = os.getppid(), Web(a)
    web.counter = listen(web.counted)
    web.port = listen(web.handle)
    announce(port=web.port, counter=web.counter, cert=web.cert, stranger=web.stranger)
    stay(parent)


if __name__ == "__main__":
    main()
