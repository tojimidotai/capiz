"""Stage 2 JSON-RPC contract table for the mock gateway's module registry (``stage2/_api.py``).

Each entry is ``method: (kind, "required keys", "optional keys")`` with the key sets of the method's
``Params`` model, and ``kind`` saying how the real 1.0.7 dispatcher on Capiz's native socket checks them
(mock-architecture §2.3.3):

* ``canonical``: a ``canonical_method`` (``CANONICAL_METHODS``). Unknown keys, and missing ones unless
  the name is also a shared method (``SHARED_CANONICAL``), answer ``4001 invalid_params {fields}``
  (``HA/gateway/session_controls.py`` 430-438, ``HA/tui_gateway/contracts/registry.py`` 154-166).
* ``authority``: a shared ``method`` the session authority's own handler map serves
  (``HA/gateway/session_controls.py`` ``handlers`` 297-378): no generic key check, the handler decides.
* ``legacy``: a shared ``method`` that reaches the ``tui_gateway`` handler through
  ``HA/tui_gateway/ws_legacy_fallback.py``: an unknown key answers ``4000 "invalid params for <m>: <key>:
  Extra inputs are not permitted — …"`` with no ``data`` (``HA/tui_gateway/rpc_dispatch.py`` 52-56,
  ``registry.py`` 136-151); missing keys are left to the handler.
* ``blocked``: not reachable on the native socket (process-global sidecar verbs, ``_PROCESS_GLOBAL``).

The table between the GENERATED markers is written by this file from the Hermes sources, read as TEXT
with ``ast.parse`` (nothing from Hermes is ever imported or run):

    PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --check   # diff only
    PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --write   # rewrite
    PYTHONDONTWRITEBYTECODE=1 python3 -I -B tools/mock-gateway/stage2/_contracts.py --show plugins.manage

Only the Stage 2 verbs in ``STAGE2_VERBS`` are kept. Corrections never go into the generated block: a
module passes ``kind=`` / ``params=`` to ``reg.rpc`` with a cited reason instead. Part of Capiz's
mock gateway (see LICENSES.md).
"""
from __future__ import annotations

import sys

# The verbs Stage 2 pages and mock modules use (BUILD-PLAN §3.3/§3.5, mock-architecture §2.4).
STAGE2_VERBS = (
    # market
    "plugins.manage", "plugins.catalog.lookup", "plugins.list",
    # connections
    "connectors.catalog", "connectors.list", "connectors.accounts", "connectors.accounts.rename",
    "connectors.accounts.remove", "connectors.policy.get", "connectors.policy.set", "connectors.tools",
    "connectors.connect", "connectors.operation.status", "connectors.operation.wake", "connection.respond",
    # skills
    "skills.manage", "skills.reload",
    # tools
    "tools.configure", "tools.list", "toolsets.list", "tools.show",
    # mcp
    "mcp.servers.list", "mcp.servers.status", "mcp.servers.add", "mcp.servers.remove", "mcp.servers.test",
    "mcp.servers.set_api_key", "mcp.servers.oauth.start", "mcp.servers.oauth.poll", "mcp.servers.oauth.cancel",
    "mcp.servers.oauth.callback", "mcp.catalog", "reload.mcp",
    # memgraph
    "learning.detail", "learning.edit", "learning.delete", "learning.frames",
    # routines
    "cron.manage",
    # inbox_library
    "inbox.list", "inbox.read",
    # agents
    "profiles.list", "profiles.describe", "profiles.create", "profiles.configure", "profiles.get_asset",
    "profiles.set_asset", "config.show", "setup.status", "model.save_key",
    # system
    "insights.get", "usage.bars", "system.battery",
    # shared verbs pages call that the core already serves (a module may override them)
    "model.options", "session.active_list", "runtime.describe",
    # verbs pages must never send (BUILD-PLAN §3.5); listed so a module can model the refusal
    "reload.env", "delegation.pause", "process.stop", "client.capabilities", "agents.list",
)

# BEGIN GENERATED (tools/mock-gateway/stage2/_contracts.py --write; do not edit by hand)
CONTRACTS: dict[str, tuple[str, str, str]] = {
    'plugins.manage': ('legacy', '',
        'accept_capabilities action capability_consent catalog_name enable force identifier inspected_sha key name names profile ref repo values'),
    'plugins.catalog.lookup': ('legacy', 'name',
        'profile'),
    'plugins.list': ('authority', '',
        ''),
    'connectors.catalog': ('legacy', '',
        'profile'),
    'connectors.list': ('legacy', 'owner',
        'profile'),
    'connectors.accounts': ('legacy', '',
        'connector profile'),
    'connectors.accounts.rename': ('legacy', 'alias connection_id',
        'profile'),
    'connectors.accounts.remove': ('legacy', 'connection_id',
        'profile'),
    'connectors.policy.get': ('legacy', '',
        'profile'),
    'connectors.policy.set': ('legacy', 'change expected_revision',
        'profile'),
    'connectors.tools': ('legacy', 'slug',
        'profile refresh'),
    'connectors.connect': ('legacy', 'connectors owner',
        'alias connection_id profile reconnect'),
    'connectors.operation.status': ('legacy', 'op_id owner',
        'profile'),
    'connectors.operation.wake': ('legacy', 'op_id owner',
        'profile'),
    'connection.respond': ('legacy', 'op_id owner result',
        'profile'),
    'skills.manage': ('legacy', '',
        'action page page_size profile query'),
    'skills.reload': ('authority', '',
        'profile session_id'),
    'tools.configure': ('legacy', 'action names',
        'profile session_id'),
    'tools.list': ('legacy', '',
        'session_id'),
    'toolsets.list': ('legacy', '',
        'session_id'),
    'tools.show': ('authority', '',
        'session_id'),
    'mcp.servers.list': ('legacy', '',
        'profile'),
    'mcp.servers.status': ('legacy', '',
        'profile'),
    'mcp.servers.add': ('legacy', 'name',
        'bearer_token config preset profile'),
    'mcp.servers.remove': ('legacy', 'name',
        'profile'),
    'mcp.servers.test': ('legacy', 'name',
        'profile refresh'),
    'mcp.servers.set_api_key': ('legacy', 'name value',
        'env_var profile'),
    'mcp.servers.oauth.start': ('legacy', 'name',
        'client_redirect_uri profile'),
    'mcp.servers.oauth.poll': ('legacy', 'name session_id',
        'profile'),
    'mcp.servers.oauth.cancel': ('legacy', 'name session_id',
        'profile'),
    'mcp.servers.oauth.callback': ('legacy', 'name session_id',
        'code error iss profile state'),
    'mcp.catalog': ('legacy', '',
        'profile'),
    'reload.mcp': ('authority', '',
        'always answer confirm rev session_id'),
    'learning.detail': ('legacy', '',
        'id'),
    'learning.edit': ('legacy', '',
        'content id'),
    'learning.delete': ('legacy', '',
        'id'),
    'learning.frames': ('legacy', '',
        'cols frames rows'),
    'cron.manage': ('legacy', '',
        'action continuity deliver include_disabled name profile prompt repeat schedule'),
    'inbox.list': ('canonical', '',
        'limit profile'),
    'inbox.read': ('canonical', 'session_id',
        'profile read'),
    'profiles.list': ('canonical', '',
        'include_sessions profile'),
    'profiles.describe': ('legacy', '',
        'name profile'),
    'profiles.create': ('legacy', 'name',
        'clone_all clone_channels clone_config clone_from description mirror_credentials model no_alias no_skills profile provider report share_auth soul sync_imports'),
    'profiles.configure': ('legacy', '',
        'confirm_expensive_model description disabled_skills enabled_mcp_servers enabled_toolsets model name profile provider soul ui_meta ui_meta_expected_revisions'),
    'profiles.get_asset': ('legacy', '',
        'asset name profile'),
    'profiles.set_asset': ('legacy', '',
        'asset clear data name profile'),
    'config.show': ('legacy', '',
        'profile'),
    'setup.status': ('authority', '',
        'profile'),
    'model.save_key': ('legacy', 'api_key slug',
        'session_id'),
    'insights.get': ('legacy', '',
        'days profile'),
    'usage.bars': ('legacy', '',
        'profile'),
    'system.battery': ('legacy', '',
        'profile'),
    'model.options': ('authority', '',
        'explicit_only include_unconfigured picker_usage profile refresh session_id'),
    'session.active_list': ('authority', '',
        'current_session_id profile'),
    'runtime.describe': ('canonical', '',
        ''),
    'reload.env': ('authority', '',
        'profile session_id'),
    'delegation.pause': ('authority', '',
        'paused profile'),
    'process.stop': ('authority', '',
        'profile session_id'),
    'client.capabilities': ('legacy', '',
        'client desktop_local device server_requests'),
    'agents.list': ('blocked', '',
        'profile'),
}
SOURCES: dict[str, str] = {
    'plugins.manage': 'tui_gateway/contracts/tools_mcp_plugins.py:976',
    'plugins.catalog.lookup': 'tui_gateway/contracts/tools_mcp_plugins.py:1010',
    'plugins.list': 'tui_gateway/contracts/tools_mcp_plugins.py:637',
    'connectors.catalog': 'tui_gateway/contracts/connectors.py:172',
    'connectors.list': 'tui_gateway/contracts/connectors.py:64',
    'connectors.accounts': 'tui_gateway/contracts/connectors.py:211',
    'connectors.accounts.rename': 'tui_gateway/contracts/connectors.py:242',
    'connectors.accounts.remove': 'tui_gateway/contracts/connectors.py:229',
    'connectors.policy.get': 'tui_gateway/contracts/connectors.py:338',
    'connectors.policy.set': 'tui_gateway/contracts/connectors.py:372',
    'connectors.tools': 'tui_gateway/contracts/connectors.py:148',
    'connectors.connect': 'tui_gateway/contracts/connectors.py:97',
    'connectors.operation.status': 'tui_gateway/contracts/connectors_operation.py:262',
    'connectors.operation.wake': 'tui_gateway/contracts/connectors_operation.py:270',
    'connection.respond': 'tui_gateway/contracts/connectors_operation.py:310',
    'skills.manage': 'tui_gateway/contracts/tools_mcp_plugins.py:227',
    'skills.reload': 'tui_gateway/contracts/tools_mcp_plugins.py:259',
    'tools.configure': 'tui_gateway/contracts/tools_mcp_plugins.py:94',
    'tools.list': 'tui_gateway/contracts/tools_mcp_plugins.py:44',
    'toolsets.list': 'tui_gateway/contracts/tools_mcp_plugins.py:47',
    'tools.show': 'tui_gateway/contracts/tools_mcp_plugins.py:66',
    'mcp.servers.list': 'tui_gateway/contracts/tools_mcp_plugins.py:413',
    'mcp.servers.status': 'tui_gateway/contracts/tools_mcp_plugins.py:446',
    'mcp.servers.add': 'tui_gateway/contracts/tools_mcp_plugins.py:469',
    'mcp.servers.remove': 'tui_gateway/contracts/tools_mcp_plugins.py:528',
    'mcp.servers.test': 'tui_gateway/contracts/tools_mcp_plugins.py:519',
    'mcp.servers.set_api_key': 'tui_gateway/contracts/tools_mcp_plugins.py:485',
    'mcp.servers.oauth.start': 'tui_gateway/contracts/tools_mcp_plugins.py:546',
    'mcp.servers.oauth.poll': 'tui_gateway/contracts/tools_mcp_plugins.py:571',
    'mcp.servers.oauth.cancel': 'tui_gateway/contracts/tools_mcp_plugins.py:581',
    'mcp.servers.oauth.callback': 'tui_gateway/contracts/tools_mcp_plugins.py:599',
    'mcp.catalog': 'tui_gateway/contracts/tools_mcp_plugins.py:382',
    'reload.mcp': 'tui_gateway/contracts/tools_mcp_plugins.py:161',
    'learning.detail': 'tui_gateway/contracts/tools_mcp_plugins.py:355',
    'learning.edit': 'tui_gateway/contracts/tools_mcp_plugins.py:361',
    'learning.delete': 'tui_gateway/contracts/tools_mcp_plugins.py:358',
    'learning.frames': 'tui_gateway/contracts/tools_mcp_plugins.py:329',
    'cron.manage': 'tui_gateway/contracts/tools_commands.py:553',
    'inbox.list': 'tui_gateway/contracts/canonical.py:569',
    'inbox.read': 'tui_gateway/contracts/canonical.py:583',
    'profiles.list': 'tui_gateway/contracts/canonical_projections.py:109',
    'profiles.describe': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:277',
    'profiles.create': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:236',
    'profiles.configure': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:325',
    'profiles.get_asset': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:363',
    'profiles.set_asset': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:345',
    'config.show': 'tui_gateway/contracts/tools_commands.py:378',
    'setup.status': 'tui_gateway/contracts/config_free_tier_control.py:128',
    'model.save_key': 'tui_gateway/contracts/profiles_vault_complete_foreign_subagents.py:96',
    'insights.get': 'tui_gateway/contracts/tools_commands.py:359',
    'usage.bars': 'tui_gateway/contracts/billing_delegation_pets.py:73',
    'system.battery': 'tui_gateway/contracts/tools_commands.py:49',
    'model.options': 'tui_gateway/contracts/config_free_tier_control.py:694',
    'session.active_list': 'tui_gateway/contracts/sessions.py:291',
    'runtime.describe': 'tui_gateway/contracts/canonical.py:455',
    'reload.env': 'tui_gateway/contracts/tools_mcp_plugins.py:112',
    'delegation.pause': 'tui_gateway/contracts/billing_delegation_pets.py:411',
    'process.stop': 'tui_gateway/contracts/tools_commands.py:66',
    'client.capabilities': 'tui_gateway/contracts/liveness.py:157',
    'agents.list': 'tui_gateway/contracts/tools_commands.py:86',
}
SHARED_CANONICAL: frozenset[str] = frozenset({'profiles.list'})
OPEN_PARAMS: frozenset[str] = frozenset()
NOTES: dict[str, str] = {
    'connectors.connect': "authority-served only when owner.type == 'session' (HA/gateway/session_controls.py 462-471); an account owner, as the Connections page sends, reaches the legacy handler",
    'connectors.operation.status': "authority-served only when owner.type == 'session' (HA/gateway/session_controls.py 462-471); an account owner, as the Connections page sends, reaches the legacy handler",
    'connectors.operation.wake': "authority-served only when owner.type == 'session' (HA/gateway/session_controls.py 462-471); an account owner, as the Connections page sends, reaches the legacy handler",
    'connection.respond': "authority-served only when owner.type == 'session' (HA/gateway/session_controls.py 462-471); an account owner, as the Connections page sends, reaches the legacy handler",
}
# END GENERATED


def contract(name: str):
    """``(kind, required: frozenset, optional: frozenset)`` for *name*, or None when it is not listed."""
    entry = CONTRACTS.get(name)
    if entry is None:
        return None
    kind, required, optional = entry
    return kind, frozenset(required.split()), frozenset(optional.split())


# ─────────────────────────────────────────────────────────────────────────────────────────────
# Generator (CLI only). Reads the Hermes sources as text; never imports them.
# ─────────────────────────────────────────────────────────────────────────────────────────────

HA_DEFAULT = "/Applications/Hermes Agent.app/Contents/Resources/agent-payload/hermes-agent"
_ROOT_BASES = {"Params", "Result", "Payload", "BaseModel", "WireEnum", "StrEnum", "Enum", "object"}


def _gen(ha_root: str) -> dict:
    import ast
    from pathlib import Path

    ha = Path(ha_root)
    cdir = ha / "tui_gateway" / "contracts"
    trees: dict[str, ast.Module] = {}
    for f in sorted(cdir.glob("*.py")):
        trees[f.stem] = ast.parse(f.read_text(encoding="utf-8"), filename=str(f))

    classes: dict[tuple[str, str], ast.ClassDef] = {}
    imports: dict[str, dict[str, tuple[str, str]]] = {}
    for stem, tree in trees.items():
        imp: dict[str, tuple[str, str]] = {}
        for node in tree.body:
            if isinstance(node, ast.ImportFrom) and node.level == 1 and node.module:
                for alias in node.names:
                    imp[alias.asname or alias.name] = (node.module, alias.name)
            elif isinstance(node, ast.ClassDef):
                classes[(stem, node.name)] = node
        imports[stem] = imp

    def resolve(stem: str, name: str, depth: int = 0):
        if (stem, name) in classes:
            return stem, name
        if name in imports.get(stem, {}) and depth < 10:
            src, orig = imports[stem][name]
            return resolve(src, orig, depth + 1)
        return None

    def field_default(value) -> tuple[bool, str | None]:
        """(required, alias) for a class-body field default."""
        if value is None:
            return True, None
        if isinstance(value, ast.Call) and getattr(value.func, "id", getattr(value.func, "attr", "")) == "Field":
            alias = None
            has_default = False
            if value.args:
                first = value.args[0]
                has_default = not (isinstance(first, ast.Constant) and first.value is Ellipsis)
            for kw in value.keywords:
                if kw.arg in ("default", "default_factory"):
                    has_default = True
                elif kw.arg == "alias" and isinstance(kw.value, ast.Constant):
                    alias = kw.value.value
            return (not has_default), alias
        return False, None

    def fields_of(stem: str, name: str, seen=()) -> tuple[dict[str, bool], bool]:
        node = classes[(stem, name)]
        fields: dict[str, bool] = {}
        open_ = False
        for base in node.bases:
            bname = base.id if isinstance(base, ast.Name) else getattr(base, "attr", "")
            if not bname or bname in _ROOT_BASES:
                continue
            target = resolve(stem, bname)
            if target is None or target in seen:
                continue
            bf, bo = fields_of(*target, seen=seen + (target,))
            fields.update(bf)
            open_ = open_ or bo
        for stmt in node.body:
            if isinstance(stmt, ast.AnnAssign) and isinstance(stmt.target, ast.Name):
                fname = stmt.target.id
                if fname == "model_config" or "ClassVar" in ast.unparse(stmt.annotation):
                    continue
                required, alias = field_default(stmt.value)
                if alias:
                    fields[alias] = required
                    fields.setdefault(fname, False)  # populate_by_name: the Python name is accepted too
                else:
                    fields[fname] = required
            elif isinstance(stmt, ast.Assign) and any(getattr(t, "id", "") == "model_config" for t in stmt.targets):
                text = ast.unparse(stmt.value)
                if "'extra'" in text or '"extra"' in text:
                    open_ = "allow" in text
        return fields, open_

    decl: dict[str, dict[str, tuple]] = {"method": {}, "canonical_method": {}}

    def registry_fn(stem: str, func) -> str | None:
        if isinstance(func, ast.Name):
            src = imports.get(stem, {}).get(func.id)
            if src and src[0] == "registry" and src[1] in decl:
                return src[1]
        return None

    def take_call(stem: str, call: ast.Call, env: dict) -> None:
        kind = registry_fn(stem, call.func)
        if kind is None or not call.args:
            return
        first = call.args[0]
        if isinstance(first, ast.Name):
            first = env.get(first.id, first)
        if not (isinstance(first, ast.Constant) and isinstance(first.value, str)):
            return
        params = next((kw.value for kw in call.keywords if kw.arg == "params"), None)
        if isinstance(params, ast.Name):
            params = env.get(params.id, params)
        pname = params.id if isinstance(params, ast.Name) else None
        decl[kind][first.value] = (stem, call.lineno, pname)

    for stem, tree in trees.items():
        for node in tree.body:
            call = None
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                call = node.value
            elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
                call = node.value
            if call is not None:
                take_call(stem, call, {})
            elif isinstance(node, ast.For) and isinstance(node.iter, (ast.Tuple, ast.List)):
                targets = node.target.elts if isinstance(node.target, ast.Tuple) else [node.target]
                names = [t.id for t in targets if isinstance(t, ast.Name)]
                for item in node.iter.elts:
                    values = item.elts if isinstance(item, ast.Tuple) else [item]
                    env = dict(zip(names, values))
                    for stmt in node.body:
                        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
                            take_call(stem, stmt.value, env)

    def params_of(entry):
        stem, line, pname = entry
        if pname is None:
            return {}, True
        target = resolve(stem, pname)
        if target is None:
            raise SystemExit(f"cannot resolve params class {pname} ({stem}.py:{line})")
        return fields_of(*target)

    # ── reach: who answers a shared method on the native socket ─────────────────────────────
    gw = ha / "gateway"
    known = set(decl["method"]) | set(decl["canonical_method"])

    def literal_strings(node) -> set[str]:
        out = set()
        for sub in ast.walk(node):
            if isinstance(sub, ast.Constant) and isinstance(sub.value, str):
                out.add(sub.value)
        return out

    def module_constant(tree: ast.Module, name: str):
        for node in tree.body:
            if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == name for t in node.targets):
                return node.value
            if isinstance(node, ast.AnnAssign) and getattr(node.target, "id", "") == name:
                return node.value
        return None

    served: set[str] = set()
    visited: set[str] = set()

    def scan_handlers(mod: str, func: ast.AST, tree: ast.Module) -> None:
        served.update(s for s in literal_strings(func) if s in known)
        for sub in ast.walk(func):
            if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                value = module_constant(tree, sub.id)
                if value is not None:
                    served.update(s for s in literal_strings(value) if s in known)
            if isinstance(sub, ast.ImportFrom) and (sub.module or "").startswith("gateway."):
                for alias in sub.names:
                    if alias.name == "handlers":
                        follow(sub.module.split(".", 1)[1])

    def follow(mod: str) -> None:
        if mod in visited:
            return
        visited.add(mod)
        path = gw / f"{mod}.py"
        if not path.exists():
            return
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in tree.body:
            if isinstance(node, ast.FunctionDef) and node.name == "handlers":
                scan_handlers(mod, node, tree)

    sc_path = gw / "session_controls.py"
    sc_tree = ast.parse(sc_path.read_text(encoding="utf-8"), filename=str(sc_path))
    visited.add("session_controls")
    for node in ast.walk(sc_tree):
        if isinstance(node, ast.FunctionDef) and node.name == "handlers":
            scan_handlers("session_controls", node, sc_tree)
    # ``dispatch`` serves GROUP_METHODS and profiles.list through dispatch_group_control
    # (HA/gateway/session_controls.py 456-457).
    grp_path = gw / "session_group_controls.py"
    grp_tree = ast.parse(grp_path.read_text(encoding="utf-8"), filename=str(grp_path))
    group_methods = module_constant(grp_tree, "GROUP_METHODS")
    served.update(s for s in literal_strings(group_methods) if s in known)
    served.add("profiles.list")
    # Connector verbs are authority-served only when ``owner.type == "session"``; an account owner
    # (the Connections page) falls through to the legacy handler (session_controls.py 462-471).
    conn_path = gw / "session_connections.py"
    conn_tree = ast.parse(conn_path.read_text(encoding="utf-8"), filename=str(conn_path))
    connection_methods = literal_strings(module_constant(conn_tree, "METHODS"))

    fb_path = ha / "tui_gateway" / "ws_legacy_fallback.py"
    fb_tree = ast.parse(fb_path.read_text(encoding="utf-8"), filename=str(fb_path))
    process_global = literal_strings(module_constant(fb_tree, "_PROCESS_GLOBAL"))
    session_ns = tuple(sorted(literal_strings(module_constant(fb_tree, "_SESSION_NAMESPACES"))))
    session_allowed = literal_strings(module_constant(fb_tree, "_SESSION_FALLBACK_ALLOWED"))

    contracts, sources, notes = {}, {}, {}
    shared, open_set = set(), set()
    missing = []
    for name in STAGE2_VERBS:
        if name in decl["canonical_method"]:
            entry = decl["canonical_method"][name]
            kind = "canonical"
            if name in decl["method"]:
                shared.add(name)
        elif name in decl["method"]:
            entry = decl["method"][name]
            if name in connection_methods:
                kind = "legacy"
                notes[name] = ("authority-served only when owner.type == 'session' (HA/gateway/session_controls.py "
                               "462-471); an account owner, as the Connections page sends, reaches the legacy handler")
            elif name in served:
                kind = "authority"
            elif name in process_global or (name.startswith(session_ns) and name not in session_allowed):
                kind = "blocked"
            else:
                kind = "legacy"
        else:
            missing.append(name)
            continue
        fields, open_ = params_of(entry)
        required = " ".join(sorted(k for k, req in fields.items() if req))
        optional = " ".join(sorted(k for k, req in fields.items() if not req))
        contracts[name] = (kind, required, optional)
        sources[name] = f"tui_gateway/contracts/{entry[0]}.py:{entry[1]}"
        if open_:
            open_set.add(name)
    if missing:
        raise SystemExit(f"no contract found for: {', '.join(missing)}")
    return {"CONTRACTS": contracts, "SOURCES": sources, "SHARED_CANONICAL": shared, "OPEN_PARAMS": open_set,
            "NOTES": notes}


def _render(gen: dict) -> str:
    lines = ["# BEGIN GENERATED (tools/mock-gateway/stage2/_contracts.py --write; do not edit by hand)",
             "CONTRACTS: dict[str, tuple[str, str, str]] = {"]
    for name in STAGE2_VERBS:
        kind, req, opt = gen["CONTRACTS"][name]
        lines.append(f"    {name!r}: ({kind!r}, {req!r},")
        lines.append(f"        {opt!r}),")
    lines.append("}")
    lines.append("SOURCES: dict[str, str] = {")
    for name in STAGE2_VERBS:
        lines.append(f"    {name!r}: {gen['SOURCES'][name]!r},")
    lines.append("}")
    for key in ("SHARED_CANONICAL", "OPEN_PARAMS"):
        items = sorted(gen[key])
        lines.append(f"{key}: frozenset[str] = frozenset({{{', '.join(repr(i) for i in items)}}})"
                     if items else f"{key}: frozenset[str] = frozenset()")
    lines.append("NOTES: dict[str, str] = {")
    for name in STAGE2_VERBS:
        if name in gen["NOTES"]:
            lines.append(f"    {name!r}: {gen['NOTES'][name]!r},")
    lines.append("}")
    lines.append("# END GENERATED")
    return "\n".join(lines)


def _main(argv: list[str]) -> int:
    import argparse
    from pathlib import Path

    ap = argparse.ArgumentParser(description="Regenerate the Stage 2 contract table from the Hermes sources (text).")
    ap.add_argument("--ha", default=HA_DEFAULT, help="hermes-agent source root (read as text only)")
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="exit 1 when the table differs from the sources")
    group.add_argument("--write", action="store_true", help="rewrite the GENERATED block of this file")
    group.add_argument("--show", metavar="METHOD", help="print one generated entry")
    args = ap.parse_args(argv)
    gen = _gen(args.ha)
    if args.show:
        name = args.show
        if name not in gen["CONTRACTS"]:
            print(f"{name}: not a Stage 2 verb", file=sys.stderr)
            return 1
        kind, req, opt = gen["CONTRACTS"][name]
        print(f"{name}  kind={kind}  source={gen['SOURCES'][name]}")
        print(f"  required: {req or '-'}\n  optional: {opt or '-'}")
        if name in gen["SHARED_CANONICAL"]:
            print("  shared canonical: missing keys are left to the handler")
        if name in gen["OPEN_PARAMS"]:
            print("  open params (extra='allow')")
        if name in gen["NOTES"]:
            print(f"  note: {gen['NOTES'][name]}")
        return 0
    me = Path(__file__).resolve()
    text = me.read_text(encoding="utf-8")
    start = text.index("# BEGIN GENERATED")
    end = text.index("# END GENERATED") + len("# END GENERATED")
    new = text[:start] + _render(gen) + text[end:]
    if args.check:
        if new == text:
            print("_contracts.py is up to date")
            return 0
        print("_contracts.py differs from the Hermes sources; run --write", file=sys.stderr)
        return 1
    if new != text:
        tmp = me.with_suffix(".py.tmp")
        tmp.write_text(new, encoding="utf-8")
        tmp.replace(me)
        print(f"wrote {len(gen['CONTRACTS'])} contracts")
    else:
        print("_contracts.py already up to date")
    return 0


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.exit(_main(sys.argv[1:]))
