#!/usr/bin/env python3
"""Compile plugins/*/plugin.json into the deck's ES module (android/.../ui/plugins.js).

The player page runs with `connect-src 'none'`, so it cannot fetch a manifest at runtime: the manifests are valid
according to protocol/plugin.schema.json and baked into one module the same way i18n/messages.js is.

    python3 scripts/plugins-build.py             # write the module
    python3 scripts/plugins-build.py --check     # verify the module matches plugins/ (CI)
    python3 scripts/plugins-build.py --validate  # validate manifests only
"""
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'plugins')
OUT = os.path.join(ROOT, 'android/app/src/main/assets/ui/plugins.js')
LANGS = ('ko', 'en', 'ja', 'zh-CN')
ID_OK = re.compile(r'^[a-z0-9][a-z0-9-]{1,31}$')
SAFE_ACTIONS = {
    'audio.master.set', 'audio.master.step', 'audio.master.mute', 'audio.mic.mute',
    'audio.app.set', 'audio.app.mute', 'media.toggle', 'media.play', 'media.pause', 'media.next', 'media.previous',
    'media.seek', 'media.rate', 'keyboard.hotkey', 'keyboard.text', 'mouse.click', 'mouse.scroll',
    'display.brightness', 'pc.lock', 'pc.abort', 'deck.page', 'deck.ambient', 'url.open', 'system.goodnight',
    'system.goodmorning',
}


def err(pid, msg):
    return '%s: %s' % (pid or '?', msg)


def validate(doc, seen=None):
    """Returns (errors, warnings). Never raises: a bad plugin is skipped, the deck keeps working."""
    e, w = [], []
    if not isinstance(doc, dict):
        return ['manifest is not an object'], []
    pid = doc.get('id')
    if doc.get('schemaVersion') != 1:
        e.append(err(pid, 'schemaVersion must be 1'))
    if not isinstance(pid, str) or not ID_OK.match(pid):
        e.append(err(pid, 'id must be a-z0-9- (2..32 chars)'))
    elif seen is not None and pid in seen:
        e.append(err(pid, 'duplicate id'))
    if not isinstance(doc.get('version'), str) or not doc['version'].strip():
        e.append(err(pid, 'version is required'))
    names = doc.get('names')
    if not isinstance(names, dict) or not names.get('ko') or not names.get('en'):
        e.append(err(pid, 'names needs ko and en'))
    else:
        for k in names:
            if k not in LANGS:
                w.append(err(pid, 'unknown language in names: ' + k))
    desc = doc.get('descriptions')
    if desc is not None and not isinstance(desc, dict):
        e.append(err(pid, 'descriptions must be an object'))
    buttons = doc.get('buttons')
    if not isinstance(buttons, list) or not 1 <= len(buttons) <= 24:
        e.append(err(pid, 'buttons must be a list of 1..24'))
        return e, w
    ids = set()
    for i, b in enumerate(buttons):
        tag = '%s/button[%d]' % (pid, i)
        if not isinstance(b, dict):
            e.append(tag + ': not an object'); continue
        bid = b.get('id')
        if not isinstance(bid, str) or not bid:
            e.append(tag + ': id required')
        elif bid in ids:
            e.append(tag + ': duplicate id')
        else:
            ids.add(bid)
        labels = b.get('labels')
        if not isinstance(labels, dict) or not labels.get('ko') or not labels.get('en'):
            e.append(tag + ': labels needs ko and en')
        steps = b.get('steps')
        if not isinstance(steps, list) or not 1 <= len(steps) <= 12:
            e.append(tag + ': steps must be 1..12'); continue
        for j, s in enumerate(steps):
            stag = '%s/step[%d]' % (tag, j)
            if not isinstance(s, dict):
                e.append(stag + ': not an object'); continue
            kinds = [k for k in ('action', 'page', 'text', 'wait') if k in s]
            if len(kinds) != 1:
                e.append(stag + ': exactly one of action/page/text/wait'); continue
            if 'action' in s:
                a = s['action']
                if not isinstance(a, str) or not a:
                    e.append(stag + ': action must be text')
                elif a not in SAFE_ACTIONS:
                    e.append(stag + ': action not allowed for plugins: ' + str(a))
                if 'args' in s and not isinstance(s['args'], dict):
                    e.append(stag + ': args must be an object')
            if 'text' in s and (not isinstance(s['text'], str) or len(s['text']) > 65536):
                e.append(stag + ': text must be <= 64 KiB')
            if 'wait' in s and (not isinstance(s['wait'], (int, float)) or not 0 <= s['wait'] <= 5000):
                e.append(stag + ': wait must be 0..5000 ms')
            if 'page' in s and not isinstance(s['page'], str):
                e.append(stag + ': page must be text')
    extra = set(doc) - {'schemaVersion', 'id', 'version', 'author', 'license', 'homepage', 'names', 'descriptions', 'buttons'}
    if extra:
        w.append(err(pid, 'unknown fields ignored: ' + ', '.join(sorted(extra))))
    return e, w


def load_all():
    plugins, errors, warnings = [], [], []
    seen = set()
    if not os.path.isdir(SRC):
        return plugins, errors, warnings
    for name in sorted(os.listdir(SRC)):
        folder = os.path.join(SRC, name)
        man = os.path.join(folder, 'plugin.json')
        if not os.path.isdir(folder) or not os.path.isfile(man):
            continue
        try:
            with open(man, encoding='utf-8') as f:
                doc = json.load(f)
        except Exception as ex:
            errors.append(err(name, 'invalid JSON: %s' % ex))
            continue
        e, w = validate(doc, seen)
        errors += e
        warnings += w
        if e:
            continue
        seen.add(doc['id'])
        plugins.append(doc)
    return plugins, errors, warnings


def render(plugins):
    body = json.dumps(plugins, ensure_ascii=False, separators=(',', ':'), sort_keys=False)
    return ('// GENERATED FILE — do not edit by hand.\n'
            '// Source: plugins/*/plugin.json (python3 scripts/plugins-build.py).\n'
            '// Fetched at build time because the page runs with connect-src \'none\'.\n'
            'export default ' + body + ';\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--check', action='store_true', help='fail when the generated module differs from plugins/')
    ap.add_argument('--validate', action='store_true', help='validate manifests only')
    a = ap.parse_args()
    plugins, errors, warnings = load_all()
    for w in warnings:
        print('warn  ' + w)
    for e in errors:
        print('FAIL  ' + e)
    text = render(plugins)
    if a.validate:
        print('plugins:', len(plugins), 'errors:', len(errors))
        return 1 if errors else 0
    if a.check:
        current = ''
        if os.path.isfile(OUT):
            with open(OUT, encoding='utf-8') as f:
                current = f.read()
        if errors:
            return 1
        if current != text:
            print('FAIL  android/app/src/main/assets/ui/plugins.js is stale — run python3 scripts/plugins-build.py')
            return 1
        print('OK    %d plugin(s) match the generated module' % len(plugins))
        return 0
    if errors:
        print('not writing: fix the manifests above')
        return 1
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(text)
    print('wrote', os.path.relpath(OUT, ROOT), '(%d plugin(s), %d bytes)' % (len(plugins), len(text)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
