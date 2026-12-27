#!/usr/bin/python3 -IB
"""Plays the program of Capiz's own oMLX: the stand-in of tests/code/kit/fake_omlx.py, started and set up as the real one.

  fake_engine.py KIT LOG MODES serve --headless --base-path B

Port and keys come from B/settings.json. Like the real one it writes into HOME, B/cache and B/logs. The log gets one line with everything it was
started with and all files that it found, then one per request, with "main", "right" (the key for chat), "wrong" or "none" for the key.
MODES (joined by "+"): open  answers without a key    ends  ends at once    deaf  does not end by SIGTERM    slow  begins to listen after a second
never  never listens
"""
import importlib.util, json, os, signal, stat, sys, threading, time
from types import SimpleNamespace

kit, log, modes, args = sys.argv[1], sys.argv[2], sys.argv[3].split("+"), sys.argv[4:]
spec = importlib.util.spec_from_file_location("fake_omlx", os.path.join(kit, "fake_omlx.py"))
omlx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(omlx)
if "deaf" in modes:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
base = args[args.index("--base-path") + 1]
settings = json.load(open(base + "/settings.json"))
auth, home, temp = settings["auth"], os.environ["HOME"], os.environ["TMPDIR"]
kept = [n for folder in (base, home, temp) for n in os.listdir(folder) if n != "settings.json"]
with open(log, "a") as f:
    f.write(json.dumps({"pid": os.getpid(), "args": sys.argv, "env": dict(os.environ), "folder": os.getcwd(), "kept": kept, "models": settings["model"]["model_dirs"], "cache": settings["cache"],
                        "mode": oct(stat.S_IMODE(os.stat(base + "/settings.json").st_mode)), "host": settings["server"]["host"]}) + "\n")
if "ends" in modes:
    sys.exit(3)
for path in (home + "/.omlx/bin/omlx-cluster-python", base + "/cache/block", base + "/logs/server.log", base + "/model_settings.json", temp + "/picture"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").write("of a chat")
if "slow" in modes:
    time.sleep(1)
if "never" in modes:
    time.sleep(600)


class Handler(omlx.Handler):
    def key(self):
        return "main" if self.headers.get("Authorization") == "Bearer " + auth["api_key"] else super().key()

    def answer(self, method):
        if self.path != "/admin/api/reload":
            return super().answer(method)
        with open(log, "a") as f:
            f.write(json.dumps({"method": method, "path": self.path, "key": self.key()}) + "\n")
        if self.key() != "main":
            return self.error(401, "Login required")
        for m in omlx.MODELS:
            m["loaded"] = False
        self.send(200, {"status": "ok"})


server = omlx.ThreadingHTTPServer((settings["server"]["host"], settings["server"]["port"]), Handler)
server.daemon_threads, server.lock, server.pid = True, threading.Lock(), os.getpid()
server.a = SimpleNamespace(**{"key": "" if "open" in modes else auth["sub_keys"][0]["key"], "as": "omlx", "load": "ok", "slow": 0.2, "log": log})
server.serve_forever()
