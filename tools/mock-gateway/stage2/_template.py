"""Template Stage 2 module: copy it to ``stage2/<group>.py``, set ``GROUP`` to the file name and replace the
invented "items" with your page group's routes, RPCs and fixtures.

The leading underscore keeps it out of ``--stage2 all``; load it on purpose with ``--stage2 _template``
(``selftest.py --stage2 _template`` runs ``test__template.py``). Everything here is mock-only and invented:
the real 1.0.7 gateway has none of these paths or verbs. A real module cites the ``HA/`` file:line of each
route and verb it serves in the handler's docstring (mock-architecture §2.6).

Routes (REST; the core guards run first: no Origin, one ``native-http`` ticket, ``?profile=`` = ticket home)
  GET    /api/mock-template/items?profile=&limit=   {"items": [...], "total": n}            (query_int → 422)
  POST   /api/mock-template/items {title}           the new item; global event ``template.changed`` {}
  GET    /api/mock-template/items/{item_id}         one item, 404 {"detail": "Item not found"}
  PUT    /api/mock-template/items/{item_id} {title} the changed item
  DELETE /api/mock-template/items/{item_id}         {"ok": true}
  POST   /api/mock-template/items/{item_id}/run     spawns the action ``template-run``:
                                                    poll GET /api/actions/template-run/status
  POST   /api/mock-template/secret {value}          stores a masked secret, logs only its length
  GET    /api/mock-template/export (+ HEAD)         Raw text/csv with a Content-Disposition header
  GET    /api/mock-template/files/{path:path}       echoes a URL-decoded path capture
  POST   /api/mock-template/upload (multipart)      {"fields": {...}, "files": [{name, filename, size}]}
  GET    /api/mock-template/public                  public=True: no ticket needed
  GET    /mock/template/hello                       a mock-only public HTML page (GET /mock/* is public)
  GET    /api/plugins/template/board                plugin REST: 404 "Plugin not found" while
                                                    ``mock-admin "plugin template disable"``
Plugin socket
  WS     /api/plugins/template/events?board=        header ticket, no subprotocol; sends
                                                    {"events": [...], "cursor": n} on every change, answers
                                                    {"ping": x} with {"pong": x}; an unknown board closes 1008
RPC (explicit kind/params: these verbs are not in _contracts.py)
  template.echo    legacy     params "text | profile count"   {"text", "profile", "count"}
  template.ping    legacy     params ""                       no profile key: sending one answers 4000
  template.strict  canonical  params "value | profile"        unknown or missing keys → 4001 invalid_params
Admin (``mock-admin "_template <verb> …"``)
  add <title> [profile=<name>]   a new item (+ template.changed)
  many <n> [profile=<name>]      n deterministic items, for scroll checks
  run-fails                      the next run of any item exits 1 with an error line
Fixtures: default has 3 items, bumble 2 others (lists differ per profile); empty mode has none.
"""
from __future__ import annotations

import asyncio

from _api import Call, Ctx, Raw, Registry, Req

GROUP = "_template"

DEFAULT_ITEMS = [("itm_compost", "Compost schedule"), ("itm_backup", "Weekly photo backup"),
                 ("itm_garden", "Water the tomatoes")]
BUMBLE_ITEMS = [("itm_bins", "Bin day reminder"), ("itm_boiler", "Boiler service call")]


# ── state ─────────────────────────────────────────────────────────────────────────────────────

def seed_global(ctx: Ctx, *, empty: bool):
    """Global state (shared by every profile): the plugin socket's event log and boards."""
    return {"events": [], "cursor": 0, "boards": ["main", "garden"], "fail_next_run": False}


def seed_profile(ctx: Ctx, profile, *, empty: bool):
    """Per-profile state. Deterministic ids and times relative to ctx.t0; different lists per profile."""
    if empty:
        return {"items": [], "secret": None, "next": 1}
    base = DEFAULT_ITEMS if profile.name == "default" else BUMBLE_ITEMS if profile.name == "bumble" else []
    items = [{"id": iid, "title": title, "profile": profile.name, "created_at": ctx.t0 - 3600 * (i + 1),
              "runs": 0, "last_status": None} for i, (iid, title) in enumerate(base)]
    return {"items": items, "secret": None, "next": len(items) + 1}


def _item(ctx: Ctx, profile, item_id: str):
    return next((it for it in ctx.state(profile)["items"] if it["id"] == item_id), None)


def _changed(ctx: Ctx, profile, kind: str, item: dict | None) -> None:
    """One change: a global ``template.changed`` event and an entry in the plugin socket's event log."""
    g = ctx.global_state()
    g["cursor"] += 1
    g["events"].append({"id": g["cursor"], "kind": kind, "profile": profile.name,
                        "item": item["id"] if item else None})
    del g["events"][:-200]
    ctx.emit_global("template.changed", {})


def _add(ctx: Ctx, profile, title: str) -> dict:
    st = ctx.state(profile)
    item = {"id": f"itm_{profile.name}_{st['next']:04d}", "title": title[:120], "profile": profile.name,
            "created_at": ctx.now(), "runs": 0, "last_status": None}
    st["next"] += 1
    st["items"].append(item)
    _changed(ctx, profile, "added", item)
    return item


# ── exports, hooks, admin ─────────────────────────────────────────────────────────────────────

def count(ctx: Ctx, profile) -> int:
    """Export ``_template.count``: another module reads this group only through exports."""
    return len(ctx.state(profile)["items"])


def removed(ctx: Ctx, profile) -> None:
    ctx.log("NOTE", f"profile {profile.name} removed; nothing global to clean up")


def admin(ctx: Ctx, args: list[str], kw: dict) -> dict:
    prof = ctx.profile(kw.get("profile", "default"))
    if prof is None:
        raise ValueError(f"unknown profile {kw.get('profile')!r}")
    if args[:1] == ["add"] and len(args) >= 2:
        return {"added": _add(ctx, prof, " ".join(args[1:]))["id"]}
    if args[:1] == ["many"] and len(args) == 2:
        n = max(0, min(5000, int(args[1])))
        rng = ctx.rng(prof.name, "many")
        words = ["Fix", "Plan", "Check", "Order", "Clean", "Call", "Review", "Book"]
        things = ["gutters", "dentist", "groceries", "car tyres", "router", "garden shed", "passport", "taxes"]
        st = ctx.state(prof)
        for i in range(n):
            st["items"].append({"id": f"itm_many_{i:05d}", "title": f"{rng.choice(words)} {rng.choice(things)} #{i}",
                                "profile": prof.name, "created_at": ctx.t0 - i * 60, "runs": 0, "last_status": None})
        _changed(ctx, prof, "many", None)
        return {"total": len(st["items"])}
    if args == ["run-fails"]:
        ctx.global_state()["fail_next_run"] = True
        return {"fail_next_run": True}
    raise ValueError("_template add <title> [profile=] | many <n> [profile=] | run-fails")


# ── declarations ──────────────────────────────────────────────────────────────────────────────

def register(reg: Registry) -> None:
    reg.seed(seed_global, scope="global")
    reg.seed(seed_profile)
    reg.admin(admin)
    reg.export("count", count)
    reg.on_profile_removed(removed)

    @reg.rest("GET", "/api/mock-template/items")
    def list_items(ctx: Ctx, req: Req):
        limit = req.query_int("limit", 500, lo=1, hi=5000)
        items = ctx.state(req.profile)["items"]
        return {"items": [dict(it) for it in items[:limit]], "total": len(items)}

    @reg.rest("POST", "/api/mock-template/items")
    def add_item(ctx: Ctx, req: Req):
        body = req.require_json(dict)
        title = body.get("title")
        if not isinstance(title, str) or not title.strip():
            raise ctx.http_422(("body", "title"), "Field required", type="missing")
        return _add(ctx, req.profile, title.strip())

    @reg.rest("GET", "/api/mock-template/items/{item_id}")
    def get_item(ctx: Ctx, req: Req):
        item = _item(ctx, req.profile, req.params["item_id"])
        if item is None:
            raise ctx.http_error(404, "Item not found")
        return dict(item)

    @reg.rest("PUT", "/api/mock-template/items/{item_id}")
    def put_item(ctx: Ctx, req: Req):
        item = _item(ctx, req.profile, req.params["item_id"])
        if item is None:
            raise ctx.http_error(404, "Item not found")
        title = req.require_json(dict).get("title")
        if not isinstance(title, str) or not title.strip():
            raise ctx.http_422(("body", "title"), "Field required", type="missing")
        item["title"] = title.strip()[:120]
        _changed(ctx, req.profile, "changed", item)
        return dict(item)

    @reg.rest("DELETE", "/api/mock-template/items/{item_id}")
    def delete_item(ctx: Ctx, req: Req):
        st = ctx.state(req.profile)
        item = _item(ctx, req.profile, req.params["item_id"])
        if item is None:
            raise ctx.http_error(404, "Item not found")
        st["items"].remove(item)
        _changed(ctx, req.profile, "removed", item)
        return {"ok": True}

    @reg.rest("POST", "/api/mock-template/items/{item_id}/run")
    def run_item(ctx: Ctx, req: Req):
        """Long work as a spawned action, polled through the core's /api/actions/{name}/status."""
        prof = req.profile
        item = _item(ctx, prof, req.params["item_id"])
        if item is None:
            raise ctx.http_error(404, "Item not found")
        g = ctx.global_state()
        fails, g["fail_next_run"] = g["fail_next_run"], False
        lines = [f"Running {item['title']}", "Step 1 of 2", "Step 2 of 2"]
        if fails:
            lines.append("error: the mock was told to fail this run")
        else:
            lines.append("Done")

        def on_change(job):
            if not job.running:
                item["runs"] += 1
                item["last_status"] = "ok" if job.exit_code == 0 else "error"

        return ctx.actions.spawn("template-run", prof, lines, exit_code=1 if fails else 0, step_s=0.15,
                                 on_change=on_change)

    @reg.rest("POST", "/api/mock-template/secret")
    def store_secret(ctx: Ctx, req: Req):
        """Secrets are stored and shown masked, and logged as a length only."""
        value = req.require_json(dict).get("value")
        if not isinstance(value, str) or not value:
            raise ctx.http_422(("body", "value"), "Field required", type="missing")
        ctx.state(req.profile)["secret"] = ctx.mask(value)
        ctx.log("NOTE", "secret stored", length=len(value))
        return {"ok": True, "preview": ctx.mask(value)}

    @reg.rest("GET", "/api/mock-template/export", head=True)
    def export(ctx: Ctx, req: Req):
        rows = ["id,title"] + [f"{it['id']},{it['title']}" for it in ctx.state(req.profile)["items"]]
        return Raw(200, "\n".join(rows) + "\n", "text/csv; charset=utf-8",
                   {"Content-Disposition": f'attachment; filename="items-{req.profile.name}.csv"'})

    @reg.rest("GET", "/api/mock-template/files/{path:path}")
    def file_path(ctx: Ctx, req: Req):
        return {"path": req.params["path"]}

    @reg.rest("POST", "/api/mock-template/upload")
    def upload(ctx: Ctx, req: Req):
        form = req.form()
        fields = {k: v for k, v in form.items() if isinstance(v, str)}
        files = [{"name": k, "filename": v["filename"], "content_type": v["content_type"], "size": len(v["data"])}
                 for k, v in form.items() if isinstance(v, dict)]
        return {"fields": fields, "files": files}

    @reg.rest("GET", "/api/mock-template/public", public=True)
    def public(ctx: Ctx, req: Req):
        return {"ok": True, "public": True, "count_default": ctx.call("_template.count", ctx.host),
                "other": ctx.call_optional("nosuch.export", default="not loaded")}

    @reg.rest("GET", "/mock/template/hello")
    def hello_page(ctx: Ctx, req: Req):
        return Raw(200, "<!doctype html><title>Mock</title><p>Hello from the template module.</p>",
                   "text/html; charset=utf-8")

    @reg.rest("GET", "/api/plugins/template/board")
    def board(ctx: Ctx, req: Req):
        g = ctx.global_state()
        return {"boards": list(g["boards"]), "latest_event_id": g["cursor"]}

    @reg.ws("/api/plugins/template/events")
    async def events(ctx: Ctx, sock):
        """Polls the event log every 0.1 s (Kanban polls every 0.3 s) and pushes what is new."""
        g = ctx.global_state()
        board_name = sock.query("board", "main")
        if board_name not in g["boards"]:
            await sock.close(1008, "unknown board")
            return
        cursor = int(sock.query("since", g["cursor"]) or 0)
        await sock.send_json({"events": [], "cursor": cursor, "board": board_name, "profile": sock.profile.name})
        while not sock.closed:
            msg = await sock.recv_json(timeout=0.1)
            if isinstance(msg, dict) and "ping" in msg:
                await sock.send_json({"pong": msg["ping"]})
            new = [e for e in g["events"] if e["id"] > cursor]
            if new:
                cursor = new[-1]["id"]
                await sock.send_json({"events": new, "cursor": cursor})
            await asyncio.sleep(0)

    @reg.rpc("template.echo", kind="legacy", params="text | profile count")
    def echo(ctx: Ctx, call: Call):
        if not isinstance(call.params.get("text"), str):
            raise ctx.rpc_error(4019, "text is required")    # legacy handlers own their codes; no data
        return {"text": call.params["text"], "profile": call.profile.name,
                "count": len(ctx.state(call.profile)["items"])}

    @reg.rpc("template.ping", kind="legacy", params="")
    def ping(ctx: Ctx, call: Call):
        return {"pong": True}

    @reg.rpc("template.strict", kind="canonical", params="value | profile")
    async def strict(ctx: Ctx, call: Call):
        if call.params["value"] == "refuse":
            raise ctx.refusal("not_allowed", detail="the template refuses this value")
        await ctx.sleep(0.01)
        return {"value": call.params["value"], "profile": call.profile.name}
