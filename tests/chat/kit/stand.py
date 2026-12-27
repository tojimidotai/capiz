"""What the two stand-ins (fake_chat.py, fake_web.py) share: a server on 127.0.0.1 only, a log, and an end when the parent is gone."""
import json, os, select, socket, sys, threading, time


class Gone(Exception):
    """The other side closed the connection."""


class Log:
    """One JSON line per event, with `ms` since the start. Read while the server runs, so each line is written at once."""

    def __init__(self, path):
        self.file = open(path, "a", encoding="utf-8") if path else None
        self.lock, self.began = threading.Lock(), time.monotonic()

    def note(self, event, **more):
        if not self.file:
            return
        line = json.dumps(dict({"event": event, "ms": round((time.monotonic() - self.began) * 1000)}, **more), ensure_ascii=False)
        with self.lock:
            self.file.write(line + "\n")
            self.file.flush()


def listen(handle, port=0):
    """Accepts in a thread and calls handle(socket) in one thread for each connection. Never at another address than 127.0.0.1."""
    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("127.0.0.1", port))
    server.listen(64)

    def one(connection):
        try:
            connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            handle(connection)
        except (OSError, Gone, ValueError):
            pass
        finally:
            try:
                connection.close()
            except OSError:
                pass

    def accept():
        while True:
            # First wait, then take, as an event loop does. A thread that sits in accept() takes one more connection when the program is halted.
            select.select([server], [], [])
            connection, _ = server.accept()
            threading.Thread(target=one, args=(connection,), daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()
    return server.getsockname()[1]


def announce(**facts):
    """The first line. After it nothing more is printed, so nobody has to read the pipe."""
    print(json.dumps(dict(facts, pid=os.getpid())), flush=True)


def stay(parent):
    """Until the program that started this one is gone: then its place is taken by another process, mostly number 1. It can be gone already when
    this one looks for the first time."""
    while parent > 1 and os.getppid() == parent:
        time.sleep(0.2)
    os._exit(0)


def closed(connection):
    """Has the other side closed? Looks without taking anything away."""
    try:
        if not select.select([connection], [], [], 0)[0]:
            return False
        return connection.recv(1, socket.MSG_PEEK) == b""
    except (BlockingIOError, InterruptedError):
        return False
    except OSError:
        return True


def pause(connection, seconds):
    """Waits, and raises Gone as soon as the other side closes."""
    until = time.monotonic() + seconds
    while True:
        left = until - time.monotonic()
        if left <= 0:
            return
        if select.select([connection], [], [], min(left, 0.5))[0]:
            if closed(connection):
                raise Gone()
            time.sleep(min(left, 0.005))        # there are bytes nobody asked for


def fail(text):
    print(json.dumps({"error": text}), flush=True)
    sys.exit(2)
