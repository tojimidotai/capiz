"""The real omp in the trial's box, for real.sh. Takes omp's own arguments, as if it were omp.

  boxed.py --box B --port N --trial T -- <omp's arguments>
"""
import argparse, os, signal, sys

p = argparse.ArgumentParser()
p.add_argument("--box", required=True)
p.add_argument("--port", type=int, required=True)
p.add_argument("--trial", required=True)
p.add_argument("omp", nargs="+")
a = p.parse_args()
sys.path.insert(0, a.trial + "/kit")
import box  # noqa: E402  (the trial's box.py)

project = a.omp[a.omp.index("--cwd") + 1]
# What Capiz gives to omp counts, not what the box would set in its place.
env = {k: v for k, v in os.environ.items() if k.startswith(("PI_", "CAPIZ_")) or k == "HOME"}
omp = ["-c", 'unset PI_CODING_AGENT_SESSION_DIR; cd "$1" && shift && exec "$0" "$@"', box.real(box.OMP), os.getcwd()] + a.omp
process = box.run(project, a.box, a.port, omp, program="/bin/sh", extra_env=env, natives=env["PI_NATIVES_DIR"], stdin=None, stdout=None, stderr=None)
signal.signal(signal.SIGTERM, lambda *_: process.terminate())
code = process.wait()
sys.exit(code if code >= 0 else 128 - code)
