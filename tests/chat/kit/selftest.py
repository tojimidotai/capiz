#!/usr/bin/python3 -IB
"""Do the two stand-ins do what their descriptions say? Plays every scene and asks for every page. About 5 seconds.

  /usr/bin/python3 -I -B selftest.py FOLDER          FOLDER: for logs and certificates, inside the project
"""
import json, os, re, socket, ssl, struct, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

HERE, WORK = os.path.dirname(os.path.realpath(__file__)), os.path.realpath(sys.argv[1])
PYTHON, KEY, QWEN = ["/usr/bin/python3", "-I", "-B"], "made-up-key-0000", "Sample-35B-A3B-Quality-oQ4-mtp"
good, bad = 0, 0


def check(ok, what):
    global good, bad
    if ok:
        good += 1
    else:
        bad += 1
        print("✗ " + str(what)[:600])


class Stand:
    def __init__(self, program, *arguments, name, orders=False):
        self.log = os.path.join(WORK, name.replace("/", "_") + ".jsonl")
        if os.path.exists(self.log):
            os.unlink(self.log)
        self.p = subprocess.Popen(PYTHON + [os.path.join(HERE, program), "--log", self.log, *arguments], stdout=subprocess.PIPE,
                                  stdin=subprocess.PIPE if orders else subprocess.DEVNULL)
        self.first = json.loads(self.p.stdout.readline())
        self.port = self.first["port"]

    def events(self, kind=None):
        with open(self.log, encoding="utf-8") as f:
            return [e for e in map(json.loads, f) if kind in (None, e["event"])]

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.p.kill()
        self.p.wait()
        self.p.stdout.close()
        if self.p.stdin:
            self.p.stdin.close()


def until(ok, seconds=3):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if ok():
            return True
        time.sleep(0.02)
    return False


def talk(c, method, path, body=None, key=KEY, host="127.0.0.1"):
    data = b"" if body is None else json.dumps(body).encode()
    c.sendall((f"{method} {path} HTTP/1.1\r\nHost: {host}\r\n" + (f"Authorization: Bearer {key}\r\n" if key else "") + f"Content-Length: {len(data)}\r\n\r\n").encode() + data)


def everything(c, limit=1 << 23):
    """All bytes until the end; and whether it ended properly."""
    data = b""
    try:
        while len(data) < limit:
            more = c.recv(1 << 16)
            if not more:
                break
            data += more
    except OSError:
        pass
    return data


def parts(data):
    """Status, headers, body and whether the body is complete."""
    if b"\r\n\r\n" not in data:
        return 0, {}, data, False
    head, body = data.split(b"\r\n\r\n", 1)
    lines = head.decode("latin-1").split("\r\n")
    headers = {k.lower(): v.strip() for k, v in (l.split(":", 1) for l in lines[1:])}
    status = int(lines[0].split(" ")[1])
    if headers.get("transfer-encoding") != "chunked":
        return status, headers, body, len(body) == int(headers.get("content-length", len(body)))
    out = b""
    while b"\r\n" in body:
        size, rest = body.split(b"\r\n", 1)
        try:
            size = int(size, 16)
        except ValueError:
            return status, headers, out, False
        if size == 0:
            return status, headers, out, True
        if len(rest) < size:
            break
        out, body = out + rest[:size], rest[size + 2:]
    return status, headers, out, False


def ask(port, method, path, body=None, key=KEY, limit=1 << 23):
    with socket.create_connection(("127.0.0.1", port), 20) as c:
        talk(c, method, path, body, key)
        return parts(everything(c, limit))


CHAT = {"model": QWEN, "stream": True, "messages": [{"role": "user", "content": "Hi"}]}


def lines_of(body):
    return [l for l in body.decode("utf-8", "replace").split("\n\n") if l]


def pieces(body, field):
    out = ""
    for line in lines_of(body):
        try:
            d = json.loads(line[6:])["choices"][0]["delta"]
            out += d.get(field) or ""
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            pass
    return out


# The lines in research-omlx.md, section 1 and 6, letter for letter.
TRUTH = r'''data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"role":"assistant"}}]}
data: {"id": "chatcmpl-ab12cd34", "object": "chat.completion.chunk", "created": 1798156800, "model": "Sample-35B-A3B-Quality-oQ4-mtp", "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}], "prompt_progress": {"total": 5210, "cache": 4096, "processed": 4096, "time_ms": 0}}
data: {"id": "chatcmpl-ab12cd34", "object": "chat.completion.chunk", "created": 1798156800, "model": "Sample-35B-A3B-Quality-oQ4-mtp", "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}], "prompt_progress": {"total": 5210, "cache": 4096, "processed": 5210, "time_ms": 310}}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"reasoning_content":"Two plus two"}}]}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"reasoning_content":" is four."}}]}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"content":"4"}}]}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}
data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[],"usage":{"prompt_tokens":5210,"completion_tokens":42,"total_tokens":5252,"input_tokens":5210,"output_tokens":42,"prompt_tokens_details":{"cached_tokens":4096},"completion_tokens_details":{"reasoning_tokens":30},"time_to_first_token":0.31,"time_to_first_visible_token":0.31,"total_time":1.12,"prompt_eval_duration":0.31,"generation_duration":0.81,"prompt_tokens_per_second":3593.55,"generation_tokens_per_second":51.85}}
data: [DONE]'''.split("\n")
CALL = r'''data: {"id":"chatcmpl-ab12cd34","object":"chat.completion.chunk","created":1798156800,"model":"Sample-35B-A3B-Quality-oQ4-mtp","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"web_search","arguments":"{\"query\": \"tide table\"}"}}]}}]}'''
ERROR = r'''data: {"error": {"message": "Splash error: {'message': 'engine failed', 'type': 'server_error', 'code': 'engine_failed'}", "type": "server_error"}}'''

SCENES = {}
for file in sorted(os.listdir(os.path.join(HERE, "scenes"))):
    with open(os.path.join(HERE, "scenes", file), encoding="utf-8") as f:
        SCENES.update(json.load(f))
ENDLESS = {"hang", "hang-early", "flood", "flood-think"}


def play(name):
    """Every turn of a scene once, and what must be true for all of them."""
    scene, answers = SCENES[name], []
    with Stand("fake_chat.py", "--scene", name, "--time", "0.02", name="scene-" + name) as s:
        status, _, body, _ = ask(s.port, "GET", "/health", key=None)
        health = json.loads(body)
        kind = scene.get("health", "healthy")
        check((status, health.get("status")) == {"healthy": (200, "healthy"), "loading": (503, "loading"), "other": (200, "ok")}[kind], f"{name}: health {status} {health}")
        if kind != "other":
            check(health["pid"] == s.p.pid and "engine_pool" in health, name + ": the pid in /health is the one that listens")
            status, _, body, _ = ask(s.port, "GET", "/v1/models/status")
            check(status == 200 and isinstance(json.loads(body)["models"], list), name + ": list of models")
            if not (name == "no-models"):
                for turn in scene["turns"]:
                    a = ask(s.port, "POST", "/v1/chat/completions", CHAT, limit=300_000 if name in ENDLESS and "flood" in name else 1 << 23) if name not in ("hang", "hang-early") else hang(s, name)
                    answers.append(a)
                    if "status" in turn:
                        check(a[0] == turn["status"] and a[3] and json.loads(a[2])["error"]["message"], f"{name}: HTTP {a[0]}")
                    elif name not in ENDLESS and name not in ("vanish",):
                        dropped = any("drop" in step for step in turn["say"])
                        check(a[0] == 200 and a[3] != dropped, f"{name}: ends {'properly' if a[3] else 'broken'}, status {a[0]}")
            for _ in scene.get("search", []):
                status, _, body, whole = ask(s.port, "POST", "/v1/web/search", {"query": "x"})
                check(whole and status in (200, 503) and isinstance(json.loads(body), dict), name + ": search")
        check(not s.events("mistake"), f"{name}: {s.events('mistake')}")
        until(lambda: len(s.events("request")) == len(s.events("answered")) + len(s.events("closed")))
        check(len(s.events("request")) == len(s.events("answered")) + len(s.events("closed")), name + ": each request has an end in the log")
        check(KEY not in open(s.log, encoding="utf-8").read(), name + ": the key is in the log")
    return name, answers


def hang(s, name):
    """The other side goes after a while: the log says so at once."""
    c = socket.create_connection(("127.0.0.1", s.port), 5)
    talk(c, "POST", "/v1/chat/completions", CHAT)
    c.settimeout(0.3)
    data = everything(c)
    check(not s.events("closed"), name + ": still open")
    began = time.monotonic()
    c.close()
    check(until(lambda: s.events("closed"), 1), name + ": the end of the client was not noticed")
    check(time.monotonic() - began < 0.3, f"{name}: noticed after {time.monotonic() - began:.2f} s")
    return parts(data)


def chat():
    with ThreadPoolExecutor(12) as pool:
        played = dict(pool.map(play, SCENES))
    text = lambda name, turn=0: pieces(played[name][turn][2], "content")
    think = lambda name, turn=0: pieces(played[name][turn][2], "reasoning_content")
    normal = lines_of(played["normal"][0][2])
    check(normal == TRUTH, "the normal answer differs: " + next((a for a, b in zip(normal, TRUTH) if a != b), f"{len(normal)} lines"))
    check(CALL in lines_of(played["length-call"][0][2]), "a tool call differs from the recorded one")
    check(ERROR in lines_of(played["line-engine"][0][2]), "an error line differs from the recorded one")
    check(played["cut-letter"][0][2].endswith(b'" Gr\xc3'), "cut-letter ends in the middle of a letter")
    check(played["normal"][0][1].get("x-omlx-request-id") and played["normal"][0][1]["cache-control"] == "no-cache", "headers")
    check("Größe: 5 €. 漢字かな交じり文。 👩‍👩‍👧‍👦 café \"quoted\" back\\slash\nnew line\ttab" == text("letters"), "letters: " + text("letters"))
    check(text("doubled") == think("doubled") != "", "doubled")
    with open(os.path.join(HERE, "sample", "rich.md"), encoding="utf-8") as f:
        rich = f.read()
    check(text("rich") == rich, "rich: the answer is the sample, letter for letter")
    check(re.findall(r"```mermaid\n(?:%%.*\n)*(\S+)", rich) == ["flowchart", "pie", "xychart-beta", "gantt", "timeline", "mindmap", "stateDiagram-v2", "sequenceDiagram", "floorplan"]
          and "```svg\n<svg" in rich, "rich: every kind of figure, and one that does not exist")
    for part in ["## ", "### ", "**", "|---:|", "> [!NOTE]", "> [!TIP]", "> [!WARNING]", "> [!IMPORTANT]", "- [x] ", "- [ ] ", "```python", "1. ", "---", "<span style", "<br"] \
            + ["<%s>" % tag for tag in ("mark", "small", "sub", "sup", "u", "kbd")] + ['<font color="%s">' % c for c in "red orange yellow green teal blue purple pink gray".split()]:
        check(part in rich, "rich has no " + part)
    # The words of the scenes for the wall in front of a search
    asked = lambda name: [json.loads(m)["query"] for m in (s["call"][0]["arguments"] for t in SCENES[name]["turns"] for s in t["say"] if "call" in s) if "query" in m]
    check("@" in asked("web-private")[0] and "@" not in asked("web-private")[1] and len(re.sub(r"\D", "", asked("web-again")[1])) >= 7, "private words")
    check(len(think("long-think")) == 62_000, f"long-think has {len(think('long-think'))} characters")
    check(lines_of(played["quiet-comment"][0][2])[0] == ": keep-alive" and lines_of(played["quiet"][0][2])[:3] == [TRUTH[0]] * 3, "keep-alives")
    check(len(played["flood"][0][2]) > 200_000, "flood")
    check(KEY in played["echo-key"][0][2].decode() and KEY in played["echo-key"][1][2].decode(), "echo-key")
    long = json.loads(lines_of(played["line-cut"][0][2])[1][6:])["error"]["message"]
    check(len(long) == 500 and "PROMPT EXCEEDS" in long, "line-cut")
    check(all(name.endswith("-after") == ("The rent is" in text(name)) for name in SCENES if name.startswith("line-") and name not in ("line-cut", "line-after-call")), "error lines before and after text")

    with Stand("fake_chat.py", "--scene", "two-answers", "--slices", "1", "--stdin", name="chat-doors", orders=True) as s:
        # The key
        check(json.loads(ask(s.port, "GET", "/v1/models/status", key=None)[2])["error"]["message"] == "API key required", "no key")
        check(ask(s.port, "POST", "/v1/chat/completions", CHAT, key="wrong")[0] == 401, "wrong key")
        check([e["key"] for e in s.events("request")] == ["none", "wrong"], "the log about keys")
        ask(s.port, "POST", "/v1/web/search", {"query": "my key is " + KEY})
        check(s.events("request")[-1]["leak"] and not s.events("request")[0]["leak"], "a key in a body is noticed")
        check("[key]" in json.dumps(s.events("request")[-1]["body"]), "and taken out")
        # Turns, one after the other, the last one again
        said = [pieces(ask(s.port, "POST", "/v1/chat/completions", CHAT)[2], "content") for _ in range(3)]
        check(said == ["First answer.", "Second answer.", "Second answer."], said)
        s.p.stdin.write(b'{"scene": "nothink"}\n')
        s.p.stdin.flush()
        check(until(lambda: s.events("scene")) and "2,450" in pieces(ask(s.port, "POST", "/v1/chat/completions", CHAT)[2], "content"), "another scene while it runs")
        # A model that is not loaded
        ask(s.port, "POST", "/v1/chat/completions", {**CHAT, "model": "Demo-24B-4bit"})
        check(s.events("request")[-1]["unloaded"] is True and s.events("request")[-2]["unloaded"] is False, "a request that loads a model")
        check(ask(s.port, "POST", "/v1/chat/completions", {**CHAT, "model": "x"})[0] == 404 and ask(s.port, "POST", "/v1/chat/completions", {})[0] == 422, "404 and 422")
        check(ask(s.port, "POST", "/v1/models/Demo-24B-4bit/load")[0] == 200 and ask(s.port, "GET", "/v1/web/fetch")[0] == 404, "load, and no fetch")
        only_here(s)
    with Stand("fake_chat.py", "--scene", "load-memory", "--time", "0.1", name="chat-load") as s:
        check(ask(s.port, "POST", "/v1/models/Demo-24B-4bit/load")[0] == 507, "load-memory")
    with Stand("fake_chat.py", "--scene", "vanish", name="chat-vanish") as s:
        there = [any(m["id"] == QWEN for m in json.loads(ask(s.port, "GET", "/v1/models/status")[2])["models"]) for _ in range(3)]
        check(there == [True, False, False], f"vanish: {there}")
    # Stop while it writes
    with Stand("fake_chat.py", "--scene", "slow", name="chat-stop") as s:
        c = socket.create_connection(("127.0.0.1", s.port), 5)
        talk(c, "POST", "/v1/chat/completions", CHAT)
        c.recv(100)
        time.sleep(0.4)
        c.close()
        check(until(lambda: s.events("closed"), 1), "a stop in the middle of an answer")


def only_here(s):
    """Nothing but 127.0.0.1, seen from outside."""
    seen = subprocess.run(["/usr/sbin/lsof", "-nP", "-a", "-p", str(s.p.pid), "-iTCP", "-sTCP:LISTEN", "-Fn"], stdout=subprocess.PIPE).stdout.decode()
    names = [l[1:] for l in seen.split("\n") if l.startswith("n")]
    check(names and all(n.startswith("127.0.0.1:") for n in names), f"listens at {names}")


def web():
    with Stand("fake_web.py", "--work", WORK, "--time", "0.02", name="web") as s:
        only_here(s)
        check(not [f for f in os.listdir(WORK) if f.endswith((".key", ".pem", ".cnf"))], "a private key is left")
        with open(s.first["cert"], "rb") as f:
            mine = ssl.DER_cert_to_PEM_cert(f.read())
        trust = ssl.create_default_context(cadata=mine)

        def get(host, path, context=trust, limit=1 << 23, seconds=5):
            with socket.create_connection(("127.0.0.1", s.port), 5) as plain, context.wrap_socket(plain, server_hostname=host) as c:
                c.settimeout(seconds)
                talk(c, "GET", path, key=None, host=host)
                return parts(everything(c, limit))

        with open(os.path.join(HERE, "pages.json"), encoding="utf-8") as f:
            pages = json.load(f)
        broken = {"/chunked-broken", "/chunked-huge", "/short", "/not-http", "/endless", "/drip", "/silent", "/stops"}

        def one(name):
            host, path = (name.split("/", 1)[0] or "one.example"), "/" + name.split("/", 1)[1]
            status, headers, body, whole = get(host, path, limit={"/endless": 200_000, "/drip": 300}.get(path, 1 << 23), seconds=0.4 if path in broken else 8)
            page = pages[name]
            check(whole != (path in broken), f"{name}: {'whole' if whole else 'broken'}, status {status}, {len(body)} bytes")
            if path not in broken:
                check(status == page.get("status", 200), f"{name}: status {status}")
                check("{" not in headers.get("location", ""), f"{name}: {headers.get('location')}")
            return name, (status, headers, body)
        with ThreadPoolExecutor(12) as pool:
            got = dict(pool.map(one, pages))
        check(len(got["/big"][2]) > 3_000_000 - 100_000 and len(got["/big-chunked"][2]) == len(got["/big"][2]), "big pages")
        check(sum(len(v) for v in got["/headers"][1].values()) > 1_000_000, "1 MB of headers")
        check("Größe" in got["/chunked"][2].decode() and "Müller" in got["/latin1"][2].decode("latin-1"), "letters")
        size = lambda name: struct.unpack(">II", got[name][2][16:24])
        check([size("/img/" + n) for n in ("window.png", "shelf.png?size=large&v=2", "small.png", "huge.png")] == [(1000, 700), (2400, 1600), (120, 90), (30000, 30000)], "the sizes of pictures")
        check(len(got["/img/huge.png"][2]) < 1 << 20 and len(got["/img/heavy.png"][2]) > 4 << 20 and len(got["/img/broken.png"][2]) == 200, "the bytes of pictures")
        photo = got["/img/share.jpg"][2]
        check(photo[:3] == b"\xff\xd8\xff" and b"Example Phone 1" in photo and b"secret remark" in photo, "a photo that says too much")
        named = re.findall(r'(?:src|content)="(/?img/[^"]+)"', got["/kitchens"][2].decode())
        check(len(named) == 8 and all("/" + n.lstrip("/").replace("&amp;", "&") in pages for n in named), f"a page names pictures that are there: {named}")
        check(got["/redirect-this-mac"][1]["location"] == f"https://127.0.0.1:{s.first['counter']}/", "the place of the counter")
        # Names and trust
        for host, context, what in (("wrong.example", trust, "a strange certificate"), ("four.example", trust, "a name that is not in it"),
                                    ("one.example", ssl.create_default_context(), "a certificate that nobody made known")):
            try:
                get(host, "/", context)
                check(False, what + " was taken")
            except ssl.SSLError:
                check(True, what)
        check(until(lambda: len(s.events("refused")) == 3), f"refused greetings in the log: {s.events('refused')}")
        with open(s.first["stranger"], "rb") as f:
            other = ssl.create_default_context(cadata=ssl.DER_cert_to_PEM_cert(f.read()))
        check(get("wrong.example", "/", other)[0] == 200, "wrong.example shows the other certificate")
        # The counter
        check(not s.events("counted"), "nobody was at the counter")
        socket.create_connection(("127.0.0.1", s.first["counter"]), 2).close()
        check(until(lambda: s.events("counted")), "the counter counts")
        # Noticing that the other side went away
        before = len(s.events("closed"))
        try:
            get("one.example", "/silent", seconds=0.2)
        except OSError:
            pass
        check(until(lambda: len(s.events("closed")) > before, 1), "a client that goes away")


def orphans():
    """Both end by themselves when their parent goes away, also by force."""
    for program, more in (("fake_chat.py", []), ("fake_web.py", ["--work", WORK])):
        code = "import subprocess, sys, time\np = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL)\ntime.sleep(60)"
        parent = subprocess.Popen(PYTHON + ["-c", code] + PYTHON + [os.path.join(HERE, program)] + more, stdout=subprocess.PIPE)
        pid = json.loads(parent.stdout.readline())["pid"]
        parent.kill()
        parent.wait()

        def gone():
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return True
            return False
        check(until(gone, 2), f"{program} lives on without its parent")
        parent.stdout.close()


def early():
    """The parent is gone before the stand-in has looked who it is."""
    own = os.path.join(WORK, "early")           # its certificates must not get among those that web() looks at
    os.makedirs(own, exist_ok=True)
    for program, more in (("fake_chat.py", []), ("fake_web.py", ["--work", own])):
        # The shell starts it and ends at once; only then it may begin.
        code = "import os, sys, time\nwhile os.getppid() != 1: time.sleep(0.01)\nos.execv(sys.argv[1], sys.argv[1:])"
        shell = subprocess.run(["/bin/sh", "-c", '"$@" >/dev/null 2>&1 & echo $!', "sh"] + PYTHON + ["-c", code] + PYTHON + [os.path.join(HERE, program)] + more, stdout=subprocess.PIPE)
        pid = int(shell.stdout)

        def gone():
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return True
            return False
        ended = until(gone, 6)
        check(ended, f"{program} lives on when its parent was gone from the start")
        if not ended:
            os.kill(pid, 9)
    check(not [f for f in os.listdir(own) if f.endswith((".key", ".pem", ".cnf"))], "a private key is left by one that ended early")


def texts():
    for name, scene in SCENES.items():
        check(re.fullmatch(r"[a-z0-9-]+", name) and scene.get("about"), name)


if __name__ == "__main__":
    os.makedirs(WORK, exist_ok=True)
    texts()
    with ThreadPoolExecutor(4) as pool:
        for part in [pool.submit(f) for f in (chat, web, orphans, early)]:
            part.result()
    print(f"✓ stand-ins: {good} checks, {len(SCENES)} scenes" if not bad else f"✗ stand-ins: {bad} of {good + bad} checks failed")
    sys.exit(1 if bad else 0)
