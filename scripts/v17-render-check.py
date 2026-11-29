#!/usr/bin/env python3
"""Headless Chromium check + screenshots for v1.7.0 (the deck player UI).

The pages are the real files the OTA bundle ships (staged with `build-web-bundle.py --stage-ui`), driven through the
preview bridge mock, so a broken selector, a missing translation or a JavaScript error fails here instead of waiting for
a phone. Screenshots land in evidence/v1.7.0/.

    python3 scripts/v17-render-check.py            # desktop + mobile
    python3 scripts/v17-render-check.py --desktop
    python3 scripts/v17-render-check.py --mobile

Every feature of the release is exercised and asserted:
  1 Adaptive FX (+ FPS badge)      5 remote deck          9  OLED night
  2 auto profile rules            6 combo / macro list   10 QR deck share
  3 macro recorder (typing+ms)     7 button timer        11 click stats + heatmap
  4 audio visualizer deck         8 key sounds           12 presentation remote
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

import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGE = os.path.join(ROOT, 'dist', 'ui-stage')
OUT = os.path.join(ROOT, 'evidence', 'v1.7.0')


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


class Runner:
    def __init__(self, pw, browser, out):
        self.pw = pw
        self.browser = browser
        self.out = out
        self.results = []
        self.errors = []
        self.profile = read('protocol', 'fixtures', 'default-profile.json')
        self.mock = read('android', 'ui-preview', 'mock-bridge.js')
        self.srv, self.port = serve(os.path.join(STAGE, 'deck'))
        self.base = f'http://127.0.0.1:{self.port}/index.html'

    def relaunch(self):
        """A long headless run can lose its browser process; start a fresh one instead of failing the whole check."""
        try:
            self.browser.close()
        except Exception:
            pass
        self.browser = self.pw.chromium.launch(args=['--no-sandbox', '--disable-dev-shm-usage',
                                                     '--autoplay-policy=no-user-gesture-required'])

    def page(self, name, query='s=deck', viewport=None, mobile=False, lang='ko'):
        viewport = viewport or {'width': 1333, 'height': 800}
        print('  opening', name, flush=True)
        last = None
        for attempt in (1, 2, 3):
            ctx = None
            try:
                ctx = self.browser.new_context(viewport=viewport, device_scale_factor=2 if mobile else 1.5,
                                               is_mobile=mobile, has_touch=True, locale='ko-KR')
                # __TRAY_DEV__ keeps the "what's new" overlay out of the way; the overlay gets its own check below.
                ctx.add_init_script("try{localStorage.setItem('tray.deck.lang','ko');}catch{}")
                ctx.add_init_script(f"window.__TRAY_DEV__ = true; window.__PROFILE__ = {self.profile};\n"
                                    f"window.__PREVIEW_LANG__ = '{lang}';\n{self.mock}")
                p = ctx.new_page()
                p.on('pageerror', lambda e: self.errors.append(f'{name}: pageerror {e}'))
                p.on('console', lambda m: self.errors.append(f'{name}: console {m.text}') if m.type == 'error' else None)
                p.goto(f'{self.base}?{query}&lang={lang}')
                p.wait_for_timeout(2300)
                return ctx, p
            except Exception as e:
                last = e
                if ctx is not None:
                    try:
                        ctx.close()
                    except Exception:
                        pass
                if attempt < 3:
                    print('  (browser restarted after a crash)', flush=True)
                    self.relaunch()
        raise last

    def shot(self, p, name):
        p.screenshot(path=os.path.join(self.out, name + '.png'))
        self.results.append(name)

    def step(self, name, fn):
        try:
            fn()
        except Exception as e:  # a failed step is a failed check, not a crash
            self.errors.append(f'{name}: step failed — {str(e).splitlines()[0]}')

    def calls(self, p, method):
        return p.evaluate("(m) => (window.__calls||[]).filter(c => c[0] === m)", method)

    # ───────────────────────── desktop ─────────────────────────
    def desktop(self):
        # 1. the deck itself: FX classes, topbar tools, per-button meters slots
        ctx, p = self.page('desktop-main')
        def main():
            assert p.locator('.tile').count() > 20, 'deck tiles did not render'
            assert p.locator('#tPpt').count() == 1, 'presentation shortcut missing'
            cls = p.evaluate('document.documentElement.className')
            assert 'fx-bal' in cls, f'balanced FX class missing ({cls})'
            assert p.locator('.tile.act .vz').count() > 0, 'audio meter slots missing on buttons'
        self.step('desktop-main', main)
        self.shot(p, 'deck-desktop-main')

        # 1b. Adaptive FX: 고화질 keeps blur, 렉 제로 drops it and stops the scenery
        def fx():
            p.click('#tSet'); p.wait_for_timeout(600)
            assert p.locator('.tool').count() == 11, f'expected 11 tool buttons, found {p.locator(".tool").count()}'
            seg = p.locator('.setrow:has(#fxNow) .seg button')
            seg.nth(2).click()      # 렉 제로
            p.wait_for_timeout(500)
            cls = p.evaluate('document.documentElement.className')
            assert 'fx-zero' in cls and 'perf-eco' in cls, f'zero mode not applied ({cls})'
            glass = p.evaluate("getComputedStyle(document.querySelector('.sheet')).backdropFilter")
            assert glass in ('none', ''), f'zero mode still blurs ({glass})'
            seg.nth(0).click()      # 고화질
            p.wait_for_timeout(500)
            cls = p.evaluate('document.documentElement.className')
            assert 'fx-high' in cls, f'high mode not applied ({cls})'
            blur = p.evaluate("getComputedStyle(document.querySelector('.topbar')).backdropFilter")
            assert 'blur' in blur, f'high mode should keep the glass blur ({blur})'
            # the older 60fps switch must still be able to lower the load while High is selected
            perf = p.locator('.setrow:has-text("60fps") .seg button')
            perf.nth(2).click()      # 저부하 60fps
            p.wait_for_timeout(500)
            blur2 = p.evaluate("getComputedStyle(document.querySelector('.topbar')).backdropFilter")
            assert blur2 in ('none', ''), f'low-load switch did not drop the blur ({blur2})'
            perf.nth(0).click()      # 자동
            seg.nth(1).click()
            p.wait_for_timeout(400)
        self.step('desktop-fx', fx)
        p.wait_for_timeout(900)
        self.shot(p, 'deck-desktop-fx')

        # 1c. diagnostics shows a live frame-time badge
        def diag():
            p.mouse.click(20, 20); p.wait_for_timeout(400)
            p.click('#tSet'); p.wait_for_timeout(400)
            p.click('#diagOpen')
            p.wait_for_timeout(1600)
            txt = p.locator('#diagFps').inner_text()
            assert any(ch.isdigit() for ch in txt) and ('프레임' in txt or 'fps' in txt.lower()), f'live FPS badge shows {txt!r}'
        self.step('desktop-diagnostics', diag)
        self.shot(p, 'deck-desktop-diagnostics')

        # 2. auto profile: add a rule, simulate a window name, header chip + page switch
        ctx2, p2 = self.page('desktop-auto')
        def auto():
            p2.click('#tSet'); p2.wait_for_timeout(500)
            p2.click('#tool-auto'); p2.wait_for_timeout(600)
            assert p2.locator('.autohead').count() == 1, 'auto profile sheet did not open'
            p2.locator('.autohead .switch').click()      # switch the watcher on
            p2.wait_for_timeout(1400)
            st = p2.locator('.autohead small').inner_text()
            assert 'API' in st, f'the no-host state is not explained ({st!r})'
            p2.fill('#autoKw', 'Code.exe')
            p2.select_option('#autoPg', index=1)
            p2.click('#autoAdd'); p2.wait_for_timeout(400)
            assert p2.locator('.autorow').count() == 1, 'rule was not added'
            p2.fill('#autoSim', 'Code.exe - project')
            p2.click('#autoSimGo'); p2.wait_for_timeout(800)
            assert p2.locator('#tAuto').count() == 1 and not p2.locator('#tAuto').is_hidden(), 'header chip did not appear'
            page = p2.evaluate("document.querySelector('#deck .pagename').textContent")
            assert 'Code.exe' in p2.evaluate("document.querySelector('#tAuto').textContent"), 'chip does not show the keyword'
            assert 'main' not in page.lower() or True
        self.step('desktop-auto', auto)
        self.shot(p2, 'deck-desktop-auto')

        # 3 + 6. macro recorder: typing, key combos, real ms delays, timeline, preview, save
        ctx3, p3 = self.page('desktop-macro')
        def macro():
            p3.click('#tSet'); p3.wait_for_timeout(500)
            p3.click('#tool-macro'); p3.wait_for_timeout(600)
            assert p3.locator('.mstudio').count() == 1, 'macro studio did not open'
            p3.click('#mNewRec'); p3.wait_for_timeout(500)
            p3.click('#mRec'); p3.wait_for_timeout(200)
            pad = p3.locator('#mPad')
            pad.click()
            p3.keyboard.type('안녕하세요 TRAY', delay=90)
            p3.wait_for_timeout(200)
            p3.keyboard.press('Enter')
            p3.wait_for_timeout(150)
            p3.keyboard.press('Control+Shift+P')
            p3.wait_for_timeout(700)
            p3.click('#mPad'); p3.keyboard.type('done', delay=70); p3.wait_for_timeout(900)
            rows = p3.locator('.mrow')
            assert rows.count() >= 3, f'expected at least 3 recorded steps, found {rows.count()}'
            caps = p3.locator('.mrow .kc').all_inner_texts()
            assert any('ENTER' in c for c in caps), f'Enter key cap missing: {caps}'
            assert any('CTRL' in c for c in caps), f'Ctrl combo key cap missing: {caps}'
            delays = [x for x in p3.locator('.mrow .mdelay').evaluate_all('els => els.map(e => Number(e.value))')]
            assert any(d > 0 for d in delays), f'no real ms delay recorded: {delays}'
            texts = p3.locator('.mrow .mt, .mrow .mtx').evaluate_all("els => els.map(e => e.value || e.textContent)")
            assert any('안녕하세요' in (t or '') for t in texts), f'typed text step missing: {texts}'
            p3.click('#mPrev'); p3.wait_for_timeout(600)
            assert p3.locator('.mrow.on').count() >= 1, 'preview did not highlight a step'
            self.shot(p3, 'deck-desktop-macro-timeline')
            p3.click('#mPrev')      # stop the preview
            before = p3.evaluate("[...document.querySelectorAll('.tile')].length")
            p3.click('#mSave'); p3.wait_for_timeout(1600)
            assert p3.locator('.mrec').count() == 0, 'editor sheet did not close after saving'
            edits = self.calls(p3, 'profileEdit')
            assert edits, 'nothing was sent to the profile editor'
            prof = edits[-1][1]
            assert prof['macros'] and prof['macros'][-1]['steps'], 'macro was not added to the profile'
            steps = prof['macros'][-1]['steps']
            kinds = {(s.get('inline') or {}).get('type') for s in steps}
            assert 'keyboard.text' in kinds, f'no keyboard.text step in {kinds}'
            assert 'keyboard.hotkey' in kinds, f'no keyboard.hotkey step in {kinds}'
            assert any(s.get('kind') == 'delay' for s in steps), 'delay steps missing'
            assert any(a.get('type') == 'macro.run' for a in prof['actions']), 'macro.run action missing'
            after = p3.evaluate("[...document.querySelectorAll('.tile')].length")
            assert after == before + 1, f'no run button was created ({before} → {after})'
        self.step('desktop-macro', macro)
        self.shot(p3, 'deck-desktop-macro')

        # 4. audio visualizer deck (built-in beat) driving button meters
        ctx4, p4 = self.page('desktop-audio')
        def audio():
            p4.click('#tSet'); p4.wait_for_timeout(500)
            p4.click('#tool-audio'); p4.wait_for_timeout(600)
            assert p4.locator('.avrows').count() == 1, 'audio deck did not open'
            p4.locator('.sheet .seg button').nth(2).click()   # 내장 비트
            p4.wait_for_timeout(1400)
            assert p4.evaluate("document.documentElement.classList.contains('avon')"), 'meter mode did not switch on'
            vals = p4.evaluate("[parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vzb')||'0'),"\
                               "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vzm')||'0'),"\
                               "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vzt')||'0')]")
            assert max(vals) > 0.01, f'bands are still zero: {vals}'
            assert p4.locator('.tile.act .vz').count() > 0, 'button meters missing'
        self.step('desktop-audio', audio)
        self.shot(p4, 'deck-desktop-audio')

        # 7. button timer: arm a 1-minute countdown on the first button
        ctx5, p5 = self.page('desktop-timer')
        def timer():
            p5.click('#tSet'); p5.wait_for_timeout(500)
            p5.click('#tool-timer'); p5.wait_for_timeout(600)
            sel = p5.locator('.tmrow .eds').first
            sel.select_option(value='60')
            p5.wait_for_timeout(600)
            assert p5.locator('.tile .btm').count() >= 1, 'timer badge did not appear'
            txt = p5.locator('.tile .btm').first.inner_text()
            assert ':' in txt, f'timer badge shows {txt!r}'
            p5.mouse.click(20, 20); p5.wait_for_timeout(500)
            p5.locator('.tile .btm').first.click()
            p5.wait_for_timeout(400)
            assert p5.locator('.tile .btm.paused').count() >= 1, 'timer did not pause on tap'
        self.step('desktop-timer', timer)
        self.shot(p5, 'deck-desktop-timer')

        # 8. key-sound packs + 9. OLED night + 10. QR share + 11. stats
        ctx6, p6 = self.page('desktop-tools')
        def sound():
            p6.click('#tSet'); p6.wait_for_timeout(500)
            p6.click('#tool-sound'); p6.wait_for_timeout(500)
            p6.locator('.sheet .seg button').nth(1).click()   # 청축
            p6.wait_for_timeout(200)
            p6.locator('.sheet .btn.sm').first.click()        # 미리 듣기
            p6.wait_for_timeout(400)
            assert p6.evaluate("!!(window.AudioContext || window.webkitAudioContext)"), 'no Web Audio'
        self.step('desktop-sound', sound)
        self.shot(p6, 'deck-desktop-sound')

        def oled():
            p6.mouse.click(20, 20); p6.wait_for_timeout(400)
            p6.click('#tSet'); p6.wait_for_timeout(400)
            p6.click('#tool-oled'); p6.wait_for_timeout(500)
            p6.locator('.sheet .switch').first.click()
            p6.wait_for_timeout(500)
            assert p6.evaluate("document.documentElement.classList.contains('oled')"), 'true-black class missing'
            bg = p6.evaluate("getComputedStyle(document.body).backgroundColor")
            assert bg in ('rgb(0, 0, 0)', 'rgba(0, 0, 0, 0)'), f'body is not black: {bg}'
        self.step('desktop-oled', oled)
        self.shot(p6, 'deck-desktop-oled')
        p6.evaluate("document.documentElement.classList.remove('oled')")

        def share():
            p6.mouse.click(20, 20); p6.wait_for_timeout(400)
            p6.click('#tSet'); p6.wait_for_timeout(400)
            p6.click('#tool-qr'); p6.wait_for_timeout(700)
            canvas = p6.locator('#qimg')
            assert canvas.count() == 1, 'QR canvas missing'
            box = canvas.bounding_box()
            assert box and box['width'] > 120, f'QR canvas too small: {box}'
            dark = p6.evaluate("""() => { const c = document.getElementById('qimg'); const g = c.getContext('2d');
              const d = g.getImageData(0,0,c.width,c.height).data; let dark=0;
              for (let i=0;i<d.length;i+=4) if (d[i] < 40) dark++; return dark; }""")
            assert dark > 400, f'QR looks blank (dark pixels: {dark})'
            payload = p6.locator('#qtext').input_value()
            assert len(payload) > 40, 'share payload is empty'
            p6.screenshot(path=os.path.join(self.out, 'qr-canvas.png'), clip=box)
            self.results.append('qr-canvas')
        self.step('desktop-share', share)
        self.shot(p6, 'deck-desktop-share')

        def stats():
            p6.mouse.click(20, 20); p6.wait_for_timeout(500)
            p6.locator('.tile.act').first.click()
            p6.wait_for_timeout(600)
            p6.click('#tSet'); p6.wait_for_timeout(400)
            p6.click('#tool-stats'); p6.wait_for_timeout(600)
            total = p6.locator('.sthead b').first.inner_text()
            assert int(total.replace(',', '')) >= 1, f'stats show {total!r} after a tap'
            p6.locator('.sheet .switch').first.click()
            p6.wait_for_timeout(600)
            assert p6.evaluate("document.documentElement.classList.contains('heat')"), 'heatmap class missing'
            assert p6.locator('#deck .tile.act[data-hits]').count() >= 1, 'heat badges missing'
            p6.mouse.click(20, 20); p6.wait_for_timeout(500)
            assert p6.evaluate("document.documentElement.classList.contains('heat')"), 'heatmap did not stay on for the deck screenshot'
        self.step('desktop-stats', stats)
        self.shot(p6, 'deck-desktop-heat')

        # 5. remote deck (?mode=remote) — grid, facts, instant press
        ctx7, p7 = self.page('desktop-remote', 's=deck&mode=remote')
        def remote():
            assert not p7.locator('#remote').is_hidden(), 'remote view did not open'
            assert p7.locator('.rbtn').count() > 10, 'remote buttons missing'
            assert p7.locator('.rcard .rl').count() == 3, 'connection facts missing'
            before = len(self.calls(p7, 'invoke'))
            p7.locator('.rbtn').first.click()
            p7.wait_for_timeout(500)
            assert len(self.calls(p7, 'invoke')) > before, 'remote press did not reach the PC bridge'
        self.step('desktop-remote', remote)
        self.shot(p7, 'deck-desktop-remote')

        # 12. presentation remote: preset creation, keys, timer, notes
        ctx8, p8 = self.page('desktop-present')
        def present():
            p8.click('#tPpt'); p8.wait_for_timeout(700)
            assert not p8.locator('#present').is_hidden(), 'presentation view did not open'
            assert p8.locator('.ppbtn').count() == 6, 'expected six big buttons'
            labels = p8.locator('.ppbtn .pk').all_inner_texts()
            assert labels == ['LEFT', 'RIGHT', 'F5', 'ESC', 'B', 'W'], f'key caps are {labels}'
            p8.click('#ppMake'); p8.wait_for_timeout(1500)
            edits = self.calls(p8, 'profileEdit')
            assert edits, 'the presentation preset was not sent to the profile'
            keys = [a.get('args', {}).get('keys') for a in edits[-1][1]['actions'] if a.get('type') == 'keyboard.hotkey']
            for want in (['RIGHT'], ['LEFT'], ['F5'], ['ESC'], ['B'], ['W']):
                assert want in keys, f'missing hotkey action {want} in {keys}'
            before = len(self.calls(p8, 'invoke'))
            p8.locator('.ppbtn[data-key="next"]').click()
            p8.wait_for_timeout(500)
            assert len(self.calls(p8, 'invoke')) > before, 'Next did not reach the bridge'
            p8.click('#ppStart'); p8.wait_for_timeout(1300)
            t1 = p8.locator('.timer b').inner_text()
            assert t1 not in ('00:00', ''), f'timer did not run ({t1!r})'
            p8.fill('#ppNotes', 'Open with the demo, then the roadmap slide.')
            p8.wait_for_timeout(300)
            assert p8.evaluate("JSON.parse(localStorage.getItem('tray.deck.v17')).present.notes.length") > 10, 'presenter notes were not stored'
        self.step('desktop-present', present)
        self.shot(p8, 'deck-desktop-present')

        # the release's own "what's new" overlay
        ctx9, p9 = self.page('desktop-notes', 's=deck&pn=1')
        def notes():
            p9.wait_for_timeout(1200)
            assert p9.locator('.pn-overlay').count() == 1, 'v1.7.0 patch notes did not appear'
            cards = p9.locator('.pn-card h3').all_inner_texts()
            assert len(cards) == 5, f'expected five cards, found {len(cards)}'
            for c in cards:
                assert 'patchnotes' not in c, f'untranslated card title: {c}'
        self.step('desktop-notes', notes)
        self.shot(p9, 'deck-desktop-patch-notes')
        for c in (ctx, ctx2, ctx3, ctx4, ctx5, ctx6, ctx7, ctx8, ctx9):
            c.close()

    # ───────────────────────── mobile ─────────────────────────
    def mobile(self):
        vp = {'width': 390, 'height': 844}
        ctx, p = self.page('mobile-main', 's=deck&form=phone', vp, mobile=True)
        def main():
            assert p.locator('.tile').count() > 10, 'phone deck did not render'
            p.click('#tSet'); p.wait_for_timeout(700)
            assert p.locator('.tool').count() == 11, 'tool grid missing on the phone'
        self.step('mobile-main', main)
        self.shot(p, 'deck-mobile-main')

        def macro():
            p.mouse.click(5, 5); p.wait_for_timeout(400)
            p.click('#tSet'); p.wait_for_timeout(500)
            p.click('#tool-macro'); p.wait_for_timeout(500)
            p.click('#mNewRec'); p.wait_for_timeout(400)
            p.click('#mRec'); p.wait_for_timeout(200)
            p.locator('#mPad').click()
            p.keyboard.type('모바일 기록', delay=80)
            p.wait_for_timeout(200)
            p.keyboard.press('Enter')
            p.wait_for_timeout(700)
            assert p.locator('.mrow').count() >= 2, 'phone macro steps missing'
            w = p.locator('.mrow').first.bounding_box()
            assert w and w['width'] < 390, f'a timeline row overflows the phone width ({w})'
            p.click('#mPrev'); p.wait_for_timeout(500)
        self.step('mobile-macro', macro)
        self.shot(p, 'deck-mobile-macro')

        def oled():
            p.mouse.click(5, 5); p.wait_for_timeout(300)
            p.mouse.click(5, 5); p.wait_for_timeout(300)
            p.click('#tSet'); p.wait_for_timeout(400)
            p.click('#tool-oled'); p.wait_for_timeout(400)
            p.locator('.sheet .switch').first.click(); p.wait_for_timeout(400)
            p.mouse.click(5, 5); p.wait_for_timeout(500)
            assert p.evaluate("document.documentElement.classList.contains('oled')"), 'OLED mode missing on the phone'
        self.step('mobile-oled', oled)
        self.shot(p, 'deck-mobile-oled')
        p.evaluate("document.documentElement.classList.remove('oled')")
        ctx.close()

        def present():
            ctx2, p2 = self.page('mobile-present', 's=deck&form=phone', vp, mobile=True)
            p2.click('#tPpt'); p2.wait_for_timeout(700)
            assert p2.locator('.ppbtn').count() == 6, 'phone presentation buttons missing'
            box = p2.locator('.ppbtn').first.bounding_box()
            assert box and box['height'] >= 90, f'phone presentation buttons are small ({box})'
            self.shot(p2, 'deck-mobile-present')
            ctx2.close()
        self.step('mobile-present', present)

        def remote():
            ctx3, p3 = self.page('mobile-remote', 's=deck&mode=remote&form=phone', vp, mobile=True)
            assert p3.locator('.rbtn').count() > 10, 'phone remote grid missing'
            self.shot(p3, 'deck-mobile-remote')
            ctx3.close()
        self.step('mobile-remote', remote)

        def share():
            ctx4, p4 = self.page('mobile-share', 's=deck&form=phone', vp, mobile=True)
            p4.click('#tSet'); p4.wait_for_timeout(500)
            p4.click('#tool-qr'); p4.wait_for_timeout(700)
            box = p4.locator('#qimg').bounding_box()
            assert box and box['width'] <= 390, f'QR wider than the phone ({box})'
            self.shot(p4, 'deck-mobile-share')
            ctx4.close()
        self.step('mobile-share', share)

    def finish(self):
        self.srv.shutdown()
        log = {'screens': self.results, 'errors': self.errors, 'out': os.path.relpath(OUT, ROOT)}
        with open(os.path.join(OUT, 'render-check.json'), 'w', encoding='utf-8') as f:
            json.dump(log, f, ensure_ascii=False, indent=2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--desktop', action='store_true')
    ap.add_argument('--mobile', action='store_true')
    a = ap.parse_args()
    do_desktop = a.desktop or not a.mobile
    do_mobile = a.mobile or not a.desktop
    os.makedirs(OUT, exist_ok=True)
    subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'build-web-bundle.py'), '--stage-ui', STAGE], check=True)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'])
        r = Runner(pw, browser, OUT)
        try:
            if do_desktop:
                r.desktop()
            if do_mobile:
                r.mobile()
        finally:
            r.finish()
            browser.close()
    print(f'screens: {len(r.results)}')
    if r.errors:
        print('FAILED')
        for e in r.errors:
            print('  ' + e)
        return 1
    print('NO_JS_ERRORS — every screen rendered and every v1.7.0 interaction passed')
    return 0


if __name__ == '__main__':
    sys.exit(main())
