#!/usr/bin/env python3
"""Headless Chromium check + screenshots for v1.6.0 (deck player UI and Studio).

Runs the *real* pages (the same files the APK and the Setup ship) against the preview mocks, so a broken selector or a
JavaScript error fails the check instead of hiding until someone taps it on a device. Screenshots land in
evidence/v1.6.0/.

    python3 scripts/v16-render-check.py            # deck + studio
    python3 scripts/v16-render-check.py --deck     # only the player UI
    python3 scripts/v16-render-check.py --studio   # only the Studio

The pages are served from a staged copy built by scripts/build-web-bundle.py --stage-ui, which is also exactly what goes
into the OTA bundle — so this check covers the bundle contents too.
"""
import argparse
import functools
import http.server
import json
import os
import socketserver
import subprocess
import sys
import threading
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGE = os.path.join(ROOT, 'dist', 'ui-stage')
OUT = os.path.join(ROOT, 'evidence', 'v1.6.0')


def stage():
    subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'build-web-bundle.py'), '--stage-ui', STAGE], check=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve(directory):
    handler = functools.partial(Quiet, directory=directory)
    srv = socketserver.TCPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding='utf-8') as f:
        return f.read()


def deck_checks(page_mod, out):
    """The player UI: every screen of the ten v1.6.0 features, plus the interactions that prove they work."""
    profile = read('protocol', 'fixtures', 'default-profile.json')
    mock = read('android', 'ui-preview', 'mock-bridge.js')
    srv, port = serve(os.path.join(STAGE, 'deck'))
    base = f'http://127.0.0.1:{port}/index.html'
    results = []
    errors = []

    def shot(name, query, viewport, fn=None, wait=2200, lang='ko'):
        ctx = page_mod.new_context(viewport=viewport, device_scale_factor=2 if viewport['width'] < 600 else 1.5,
                                   is_mobile=viewport['width'] < 600, has_touch=True, locale='ko-KR')
        ctx.add_init_script(f"window.__TRAY_DEV__ = true; window.__PROFILE__ = {profile};\nwindow.__PREVIEW_LANG__ = '{lang}';\n{mock}")
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(f'{name}: pageerror {e}'))
        p.on('console', lambda m: errors.append(f'{name}: console {m.text}') if m.type == 'error' else None)
        p.goto(f'{base}?{query}&lang=ko')  # ?lang skips the first-run language picker (deterministic screenshots)
        p.wait_for_timeout(wait)
        # A new version opens its patch notes once per install; __TRAY_DEV__ keeps them out of these screenshots
        # (?pn shows them on purpose) so every step drives the surface under test. v18-render-check covers the overlay.
        if p.locator('.pn-overlay').count():
            p.locator('.pn-cta').first.click()
            p.locator('.pn-overlay').first.wait_for(state='detached', timeout=5000)
            p.wait_for_timeout(300)
        if fn:
            try:
                fn(p)
            except Exception as e:  # a failed step is a failed check, not a crash
                errors.append(f'{name}: step failed — {str(e).splitlines()[0]}')
        p.screenshot(path=os.path.join(out, name + '.png'))
        results.append(name)
        ctx.close()

    def tablet(p, fn):
        return lambda page: fn(page)

    # 1. main page + dashboard page
    shot('deck-tablet-main', 's=deck', {'width': 1333, 'height': 800})
    def gauges(p):
        rows = p.locator('.tile .drow')
        assert rows.count() == 6, f'expected 6 dashboard rows, found {rows.count()}'
        vals = [rows.nth(i).locator('.dv').inner_text() for i in range(rows.count())]
        assert any(v.strip() not in ('—', '') for v in vals), 'dashboard shows no values'
        paths = p.eval_on_selector_all('.tile .drow path.l', 'els => els.filter(e => (e.getAttribute("d") || "").length > 10).length')
        assert paths >= 3, f'expected sparkline paths, found {paths}'
    shot('deck-tablet-dashboard', 's=deck&page=gauges', {'width': 1333, 'height': 800}, gauges)

    # 2. settings + the 60 fps budget
    def settings(p):
        p.click('#tSet')
        p.wait_for_timeout(700)
        perf = p.locator('.sheet .seg').nth(1)
        perf.locator('button').nth(2).click()  # "저부하 60fps"
        p.wait_for_timeout(400)
        has = p.evaluate("document.documentElement.classList.contains('perf-eco')")
        assert has, 'eco mode did not switch the perf-eco class on'
        for sel in ('#edOpen', '#psOpen', '#bOpen', '#bkEx', '#bkIm'):
            assert p.locator(sel).count() == 1, f'missing settings control {sel}'
    shot('deck-tablet-settings', 's=deck', {'width': 1333, 'height': 800}, settings)

    # 3. OTA update centre: staged animation → dialog
    def ota(p):
        p.click('#tSet')
        p.wait_for_timeout(600)
        p.click('#bOpen')
        p.wait_for_timeout(500)
        assert p.locator('.bupd').count() == 1, 'update centre did not open'
        assert p.locator('.bupd-step').count() == 3, 'three steps expected'
        p.locator('.bupd .btn.primary').click()
        p.wait_for_timeout(2600)
        done = p.evaluate("!!document.querySelector('.bupd.done')")
        assert done, 'the update flow never reached its done state'
        assert p.locator('.dialog').count() >= 1, 'no reload dialog after the update'
    shot('deck-tablet-ota', 's=deck', {'width': 1333, 'height': 800}, ota, wait=2600)

    # 4. in-app editor
    def editor(p):
        p.click('#tSet')
        p.wait_for_timeout(500)
        p.click('#edOpen')
        p.wait_for_timeout(700)
        assert p.locator('.editbar').count() == 1, 'edit bar missing'
        p.locator('.tile.act').first.click()
        p.wait_for_timeout(700)
        assert p.locator('.sheet .ed').count() == 1, 'tile editor did not open'
        assert p.locator('.sheet .edicons .ic').count() > 10, 'icon picker missing'
        p.fill('.sheet .edin', 'PREVIEW LABEL')
        p.locator('.sheet .eds').first.select_option(index=2)
    shot('deck-tablet-editor', 's=deck', {'width': 1333, 'height': 800}, editor)

    # 5. preset store
    def presets(p):
        p.click('#tSet')
        p.wait_for_timeout(500)
        p.click('#psOpen')
        p.wait_for_timeout(900)
        assert p.locator('.pcard').count() == 3, 'preset cards missing'
        p.locator('.pcard .btn').first.click()
        p.wait_for_timeout(500)
        assert p.locator('.dialog').count() >= 1, 'import confirmation missing'
        p.locator('.dialog [data-v="1"]').click()
        p.wait_for_timeout(900)
    shot('deck-tablet-presets', 's=deck', {'width': 1333, 'height': 800}, presets)

    # 5b. sliders and dials: a real drag must move the value and send control calls
    def sliders(p):
        sl = p.locator('[data-page="gauges"] .tile .ctl.h').first
        box = sl.bounding_box()
        assert box, 'slider control missing'
        y = box['y'] + box['height'] / 2
        p.mouse.move(box['x'] + 10, y)
        p.mouse.down()
        for i in range(1, 11):
            p.mouse.move(box['x'] + 10 + (box['width'] - 20) * i / 10, y, steps=1)
            p.wait_for_timeout(30)
        p.mouse.up()
        p.wait_for_timeout(400)
        shown = p.locator('[data-page="gauges"] .tile .sv').first.inner_text()
        assert shown.strip() not in ('', '—', '0'), f'slider value did not move (shows {shown!r})'
        calls = p.evaluate("window.__calls ? window.__calls.filter(c => c[0] === 'control').length : -1")
        assert calls != 0, 'no control calls reached the bridge'
    shot('deck-tablet-sliders', 's=deck&page=gauges', {'width': 1333, 'height': 800}, sliders)

    # 6. PIN gate in front of a dangerous button
    def pinpad(p):
        p.locator('[data-page="gauges"] .tile.act').nth(0).click()
        p.wait_for_timeout(500)
        assert p.locator('.pinpad').count() == 1, 'PIN pad did not open for the locked tile'
        for k in ('1', '2', '3', '4'):
            p.locator(f'.pinpad .pk[data-k="{k}"]').click()
            p.wait_for_timeout(120)
        p.wait_for_timeout(1400)
        assert p.locator('.pinpad').count() == 0, 'PIN pad did not close after 4 digits'
    shot('deck-tablet-pinpad', 's=deck&page=gauges', {'width': 1333, 'height': 800}, pinpad)

    # 7. backup / restore through the bridge
    def backup(p):
        p.click('#tSet')
        p.wait_for_timeout(500)
        p.click('#bkEx')            # the sheet closes by itself, then the file is handed to the share sheet
        p.wait_for_timeout(800)
        assert p.locator('.toast').count() >= 1, 'no saved-toast after the backup export'
        p.click('#tSet')
        p.wait_for_timeout(500)
        p.click('#bkIm')
        p.wait_for_timeout(900)
        assert p.locator('.dialog').count() >= 1, 'restore confirmation missing'
        p.locator('.dialog [data-v="1"]').click()
        p.wait_for_timeout(800)
    shot('deck-tablet-backup', 's=deck', {'width': 1333, 'height': 800}, backup)

    # 8. phone layouts (the compact player)
    shot('deck-phone-main', 's=deck', {'width': 412, 'height': 915})
    shot('deck-phone-dashboard', 's=deck&page=gauges', {'width': 412, 'height': 915})

    # 9. patch notes for this version (what a fresh v1.6.0 install shows once)
    def notes(p):
        pass
    shot('deck-patch-notes', 's=deck&pn=1', {'width': 1333, 'height': 800}, notes, wait=2600)

    srv.shutdown()
    return results, errors


def studio_checks(page_mod, out):
    """The Studio: home, the update centre (bundle card), and the editor's new per-tile fields."""
    profile = read('protocol', 'fixtures', 'default-profile.json')
    actions = read('windows', 'ui-preview', 'actions.json')
    themes = read('themes', 'lab', 'builtin-themes.json')
    mock = read('windows', 'ui-preview', 'mock-host.js')
    ui = os.path.join(STAGE, 'studio')
    results = []
    errors = []

    def shot(name, start, fn=None, wait=2600):
        ctx = page_mod.new_context(viewport={'width': 1520, 'height': 900}, color_scheme='dark')
        ctx.route('https://studio.traydeck.local/**', lambda route: _route(route, ui))
        ctx.route('https://asset.traydeck.local/**', lambda route: route.fulfill(status=404, body=''))
        ctx.add_init_script("try{localStorage.setItem('tray.studio.lang','ko');localStorage.setItem('tray.studio.langChosen','1');localStorage.setItem('tray.studio.seenVersion','1.1.0');}catch{}")
        ctx.add_init_script(f"window.__PROFILE__={profile};window.__ACTIONS__={actions};window.__THEMES__={themes};"
                            f"window.__START__={json.dumps(start)};\n{mock}")
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(f'{name}: pageerror {e}'))
        p.on('console', lambda m: errors.append(f'{name}: console {m.text}') if m.type == 'error' else None)
        p.goto('https://studio.traydeck.local/index.html')
        p.wait_for_timeout(wait)
        if fn:
            try:
                fn(p)
            except Exception as e:
                errors.append(f'{name}: step failed — {str(e).splitlines()[0]}')
        p.screenshot(path=os.path.join(out, name + '.png'))
        results.append(name)
        ctx.close()

    def _route(route, ui_dir):
        path = urlparse(route.request.url).path
        full = os.path.join(ui_dir, path.lstrip('/'))
        if not os.path.isfile(full):
            return route.fulfill(status=404, body='')
        ext = os.path.splitext(full)[1]
        ctype = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'}.get(ext, 'application/octet-stream')
        with open(full, 'rb') as f:
            route.fulfill(status=200, content_type=ctype, body=f.read())

    shot('studio-home', 'home')
    shot('studio-settings', 'settings', lambda p: p.wait_for_timeout(1200))

    def ota_card(p):
        # the OTA bundle card lives at the bottom of the settings page: scroll it in and prove the engine calls happened
        p.locator('text=업데이트 센터').first.scroll_into_view_if_needed()
        p.wait_for_timeout(1500)
        assert p.locator('text=설치됨').count() >= 1, 'bundle card did not render its installed-version row'
        assert p.locator('text=지금 적용').count() >= 1, 'bundle card has no apply button'
    shot('studio-settings-ota', 'settings', ota_card, wait=1800)
    shot('studio-editor-tile', 'editor', lambda p: (p.locator('.etile').first.click(), p.wait_for_timeout(900)))
    return results, errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--deck', action='store_true')
    ap.add_argument('--studio', action='store_true')
    ap.add_argument('--headed', action='store_true')
    a = ap.parse_args()
    do_deck = a.deck or not a.studio
    do_studio = a.studio or not a.deck
    os.makedirs(OUT, exist_ok=True)
    stage()
    from playwright.sync_api import sync_playwright
    results = []
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox', '--disable-dev-shm-usage'])
        if do_deck:
            r, e = deck_checks(browser, OUT)
            results.extend(r)
            errors.extend(e)
        if do_studio:
            r, e = studio_checks(browser, OUT)
            results.extend(r)
            errors.extend(e)
        browser.close()
    log = {'screens': results, 'errors': errors, 'out': os.path.relpath(OUT, ROOT)}
    with open(os.path.join(OUT, 'render-check.json'), 'w', encoding='utf-8') as f:
        json.dump(log, f, ensure_ascii=False, indent=2)
    print(f'screens: {len(results)}')
    if errors:
        print('FAILED')
        for e in errors:
            print('  ' + e)
        return 1
    print('NO_JS_ERRORS — every screen rendered and every interaction passed')
    return 0


if __name__ == '__main__':
    sys.exit(main())
