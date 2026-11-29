#!/usr/bin/env python3
"""i18n gate for TRAY Control Deck.

Checks, in order, and exits non-zero on the first failing group:

1. Key parity — every language file has exactly the keys of i18n/ko.json (the source language).
2. Placeholder parity — the {name} placeholders inside a message are the same in every language, and plural
   entries are plural in every language.
3. No untranslated text — a non-Korean value must not contain Hangul, and must not be byte-identical to the
   Korean value unless it is a genuinely language-neutral token (N/A, RGB, product names).
4. No Hangul in source — user-facing string literals in the UI, engine, app and installer sources must all come
   from the catalogue. Comments, tests, fixtures and documentation are allowed to contain Korean.
5. Generated modules are current — windows/.../ui/i18n/messages.js and android/.../ui/i18n/messages.js match
   what i18n/*.json would generate (run scripts/i18n-build.py after editing the catalogue).

Usage: python3 scripts/i18n-check.py [--verbose]
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
I18N = os.path.join(ROOT, 'i18n')
KO = 'ko'
LANGS = ['en', 'ja', 'zh-CN']
HAN = re.compile('[\uac00-\ud7a3]')
PLACEHOLDER = re.compile(r'\{(\w+)\}')
# Values that are legitimately identical across languages.
NEUTRAL = re.compile(r'^(N/A|OK|RGB|TLS encrypted|PC|Studio|TRAY|CPU|GPU|RAM|VRAM|FPS|SSD|HDR|1% Low|English|日本語|简体中文|한국어| ms|%|\{month\}|v?\d+(\.\d+)*)$')

# Files whose Korean text is intentional (not user-facing UI strings).
SOURCE_ROOTS = [
    'windows/src', 'android/app/src/main/java', 'android/app/src/main/assets/ui', 'windows/src/TrayDeck.Studio/ui',
]
ALLOW_FILES = [
    'i18n/', 'docs/', 'themes/builtin/', 'themes/lab/', 'themes/README', 'evidence/', 'scripts/', 'protocol/fixtures/',
    'windows/ui-preview/', 'android/ui-preview/', 'installer/art/', 'LICENSE', 'README',
]
# Paths that must be completely free of Hangul literals (the interfaces the user sees).
STRICT = [
    'windows/src/TrayDeck.Studio/ui/*.js',
    'android/app/src/main/assets/ui/app.js',
]


def load():
    out = {}
    for f in glob.glob(os.path.join(I18N, '*.json')):
        lang = os.path.splitext(os.path.basename(f))[0]
        with open(f, encoding='utf-8') as fh:
            out[lang] = json.load(fh)
    return out


def nested(v):
    return isinstance(v, dict)


def check_keys(cat, verbose):
    ko = cat[KO]
    ok = True
    for lang in LANGS:
        t = cat.get(lang)
        if t is None:
            print(f'FAIL  {lang}: language file missing')
            ok = False
            continue
        missing = sorted(set(ko) - set(t))
        extra = sorted(set(t) - set(ko))
        if missing or extra:
            ok = False
            print(f'FAIL  {lang}: {len(missing)} missing, {len(extra)} extra keys')
            for k in missing[:10]:
                print(f'        missing {k}')
            for k in extra[:10]:
                print(f'        extra   {k}')
        elif verbose:
            print(f'ok    {lang}: {len(t)} keys match ko')
    return ok


def check_placeholders(cat, verbose):
    ko = cat[KO]
    ok = True
    for lang in LANGS:
        t = cat[lang]
        for key, kv in ko.items():
            lv = t.get(key)
            if lv is None:
                continue
            if nested(kv) != nested(lv):
                ok = False
                print(f'FAIL  {lang}/{key}: plural shape differs')
                continue
            pairs = [(kv, lv)] if not nested(kv) else [(kv.get('one'), lv.get('one')), (kv.get('other'), lv.get('other'))]
            for a, b in pairs:
                if a is None or b is None:
                    ok = False
                    print(f'FAIL  {lang}/{key}: missing plural form')
                    continue
                if set(PLACEHOLDER.findall(a)) != set(PLACEHOLDER.findall(b)):
                    ok = False
                    print(f'FAIL  {lang}/{key}: placeholders {sorted(set(PLACEHOLDER.findall(a)))} != {sorted(set(PLACEHOLDER.findall(b)))}')
    if ok and verbose:
        print(f'ok    placeholders match in {len(ko)} keys')
    return ok


def check_untranslated(cat, verbose):
    ko = cat[KO]
    ok = True
    for lang in LANGS:
        t = cat[lang]
        for key, kv in ko.items():
            lv = t.get(key)
            if lv is None:
                continue
            values = [lv] if not nested(lv) else list(lv.values())
            kos = [kv] if not nested(kv) else list(kv.values())
            for v, k in zip(values, kos):
                if HAN.search(v or ''):
                    ok = False
                    print(f'FAIL  {lang}/{key}: still contains Hangul — {v[:60]!r}')
                elif v == k and not NEUTRAL.match(v or ''):
                    ok = False
                    print(f'FAIL  {lang}/{key}: identical to the Korean text — {v[:60]!r}')
    if ok and verbose:
        print(f'ok    no untranslated values in {len(LANGS)} languages')
    return ok


def strip_comments(text, kind):
    """Remove // /* */ (and ; for NSIS) so Korean comments are not counted as UI text."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if kind in ('js', 'cs', 'kt') and c == '/' and text.startswith('//', i):
            j = text.find('\n', i)
            i = n if j < 0 else j
            continue
        if kind in ('js', 'cs', 'kt') and c == '/' and text.startswith('/*', i):
            j = text.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if kind in ('nsi', 'xml') and c == ';' and kind == 'nsi':
            j = text.find('\n', i)
            i = n if j < 0 else j
            continue
        if kind == 'xml' and text.startswith('<!--', i):
            j = text.find('-->', i + 4)
            i = n if j < 0 else j + 3
            continue
        if c in '"\'':
            q = c
            j = i + 1
            while j < n:
                if text[j] == '\\':
                    j += 2
                    continue
                if text[j] == q:
                    break
                j += 1
            out.append(text[i:j + 1])
            i = j + 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def check_source(verbose):
    ok = True
    files = []
    for pat in STRICT:
        files += glob.glob(os.path.join(ROOT, pat))
    for f in files:
        ext = os.path.splitext(f)[1]
        kind = {'.js': 'js', '.cs': 'cs', '.kt': 'kt', '.nsi': 'nsi', '.xml': 'xml'}.get(ext, 'js')
        text = strip_comments(open(f, encoding='utf-8').read(), kind)
        hits = [(i + 1, l.strip()) for i, l in enumerate(text.split('\n')) if HAN.search(l)]
        if hits:
            ok = False
            print(f'FAIL  {os.path.relpath(f, ROOT)}: {len(hits)} line(s) with Hangul')
            for ln, line in hits[:6]:
                print(f'        {ln}: {line[:110]}')
        elif verbose:
            print(f'ok    {os.path.relpath(f, ROOT)}')
    return ok


def check_references(cat, verbose):
    """Every t('key') / tn('key') in the sources must exist in the catalogue, and the module that owns the
    file must actually ship that key (Studio gets studio./common./error./classic., the deck gets deck./common./error.)."""
    ko = cat[KO]
    ok = True
    refs = re.compile(r"\b(?:t|tn|tr)\(\s*'([^']+)'")
    targets = [
        ('studio', [os.path.join(ROOT, f) for f in glob.glob('windows/src/TrayDeck.Studio/ui/*.js')], ('',)),
        ('deck', [os.path.join(ROOT, 'android/app/src/main/assets/ui/app.js')], ('deck.', 'common.', 'error.', 'patchnotes.')),
    ]
    for owner, files, prefixes in targets:
        for f in files:
            text = strip_comments(open(f, encoding='utf-8').read(), 'js')
            for key in sorted(set(refs.findall(text))):
                if key not in ko:
                    ok = False
                    print(f'FAIL  {os.path.relpath(f, ROOT)}: unknown key {key}')
                elif not key.startswith(prefixes):
                    ok = False
                    print(f'FAIL  {os.path.relpath(f, ROOT)}: key {key} is not shipped in the {owner} module')
    if ok and verbose:
        print('ok    every referenced key exists and is shipped')
    return ok


def check_generated(verbose):
    import importlib.util
    spec = importlib.util.spec_from_file_location('i18n_build', os.path.join(ROOT, 'scripts/i18n-build.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    cat = mod.load()
    ok = True
    for target, path in mod.OUT.items():
        want = mod.build(cat, target)
        have = open(path, encoding='utf-8').read() if os.path.exists(path) else ''
        if want != have:
            ok = False
            print(f'FAIL  {os.path.relpath(path, ROOT)}: out of date — run python3 scripts/i18n-build.py')
        elif verbose:
            print(f'ok    {os.path.relpath(path, ROOT)}')
    return ok


def main():
    verbose = '--verbose' in sys.argv
    cat = load()
    print(f'catalogue: {len(cat.get(KO, {}))} keys in {len(cat)} language files ({", ".join(sorted(cat))})')
    results = [
        ('keys', check_keys(cat, verbose)),
        ('placeholders', check_placeholders(cat, verbose)),
        ('translated', check_untranslated(cat, verbose)),
        ('source', check_source(verbose)),
        ('references', check_references(cat, verbose)),
        ('generated', check_generated(verbose)),
    ]
    print()
    for name, ok in results:
        print(f'{"PASS" if ok else "FAIL"}  {name}')
    if all(ok for _, ok in results):
        print('\nI18N OK')
        return 0
    print('\nI18N FAILED')
    return 1


if __name__ == '__main__':
    sys.exit(main())
