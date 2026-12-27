"""Local models for the Stage 2 Local models page (group ``localmodels``, unit M-localmodels): the managed llama.cpp
engine, the hardware budget, the curated catalog priced for this Mac, staged (downloaded) models, the job engine
(engine install, model download with byte progress and pause/resume, quickstart, activate), eject / delete / server
on-off, the Hugging Face browser and sideloading a .gguf.

Shapes follow analysis/stage2/system-usage-localmodels-backups.md §1.5, §4 and §8.11, checked against the Hermes 1.0.7
source (``HA/`` = ``/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent``, read as text only;
``LM`` below = ``HA/hermes_cli/web_routers/local_models.py``). Every model, repo, file name, size, tag and error text
is invented for the mock (repos are made-up organisations; the engine URL is under ``.invalid``). Nothing is fetched,
downloaded, linked or written: models, assets and downloads exist only in memory, so the mock never touches a real
model cache, ``~/.hermes`` or ``~/Library``. The ``models_dir`` it reports is ``<mock home>/models`` (never created).

Local models are machine-scoped (``HA/hermes_cli/local_runtime/bootstrap.py`` 57-68): engine, models, jobs, catalog and
hardware are the same for every agent. Only ``enabled`` and ``active_model_id`` in /status come from the agent's own
config (LM 536-545, 548-581), and activate / quickstart / runtime install / server on-off write that agent's config.

Routes (the core guards run first: no Origin, one ``native-http`` ticket, every ``profile`` = the ticket home; machine-
wide routes ignore the profile otherwise). Read-only tiers (BUILD-PLAN §8.3): status, hardware, jobs, jobs/{id} are Tier
A; catalog is B1 (Hermes fetches raw.githubusercontent.com); search* is never allowed; every POST/DELETE is a write.
  GET    /api/local-models/status            {enabled, tag, configured_tag, update_available, runtime_installed,
                                             runtime_backend, server_running, server_base_url, active_model_id,
                                             loaded_models{id: loaded|loading}, loading{id: {stage, value, percent}},
                                             placement{id: {window, window_label, spilled, granted_window,
                                             granted_window_label}}, models[{id, size_bytes, size_label}], models_dir}
                                             (LM 548-581); 400 {"detail": "llama.cpp metal has no PM version pin"} with
                                             ``status-error on`` (LM 332-338, HA/hermes_cli/local_runtime/binaries.py
                                             47-51), and when no engine is installed on an ``unsupported`` machine
  GET    /api/local-models/hardware          {uma, vram_total_bytes, vram_usable_bytes, ram_total_bytes,
                                             ram_available_bytes, vram_label, gpu_name, gpu_util_percent,
                                             vram_used_bytes} (LM 600-613; Apple silicon: uma true, GPU readouts null;
                                             usable = 80% of min(pool, available), HA/hermes_cli/local_runtime/
                                             hardware.py 42, 413-418, 549-558); loaded models lower ram_available
  GET    /api/local-models/catalog           {models: [row]} (LM 681-700, rows 633-678): always id, display_name,
                                             description, native_context, native_context_label, recommended,
                                             recommended_reason (product-default | best-quality-resident |
                                             speed-gated-quality, HA/hermes_cli/local_runtime/catalog.py 304-337),
                                             downloaded, downloaded_model_id, downloaded_quant, mtp, vision, needs_engine,
                                             min_engine, fits, size_bytes, size_label, fit_summary; fitting rows add
                                             model_id, quant, quant_validated, variant_count, quant_reason, start_window,
                                             start_window_label, spilled; others add fit_detail. Priced against the
                                             PLANNING budget (capacity), so loaded models never change it.
  GET    /api/local-models/jobs              {jobs: [view]}: running/paused first (newest first), then up to 20 recent
                                             done/error (LM 1005-1012)
  GET    /api/local-models/jobs/{job_id}     view, or 404 {"detail": "job not found"} (LM 1015-1021)
         view = {job_id (12 hex), kind (runtime-install | model-download | quickstart | model-activate), target,
         model_id, status (running | paused | done | error), phase, detail, total_bytes, done_bytes, started_at, error
         [, ranges][, bytes_per_sec, eta_seconds (running only, not on the first tick after a start or resume)],
         pause_requested, can_pause, can_resume[, percent (with total_bytes)]} (LM 129-206). Phases: starting,
         installing-runtime, downloading-runtime, unpacking-runtime, verifying-runtime, downloading, restarting,
         starting-server, setting-default, done. can_pause only while running in a download phase (LM 60, 194-195).
  GET    /api/local-models/search?q=&limit=20   {hits: [{repo, downloads, likes, updated, gated}]} most downloaded
                                             first; blank q → {hits: []}; missing q → 422; limit clamped 1..50
                                             (LM 1025-1031, HA/hermes_cli/local_runtime/hf_browse.py 20-84); 502
                                             "Hugging Face search unavailable: …" with ``search down``
  GET    /api/local-models/search/files?repo=   {files: [{label, paths[], total_bytes, fit}]}: split parts grouped,
                                             mmproj/draft/MTP companions left out, largest first; fit = fits-gpu |
                                             needs-ram | too-big (size + 4 GiB vs the planning budget; hf_browse.py
                                             87-136); 502 "Could not list <repo>: …" for an unknown repo or ``search down``
  POST   /api/local-models/runtime/install?profile=  {backend?} → {job_id, backend: "metal", tag} (LM 727-754); 400
                                             unknown backend / a backend with no build for this Mac / no PM pin
  POST   /api/local-models/download          {model_id} (catalog family id = this Mac's build, or an exact variant id)
                                             → {job_id, model_id: <variant id>} | {job_id: null, already_downloaded: true,
                                             model_id}; 404 "unknown model <id>"; 409 "<name> needs llama.cpp <tag> or
                                             newer — update the engine first" / "no variant of <id> fits this machine"
                                             (LM 758-787, 404-492). No dedupe, as Hermes.
  POST   /api/local-models/download/pause    {job_id} → {ok: true, paused: bool}; 404 "unknown download job" (LM 790-800)
  POST   /api/local-models/download/resume   {job_id} → {ok: true, resumed: bool}; 404 (LM 803-809): the same job
                                             continues from the bytes it had (verified bytes are reused)
  DELETE /api/local-models/models/{model_id} {ok: true}; 404 "model not found" (LM 812-825): removes the staged model and
                                             its family's assets, bounces a running router (loaded models unload);
                                             an agent whose default it was keeps naming it (Hermes leaves config alone)
  POST   /api/local-models/quickstart?profile=  {model_id?} → {job_id, model_id, display_name, needs_runtime,
                                             needs_download, download_bytes} (LM 866-910); 409 managed install, "No
                                             automatic recommendation for this machine — …", "no catalog model fits this
                                             machine — …", "Setup is already running"; 404 unknown model; 400 no pin
  POST   /api/local-models/server            {action: stop|start} → {ok: true, action} (LM 938-954); 400 other action,
                                             409 managed / another process owns the server (``server foreign``), 502 the
                                             server could not start (no engine). Writes local_runtime.enabled for the
                                             ticket's agent (start writes it before trying, as Hermes)
  POST   /api/local-models/eject             {model_id} → {ok: true}; 409 "local server is not running" (LM 958-973)
  POST   /api/local-models/activate?profile= {model_id} → {job_id}; 409 managed, 404 "<id> is not downloaded" (LM
                                             976-1001). The job starts the server and makes the model this agent's
                                             default for new chats (no model loading: residency v2 loads on first use);
                                             without an engine it ends in error "The local server could not start — …"
  POST   /api/local-models/download-browsed  {repo, paths[]} → {job_id, model_id} | {job_id: null, already_downloaded:
                                             true, model_id}; 422 {"detail": "no .gguf files given"} (LM 1043-1063);
                                             an unknown repo or path fails inside the job (HTTP 404 from the hub)
  POST   /api/local-models/sideload          {path} (absolute, .gguf) → {ok: true, model_id[, already_present: true]};
                                             422 {"detail": "Pick a .gguf model file"} (LM 1066-1085). The mock never
                                             reads the file system: any absolute .gguf path counts as a file, unless
                                             ``sideload missing`` is set
RPC
  none: 1.0.7 has no local-model verbs (nothing under HA/tui_gateway/contracts/ names them); the page is REST-only.
Events
  none: no watcher event covers the models dir or jobs (HA/tui_gateway/change_watcher.py 900-938; system-usage-
  localmodels-backups §4.4). Pages poll /status and /jobs. An activation writes config.yaml, which no watcher reports
  (``model_catalog.changed`` follows cached catalog manifests only, change_watcher.py 701-708), so a page refetches
  ``model.options`` itself after a model-activate or quickstart job ends.
Exports
  staged_model_ids()   sorted variant ids of the staged GGUFs (agents.py's model.options adds the "Local" llamacpp
                       row from them, HA/hermes_cli/inventory.py:1188-1262).
  Soft link: a finished activate / quickstart calls ``ctx.call_optional("agents.set_model", profile, "llamacpp",
  <variant id>)``, so model.options, /api/model/info and new chats follow "Use for <agent>".
Restart
  Jobs live in gateway memory (LM 51-53): after ``--admin restart`` (a new boot_id; ``reg.on_restart``, with a lazy
  boot_id check as a fallback) /jobs is empty, a paused download is gone, the quickstart lock is free and the router
  has nothing loaded. Engine, models and server on/off stay.
Long work
  Jobs run on the core job engine (``ctx.jobs``) under their Hermes kind names, so the generic verbs work on them too:
  ``jobs hold model-download`` keeps a download on screen, ``jobs fail-next quickstart line=…`` ends one with that
  error, ``jobs manual on`` + ``jobs step model-download 3`` moves it tick by tick, ``jobs pause|resume <kind>`` act
  like the pause/resume routes. Step delays are × ``--speed``. A normal download takes 16 ticks of 0.25 s and shows
  ~46 MB/s; ``slow`` takes 60 ticks of 0.5 s and shows ~3 MB/s (shown rates and ETAs are simulated, not measured).
  A pause request shows ``pause_requested`` until the worker parks (next tick, or 0.3 s × speed).
Admin (``mock-admin "localmodels <verb> …"``)
  hardware normal|low-memory|unsupported   this Mac: 32 GB unified memory / 8 GB (only Tern 4B fits) / no usable
                                    engine build (zero budget, nothing fits, runtime install 400 "llamacpp-metal is not
                                    pinned for darwin-x86_64; …", /status and /catalog 400 while no engine is installed)
  runtime missing|installing|ready  no engine (server stops) / a runtime-install job that stays in verifying-runtime
                                    until ``runtime ready`` / the engine installed at the pin (finishes that job)
  download <model|any> slow|fail|pause-at <pct>|normal   arm the next download of that model (catalog id, variant id
                                    or browsed id, any case): slow ticks / fails at ~35% (``error=…`` sets the text) /
                                    parks itself at pct (applies to a running download of it at once) / disarm
  status-error on|off               /status, runtime install and quickstart answer 400 (no PM version pin)
  search down|ok                    the Hugging Face browser answers 502
  managed on|off                    config writes (activate, quickstart, server) answer 409 "Cannot …: this Hermes
                                    installation is managed by Homebrew. …" (HA/hermes_cli/web_routers/_common.py
                                    110-120, HA/hermes_cli/config.py 385-390)
  server on|off|foreign|own         llama-server running / stopped (unloads everything) / owned by another process
                                    (POST /server stop → 409) / ours again
  load <model> [pct]                a model resident (loaded) or loading at pct (``loading`` + ``loaded_models``)
  unload <model>|all                drop it (or everything) from memory
  update-available on|off           the installed engine is older than the pin (update_available for enabled agents)
  many <n>                          n more sideloaded models (staged list scroll checks); ``many 0`` removes them
  sideload missing|ok               the next sideload answers 422 as if the file were gone
Fixtures
  Machine (seeded): a 32 GB Apple-silicon Mac, engine llama.cpp b12940 (Metal) installed, server running; staged
  Kestrel-14B-Q6_K (loaded, 128K window), Heron-12B-Vision-Q5_K_M (+ its vision projector) and a sideloaded
  Garden-Notes-3B-Q8_0; jobs: a paused Basalt 32B download at 41% (resumes at 44%), a failed Tern 4B download
  (connection reset) and
  the finished engine install. Catalog (7 families, invented): Tern 4B, Kestrel 14B, Heron 12B Vision, Basalt 32B
  (fits at a 64K start window), Osprey 30B-A3B (recommended, speed-gated-quality; split download plus an optional
  draft model), Condor 70B (needs more memory), Petrel 9B (needs a newer engine). The Hugging Face browser knows 8
  invented repos (one gated, one with split parts and companions).
  default: local runtime off, its chat model is not local (active_model_id null).
  bumble: local runtime on, Kestrel-14B-Q6_K is its default chat model.
  Empty mode: a fresh install: no engine, no models, no jobs, server off, nothing
  enabled; the catalog, the hardware and the Hugging Face browser stay.
"""
from __future__ import annotations

import asyncio
import hashlib
import itertools
import re

from _api import Ctx, Registry, Req

GROUP = "localmodels"

GIB = 1 << 30
MIB = 1 << 20
LLAMACPP_PROVIDERS = ("llamacpp", "llama.cpp", "llama-cpp")                                    # LM 58
DOWNLOAD_PHASES = frozenset({"starting", "installing-runtime", "downloading-runtime", "downloading"})   # LM 60
SERVER_START_FAILED = "The local server could not start — check the runtime is installed"      # LM 67
NO_PIN = "llama.cpp metal has no PM version pin"                                               # binaries.py 47-51
UNSUPPORTED = ("llamacpp-metal is not pinned for darwin-x86_64; "
               "llamacpp-cpu is not pinned for darwin-x86_64")                                 # binaries.py 107-136
MANAGED_BY = "Homebrew"
PIN = "b12940"                  # invented pin (the mock's lockfile)
OLD_TAG = "b12862"              # an older installed engine (``update-available on``)
BACKEND = "metal"               # binaries.select_backend on macOS (binaries.py 54-65)
TARGET = "darwin-arm64"
KNOWN_BACKENDS = ("cuda", "vulkan", "metal", "hip", "cpu")                                     # binaries.py 20-26
UMA_HEADROOM = 0.20                                                                            # hardware.py 42
FIT_OVERHEAD = 1 * GIB          # the mock's flat runtime overhead in its (invented) fit model
FLOOR_WINDOW = 65536            # the 64K floor the catalog prices at (LM 685-690)
ROUGH_KV = 4 * GIB                                                                             # hf_browse.py 26
ENGINE_ARCHIVE = 41_943_040     # bytes of the engine download (invented)
SERVER_URL = "http://local-engine.invalid:8080/v1"   # never contacted
PAUSE_SETTLE = 0.3              # seconds (× speed) before a requested pause parks the worker
NORMAL = {"ticks": 16, "delay": 0.25, "rate": 48_496_640.0}
SLOW = {"ticks": 60, "delay": 0.5, "rate": 3_355_443.0}
QUANT_REASONS = {   # LM 616-623 (gateway text the page may show verbatim)
    "best-large-window": ("Recommended build ({quant}) — the quant class this engine is optimized for; "
                          "runs fully on your GPU with a large context window"),
    "best-fits": ("Recommended build ({quant}) — the quant class this engine is optimized for; "
                  "runs fully on your GPU"),
}
QUANT_REASON_COMPACT = "Compact build sized for this machine ({quant}) — larger than GPU memory, runs slower"
SPLIT_RE = re.compile(r"-\d{5}-of-\d{5}$")                                                    # LM 59
HF_SPLIT_RE = re.compile(r"-(\d{5})-of-(\d{5})\.gguf$", re.IGNORECASE)                         # hf_browse.py 66
HF_COMPANION_RE = re.compile(r"(?:^|[-_.])(?:mmproj|dspark|mtp|draft)(?:[-_.]|$)", re.IGNORECASE)   # hf_browse.py 67
HF_QUANT_RE = re.compile(r"(?:IQ|Q)\d[_A-Z0-9]*|F16|BF16|F32", re.IGNORECASE)                  # hf_browse.py 65

HARDWARE = {   # total and available unified memory per ``hardware`` mode
    "normal": {"ram_total": 32 * GIB, "ram_avail": 21_904_333_619},
    "low-memory": {"ram_total": 8 * GIB, "ram_avail": 3_113_851_290},
    "unsupported": {"ram_total": 0, "ram_avail": 0},
}


def _v(quant: str, files, validated: bool = False) -> dict:
    return {"quant": quant, "files": [{"path": p, "size_bytes": s} for p, s in files], "validated": validated}


def _asset(path: str, size: int, local: str, repo: str | None = None) -> dict:
    return {"path": path, "size_bytes": size, "local": local, "repo": repo}


# The curated catalog (shape of HA/hermes_cli/local_runtime/catalog.json; every name, repo and number invented).
# kv_mib_per_k = KV-cache MiB per 1K tokens of context, pleasant = decodes above the pleasant floor on this Mac.
CATALOG = [
    {"id": "tern-4b", "display_name": "Tern 4B", "description": "Small and quick; good for short tasks and smaller Macs",
     "repo": "mockhub/Tern-4B-GGUF", "n_ctx_train": 131072, "kv_mib_per_k": 24, "quality": 55, "pleasant": True,
     "recommend": True, "min_engine": "", "mtp": False,
     "variants": [_v("Q8_0", [("Tern-4B-Q8_0.gguf", 4_280_000_000)], True),
                  _v("Q4_K_M", [("Tern-4B-Q4_K_M.gguf", 2_490_000_000)], True)],
     "mmproj": None, "draft": None, "mtp_head": None},
    {"id": "kestrel-14b", "display_name": "Kestrel 14B", "description": "Steady all-rounder for everyday agent work",
     "repo": "mockhub/Kestrel-14B-GGUF", "n_ctx_train": 262144, "kv_mib_per_k": 56, "quality": 78, "pleasant": True,
     "recommend": True, "min_engine": "", "mtp": True,
     "variants": [_v("Q6_K", [("Kestrel-14B-Q6_K.gguf", 12_120_000_000)], True),
                  _v("Q4_K_M", [("Kestrel-14B-Q4_K_M.gguf", 8_990_000_000)], True)],
     "mmproj": None, "draft": None, "mtp_head": None},
    {"id": "heron-12b-vision", "display_name": "Heron 12B Vision",
     "description": "Reads screenshots and photos as well as text", "repo": "fieldlab/Heron-12B-Vision-GGUF",
     "n_ctx_train": 131072, "kv_mib_per_k": 32, "quality": 70, "pleasant": True, "recommend": True, "min_engine": "",
     "mtp": False,
     "variants": [_v("Q5_K_M", [("Heron-12B-Vision-Q5_K_M.gguf", 8_730_000_000)], True),
                  _v("Q4_K_M", [("Heron-12B-Vision-Q4_K_M.gguf", 7_300_000_000)])],
     "mmproj": _asset("mmproj-F16.gguf", 912_000_000, "mmproj-Heron-12B-Vision-F16.gguf"), "draft": None,
     "mtp_head": None},
    {"id": "basalt-32b", "display_name": "Basalt 32B",
     "description": "Strongest reasoning in the catalog; slower on most Macs", "repo": "quietquant/Basalt-32B-GGUF",
     "n_ctx_train": 131072, "kv_mib_per_k": 64, "quality": 88, "pleasant": False, "recommend": True, "min_engine": "",
     "mtp": False,
     "variants": [_v("Q4_K_M", [("Basalt-32B-Q4_K_M.gguf", 19_850_000_000)], True),
                  _v("IQ3_XXS", [("Basalt-32B-IQ3_XXS.gguf", 13_070_000_000)])],
     "mmproj": None, "draft": None, "mtp_head": None},
    {"id": "osprey-30b-a3b", "display_name": "Osprey 30B-A3B",
     "description": "Mixture-of-experts: big-model answers at small-model speed",
     "repo": "quietquant/Osprey-30B-A3B-GGUF", "n_ctx_train": 262144, "kv_mib_per_k": 16, "quality": 82,
     "pleasant": True, "recommend": True, "min_engine": "", "mtp": True,
     "variants": [_v("UD-Q4_K_XL", [("UD-Q4_K_XL/Osprey-30B-A3B-UD-Q4_K_XL-00001-of-00002.gguf", 10_740_000_000),
                                    ("UD-Q4_K_XL/Osprey-30B-A3B-UD-Q4_K_XL-00002-of-00002.gguf", 7_380_000_000)], True),
                  _v("Q3_K_M", [("Osprey-30B-A3B-Q3_K_M.gguf", 14_710_000_000)])],
     "mmproj": None,
     "draft": _asset("Osprey-Draft-0.6B-Q8_0.gguf", 639_000_000, "Osprey-Draft-0.6B-Q8_0.gguf",
                     "quietquant/Osprey-Draft-GGUF"),
     "mtp_head": None},
    {"id": "condor-70b", "display_name": "Condor 70B", "description": "Very large; needs a Mac with lots of memory",
     "repo": "quietquant/Condor-70B-GGUF", "n_ctx_train": 131072, "kv_mib_per_k": 80, "quality": 92,
     "pleasant": False, "recommend": True, "min_engine": "", "mtp": False,
     "variants": [_v("Q4_K_M", [("Condor-70B-Q4_K_M-00001-of-00002.gguf", 21_500_000_000),
                                ("Condor-70B-Q4_K_M-00002-of-00002.gguf", 21_000_000_000)], True),
                  _v("IQ2_M", [("Condor-70B-IQ2_M.gguf", 24_120_000_000)])],
     "mmproj": None, "draft": None, "mtp_head": None},
    {"id": "petrel-9b", "display_name": "Petrel 9B",
     "description": "New architecture with a very long memory; needs a newer engine", "repo": "fieldlab/Petrel-9B-GGUF",
     "n_ctx_train": 1048576, "kv_mib_per_k": 4, "quality": 66, "pleasant": True, "recommend": True,
     "min_engine": "b13020", "mtp": False,
     "variants": [_v("Q5_K_M", [("Petrel-9B-Q5_K_M.gguf", 6_870_000_000)], True)],
     "mmproj": None, "draft": None, "mtp_head": None},
]

# The Hugging Face browser's world (invented repos; ``updated`` is HF's lastModified).
HF_REPOS = {
    "mockhub/Tern-4B-GGUF": {"downloads": 182_400, "likes": 640, "updated": "2026-11-28T09:14:00.000Z", "gated": False,
                             "files": [("Tern-4B-Q8_0.gguf", 4_280_000_000), ("Tern-4B-Q4_K_M.gguf", 2_490_000_000),
                                       ("mmproj-Tern-4B-F16.gguf", 410_000_000)]},
    "mockhub/Kestrel-14B-GGUF": {"downloads": 96_210, "likes": 1_204, "updated": "2026-12-02T16:40:00.000Z",
                                 "gated": False,
                                 "files": [("Kestrel-14B-Q8_0.gguf", 15_700_000_000),
                                           ("Kestrel-14B-Q6_K.gguf", 12_120_000_000),
                                           ("Kestrel-14B-Q4_K_M.gguf", 8_990_000_000)]},
    "fieldlab/Wren-7B-Instruct-GGUF": {"downloads": 41_870, "likes": 388, "updated": "2026-10-19T11:02:00.000Z",
                                       "gated": False,
                                       "files": [("Wren-7B-Instruct-Q6_K.gguf", 5_940_000_000),
                                                 ("Wren-7B-Instruct-Q4_K_M.gguf", 4_370_000_000),
                                                 ("Wren-7B-Instruct-IQ3_M.gguf", 3_210_000_000)]},
    "fieldlab/Wren-7B-Base-GGUF": {"downloads": 8_904, "likes": 61, "updated": "2026-10-19T10:55:00.000Z",
                                   "gated": False, "files": [("Wren-7B-Base-Q4_K_M.gguf", 4_370_000_000)]},
    "quietquant/Basalt-32B-GGUF": {"downloads": 57_330, "likes": 902, "updated": "2026-12-11T08:20:00.000Z",
                                   "gated": False,
                                   "files": [("Q8_0/Basalt-32B-Q8_0-00001-of-00002.gguf", 17_600_000_000),
                                             ("Q8_0/Basalt-32B-Q8_0-00002-of-00002.gguf", 17_200_000_000),
                                             ("Basalt-32B-Q4_K_M.gguf", 19_850_000_000),
                                             ("Basalt-32B-IQ3_XXS.gguf", 13_070_000_000),
                                             ("Basalt-32B-draft-Q8_0.gguf", 520_000_000)]},
    "quietquant/Condor-70B-GGUF": {"downloads": 22_118, "likes": 415, "updated": "2026-09-30T19:45:00.000Z",
                                   "gated": True,
                                   "files": [("Condor-70B-Q4_K_M-00001-of-00002.gguf", 21_500_000_000),
                                             ("Condor-70B-Q4_K_M-00002-of-00002.gguf", 21_000_000_000),
                                             ("Condor-70B-Q2_K.gguf", 19_400_000_000)]},
    "openhouse/Lark-1B-GGUF": {"downloads": 13_550, "likes": 97, "updated": "2026-08-07T13:30:00.000Z",
                               "gated": False,
                               "files": [("Lark-1B-F16.gguf", 2_480_000_000), ("Lark-1B-Q8_0.gguf", 1_320_000_000),
                                         ("README.md", 4_100)]},
    "openhouse/Kestrel-14B-Abliterated-GGUF": {"downloads": 3_207, "likes": 44, "updated": "2026-12-14T21:05:00.000Z",
                                               "gated": False,
                                               "files": [("Kestrel-14B-Abliterated-Q4_K_M.gguf", 8_990_000_000)]},
}

_SEQ = itertools.count(1)   # job ids stay unique for the life of the mock process (also across reset/restart)


# ── small helpers ─────────────────────────────────────────────────────────────────────────────

def _human_gb(n: float) -> str:          # LM 101-102
    return f"{n / GIB:.1f} GB"


def _k_label(tokens: int) -> str:        # LM 105-106
    return f"{tokens // 1024}K"


def _model_id_for(path: str) -> str:     # LM 379-381: a staged file's variant id (split suffix stripped)
    stem = path.rsplit("/", 1)[-1]
    stem = stem[:-5] if stem.lower().endswith(".gguf") else stem
    return SPLIT_RE.sub("", stem)


def _vid(variant: dict) -> str:
    return _model_id_for(variant["files"][0]["path"])


def _vsize(variant: dict) -> int:
    return sum(f["size_bytes"] for f in variant["files"])


def _entry(entry_id: str) -> dict | None:
    return next((e for e in CATALOG if e["id"] == entry_id), None)


def _find_variant(model_id: str):
    """catalog.find_entry_for_model (catalog.py 450-456)."""
    for e in CATALOG:
        for v in e["variants"]:
            if _vid(v) == model_id:
                return e, v
    return None


def _assets(entry: dict, *, with_draft: bool) -> list[dict]:
    keys = ("mmproj", "draft", "mtp_head") if with_draft else ("mmproj", "mtp_head")
    return [entry[k] for k in keys if entry.get(k)]


def _download_total(entry: dict, variant: dict) -> int:   # catalog.py 196-197: files + every asset
    return _vsize(variant) + sum(a["size_bytes"] for a in _assets(entry, with_draft=True))


def _managed_message(action: str) -> str:   # config.py 385-390, whitespace collapsed by _common.py 119-120
    return (f"Cannot {action}: this Hermes installation is managed by {MANAGED_BY}. "
            "Use your package manager to upgrade or reinstall Hermes.")


def _job_id(kind: str) -> str:
    return hashlib.sha1(f"localmodels/{kind}/{next(_SEQ)}".encode()).hexdigest()[:12]


def _g(ctx: Ctx) -> dict:
    return ctx.global_state()


def _prof_state(ctx: Ctx, name: str):
    prof = ctx.profile(name) if name else None
    return ctx.state(prof) if prof is not None else None


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """The machine: engine, staged models and assets, server, residency, jobs and scenario switches."""
    old = ctx.global_state()
    if old:   # reset / empty: stop the old jobs' workers so they never touch the new state
        for rec in old.get("jobs", {}).values():
            _cancel_engine(ctx, rec)
    g = {"boot": ctx.gateway_state()["boot_id"], "hardware": "normal", "status_error": False, "search_down": False,
         "managed": False, "sideload_missing": False, "plans": {}, "quickstart": None,
         "runtime": {"installed": False, "tag": None}, "server": {"running": False, "foreign": False},
         "staged": {}, "assets": [], "loaded": {}, "loading": {}, "placement": {}, "jobs": {}}
    if empty:
        return g
    t0 = ctx.t0
    g["runtime"] = {"installed": True, "tag": PIN}
    g["server"]["running"] = True
    for vid, size, src in (("Kestrel-14B-Q6_K", 12_120_000_000, "catalog"),
                           ("Heron-12B-Vision-Q5_K_M", 8_730_000_000, "catalog"),
                           ("Garden-Notes-3B-Q8_0", 3_410_000_000, "sideload")):
        g["staged"][vid] = {"id": vid, "size_bytes": size, "source": src}
    g["assets"] = ["mmproj-Heron-12B-Vision-F16.gguf"]
    g["loaded"] = {"Kestrel-14B-Q6_K": "loaded"}
    g["placement"] = {"Kestrel-14B-Q6_K": {"window": 131072, "window_label": "128K", "spilled": False,
                                           "granted_window": 131072, "granted_window_label": "128K"}}
    # Jobs this gateway process already ran (newest first after sorting): a paused Basalt download at 41%, a failed
    # Tern download and the finished engine install.
    basalt = _entry("basalt-32b")
    paused = _new_rec("model-download", "Basalt 32B (Q4_K_M)", "basalt-32b", "bumble", resumable=True,
                      started_at=t0 - 900, job_id="b4517e0c2a91")
    paused.update(_variant="Basalt-32B-Q4_K_M", _keys=["basalt-32b", "basalt-32b-q4_k_m"], _rate=NORMAL["rate"])
    paused["_steps"] = _download_steps(basalt, basalt["variants"][0], NORMAL)
    total = _vsize(basalt["variants"][0])
    pos = max(i for i, (_, op) in enumerate(paused["_steps"])
              if op.get("tick") and op["set"]["done_bytes"] <= 0.41 * total)   # resumes at the next tick (44%)
    for _, op in paused["_steps"][:pos + 1]:
        paused.update(op.get("set", {}))
    paused.update(status="paused", done_bytes=total * 41 // 100, _pos=pos + 1)
    tern = _new_rec("model-download", "Tern 4B (Q8_0)", "tern-4b", "default", resumable=True, started_at=t0 - 3600,
                    job_id="7e2d91c40b35")
    tern.update(status="error", phase="downloading", detail="Downloading Tern 4B", total_bytes=4_280_000_000,
                done_bytes=1_198_400_000, ranges={},
                error="download of Tern-4B-Q8_0.gguf failed after 3 attempts: connection reset by peer")
    engine = _new_rec("runtime-install", f"llama.cpp {PIN} ({BACKEND})", None, "default", resumable=True,
                      started_at=t0 - 7200, job_id="e1a0c7f3d256")
    engine.update(status="done", phase="done", detail=f"llama.cpp {PIN} ready ({BACKEND})", total_bytes=ENGINE_ARCHIVE,
                  done_bytes=ENGINE_ARCHIVE, ranges={})
    for rec in (paused, tern, engine):
        g["jobs"][rec["job_id"]] = rec
    return g


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """The agent's own config: ``local_runtime.enabled`` and its main model (LM 536-545)."""
    if not empty and profile.name == "bumble":
        return {"enabled": True, "model": {"provider": "llamacpp", "default": "Kestrel-14B-Q6_K"}}
    return {"enabled": False, "model": None}


def _sync(ctx: Ctx) -> dict:
    """A new boot_id means the gateway restarted: in-memory jobs, the quickstart lock and residency are gone."""
    g = _g(ctx)
    boot = ctx.gateway_state()["boot_id"]
    if g["boot"] != boot:
        for rec in g["jobs"].values():
            _cancel_engine(ctx, rec)
        dropped = len(g["jobs"])
        g["jobs"].clear()
        g["quickstart"] = None
        g["loaded"].clear()
        g["loading"].clear()
        g["placement"].clear()
        g["boot"] = boot
        ctx.log("NOTE", "gateway restarted: local-model jobs forgotten", jobs=dropped)
    return g


# ── budget, catalog and fit (an invented model of catalog.select_variant / recommended_entry) ───

def _budget(g: dict, *, planning: bool) -> dict:
    hw = HARDWARE[g["hardware"]]
    pool = hw["ram_total"]
    base = pool if planning else min(pool, _ram_available(g))
    return {"usable": max(0, int(base * (1 - UMA_HEADROOM))), "total": pool}


def _ram_available(g: dict) -> int:
    hw = HARDWARE[g["hardware"]]
    if not hw["ram_total"]:
        return 0
    resident = sum(g["staged"].get(m, {}).get("size_bytes", 0) for m, s in g["loaded"].items() if s == "loaded")
    return max(GIB, hw["ram_avail"] - resident)


def _need(entry: dict, variant: dict, window: int) -> int:
    weights = _vsize(variant) + sum(a["size_bytes"] for a in _assets(entry, with_draft=False))
    return weights + entry["kv_mib_per_k"] * MIB * (window // 1024) + FIT_OVERHEAD


def _select_variant(entry: dict, budget: dict):
    """The best build that runs fully in memory at the 64K floor, with the largest start window that fits."""
    for variant in entry["variants"]:
        if _need(entry, variant, FLOOR_WINDOW) > budget["usable"]:
            continue
        window = entry["n_ctx_train"]
        while window > FLOOR_WINDOW and _need(entry, variant, window) > budget["usable"]:
            window //= 2
        window = max(window, FLOOR_WINDOW)
        return {"variant": variant, "window": window,
                "reason_key": "best-large-window" if window >= 131072 else "best-fits"}
    return None


def _runtime_target(ctx: Ctx, requested: str | None = None) -> tuple[str, str]:
    """LM 332-338: (pinned tag, backend), else 400 with the resolution error."""
    g = _g(ctx)
    backend = requested or "auto"
    if backend != "auto" and backend not in KNOWN_BACKENDS:
        raise ctx.http_error(400, f"unknown backend {backend}")
    if g["hardware"] == "unsupported":
        raise ctx.http_error(400, UNSUPPORTED if backend == "auto"
                             else f"llamacpp-{backend} is not pinned for darwin-x86_64")
    if backend not in ("auto", BACKEND):
        raise ctx.http_error(400, f"llamacpp-{backend} is not pinned for {TARGET}")
    if g["status_error"]:
        raise ctx.http_error(400, NO_PIN)
    return PIN, BACKEND


def _engine_too_old(ctx: Ctx, min_engine: str) -> bool:   # LM 341-347
    if not min_engine:
        return False
    rt = _g(ctx)["runtime"]
    tag = rt["tag"] if rt["installed"] else _runtime_target(ctx)[0]
    return int(tag.removeprefix("b")) < int(min_engine.removeprefix("b"))


def _recommended(ctx: Ctx, budget: dict):
    """recommended_entry (catalog.py 304-337): quality among resident entries above the pleasant floor."""
    pool = [e for e in CATALOG if e["recommend"] and not _engine_too_old(ctx, e["min_engine"])]
    fitting = [e for e in pool if _select_variant(e, budget) is not None]
    pleasant = [e for e in fitting if e["pleasant"]]
    if not pleasant:
        return None, None
    pick = max(pleasant, key=lambda e: (e["quality"], -_vsize(e["variants"][0])))
    gated = any(e["quality"] > pick["quality"] for e in fitting)
    return pick, ("speed-gated-quality" if gated else "best-quality-resident")


def _installed(g: dict, entry: dict, variant: dict, *, with_draft: bool = False) -> bool:
    """LM 626-630 (catalog: the draft is optional) and 769 (download: the whole plan, draft included)."""
    have = set(g["assets"])
    return _vid(variant) in g["staged"] and all(a["local"] in have for a in _assets(entry, with_draft=with_draft))


def _catalog_row(ctx: Ctx, entry: dict, budget: dict, rec_id, rec_reason) -> dict:
    """LM 633-678, key order kept."""
    g = _g(ctx)
    choice = _select_variant(entry, budget)
    dl = next((v for v in entry["variants"] if _installed(g, entry, v)), None)
    row = {"id": entry["id"], "display_name": entry["display_name"], "description": entry["description"],
           "native_context": entry["n_ctx_train"], "native_context_label": _k_label(entry["n_ctx_train"]),
           "recommended": entry["id"] == rec_id, "recommended_reason": rec_reason if entry["id"] == rec_id else None,
           "downloaded": dl is not None, "downloaded_model_id": _vid(dl) if dl else None,
           "downloaded_quant": dl["quant"] if dl else None, "mtp": entry["mtp"], "vision": entry["mmproj"] is not None,
           "needs_engine": _engine_too_old(ctx, entry["min_engine"]), "min_engine": entry["min_engine"] or None}
    if choice is None:
        smallest = min(entry["variants"], key=_vsize)
        total = _download_total(entry, smallest)
        row.update({"fits": False, "size_bytes": total, "size_label": _human_gb(total),
                    "fit_summary": "Needs more memory than this machine has",
                    "fit_detail": (f"even the most compact build ({smallest['quant']}, {_human_gb(total)}) "
                                   "exceeds GPU + system memory")})
        return row
    variant, window = choice["variant"], choice["window"]
    total = _download_total(entry, variant)
    row.update({"fits": True, "model_id": _vid(variant), "quant": variant["quant"],
                "quant_validated": variant["validated"], "size_bytes": total, "size_label": _human_gb(total),
                "variant_count": len(entry["variants"]),
                "quant_reason": QUANT_REASONS.get(choice["reason_key"], QUANT_REASON_COMPACT).format(
                    quant=variant["quant"])})
    row.update(start_window=window, start_window_label=_k_label(window), spilled=False)
    if window >= entry["n_ctx_train"]:
        row["fit_summary"] = f"runs at its full {row['native_context_label']} context"
    else:
        row["fit_summary"] = (f"starts at {row['start_window_label']} and grows toward {row['native_context_label']} "
                              "as you use it")
    return row


# ── jobs ──────────────────────────────────────────────────────────────────────────────────────

def _new_rec(kind: str, target: str, model_id, profile: str | None, *, resumable: bool, started_at: float,
             job_id: str | None = None) -> dict:
    """LM 129-140 plus the mock's private fields (``_``-prefixed, never in a view)."""
    return {"job_id": job_id or _job_id(kind), "kind": kind, "target": target, "model_id": model_id,
            "status": "running", "phase": "starting", "detail": "", "total_bytes": None, "done_bytes": 0,
            "started_at": started_at, "error": None,
            "_profile": profile, "_resumable": resumable, "_steps": [], "_pos": 0, "_engine": None, "_applied": 0,
            "_seg_base": 0, "_seg_ticks": 0, "_pause_req": False, "_pause_at": None, "_rate": NORMAL["rate"],
            "_exit": 0, "_error": None, "_variant": None, "_keys": [], "_assets": [], "_lock": False}


def _view(rec: dict) -> dict:
    """LM 188-206."""
    out = {k: v for k, v in rec.items() if not k.startswith("_")}
    running = out["status"] == "running"
    out["pause_requested"] = bool(rec["_pause_req"] and running)
    out["can_pause"] = bool(rec["_resumable"] and running and out["phase"] in DOWNLOAD_PHASES
                            and not out["pause_requested"])
    out["can_resume"] = out["status"] == "paused" and rec["_resumable"]
    if out["total_bytes"]:
        out["percent"] = min(100, round(out["done_bytes"] / out["total_bytes"] * 100))
    if not running:
        out.pop("bytes_per_sec", None)
        out.pop("eta_seconds", None)
    return out


def _bytes_leg(total: int, done0: int, pace: dict, phase: str, detail: str, *, reset: bool = False,
               effect_at_end=None) -> list:
    first = {"phase": phase, "detail": detail}
    if reset:
        first.update(done_bytes=0, total_bytes=None, ranges={})
    steps = [(0.1, {"set": first})]
    for i in range(1, pace["ticks"] + 1):
        op = {"set": {"done_bytes": done0 + (total - done0) * i // pace["ticks"], "total_bytes": total, "ranges": {}},
              "tick": True}
        if i == pace["ticks"] and effect_at_end:
            op["effect"] = list(effect_at_end)
        steps.append((pace["delay"], op))
    return steps


def _runtime_steps(*, hold: bool = False) -> list:
    """LM 703-724 (engine install with its own byte progress) — the leg quickstart reuses (LM 887-889)."""
    steps = [(0.15, {"set": {"phase": "installing-runtime", "detail": "Preparing the pinned local engine"}})]
    steps += _bytes_leg(ENGINE_ARCHIVE, 0, {"ticks": 5, "delay": 0.2}, "downloading-runtime",
                        "Downloading the local engine")
    steps.append((0.2, {"set": {"phase": "unpacking-runtime", "detail": "Unpacking the local engine"}}))
    steps.append((0.2, {"set": {"phase": "verifying-runtime", "detail": "Verifying the local engine"}}))
    if hold:
        steps.append((3600.0, {}))
    steps[-1] = (steps[-1][0], dict(steps[-1][1], effect=["runtime"]))
    return steps


def _download_steps(entry: dict, variant: dict, pace: dict, *, reset: bool = False) -> list:
    """LM 452-466: the required files (variant + vision projector / MTP head), then the optional draft."""
    label = entry["display_name"]
    required = _vsize(variant) + sum(a["size_bytes"] for a in _assets(entry, with_draft=False))
    steps = _bytes_leg(required, 0, pace, "downloading", f"Downloading {label}", reset=reset, effect_at_end=["staged"])
    if entry.get("draft"):
        steps += _bytes_leg(entry["draft"]["size_bytes"], 0, pace, "downloading",
                            "Downloading the draft model that speeds up generation", reset=True,
                            effect_at_end=["draft"])
    return steps


def _fail_cut(steps: list, error: str) -> list:
    """Stop at ~35% of the byte ticks with the downloader's error (the job then ends status error)."""
    ticks = [i for i, (_, op) in enumerate(steps) if op.get("tick")]
    cut = ticks[max(0, int(len(ticks) * 0.35) - 1)] + 1 if ticks else len(steps)
    return steps[:cut] + [(0.1, {"error": error})]


def _take_plan(g: dict, keys) -> dict:
    plan: dict = {}
    for key in [*keys, "any", "*"]:
        plan.update(g["plans"].pop(str(key).lower(), {}))
    return plan


def _start(ctx: Ctx, rec: dict) -> None:
    """Run the steps from ``_pos`` as one worker segment on the core job engine (kind = the Hermes kind)."""
    g = _g(ctx)
    g["jobs"][rec["job_id"]] = rec
    base = rec["_pos"]
    seg = [(d, op) for d, op in rec["_steps"][base:]]
    rec["_seg_base"], rec["_applied"], rec["_seg_ticks"] = base, 0, 0
    jid = rec["job_id"]
    job = ctx.jobs.start(rec["kind"], rec["_profile"] or ctx.host, seg, exit_code=rec["_exit"],
                         on_change=lambda j: _on_change(ctx, jid, seg, j))
    rec["_engine"] = job.id


def _cancel_engine(ctx: Ctx, rec: dict) -> None:
    eng = rec.get("_engine")
    rec["_engine"] = None
    job = ctx.jobs.get(eng) if eng else None
    if job is not None and job.running:
        job.cancel()


def _on_change(ctx: Ctx, jid: str, seg: list, job) -> None:
    g = _g(ctx)
    rec = g["jobs"].get(jid) if g else None
    if rec is None or rec.get("_engine") != job.id:
        return   # a stale worker (reset, restart, a job already settled by hand)
    while rec["_applied"] < min(job.step, len(seg)):
        op = seg[rec["_applied"]][1]
        rec["_applied"] += 1
        rec["_pos"] = rec["_seg_base"] + rec["_applied"]
        _apply(ctx, rec, op)
    state = job.state
    if state == "running":
        if rec["status"] == "paused":           # resumed from outside (``jobs resume``)
            rec.update(status="running", error=None, _seg_ticks=0)
        if rec["_pause_at"] is not None and rec["total_bytes"] and \
                rec["done_bytes"] * 100 >= rec["_pause_at"] * rec["total_bytes"]:
            rec["_pause_at"] = None
            rec["_pause_req"] = True
        if rec["_pause_req"]:
            job.pause()                          # parks before its next step (the nested callback marks it)
    elif state == "paused":
        if rec["status"] == "running":
            rec.update(status="paused", _pause_req=False)
            rec.pop("bytes_per_sec", None)
            rec.pop("eta_seconds", None)
            ctx.log("NOTE", f"local-model job {jid} paused", job_kind=rec["kind"], percent=_view(rec).get("percent"))
    elif state == "done":
        _settle(ctx, rec, "done")
    elif state == "failed":
        rec["error"] = rec["_error"] or (job.lines[-1] if job.lines else f"{rec['kind']} failed (exit {job.exit_code})")
        _settle(ctx, rec, "error")
    elif state == "cancelled" and rec["status"] in ("running", "paused"):
        rec["error"] = "cancelled"
        _settle(ctx, rec, "error")


def _settle(ctx: Ctx, rec: dict, status: str) -> None:
    g = _g(ctx)
    rec.update(status=status, _pause_req=False, _pause_at=None, _engine=None)
    rec.pop("bytes_per_sec", None)
    rec.pop("eta_seconds", None)
    if rec["_lock"] and g["quickstart"] == rec["job_id"]:
        g["quickstart"] = None
    ctx.log("NOTE", f"local-model job {rec['job_id']} {status}", job_kind=rec["kind"])


def _apply(ctx: Ctx, rec: dict, op: dict) -> None:
    g = _g(ctx)
    for key, value in (op.get("set") or {}).items():
        rec[key] = value
    if op.get("tick"):
        rec["_seg_ticks"] += 1
        if rec["_seg_ticks"] >= 2 and rec["total_bytes"]:   # one sample is not a rate (LM 145-162)
            rec["bytes_per_sec"] = rec["_rate"]
            rec["eta_seconds"] = max(0, round(max(0, rec["total_bytes"] - rec["done_bytes"]) / rec["_rate"]))
        else:
            rec.pop("bytes_per_sec", None)
            rec.pop("eta_seconds", None)
    if op.get("error"):
        rec["_error"] = op["error"]
    for effect in op.get("effect") or []:
        _effect(ctx, g, rec, effect)


def _effect(ctx: Ctx, g: dict, rec: dict, effect: str) -> None:
    pst = _prof_state(ctx, rec["_profile"])
    if effect == "runtime":
        g["runtime"] = {"installed": True, "tag": PIN}
    elif effect == "unload-all":
        _unload_all(g)
    elif effect == "staged":
        vid = rec["_variant"]
        hit = _find_variant(vid)
        size = _vsize(hit[1]) if hit else rec.get("_size", 0)
        g["staged"][vid] = {"id": vid, "size_bytes": size, "source": "catalog" if hit else "browsed"}
        for local in rec["_assets"]:
            if local not in g["assets"]:
                g["assets"].append(local)
        _refresh_router(g)                       # LM 778-780: a running router rescans (bounce)
    elif effect == "draft":
        hit = _find_variant(rec["_variant"])
        if hit and hit[0].get("draft") and hit[0]["draft"]["local"] not in g["assets"]:
            g["assets"].append(hit[0]["draft"]["local"])
    elif effect == "server":
        if g["runtime"]["installed"]:
            g["server"]["running"] = True
    elif effect == "enable" and pst is not None:
        pst["enabled"] = True
    elif effect == "default" and pst is not None:
        pst["model"] = {"provider": "llamacpp", "default": rec["_variant"]}
        try:   # a soft link: agents.py owns the model the picker and /api/model/info show
            ctx.call_optional("agents.set_model", rec["_profile"], "llamacpp", rec["_variant"], default=None)
        except Exception as exc:   # never let another module's export stop this job
            ctx.log("WARN", f"agents.set_model failed: {type(exc).__name__}")
        ctx.log("NOTE", "local model is now the default for new chats", profile=rec["_profile"])


def _unload_all(g: dict) -> None:
    for key in ("loaded", "loading", "placement"):
        g[key].clear()


def _refresh_router(g: dict) -> None:
    """bootstrap.refresh_local_runtime (LM 289-292): a running router is bounced, so nothing stays loaded."""
    if g["server"]["running"]:
        _unload_all(g)


async def _settle_pause(ctx: Ctx, jid: str, engine_id: str) -> None:
    await ctx.sleep(PAUSE_SETTLE)
    g = _g(ctx)
    rec = g["jobs"].get(jid) if g else None
    if rec is None or not rec["_pause_req"] or rec["_engine"] != engine_id:
        return
    job = ctx.jobs.get(engine_id)
    if job is not None and job.state == "running":
        job.pause()


def _request_pause(ctx: Ctx, rec: dict) -> bool:
    view = _view(rec)
    if not view["can_pause"]:
        return False
    rec["_pause_req"] = True
    if rec["_engine"]:
        asyncio.ensure_future(_settle_pause(ctx, rec["job_id"], rec["_engine"]))
    return True


def _resume(ctx: Ctx, rec: dict) -> bool:
    if rec["status"] != "paused" or not rec["_resumable"]:
        return False
    rec.update(status="running", error=None, _seg_ticks=0, _pause_req=False)
    job = ctx.jobs.get(rec["_engine"]) if rec["_engine"] else None
    if job is not None and job.state == "paused":
        job.resume()
    else:
        _start(ctx, rec)
    return True


def _running_for(g: dict, key: str) -> dict | None:
    key = key.lower()
    for rec in g["jobs"].values():
        if rec["status"] in ("running", "paused") and rec["kind"] in ("model-download", "quickstart") and \
                (key in ("any", "*") or key in rec["_keys"]):
            return rec
    return None


def _model_job(ctx: Ctx, req: Req, kind: str, target: str, job_model_id, entry, variant, *, steps_before=None,
               steps_after=None, reset: bool = False, browsed=None) -> dict:
    """A job that downloads one model (download, quickstart's download leg, download-browsed)."""
    g = _g(ctx)
    keys = [str(job_model_id).lower()]
    if variant is not None:
        keys.append(_vid(variant).lower())
    if browsed is not None:
        keys.append(browsed["model_id"].lower())
    plan = _take_plan(g, keys)
    pace = SLOW if plan.get("slow") else NORMAL
    rec = _new_rec(kind, target, job_model_id, req.profile.name, resumable=True, started_at=ctx.now())
    rec.update(_keys=keys, _rate=pace["rate"], _pause_at=plan.get("pause_at"))
    steps = list(steps_before or [])
    if browsed is not None:
        rec["_variant"], rec["_size"] = browsed["model_id"], browsed["total"]
        if browsed["total"] is None:     # the hub answers 404 for a path it does not have
            steps += [(0.1, {"set": {"phase": "downloading", "detail": f"Downloading {browsed['model_id']}"}}),
                      (0.15, {"error": f"Could not download {browsed['missing']}: HTTP Error 404: Not Found"})]
            rec["_exit"] = 1
        else:
            steps += _bytes_leg(browsed["total"], 0, pace, "downloading", f"Downloading {browsed['model_id']}",
                                reset=reset, effect_at_end=["staged"])
    elif entry is not None and variant is not None:
        rec["_variant"] = _vid(variant)
        rec["_assets"] = [a["local"] for a in _assets(entry, with_draft=False)]
        steps += _download_steps(entry, variant, pace, reset=reset)
    if plan.get("fail") and rec["_exit"] == 0:
        steps = _fail_cut(steps, plan["fail"])
        rec["_exit"] = 1
    elif steps_after and rec["_exit"] == 0:
        steps += steps_after
    rec["_steps"] = steps
    _start(ctx, rec)
    return rec


# ── admin ─────────────────────────────────────────────────────────────────────────────────────

ADMIN_USAGE = ("localmodels hardware normal|low-memory|unsupported | runtime missing|installing|ready | "
               "download <model|any> slow|fail|pause-at <pct>|normal [error=…] | status-error on|off | "
               "search down|ok | managed on|off | server on|off|foreign|own | load <model> [pct] | "
               "unload <model>|all | update-available on|off | many <n> | sideload missing|ok")


def _onoff(args, verb):
    if len(args) != 2 or args[1] not in ("on", "off"):
        raise ValueError(f"localmodels {verb} on|off")
    return args[1] == "on"


def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    g = _sync(ctx)
    verb = args[0] if args else ""
    if verb == "hardware" and len(args) == 2 and args[1] in HARDWARE:
        g["hardware"] = args[1]
        return {"hardware": args[1], "budget": _budget(g, planning=True)}
    if verb == "runtime" and len(args) == 2 and args[1] in ("missing", "installing", "ready"):
        if args[1] == "missing":
            g["runtime"] = {"installed": False, "tag": None}
            g["server"]["running"] = False
            _unload_all(g)
            return {"runtime": g["runtime"], "server_running": False}
        if args[1] == "installing":
            rec = _new_rec("runtime-install", f"llama.cpp {PIN} ({BACKEND})", None, ctx.host.name, resumable=True,
                           started_at=ctx.now())
            rec["_steps"] = _runtime_steps(hold=True) + [
                (0.1, {"set": {"phase": "done", "detail": f"llama.cpp {PIN} ready ({BACKEND})"}})]
            _start(ctx, rec)
            return {"job_id": rec["job_id"], "runtime": g["runtime"]}
        finished = []
        for rec in list(g["jobs"].values()):
            if rec["kind"] == "runtime-install" and rec["status"] in ("running", "paused"):
                _cancel_engine(ctx, rec)
                rec.update(phase="done", detail=f"llama.cpp {PIN} ready ({BACKEND})")
                if rec["total_bytes"]:
                    rec["done_bytes"] = rec["total_bytes"]
                _settle(ctx, rec, "done")
                finished.append(rec["job_id"])
        g["runtime"] = {"installed": True, "tag": PIN}
        return {"runtime": g["runtime"], "finished": finished}
    if verb == "download" and len(args) >= 3:
        key, mode = args[1].lower(), args[2]
        if mode == "normal" and len(args) == 3:
            return {"disarmed": key, "plan": g["plans"].pop(key, {})}
        if mode == "slow" and len(args) == 3:
            g["plans"].setdefault(key, {})["slow"] = True
            return {"armed": key, "plan": g["plans"][key]}
        if mode == "fail" and len(args) == 3:
            text = kw.get("error") or "download failed after 3 attempts: connection reset by peer"
            g["plans"].setdefault(key, {})["fail"] = text
            return {"armed": key, "plan": g["plans"][key]}
        if mode == "pause-at" and len(args) == 4:
            pct = max(1, min(99, int(args[3])))
            live = _running_for(g, key)
            if live is not None and live["status"] == "running":
                live["_pause_at"] = pct
                return {"applied_to": live["job_id"], "pause_at": pct}
            g["plans"].setdefault(key, {})["pause_at"] = pct
            return {"armed": key, "plan": g["plans"][key]}
    if verb == "status-error":
        g["status_error"] = _onoff(args, verb)
        return {"status_error": g["status_error"]}
    if verb == "search" and len(args) == 2 and args[1] in ("down", "ok"):
        g["search_down"] = args[1] == "down"
        return {"search_down": g["search_down"]}
    if verb == "managed":
        g["managed"] = _onoff(args, verb)
        return {"managed": g["managed"]}
    if verb == "server" and len(args) == 2 and args[1] in ("on", "off", "foreign", "own"):
        if args[1] == "on":
            if not g["runtime"]["installed"]:
                raise ValueError("server on needs an installed engine (localmodels runtime ready)")
            g["server"]["running"] = True
        elif args[1] == "off":
            g["server"]["running"] = False
            _unload_all(g)
        else:
            g["server"]["foreign"] = args[1] == "foreign"
        return {"server": dict(g["server"])}
    if verb == "load" and len(args) in (2, 3):
        model = args[1]
        if model not in g["staged"]:
            raise ValueError(f"{model} is not staged (known: {', '.join(sorted(g['staged']))})")
        if not g["server"]["running"]:
            raise ValueError("the local server is not running (localmodels server on)")
        pct = max(0, min(100, int(args[2]))) if len(args) == 3 else 100
        if pct >= 100:
            g["loaded"][model] = "loaded"
            g["loading"].pop(model, None)
            g["placement"][model] = {"window": FLOOR_WINDOW, "window_label": _k_label(FLOOR_WINDOW), "spilled": False,
                                     "granted_window": FLOOR_WINDOW, "granted_window_label": _k_label(FLOOR_WINDOW)}
        else:
            g["loaded"][model] = "loading"
            g["loading"][model] = {"stage": "load", "value": round(pct / 100, 2), "percent": pct}
            g["placement"][model] = {"window": FLOOR_WINDOW, "window_label": _k_label(FLOOR_WINDOW), "spilled": False}
        return {"loaded_models": dict(g["loaded"]), "loading": dict(g["loading"])}
    if verb == "unload" and len(args) == 2:
        targets = list(g["loaded"]) if args[1] == "all" else [args[1]]
        for m in targets:
            for key in ("loaded", "loading", "placement"):
                g[key].pop(m, None)
        return {"loaded_models": dict(g["loaded"])}
    if verb == "update-available":
        on = _onoff(args, verb)
        if not g["runtime"]["installed"]:
            raise ValueError("update-available needs an installed engine (localmodels runtime ready)")
        g["runtime"]["tag"] = OLD_TAG if on else PIN
        return {"runtime": dict(g["runtime"])}
    if verb == "many" and len(args) == 2:
        n = max(0, min(500, int(args[1])))
        for vid in [m for m, row in g["staged"].items() if row.get("source") == "many"]:
            g["staged"].pop(vid)
        rng = ctx.rng("many")
        words = ["Moss", "Quill", "Ember", "Fjord", "Lumen", "Pebble", "Sorrel", "Tundra"]
        for i in range(n):
            vid = f"{rng.choice(words)}-{rng.choice([1, 3, 7, 8, 13])}B-Extra-{i:03d}-Q4_K_M"
            g["staged"][vid] = {"id": vid, "size_bytes": 900_000_000 + rng.randrange(0, 12_000) * 1_000_000,
                                "source": "many"}
        return {"models": len(g["staged"])}
    if verb == "sideload" and len(args) == 2 and args[1] in ("missing", "ok"):
        g["sideload_missing"] = args[1] == "missing"
        return {"sideload_missing": g["sideload_missing"]}
    raise ValueError(ADMIN_USAGE)


def _renamed(ctx: Ctx, profile, old: str) -> None:
    g = _g(ctx)
    for rec in (g or {}).get("jobs", {}).values():
        if rec["_profile"] == old:
            rec["_profile"] = profile.name


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def _body_str(ctx: Ctx, body: dict, key: str, *, required: bool = True):
    if key not in body or (body[key] is None and not required):
        if required:
            raise ctx.http_422(("body", key), "Field required", type="missing")
        return None
    if not isinstance(body[key], str):
        raise ctx.http_422(("body", key), "Input should be a valid string", type="string_type")
    return body[key]


def _require_unmanaged(ctx: Ctx, action: str) -> None:
    if _g(ctx)["managed"]:
        raise ctx.http_error(409, _managed_message(action))


def staged_model_ids(ctx: Ctx) -> list:
    """Export ``localmodels.staged_model_ids``: ``staged_model_ids()`` (HA/hermes_cli/local_runtime/bootstrap.py:142),
    the variant ids of the downloaded GGUFs."""
    return sorted(_sync(ctx)["staged"])


def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("staged_model_ids", staged_model_ids)
    reg.on_profile_renamed(_renamed)
    reg.on_restart(_sync)               # in-memory jobs end with the old process

    @reg.rest("GET", "/api/local-models/status")
    def status(ctx: Ctx, req: Req):
        """LM 548-581. ``enabled`` / ``active_model_id`` are the ticket agent's config (LM 536-545); the rest is
        machine-wide. The configured tag of a missing engine comes from ``_runtime_target`` (400 without a pin)."""
        g = _sync(ctx)
        if g["status_error"]:
            raise ctx.http_error(400, NO_PIN)
        pst = ctx.state(req.profile)
        rt = g["runtime"]
        if rt["installed"]:
            backend, configured, tag = BACKEND, PIN, rt["tag"]
        else:
            backend, configured = None, _runtime_target(ctx)[0]
            tag = configured
        running = g["server"]["running"]
        model = pst["model"] or {}
        active = model.get("default") if str(model.get("provider", "")).lower() in LLAMACPP_PROVIDERS else None
        return {
            "enabled": bool(pst["enabled"]), "tag": tag, "configured_tag": configured,
            "update_available": bool(pst["enabled"] and rt["installed"] and tag != PIN),
            "runtime_installed": backend is not None, "runtime_backend": backend,
            "server_running": running, "server_base_url": SERVER_URL if running else None,
            "active_model_id": active, "loaded_models": dict(g["loaded"]) if running else {},
            "loading": {m: dict(v) for m, v in g["loading"].items()} if running else {},
            "placement": {m: dict(v) for m, v in g["placement"].items()} if running else {},
            "models": [{"id": row["id"], "size_bytes": row["size_bytes"], "size_label": _human_gb(row["size_bytes"])}
                       for row in sorted(g["staged"].values(), key=lambda r: r["id"].lower())],
            "models_dir": str(ctx.gw.home / "models"),
        }

    @reg.rest("GET", "/api/local-models/hardware")
    def hardware(ctx: Ctx, req: Req):
        """LM 600-613 with the Apple-silicon UMA budget (hardware.py 413-418, 549-558): GPU readouts stay null."""
        g = _sync(ctx)
        live = _budget(g, planning=False)
        hw = HARDWARE[g["hardware"]]
        return {"uma": True, "vram_total_bytes": live["total"], "vram_usable_bytes": live["usable"],
                "ram_total_bytes": hw["ram_total"], "ram_available_bytes": _ram_available(g),
                "vram_label": _human_gb(live["total"]), "gpu_name": None, "gpu_util_percent": None,
                "vram_used_bytes": None}

    @reg.rest("GET", "/api/local-models/catalog")
    def catalog(ctx: Ctx, req: Req):
        """LM 681-700: every entry priced for this Mac's PLANNING budget; the recommendation's reason key ships with
        its row. (Hermes also refreshes the list from raw.githubusercontent.com in the background; the mock never does.)"""
        g = _sync(ctx)
        budget = _budget(g, planning=True)
        rec_entry, reason = _recommended(ctx, budget)
        rec_id = rec_entry["id"] if rec_entry else None
        return {"models": [_catalog_row(ctx, e, budget, rec_id, reason) for e in CATALOG]}

    @reg.rest("GET", "/api/local-models/jobs")
    def jobs(ctx: Ctx, req: Req):
        """LM 1005-1012: running/paused first, then up to 20 recent done/error, newest first."""
        g = _sync(ctx)
        ordered = sorted(g["jobs"].values(), key=lambda r: -r["started_at"])
        active = [r for r in ordered if r["status"] in ("running", "paused")]
        recent = [r for r in ordered if r["status"] in ("done", "error")][:20]
        return {"jobs": [_view(r) for r in [*active, *recent]]}

    @reg.rest("GET", "/api/local-models/jobs/{job_id}")
    def job(ctx: Ctx, req: Req):
        """LM 1015-1021."""
        rec = _sync(ctx)["jobs"].get(req.params["job_id"])
        if rec is None:
            raise ctx.http_error(404, "job not found")
        return _view(rec)

    @reg.rest("GET", "/api/local-models/search")
    def search(ctx: Ctx, req: Req):
        """LM 1025-1031 + hf_browse.search_models (hf_browse.py 69-80): substring match on the repo name, most
        downloaded first, limit clamped 1..50. Outbound in Hermes (huggingface.co); the mock answers from fixtures."""
        g = _sync(ctx)
        q = req.query("q")
        if q is None:
            raise ctx.http_422(("query", "q"), "Field required", type="missing")
        limit = req.query_int("limit", 20)
        if not q.strip():
            return {"hits": []}
        if g["search_down"]:
            raise ctx.http_error(502, "Hugging Face search unavailable: HTTP Error 503: Service Unavailable")
        words = q.strip().lower().split()
        hits = [{"repo": repo, "downloads": r["downloads"], "likes": r["likes"], "updated": r["updated"],
                 "gated": r["gated"]}
                for repo, r in HF_REPOS.items() if all(w in repo.lower() for w in words)]
        hits.sort(key=lambda h: -h["downloads"])
        return {"hits": hits[:max(1, min(int(limit), 50))]}

    @reg.rest("GET", "/api/local-models/search/files")
    def search_files(ctx: Ctx, req: Req):
        """LM 1034-1040 + hf_browse.repo_files / rough_fit (hf_browse.py 87-136): split parts grouped, companions
        dropped, largest first, a coarse fit against the planning budget (UMA: no RAM spill, so never needs-ram)."""
        g = _sync(ctx)
        repo = req.query("repo")
        if repo is None:
            raise ctx.http_422(("query", "repo"), "Field required", type="missing")
        if g["search_down"]:
            raise ctx.http_error(502, f"Could not list {repo}: HTTP Error 503: Service Unavailable")
        info = HF_REPOS.get(repo)
        if info is None:
            raise ctx.http_error(502, f"Could not list {repo}: HTTP Error 404: Not Found")
        singles, splits = [], {}
        for path, size in info["files"]:
            name = path.rsplit("/", 1)[-1]
            if not path.lower().endswith(".gguf") or HF_COMPANION_RE.search(name.lower()):
                continue
            m = HF_SPLIT_RE.search(path)
            if m:
                splits.setdefault(path[:m.start()], []).append((int(m.group(1)), path, size))
            else:
                singles.append((path, size))

        def label(text: str) -> str:
            m = HF_QUANT_RE.search(text)
            return m.group(0).upper() if m else text

        groups = [{"label": label(p.rsplit("/", 1)[-1]), "paths": [p], "total_bytes": s} for p, s in singles]
        for stem, parts in splits.items():
            parts.sort()
            groups.append({"label": label(stem), "paths": [p for _, p, _ in parts],
                           "total_bytes": sum(s for _, _, s in parts)})
        groups.sort(key=lambda grp: grp["total_bytes"], reverse=True)
        usable = _budget(g, planning=True)["usable"]
        for grp in groups:   # UMA budget: ram_available_bytes is 0 (hardware.py 416-417), so needs-ram never shows
            need = grp["total_bytes"] + ROUGH_KV
            grp["fit"] = "fits-gpu" if need <= usable else "too-big"
        return {"files": groups}

    @reg.rest("POST", "/api/local-models/runtime/install")
    def runtime_install(ctx: Ctx, req: Req):
        """LM 727-754: resolves the pinned build first (400 unknown backend / not pinned for this Mac / no pin), then
        a resumable job: prepare → download (bytes) → unpack → verify [→ restart a running server on a stale engine]."""
        g = _sync(ctx)
        body = req.require_json(dict)
        tag, backend = _runtime_target(ctx, _body_str(ctx, body, "backend", required=False))
        rec = _new_rec("runtime-install", f"llama.cpp {tag} ({backend})", None, req.profile.name, resumable=True,
                       started_at=ctx.now())
        rt = g["runtime"]
        if rt["installed"] and rt["tag"] == PIN:
            steps = [(0.15, {"set": {"phase": "installing-runtime", "detail": "Preparing the pinned local engine"}})]
        else:
            stale = rt["installed"] and rt["tag"] != PIN
            steps = _runtime_steps()
            if stale and g["server"]["running"]:
                steps.append((0.2, {"set": {"phase": "restarting",
                                            "detail": "Switching the running server to the pinned build"},
                                    "effect": ["unload-all"]}))
        steps.append((0.1, {"set": {"phase": "done", "detail": f"llama.cpp {tag} ready ({backend})"}}))
        rec["_steps"] = steps
        _start(ctx, rec)
        return {"job_id": rec["job_id"], "backend": backend, "tag": tag}

    @reg.rest("POST", "/api/local-models/download")
    def download(ctx: Ctx, req: Req):
        """LM 758-787 (target resolution 742-756): a family id downloads this Mac's selected build (409 when the
        engine is too old or nothing fits), an exact variant id downloads that build; already on disk → no job."""
        g = _sync(ctx)
        model_id = _body_str(ctx, req.require_json(dict), "model_id")
        entry = _entry(model_id)
        if entry is None:
            hit = _find_variant(model_id)
            if hit is None:
                raise ctx.http_error(404, f"unknown model {model_id}")
            entry, variant = hit
        else:
            if _engine_too_old(ctx, entry["min_engine"]):
                raise ctx.http_error(409, f"{entry['display_name']} needs llama.cpp {entry['min_engine']} or newer — "
                                          "update the engine first")
            choice = _select_variant(entry, _budget(g, planning=True))
            if choice is None:
                raise ctx.http_error(409, f"no variant of {entry['id']} fits this machine")
            variant = choice["variant"]
        if _installed(g, entry, variant, with_draft=True):
            return {"job_id": None, "already_downloaded": True, "model_id": _vid(variant)}
        steps_after = [(0.15, {"set": {"phase": "done", "detail": f"{entry['display_name']} ready"}})]
        rec = _model_job(ctx, req, "model-download", f"{entry['display_name']} ({variant['quant']})", entry["id"],
                         entry, variant, steps_after=steps_after)
        return {"job_id": rec["job_id"], "model_id": _vid(variant)}

    @reg.rest("POST", "/api/local-models/download/pause")
    def pause(ctx: Ctx, req: Req):
        """LM 790-800: ``paused: false`` when the job cannot pause now (not running, not in a download phase,
        not resumable, already requested)."""
        g = _sync(ctx)
        rec = g["jobs"].get(_body_str(ctx, req.require_json(dict), "job_id"))
        if rec is None:
            raise ctx.http_error(404, "unknown download job")
        return {"ok": True, "paused": _request_pause(ctx, rec)}

    @reg.rest("POST", "/api/local-models/download/resume")
    def resume(ctx: Ctx, req: Req):
        """LM 803-809: restarts the same job from the bytes it had; ``resumed: false`` unless it is paused."""
        g = _sync(ctx)
        rec = g["jobs"].get(_body_str(ctx, req.require_json(dict), "job_id"))
        if rec is None:
            raise ctx.http_error(404, "unknown download job")
        return {"ok": True, "resumed": _resume(ctx, rec)}

    @reg.rest("DELETE", "/api/local-models/models/{model_id}")
    def delete_model(ctx: Ctx, req: Req):
        """LM 812-825 (files 384-393): every part plus the family's assets; a running router bounces."""
        g = _sync(ctx)
        vid = req.params["model_id"]
        if vid not in g["staged"]:
            raise ctx.http_error(404, "model not found")
        g["staged"].pop(vid)
        hit = _find_variant(vid)
        if hit is not None:
            gone = {a["local"] for a in _assets(hit[0], with_draft=True)}
            g["assets"] = [a for a in g["assets"] if a not in gone]
        _refresh_router(g)
        ctx.log("NOTE", f"local model {vid} deleted")
        return {"ok": True}

    @reg.rest("POST", "/api/local-models/quickstart")
    def quickstart(ctx: Ctx, req: Req):
        """LM 866-910 (target 832-855): one job from nothing to a working default — engine (if missing), this
        Mac's build of the chosen or recommended model (if missing), server on, ``local_runtime.enabled`` and the
        main model written for the ticket's agent. Preflight refusals answer the POST; one setup at a time."""
        g = _sync(ctx)
        wanted = _body_str(ctx, req.require_json(dict), "model_id", required=False)
        _require_unmanaged(ctx, "set up the local model")
        budget = _budget(g, planning=True)
        if wanted:
            entry = _entry(wanted)
            if entry is None:
                raise ctx.http_error(404, f"unknown model {wanted}")
            candidates = [entry]
        else:
            picked, _reason = _recommended(ctx, budget)
            if picked is None:
                raise ctx.http_error(409, "No automatic recommendation for this machine — open Local Models to browse "
                                          "or choose a model explicitly")
            candidates = [picked] + [e for e in CATALOG if e["id"] != picked["id"] and e["recommend"]]
        target = None
        for cand in candidates:
            choice = _select_variant(cand, budget)
            if choice is not None and not _engine_too_old(ctx, cand["min_engine"]):
                target = (cand, choice["variant"])
                break
        if target is None:
            raise ctx.http_error(409, "no catalog model fits this machine — open Local Models to browse for a "
                                      "smaller build")
        entry, variant = target
        _runtime_target(ctx)
        need_runtime = not g["runtime"]["installed"]
        need_download = not _installed(g, entry, variant, with_draft=True)
        download_bytes = _download_total(entry, variant) if need_download else 0
        if g["quickstart"] is not None:
            raise ctx.http_error(409, "Setup is already running")
        before = _runtime_steps() if need_runtime else []
        after = [(0.2, {"set": {"phase": "starting-server", "detail": "Starting the local server"},
                        "effect": ["enable", "server"]}),
                 (0.2, {"set": {"phase": "setting-default", "detail": "Making it your default"}, "effect": ["default"]}),
                 (0.1, {"set": {"phase": "done", "detail": f"{entry['display_name']} is ready — new chats use it"}})]
        if need_download:
            rec = _model_job(ctx, req, "quickstart", entry["display_name"], entry["id"], entry, variant,
                             steps_before=before, steps_after=after, reset=need_runtime)
        else:
            rec = _new_rec("quickstart", entry["display_name"], entry["id"], req.profile.name, resumable=True,
                           started_at=ctx.now())
            rec.update(_variant=_vid(variant), _keys=[entry["id"], _vid(variant).lower()])
            rec["_steps"] = before + after
            _start(ctx, rec)
        rec["_lock"] = True
        g["quickstart"] = rec["job_id"]
        return {"job_id": rec["job_id"], "model_id": entry["id"], "display_name": entry["display_name"],
                "needs_runtime": need_runtime, "needs_download": need_download, "download_bytes": download_bytes}

    @reg.rest("POST", "/api/local-models/server")
    def server(ctx: Ctx, req: Req):
        """LM 913-954: stop frees all memory and turns auto-start off; start turns it on (written before the start
        is tried). 409 managed (checked before touching anything) or a server another process owns; 502 no engine."""
        g = _sync(ctx)
        action = (_body_str(ctx, req.require_json(dict), "action") or "").strip().lower()
        if action not in ("stop", "start"):
            raise ctx.http_error(400, "action must be 'stop' or 'start'")
        _require_unmanaged(ctx, "change the local server state")
        pst = ctx.state(req.profile)
        if action == "stop":
            if g["server"]["foreign"] and g["server"]["running"]:
                raise ctx.http_error(409, "Another Hermes process owns this server, or its ownership could not be "
                                          "verified")
            g["server"]["running"] = False
            _unload_all(g)
            pst["enabled"] = False
        else:
            pst["enabled"] = True
            if not g["runtime"]["installed"]:
                raise ctx.http_error(502, SERVER_START_FAILED)
            g["server"]["running"] = True
        return {"ok": True, "action": action}

    @reg.rest("POST", "/api/local-models/eject")
    def eject(ctx: Ctx, req: Req):
        """LM 957-973: unload one model now (only the next message reloads it)."""
        g = _sync(ctx)
        model_id = _body_str(ctx, req.require_json(dict), "model_id")
        if not g["server"]["running"]:
            raise ctx.http_error(409, "local server is not running")
        for key in ("loaded", "loading", "placement"):
            g[key].pop(model_id, None)
        return {"ok": True}

    @reg.rest("POST", "/api/local-models/activate")
    def activate(ctx: Ctx, req: Req):
        """LM 976-1001: 409 managed first, 404 not staged, then a (not pausable) job: start the server, enable the
        local runtime and make the model the ticket agent's default for new chats. No model is loaded."""
        g = _sync(ctx)
        model_id = _body_str(ctx, req.require_json(dict), "model_id")
        _require_unmanaged(ctx, "activate a local model")
        if model_id not in g["staged"]:
            raise ctx.http_error(404, f"{model_id} is not downloaded")
        rec = _new_rec("model-activate", model_id, model_id, req.profile.name, resumable=False, started_at=ctx.now())
        rec["_variant"] = model_id
        steps = [(0.15, {"set": {"phase": "starting-server", "detail": "Starting the local server"}})]
        if g["runtime"]["installed"]:
            steps[0][1]["effect"] = ["server"]
            steps += [(0.15, {"set": {"phase": "setting-default", "detail": "Making it your default"},
                              "effect": ["enable", "default"]}),
                      (0.1, {"set": {"phase": "done", "detail": f"{model_id} is the default for new chats"}})]
        else:
            steps.append((0.15, {"error": SERVER_START_FAILED}))
            rec["_exit"] = 1
        rec["_steps"] = steps
        _start(ctx, rec)
        return {"job_id": rec["job_id"]}

    @reg.rest("POST", "/api/local-models/download-browsed")
    def download_browsed(ctx: Ctx, req: Req):
        """LM 1043-1063: any GGUF from a hub repo (split parts in order). The model id is the first file's name
        without its split suffix; a staged id answers already_downloaded. Unknown repo/path → the job fails (404)."""
        g = _sync(ctx)
        body = req.require_json(dict)
        repo = _body_str(ctx, body, "repo")
        paths = body.get("paths")
        if "paths" not in body:
            raise ctx.http_422(("body", "paths"), "Field required", type="missing")
        if not isinstance(paths, list) or not all(isinstance(p, str) for p in paths):
            raise ctx.http_422(("body", "paths"), "Input should be a valid list", type="list_type")
        paths = [p for p in paths if p.lower().endswith(".gguf")]
        if not paths:
            raise ctx.http_error(422, "no .gguf files given")
        model_id = re.sub(r"(?:-\d{5}-of-\d{5})?\.gguf$", "", paths[0].rsplit("/", 1)[-1], flags=re.IGNORECASE)
        if model_id in g["staged"]:
            return {"job_id": None, "already_downloaded": True, "model_id": model_id}
        files = dict((HF_REPOS.get(repo) or {}).get("files", []))
        missing = next((p for p in paths if p not in files), None)
        total = None if missing else sum(files[p] for p in paths)
        browsed = {"model_id": model_id, "total": total, "missing": missing}
        steps_after = [(0.15, {"set": {"phase": "done", "detail": f"{model_id} ready"}})]
        rec = _model_job(ctx, req, "model-download", f"{model_id} (from {repo})", model_id, None, None,
                         steps_after=steps_after, browsed=browsed)
        return {"job_id": rec["job_id"], "model_id": model_id}

    @reg.rest("POST", "/api/local-models/sideload")
    def sideload(ctx: Ctx, req: Req):
        """LM 1066-1085. Hermes hard-links (or copies) the file into the models dir; the mock records the model only
        and never reads, links or copies anything on disk."""
        g = _sync(ctx)
        path = _body_str(ctx, req.require_json(dict), "path")
        missing, g["sideload_missing"] = g["sideload_missing"], False
        name = path.rsplit("/", 1)[-1]
        if missing or not path.startswith("/") or not name.lower().endswith(".gguf") or len(name) <= 5:
            raise ctx.http_error(422, "Pick a .gguf model file")
        stem = name[:-5]
        if stem in g["staged"]:
            return {"ok": True, "model_id": stem, "already_present": True}
        size = 600_000_000 + ctx.rng("sideload", stem).randrange(0, 9_000) * 1_000_000
        g["staged"][stem] = {"id": stem, "size_bytes": size, "source": "sideload"}
        _refresh_router(g)
        ctx.log("NOTE", "sideloaded a model (nothing touched on disk)", length=len(path))
        return {"ok": True, "model_id": stem}
