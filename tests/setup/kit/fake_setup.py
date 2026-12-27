#!/usr/bin/python3 -IB
"""A stand-in for everything the set-up loads: oMLX at GitHub and the models at Hugging Face. One server on 127.0.0.1; nothing leaves this Mac.

  fake_setup.py [--folder DIR] [--log FILE] [--version 0.8.9] [--image KIND] [--engine-size BYTES] [--model-size BYTES] [trouble]

Prints ONE line of JSON, which is all that a dev build needs (EngineInstall.Source.fake, ModelStore.Source.fake):
  {"port": N, "bundle": PATH, "engine": {"version", "name", "size", "sha256", "requirement"},
   "models": [{"id", "repository", "revision", "name", "about", "maker", "license", "sees", "context", "files": [{"path", "size", "sha256"}]}]}
The two models have the names of real ones from SetupCatalog, but a few MB of made-up bytes. `bundle` is the unpacked stand-in for oMLX, to start it without
an installation: BUNDLE/Contents/MacOS/omlx-cli serve --headless --base-path BASE (see stand_engine.py).

One server plays all hosts; the first part of the path says which:
  /github.com/jundot/omlx/releases/download/v<version>/<name>       302 to /release-assets.githubusercontent.com/...
  /huggingface.co/<repository>/resolve/<revision>/<file>            big files: 302 to /us.aws.cdn.hf.co/...; small ones: 307 to the same host, relative

The image is a real one (hdiutil) with a stand-in oMLX.app, signed by nobody under the name app.omlx. It is built once and kept in --folder (default:
.cache/fake-setup of this repository).
  --image good            as it should be (default)
          bad-seal        one file in the program was changed after signing
          link            oMLX.app is only a link to the program

Trouble (several are possible)
  --cut BYTES             each file breaks off once after so many bytes
  --slow BYTES            so many bytes per second
  --wrong-hash NAME[:N]   one byte is wrong in the file whose path ends in NAME ("engine": the image), the first N times (default: always)
  --redirect-elsewhere    every file is sent on to evil.example (played by this server too, so that a client that follows gets the file)
  --offline-after N[:S]   after N requests connections are cut without an answer, for S seconds (default: for good)
  --range-ignored         always the whole file
  --answer STATUS         this instead of every file, for example 404 or 503
The log has one JSON line per request: path, range, agent, and whether a cookie or an account came with it.
"""
import argparse, fcntl, hashlib, json, os, plistlib, shutil, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
OMLX = os.path.join(ROOT, "tests/code/kit/fake_omlx.py")


def made_up(size, seed):
    return hashlib.shake_256(seed.encode()).digest(size)


# The image

def run(*command, **more):
    done = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, **more)
    if done.returncode:
        sys.exit(f"fake_setup: {command[0]}: {done.stdout.decode(errors='replace').strip()}")


def write(path, data, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data if isinstance(data, bytes) else data.encode())
    os.chmod(path, mode)


def build(folder, version, kind, size):
    """-> (image, unpacked program). One build at a time: several tests can start at once, and hdiutil leaves images attached when it runs side by side."""
    seed = hashlib.sha256(repr((version, kind, size)).encode())
    for path in (__file__, os.path.join(HERE, "stand_engine.py"), OMLX):
        with open(path, "rb") as f:
            seed.update(f.read())
    done = os.path.join(folder, f"{kind}-{version}-{seed.hexdigest()[:12]}")
    lock = open(os.path.join(folder, "lock"), "w")
    fcntl.flock(lock, fcntl.LOCK_EX)
    if not os.path.isdir(done):
        new = done + ".new"
        shutil.rmtree(new, ignore_errors=True)
        app = f"{new}/image/oMLX.app"
        write(f"{app}/Contents/Info.plist", f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>oMLX</string><key>CFBundleIdentifier</key><string>app.omlx</string><key>CFBundleName</key><string>oMLX</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>{version}</string><key>LSUIElement</key><true/>
</dict></plist>
""")
        with open("/usr/bin/true", "rb") as f:
            write(f"{app}/Contents/MacOS/oMLX", f.read(), 0o755)
        # Like the real one a small shell script that keeps its process number. Its signature lies in extended attributes, as in the real one.
        write(f"{app}/Contents/MacOS/omlx-cli", """#!/bin/sh
set -eu
RESOURCES="$(CDPATH= cd -- "$(dirname -- "$(realpath "$0")")/../Resources" && pwd)"
exec /usr/bin/python3 -I -B "$RESOURCES/stand_engine.py" "$@"
""", 0o755)
        for path in (os.path.join(HERE, "stand_engine.py"), OMLX):
            with open(path, "rb") as f:
                write(f"{app}/Contents/Resources/{os.path.basename(path)}", f.read())
        write(f"{app}/Contents/Resources/padding.bin", made_up(size, "padding" + version))
        os.symlink("padding.bin", f"{app}/Contents/Resources/link")
        os.symlink("/Applications", f"{new}/image/Applications")
        for path, name in ((f"{app}/Contents/MacOS/omlx-cli", "app.omlx.cli"), (app, "app.omlx")):
            run("/usr/bin/codesign", "--force", "--sign", "-", "--identifier", name, path)
        if kind == "bad-seal":
            with open(f"{app}/Contents/Resources/stand_engine.py", "a") as f:
                f.write("# changed\n")
        if kind == "link":
            os.rename(app, f"{new}/image/real")
            os.symlink("real", app)
        run("/usr/bin/hdiutil", "create", "-quiet", "-nospotlight", "-srcfolder", f"{new}/image", "-volname", "oMLX", "-fs", "APFS", "-format", "ULFO", f"{new}/engine.dmg",
            env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR": new, "HOME": new})
        # Not "*.app": macOS would protect it after its first run.
        os.rename(f"{new}/image/real" if kind == "link" else app, f"{new}/bundle")
        shutil.rmtree(f"{new}/image")
        for image in plistlib.loads(subprocess.run(["/usr/bin/hdiutil", "info", "-plist"], stdout=subprocess.PIPE).stdout)["images"]:
            if image["image-path"] == f"{new}/engine.dmg":
                run("/usr/bin/hdiutil", "detach", "-force", next(e["dev-entry"] for e in image["system-entities"] if e.get("content-hint") == "GUID_partition_scheme"))
        os.rename(new, done)
    lock.close()
    return f"{done}/engine.dmg", f"{done}/bundle"


# The models

def models(size):
    """-> (list for the JSON line, {address: bytes})"""
    found, data = [], {}
    for name, title, about, share in (("gemma-4-E2B-it-oQ4e-mtp", "Gemma 4 E2B", "For simple questions", 2), ("gemma-4-E4B-it-oQ4e-mtp", "Gemma 4 E4B", "For everyday questions", 1)):
        repository, revision = "Jundot/" + name, hashlib.sha1(name.encode()).hexdigest()
        files = {"chat_template.jinja": b"{{ messages }}\n" * 40, "config.json": json.dumps({"model_type": "gemma4", "stand_in": name}).encode(),
                 "model-00001-of-00002.safetensors": made_up(size // share, name + "1"), "model-00002-of-00002.safetensors": made_up(size // share // 4, name + "2"),
                 "tokenizer.json": made_up(70_000, name + "3"), "tokenizer_config.json": b'{"stand_in": true}\n'}
        for path, content in files.items():
            data[f"{repository}/resolve/{revision}/{path}"] = content
        found.append({"id": name, "repository": repository, "revision": revision, "name": title, "about": about, "maker": "Google", "license": "Apache-2.0", "sees": True, "context": 131072,
                      "files": [{"path": p, "size": len(c), "sha256": hashlib.sha256(c).hexdigest()} for p, c in files.items()]})
    return found, data


# The server

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def send(self, status, body=b"", **headers):
        self.send_response(status)
        for name, value in dict(headers, Content_Length=str(len(body))).items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        s, a = self.server, self.server.a
        with s.lock:
            s.count += 1
            if a.log:
                with open(a.log, "a") as f:
                    f.write(json.dumps({"path": self.path, "range": self.headers.get("Range"), "agent": self.headers.get("User-Agent"),
                                        "cookie": self.headers.get("Cookie"), "authorization": bool(self.headers.get("Authorization"))}) + "\n")
            if s.count > s.offline[0]:
                s.since = s.since or time.time()
                if time.time() - s.since < s.offline[1]:
                    self.close_connection = True
                    return
        host, _, path = self.path.split("?")[0][1:].partition("/")
        here, key = "http://127.0.0.1:%d" % s.server_address[1], None
        if host == "github.com":
            key, to, status = path, here + "/release-assets.githubusercontent.com/" + path + "?sp=r&sig=example", 302
        elif host == "huggingface.co" and not path.startswith("api/"):
            key, to, status = path, here + "/us.aws.cdn.hf.co/" + path + "?Signature=example", 302
            if key in s.files and len(s.files[key]) < 50_000:
                to, status = "/huggingface.co/api/" + path, 307
        if key is not None:
            if key not in s.files or a.answer:
                return self.send(a.answer or 404)
            return self.send(status, Location=here + "/evil.example/" + path if a.redirect_elsewhere else to, Set_Cookie="session=example; path=/")
        key = path[4:] if host == "huggingface.co" else path
        if key not in s.files or host not in ("release-assets.githubusercontent.com", "us.aws.cdn.hf.co", "huggingface.co", "evil.example"):
            return self.send(404)
        self.file(key, s.files[key])

    def file(self, key, data):
        s, a = self.server, self.server.a
        with s.lock:
            wrong = a.wrong_hash and key.endswith(s.wrong[0]) and s.wrong[1] > 0
            begin, asked = 0, self.headers.get("Range")
            if asked and not a.range_ignored:
                begin = int(asked.split("=")[1].split("-")[0])
        if begin >= len(data):
            return self.send(416, Content_Range="bytes */%d" % len(data))
        if wrong:
            data = data[:-1] + bytes([data[-1] ^ 1])
        self.send_response(206 if begin else 200)
        if begin:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (begin, len(data) - 1, len(data)))
        self.send_header("Content-Length", str(len(data) - begin))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        end = len(data)
        with s.lock:
            if a.cut and key not in s.was_cut and begin + a.cut < end:
                end = begin + a.cut
                s.was_cut.add(key)
        step = max(1024, min(65536, a.slow // 10)) if a.slow else 65536
        try:
            for i in range(begin, end, step):
                self.wfile.write(data[i:min(i + step, end)])
                if a.slow:
                    time.sleep(step / a.slow)
            if wrong and end == len(data):
                with s.lock:
                    s.wrong[1] -= 1
        except (BrokenPipeError, ConnectionResetError):
            pass
        if end < len(data):
            self.close_connection = True


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--folder", default=os.path.join(ROOT, ".cache/fake-setup"))
    p.add_argument("--log")
    p.add_argument("--version", default="0.8.9")
    p.add_argument("--image", default="good", choices=["good", "bad-seal", "link"])
    p.add_argument("--engine-size", type=int, default=3 << 20)
    p.add_argument("--model-size", type=int, default=6 << 20)
    p.add_argument("--cut", type=int, default=0)
    p.add_argument("--slow", type=int, default=0)
    p.add_argument("--wrong-hash", default="")
    p.add_argument("--redirect-elsewhere", action="store_true")
    p.add_argument("--offline-after", default="")
    p.add_argument("--range-ignored", action="store_true")
    p.add_argument("--answer", type=int, default=0)
    a = p.parse_args()
    os.makedirs(a.folder, mode=0o700, exist_ok=True)
    image, bundle = build(os.path.realpath(a.folder), a.version, a.image, a.engine_size)
    with open(image, "rb") as f:
        data = f.read()
    name = f"oMLX-{a.version}-macos26-27.dmg"
    listed, files = models(a.model_size)
    files[f"jundot/omlx/releases/download/v{a.version}/{name}"] = data
    s = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    s.daemon_threads, s.a, s.lock, s.files, s.count, s.since, s.was_cut = True, a, threading.Lock(), files, 0, None, set()
    wrong, _, times = a.wrong_hash.partition(":")
    s.wrong = [".dmg" if wrong == "engine" else wrong, int(times or 1 << 30)]
    after, _, seconds = a.offline_after.partition(":")
    s.offline = (int(after or 1 << 60), float(seconds or "inf"))
    print(json.dumps({"port": s.server_address[1], "bundle": bundle, "models": listed, "engine": {
        "version": a.version, "name": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "requirement": 'identifier "app.omlx"'}}), flush=True)
    s.serve_forever()


if __name__ == "__main__":
    main()
