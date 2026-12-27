#!/usr/bin/env python3
"""Check that every assets/... path referenced by the Capiz web UI exists.

Scans Capiz/Web for .html, .css, .js and .mjs files, extracts asset paths
(assets/<...>.<ext>, including ../assets/ in stylesheets), resolves them the way
the page would (CSS url() relative to the stylesheet; HTML and JS relative to the
document, Web/), and reports the ones whose file is missing.

Each referencing file is classified by whether Capiz actually loads it
(reachable from sidepanel.html / native/preload.js through <script>, <link>,
static and literal dynamic imports, and CSS @import). Missing files referenced
from loaded files are errors; from files that are never loaded, warnings.
Template-literal paths (with ${...}) cannot be resolved statically and are
listed separately.

  python3 tools/art/check_assets.py            # exit 1 when a loaded file references a missing asset
  python3 tools/art/check_assets.py --verbose  # also list every checked reference

Python 3 standard library only.
"""

import argparse
import os
import posixpath
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WEB = os.path.join(ROOT, 'Capiz', 'Web')
ENTRIES = ['sidepanel.html', 'native/preload.js']
EXTS = 'png|webp|svg|woff2|woff|ttf|otf|jpg|jpeg|gif|ico|mp4|webm|mp3|wav|json|txt'
ASSET_RE = re.compile(r'(?<![\w/.-])((?:\.\./|\./)*assets/[A-Za-z0-9_@%+./-]*?\.(?:' + EXTS + r'))(?:#[\w-]+)?(?![\w.])')
TEMPLATE_RE = re.compile(r'`[^`]*assets/[^`]*\$\{[^`]*`')
CSS_COMMENT = re.compile(r'/\*.*?\*/', re.S)
HTML_COMMENT = re.compile(r'<!--.*?-->', re.S)
IMPORT_RES = [
    re.compile(r'''\bimport\s*(?:[\w*{}\s,]+?\s*from\s*)?['"]([^'"]+)['"]'''),
    re.compile(r'''\bexport\s*[\w*{}\s,]+?\s*from\s*['"]([^'"]+)['"]'''),
    re.compile(r'''\bimport\(\s*['"]([^'"]+)['"]\s*\)'''),
]
HTML_LINK_RES = [
    re.compile(r'''<script\b[^>]*\bsrc=["']([^"']+)["']'''),
    re.compile(r'''<link\b[^>]*\bhref=["']([^"']+)["']'''),
]
CSS_IMPORT_RE = re.compile(r'''@import\s+(?:url\()?\s*["']?([^"')\s;]+)''')


def web_files():
    out = []
    for dirpath, dirnames, filenames in os.walk(WEB):
        dirnames[:] = [d for d in dirnames if not d.startswith('.')]
        for name in filenames:
            if name.endswith(('.html', '.css', '.js', '.mjs')):
                out.append(os.path.relpath(os.path.join(dirpath, name), WEB).replace(os.sep, '/'))
    return sorted(out)


def read(rel):
    with open(os.path.join(WEB, rel), encoding='utf-8', errors='replace') as fh:
        return fh.read()


def resolve(base_rel, ref):
    ref = ref.split('#', 1)[0].split('?', 1)[0]
    if ref.startswith(('http:', 'https:', 'data:', 'blob:', 'chrome:', 'hermes-studio:')):
        return None
    base_dir = posixpath.dirname(base_rel)
    return posixpath.normpath(posixpath.join(base_dir, ref))


def reachable_files(files):
    seen = set()
    stack = [e for e in ENTRIES if e in files]
    while stack:
        rel = stack.pop()
        if rel in seen:
            continue
        seen.add(rel)
        text = read(rel)
        refs = []
        if rel.endswith('.html'):
            text = HTML_COMMENT.sub('', text)
            for rx in HTML_LINK_RES:
                refs += rx.findall(text)
        elif rel.endswith('.css'):
            refs += CSS_IMPORT_RE.findall(CSS_COMMENT.sub('', text))
        else:
            for rx in IMPORT_RES:
                refs += rx.findall(text)
        for ref in refs:
            target = resolve(rel, ref)
            if target and target in files and target not in seen:
                stack.append(target)
    return seen


def asset_refs(rel, text):
    """(path as written, resolved path) for each asset reference in a file."""
    if rel.endswith('.css'):
        text = CSS_COMMENT.sub('', text)
    elif rel.endswith('.html'):
        text = HTML_COMMENT.sub('', text)
    out = []
    for m in ASSET_RE.finditer(text):
        ref = m.group(1)
        if rel.endswith('.css') or ref.startswith(('../', './')):
            target = resolve(rel, ref)          # relative to this file
        else:
            target = posixpath.normpath(ref)    # relative to the document (Web/)
        out.append((ref, target, text.count('\n', 0, m.start()) + 1))
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description='Report missing assets referenced by the Capiz web UI.')
    parser.add_argument('--verbose', '-v', action='store_true')
    args = parser.parse_args(argv)
    files = web_files()
    fileset = set(files)
    loaded = reachable_files(fileset)
    errors, warnings, dynamic = [], [], []
    checked = 0
    for rel in files:
        text = read(rel)
        for m in TEMPLATE_RE.finditer(text):
            dynamic.append((rel, text.count('\n', 0, m.start()) + 1, m.group(0)[:100]))
        for ref, target, line in asset_refs(rel, text):
            checked += 1
            exists = os.path.isfile(os.path.join(WEB, target))
            if args.verbose:
                print(f'  {"ok     " if exists else "MISSING"} {rel}:{line}  {ref}')
            if not exists:
                (errors if rel in loaded else warnings).append((rel, line, ref, target))
    print(f'Checked {checked} asset references in {len(files)} files ({len(loaded)} loaded by Capiz).')
    if errors:
        print(f'\nMISSING in loaded files ({len(errors)}):')
        for rel, line, ref, target in errors:
            print(f'  {rel}:{line}  {ref}  -> Web/{target}')
    if warnings:
        print(f'\nMissing in files Capiz never loads ({len(warnings)}, warnings):')
        for rel, line, ref, target in warnings:
            print(f'  {rel}:{line}  {ref}')
    if dynamic:
        print(f'\nTemplate paths not checked statically ({len(dynamic)}):')
        for rel, line, snippet in dynamic:
            print(f'  {rel}:{line}  {snippet}')
    if not errors and not warnings:
        print('All referenced assets exist.')
    elif not errors:
        print('\nNo missing assets in loaded files.')
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
