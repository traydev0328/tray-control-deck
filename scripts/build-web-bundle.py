#!/usr/bin/env python3
"""Builds the OTA web bundle — `tray-deck-web-bundle-<version>.zip`.

The APK / Setup keeps the native engine (sockets, TLS, haptics, biometrics, file I/O, the WebView container) and this
ZIP carries everything that changes far more often: the deck UI, the Studio UI, the built-in themes, the four language
files, the community presets that ship with the app, and the generated action/tile catalogue.

Layout inside the ZIP (see BundleManager on both sides):

    bundle.json                 manifest: version, minNativeVersion, every file with sha256 + size
    deck/…                      the tablet/phone player UI (served as /ui/… by AssetServer)
    studio/…                    the Windows/browser Studio UI
    themes/*.json               built-in themes
    i18n/{ko,en,ja,zh-CN}.json  language packs
    presets/*.json              bundled preset catalogue
    catalog/actions.json        action catalogue (derived from Catalogs.cs)
    catalog/tiles.json          tile kinds (derived from Profile.cs)

The ZIP is written deterministically (sorted entries, fixed timestamps) so the same source always produces the same
bytes and `--check` can tell whether a published bundle is stale.

    python3 scripts/build-web-bundle.py                 # dist/tray-deck-web-bundle-<version>.zip
    python3 scripts/build-web-bundle.py --check dist/…  # verify a bundle against this checkout
"""
import argparse
import hashlib
import io
import json
import os
import re
import sys
import zipfile
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_VERSION = '2.0.0'
SCHEMA = 1
ZIP_DATE = (2026, 1, 1, 0, 0, 0)


def sha_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read(path: str) -> bytes:
    with open(path, 'rb') as f:
        return f.read()


def generated_fx() -> dict:
    """The theme runtime + the shared patch-notes overlay, generated exactly the way the Gradle bundleThemes task and the
    Studio csproj do it: themes/runtime/* + themes/builtin/*.json → fx/builtin-themes.js + shared/ui/*."""
    out = {}
    runtime = os.path.join(ROOT, 'themes/runtime')
    for name in sorted(os.listdir(runtime)):
        if name.endswith(('.js', '.css')):
            out[name] = read(os.path.join(runtime, name))
    builtin = []
    for name in sorted(os.listdir(os.path.join(ROOT, 'themes/builtin'))):
        if name.endswith('.json'):
            builtin.append(json.loads(read(os.path.join(ROOT, 'themes/builtin', name))))
    out['builtin-themes.js'] = ('// GENERATED — built-in themes bundled for the player (scripts/build-web-bundle.py).\n'
                                'export default ' + json.dumps(builtin, ensure_ascii=False, separators=(',', ':')) + ';\n').encode('utf-8')
    shared = os.path.join(ROOT, 'shared/ui')
    for name in sorted(os.listdir(shared)):
        if name.endswith(('.js', '.css')):
            out[name] = read(os.path.join(shared, name))
    return out


def collect() -> dict:
    """Every file that belongs in the bundle, as bundle-path -> bytes."""
    files = {}

    def add(src: str, dest: str) -> None:
        if not os.path.isfile(src):
            raise SystemExit('missing input: ' + os.path.relpath(src, ROOT))
        files[dest] = read(src)

    def add_tree(src_dir: str, dest_dir: str, exts=None) -> None:
        if not os.path.isdir(src_dir):
            raise SystemExit('missing input directory: ' + os.path.relpath(src_dir, ROOT))
        for base, _dirs, names in os.walk(src_dir):
            for name in sorted(names):
                if exts and not name.endswith(tuple(exts)):
                    continue
                full = os.path.join(base, name)
                rel = os.path.relpath(full, src_dir).replace(os.sep, '/')
                files[dest_dir + '/' + rel] = read(full)

    add_tree(os.path.join(ROOT, 'android/app/src/main/assets/ui'), 'deck')
    for name, data in generated_fx().items():
        files['deck/fx/' + name] = data
    add_tree(os.path.join(ROOT, 'windows/src/TrayDeck.Studio/ui'), 'studio')
    for name, data in generated_fx().items():
        files['studio/' + (name if name.startswith('patch-notes') else 'fx/' + name)] = data
    add_tree(os.path.join(ROOT, 'themes/builtin'), 'themes', ('.json',))
    add_tree(os.path.join(ROOT, 'i18n'), 'i18n', ('.json',))
    add_tree(os.path.join(ROOT, 'presets'), 'presets', ('.json',))
    files['catalog/actions.json'] = action_catalog()
    files['catalog/tiles.json'] = tile_catalog()
    return files


def action_catalog() -> bytes:
    """Action catalogue derived from the engine's single source of truth (Model/Catalogs.cs)."""
    src = read(os.path.join(ROOT, 'windows/src/TrayDeck.Core/Model/Catalogs.cs')).decode('utf-8')
    rx = re.compile(r'new\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*RiskClass\.(\w+),\s*(true|false)([^)]*)\)')
    rows = []
    for m in rx.finditer(src):
        rest = m.group(6)
        rows.append({
            'type': m.group(1),
            'category': m.group(2),
            'nameKo': m.group(3),
            'risk': m.group(4).lower(),
            'idempotent': m.group(5) == 'true',
            'tabletLocal': 'TabletLocal: true' in rest,
            'needsUnlockedSession': 'NeedsUnlockedSession: true' in rest,
        })
    if not rows:
        raise SystemExit('could not read the action catalogue from Catalogs.cs')
    doc = {'schemaVersion': SCHEMA, 'count': len(rows), 'actions': rows}
    return json.dumps(doc, ensure_ascii=False, indent=2).encode('utf-8')


def tile_catalog() -> bytes:
    src = read(os.path.join(ROOT, 'windows/src/TrayDeck.Core/Model/Profile.cs')).decode('utf-8')
    block = re.search(r'public const string Action = ([^;]+);', src)
    if not block:
        raise SystemExit('could not read the tile kinds from Profile.cs')
    names = re.findall(r'(\w+)\s*=\s*"([^"]+)"', block.group(1))
    rows = [{'name': n, 'kind': k} for n, k in names]
    gestures = re.search(r'public static readonly string\[\] All = \[([^\]]+)\];', read(os.path.join(ROOT, 'windows/src/TrayDeck.Core/Model/DeckFeatures.cs')).decode('utf-8'))
    doc = {
        'schemaVersion': SCHEMA,
        'kinds': rows,
        'gestures': re.findall(r'"(tap|longPress|doubleTap|swipeUp|swipeDown|swipeLeft|swipeRight)"', gestures.group(1)) if gestures else ['tap', 'longPress', 'doubleTap'],
    }
    return json.dumps(doc, ensure_ascii=False, indent=2).encode('utf-8')


def build(version: str, min_native: str | None = None, notes: str | None = None) -> tuple[bytes, dict]:
    files = collect()
    entries = []
    for path in sorted(files):
        data = files[path]
        entries.append({'path': path, 'sha256': sha_bytes(data), 'bytes': len(data)})
    manifest = {
        'schemaVersion': SCHEMA,
        'bundleId': 'tray-deck-web-' + version,
        'version': version,
        'minNativeVersion': min_native or version,
        'createdAt': datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
        'entry': 'deck/index.html',
        'notes': notes or 'TRAY Control Deck %s web bundle' % version,
        'files': entries,
    }
    # createdAt is the only wall-clock field; keep it out of the deterministic comparison by fixing it on request.
    if os.environ.get('TRAY_BUNDLE_FIXED_TIME') == '1':
        manifest['createdAt'] = '2026-01-01T00:00:00Z'
    files[BundleManifestName] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path in sorted(files):
            info = zipfile.ZipInfo(path, date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, files[path])
    data = buf.getvalue()
    summary = {
        'version': version,
        'minNativeVersion': manifest['minNativeVersion'],
        'files': len(entries),
        'bytes': len(data),
        'sha256': sha_bytes(data),
    }
    return data, summary


BundleManifestName = 'bundle.json'


def write(version: str, out: str | None, min_native: str | None, notes: str | None) -> int:
    data, summary = build(version, min_native, notes)
    out = out or os.path.join(ROOT, 'dist', 'tray-deck-web-bundle-%s.zip' % version)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, 'wb') as f:
        f.write(data)
    print('bundle :', os.path.relpath(out, ROOT))
    print('version:', summary['version'], '(min native', summary['minNativeVersion'] + ')')
    print('files  :', summary['files'])
    print('size   :', summary['bytes'], 'bytes')
    print('sha256 :', summary['sha256'])
    return 0


def check(path: str) -> int:
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        if BundleManifestName not in names:
            print('FAIL  bundle.json is missing')
            return 1
        manifest = json.loads(z.read(BundleManifestName).decode('utf-8'))
        version = manifest.get('version', '')
        expected = collect()
        problems = []
        for path2 in sorted(expected):
            if path2 not in names:
                problems.append('missing from zip: ' + path2)
                continue
            digest = hashlib.sha256(z.read(path2)).hexdigest()
            if digest != sha_bytes(expected[path2]):
                problems.append('differs from the checkout: ' + path2)
        listed = {f['path'] for f in manifest.get('files', [])}
        for extra in sorted(names - set(expected) - {BundleManifestName}):
            problems.append('in the zip but not in this checkout: ' + extra)
        for p in sorted(set(expected) - listed):
            problems.append('not listed in bundle.json: ' + p)
        for f in manifest.get('files', []):
            if f['path'] in names:
                data = z.read(f['path'])
                if len(data) != f['bytes']:
                    problems.append('size mismatch in manifest: ' + f['path'])
                if hashlib.sha256(data).hexdigest() != f['sha256']:
                    problems.append('hash mismatch in manifest: ' + f['path'])
        if problems:
            print('FAIL  bundle %s (%s)' % (os.path.basename(path), version))
            for p in problems[:20]:
                print('      ' + p)
            return 1
    print('OK    bundle %s matches this checkout (%d files)' % (os.path.basename(path), len(expected)))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--version', default=DEFAULT_VERSION)
    ap.add_argument('--min-native', default=None, help='oldest native build that may run this bundle (default: the bundle version)')
    ap.add_argument('--notes', default=None)
    ap.add_argument('--out', default=None)
    ap.add_argument('--check', default=None, help='verify an existing bundle against this checkout')
    ap.add_argument('--stage-ui', default=None, help='write the complete deck/ + studio/ UI trees to this directory')
    a = ap.parse_args()
    if a.stage_ui:
        files = collect()
        for path, data in files.items():
            if not path.startswith(('deck/', 'studio/')):
                continue
            full = os.path.join(a.stage_ui, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'wb') as f:
                f.write(data)
        print('staged UI:', a.stage_ui)
        return 0
    if a.check:
        return check(a.check)
    return write(a.version, a.out, a.min_native, a.notes)


if __name__ == '__main__':
    sys.exit(main())
