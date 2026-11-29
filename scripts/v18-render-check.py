#!/usr/bin/env python3
"""Headless Chromium check + screenshots for v2.0.0 (the deck player UI).

Runs the real deck files through the preview bridge mock (the same files the OTA bundle ships), so a broken selector,
a missing translation or a JavaScript error fails here instead of waiting for a tablet. Screenshots land in
work/tray-control-deck/evidence/v2.0.0/.

Every feature of the release is exercised and asserted:
  1 foreground app auto-switch     4 trackpad + wireless keyboard   7 Wake-on-LAN
  2 clipboard + image (both ways)  5 PC screen mini-view            8 gaming dashboard
  3 per-app volume mixer           6 one-tap goodnight              9 plugin SDK host
  + pre-connection OTA check & website link, v2.0.0 patch notes, reduced-motion, phone layout

    python3 scripts/v18-render-check.py             # desktop + mobile
    python3 scripts/v18-render-check.py --desktop
    python3 scripts/v18-render-check.py --mobile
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

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGE = os.path.join(ROOT, 'dist', 'ui-stage')
OUT = os.path.abspath(os.path.join(ROOT, '..', 'evidence', 'v2.0.0'))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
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
        try:
            self.browser.close()
        except Exception:
            pass
        self.browser = self.pw.chromium.launch(args=['--no-sandbox', '--disable-dev-shm-usage',
                                                     '--autoplay-policy=no-user-gesture-required'])

    def page(self, name, query='s=deck', viewport=None, mobile=False, lang='ko', reduced=False):
        viewport = viewport or {'width': 1333, 'height': 800}
        print('  opening', name, flush=True)
        last = None
        for attempt in (1, 2, 3):
            ctx = None
            try:
                ctx = self.browser.new_context(viewport=viewport, device_scale_factor=2 if mobile else 1.5,
                                               is_mobile=mobile, has_touch=True, locale='ko-KR',
                                               reduced_motion='reduce' if reduced else 'no-preference')
                ctx.add_init_script("try{localStorage.setItem('tray.deck.lang','%s');}catch{}" % lang)
                ctx.add_init_script(f"window.__TRAY_DEV__ = true; window.__PROFILE__ = {self.profile};\n"
                                    f"window.__PREVIEW_LANG__ = '{lang}';\n{self.mock}")
                p = ctx.new_page()
                p.on('pageerror', lambda e: self.errors.append(f'{name}: pageerror {e}'))
                p.on('console', lambda m: self.errors.append(f'{name}: console {m.text}') if m.type == 'error' else None)
                p.goto(f'{self.base}?{query}&lang={lang}')
                p.wait_for_timeout(1900)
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

    def shot(self, p, name, clip=None):
        path = os.path.join(self.out, name + '.png')
        p.screenshot(path=path, clip=clip)
        self.results.append(name)

    def step(self, name, fn):
        try:
            fn()
        except Exception as e:
            self.errors.append(f'{name}: step failed — {str(e).splitlines()[0]}')

    def calls(self, p, method):
        return p.evaluate("(m) => (window.__calls||[]).filter(c => c[0] === m)", method)

    # ───────────────────────── desktop ─────────────────────────
    def desktop(self, half=0):
        if half in (0, 1):
            self.desktop_first()
        if half in (0, 2):
            self.desktop_second()

    def desktop_first(self):
        ctx, p = self.page('desktop-main')
        # 1. deck + foreground chip pushed by the PC
        def main():
            assert p.locator('.tile').count() > 20, 'deck tiles did not render'
            p.wait_for_timeout(1200)
            chip = p.locator('#tFg')
            assert chip.count() == 1, 'foreground chip missing'
            assert 'Code' in chip.inner_text(), f'chip shows {chip.inner_text()!r}'
            assert p.locator('#tPad').count() == 1 and p.locator('#tGame').count() == 1, 'v2.0 top-bar shortcuts missing'
            p.click('#tSet'); p.wait_for_timeout(500)
            tools = p.locator('.tool').count()
            assert tools == 19, f'expected 19 tools, found {tools}'
            for tid in ('pad', 'game', 'mixer', 'clip', 'view', 'gn', 'wol', 'plug'):
                assert p.locator('#tool-' + tid).count() == 1, f'tool {tid} missing'
            p.mouse.click(20, 20); p.wait_for_timeout(300)
        self.step('desktop-main', main)
        self.shot(p, 'deck-desktop-main')

        # 2. auto-switch follows the PC's foreground app (push, not polling)
        ctx2, p2 = self.page('desktop-auto')
        def auto():
            p2.click('#tSet'); p2.wait_for_timeout(500)
            p2.click('#tool-auto'); p2.wait_for_timeout(600)
            assert p2.locator('.autohead').count() == 1, 'auto profile sheet did not open'
            p2.locator('.autohead .switch').click()
            p2.wait_for_timeout(700)
            p2.fill('#autoKw', 'Code.exe')
            p2.select_option('#autoPg', index=1)
            p2.click('#autoAdd'); p2.wait_for_timeout(300)
            target = p2.locator('#autoPg option').nth(1).inner_text()
            p2.fill('#autoSim', 'Code.exe'); p2.click('#autoSimGo'); p2.wait_for_timeout(900)
            page_name = p2.evaluate("document.querySelector('#deck .pagename').textContent")
            assert target.split()[0] in page_name, f'page did not follow the rule ({page_name!r} vs {target!r})'
            assert 'Code.exe' in p2.locator('#tAuto').inner_text(), 'auto chip lost the keyword'
        self.step('desktop-auto', auto)
        self.shot(p2, 'deck-desktop-auto')

        # 3. clipboard, text and image
        ctx3, p3 = self.page('desktop-clip')
        def clip():
            p3.click('#tSet'); p3.wait_for_timeout(500)
            p3.click('#tool-clip'); p3.wait_for_timeout(1000)
            assert p3.locator('#clipText').count() == 1, 'clipboard sheet missing'
            assert len(p3.locator('#clipText').input_value()) > 10, 'clipboard text was not fetched from the PC'
            p3.fill('#clipText', 'TRAY v2.0.0 클립보드 테스트')
            p3.click('#clipSend'); p3.wait_for_timeout(700)
            sent = self.calls(p3, 'clipSet')
            assert sent and 'v2.0.0' in str(sent[-1]), f'clipSet not sent: {sent}'
            assert '복사' in p3.locator('#clipStat').inner_text(), 'clipboard status did not confirm the copy'
            p3.click('.v18seg button >> nth=1'); p3.wait_for_timeout(900)
            assert p3.locator('#clipImg').get_attribute('src', ).startswith('data:image/'), 'image preview not loaded'
            p3.click('#clipImgSend'); p3.wait_for_timeout(300)
            p3.set_input_files('#clipFile', os.path.join(ROOT, 'shared', 'webdeck', 'icon-192.png'))
            p3.wait_for_timeout(900)
            assert self.calls(p3, 'clipImageSet'), 'image was not sent to the PC'
        self.step('desktop-clip', clip)
        self.shot(p3, 'deck-desktop-clipboard')
        p3.mouse.click(20, 20); p3.wait_for_timeout(400)
        p3.click('#tSet'); p3.wait_for_timeout(400); p3.click('#tool-clip'); p3.wait_for_timeout(700)
        p3.click('.v18seg button >> nth=1'); p3.wait_for_timeout(700)
        self.shot(p3, 'deck-desktop-clipboard-image')

        # 4. mixer with live readback + mute
        ctx4, p4 = self.page('desktop-mixer')
        def mixer():
            p4.click('#tSet'); p4.wait_for_timeout(500)
            p4.click('#tool-mixer'); p4.wait_for_timeout(1000)
            rows = p4.locator('.mixrow').count()
            assert rows >= 5, f'expected the master row + 5 apps, found {rows}'
            names = p4.locator('.mixrow b').all_inner_texts()
            assert any('Chrome' in n for n in names), f'app names missing: {names}'
            assert '42%' in p4.locator('#mixMaster .mixpct').inner_text(), 'master volume not read back'
            slider = p4.locator('.mixrow[data-process="chrome"] .mixrange')
            slider.evaluate("el => { el.value = 25; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }")
            p4.wait_for_timeout(600)
            sets = self.calls(p4, 'mixerSet')
            assert any(c[1] == 'chrome' for c in sets), f'mixerSet not sent: {sets}'
            p4.locator('.mixrow[data-process="Discord"] .mixmute').click(); p4.wait_for_timeout(500)
            assert '디스코드' not in 'x' and p4.locator('.mixrow[data-process="Discord"] .mixpct').inner_text() in ('음소거', 'Muted'), 'mute did not update the row'
            # push-driven update: same app list, new volume, no rebuild (the bar keeps its transition)
            p4.evaluate("() => window.deck.emit('mixer', {at: Date.now(), master:{volume:.42,muted:false}, sessions:[{process:'chrome',pid:1,name:'Google Chrome',volume:.9,muted:false},{process:'Spotify',pid:2,name:'Spotify',volume:.45,muted:false},{process:'Discord',pid:3,name:'Discord',volume:.8,muted:true},{process:'obs64',pid:4,name:'OBS Studio',volume:.3,muted:false},{process:'System Sounds',pid:5,name:'System Sounds',volume:1,muted:false}]})")
            p4.wait_for_timeout(150)
            assert '90%' in p4.locator('.mixrow[data-process="chrome"] .mixpct').inner_text(), 'live mixer push not applied'
        self.step('desktop-mixer', mixer)
        self.shot(p4, 'deck-desktop-mixer')

        # 5. trackpad + wireless keyboard
        ctx5, p5 = self.page('desktop-pad')
        def pad():
            p5.click('#tPad'); p5.wait_for_timeout(800)
            assert p5.locator('#padView .padsurf').count() == 1, 'trackpad view missing'
            box = p5.locator('#padSurf').bounding_box()
            cx, cy = box['x'] + box['width'] * .5, box['y'] + box['height'] * .5
            p5.mouse.move(cx - 120, cy - 40); p5.mouse.down()
            for k in range(1, 7):
                p5.mouse.move(cx - 120 + k * 30, cy - 40 + k * 8)
            p5.mouse.up(); p5.wait_for_timeout(60)
            self.shot(p5, 'deck-desktop-trackpad-trail')
            p5.wait_for_timeout(400)
            moves = self.calls(p5, 'pointer')
            assert any(c[1] == 'move' for c in moves), f'pointer move not sent: {moves[:4]}'
            p5.mouse.click(cx, cy); p5.wait_for_timeout(300)
            assert any(c[1] == 'click' for c in self.calls(p5, 'pointer')), 'tap did not click'
            p5.keyboard.press('Control'); p5.locator('.kmod[data-m="CTRL"]').click()
            p5.locator('.kbtn[data-k="ENTER"]').click(); p5.wait_for_timeout(300)
            hot = self.calls(p5, 'keyHotkey')
            assert hot and 'ENTER' in str(hot[-1]), f'hotkey not sent: {hot}'
            p5.fill('#padText', '안녕하세요 TRAY')
            p5.click('#padSend'); p5.wait_for_timeout(400)
            texts = self.calls(p5, 'keyText')
            assert texts and '안녕하세요' in str(texts[-1]), f'korean text not sent: {texts}'
            stat = p5.locator('#padStat').inner_text()
            assert stat.startswith('전송') or stat.startswith('보냄'), f'trackpad status did not update ({stat!r})'
        self.step('desktop-pad', pad)
        self.shot(p5, 'deck-desktop-trackpad')
        p5.locator('.kmod[data-m="CTRL"]').click(); p5.fill('#padText', 'mixer.set("chrome", 62)'); p5.click('#padSend'); p5.wait_for_timeout(300)
        self.shot(p5, 'deck-desktop-trackpad-keys')
        p5.click('#padClose'); p5.wait_for_timeout(300)
        for c in (ctx, ctx2, ctx3, ctx4, ctx5):
            c.close()

    def desktop_second(self):
        ctx5, p5 = self.page('desktop-view')
        # 6. PC screen mini-view
        def view():
            p5.click('#tSet'); p5.wait_for_timeout(400); p5.click('#tool-view'); p5.wait_for_timeout(1600)
            assert p5.locator('#mvView img').count() == 1, 'mini-view image missing'
            src = p5.locator('#mvImg').get_attribute('src') or ''
            assert src.startswith('data:image/jpeg'), 'no live frame arrived'
            assert int(p5.locator('#mvCount').inner_text()) >= 3, 'frame counter did not advance'
            p5.locator('#mvFps button').nth(2).click(); p5.wait_for_timeout(700)
            subs = self.calls(p5, 'screenSub')
            assert subs and subs[-1][1] == 15, f'fps change not sent: {subs}'
            p5.click('#mvPause'); p5.wait_for_timeout(300)
            assert self.calls(p5, 'screenPause'), 'pause not sent'
        self.step('desktop-view', view)
        self.shot(p5, 'deck-desktop-miniview')
        p5.click('#mvClose'); p5.wait_for_timeout(300)

        # 7. one-tap goodnight
        ctx6, p6 = self.page('desktop-goodnight')
        def gn():
            p6.click('#tSet'); p6.wait_for_timeout(500); p6.click('#tool-gn'); p6.wait_for_timeout(600)
            assert p6.locator('#gnStart').count() == 1, 'goodnight sheet missing'
            assert p6.locator('.gnwrap .switch.on').count() == 3, 'default options are not all on'
            p6.select_option('#gnShutdown', '10')
            p6.click('#gnStart'); p6.wait_for_timeout(500)
            assert p6.locator('.dialog').count() == 1, 'confirmation dialog missing'
            self.shot(p6, 'deck-desktop-goodnight-confirm')
            p6.locator('.dialog .btn.primary').click(); p6.wait_for_timeout(900)
            q = self.calls(p6, 'quick')
            assert any(c[1] == 'system.goodnight' for c in q), f'quick goodnight not sent: {q}'
            args = [c[2] for c in q if c[1] == 'system.goodnight'][-1]
            assert args.get('shutdownMin') == 10 and args.get('mute') is True, f'goodnight args wrong: {args}'
            assert '완료' in p6.locator('#gnResult').inner_text(), 'goodnight did not report success'
            assert p6.locator('#gnCancel').count() == 1, 'scheduled shutdown has no cancel button'
        self.step('desktop-goodnight', gn)
        self.shot(p6, 'deck-desktop-goodnight')

        # 8. Wake-on-LAN
        ctx7, p7 = self.page('desktop-wol')
        def wol():
            p7.click('#tSet'); p7.wait_for_timeout(500); p7.click('#tool-wol'); p7.wait_for_timeout(600)
            assert 'D8:BB:C1:12:34:56' in p7.locator('#wolMac').input_value(), 'stored MAC missing'
            p7.fill('#wolMac', 'AA-BB-CC-DD-EE-FF')
            p7.click('#wolSave'); p7.wait_for_timeout(600)
            sets = self.calls(p7, 'wolSet')
            assert sets and sets[-1][1].upper().replace('-', ':') == 'AA:BB:CC:DD:EE:FF', f'wolSet wrong: {sets}'
            p7.click('#wolWake'); p7.wait_for_timeout(400)
            assert p7.locator('.wolwaves.on').count() == 1, 'wake pulse did not start'
            self.shot(p7, 'deck-desktop-wol-waking')
            p7.wait_for_timeout(2600)
            out = p7.locator('#wolOut').inner_text()
            assert '확인' in out and '켜' in out, f'wake result is not confirmed: {out!r}'
            assert self.calls(p7, 'wake'), 'wake was not sent'
        self.step('desktop-wol', wol)
        self.shot(p7, 'deck-desktop-wol')

        # 9. gaming dashboard
        ctx8, p8 = self.page('desktop-game')
        def game():
            p8.click('#tGame'); p8.wait_for_timeout(2200)
            assert p8.locator('#gameView .gcell').count() == 6, 'six gauges expected'
            vals = p8.locator('#gameView .gv').all_inner_texts()
            assert all(v not in ('', '—') for v in vals), f'gauge values missing: {vals}'
            off = p8.evaluate("() => [...document.querySelectorAll('.gauge .gval')].map(c => Number(getComputedStyle(c).strokeDashoffset.replace('px','')))")
            assert any(0 < o < 100 for o in off), f'gauge sweep did not draw: {off}'
            assert '144' in vals, f'FPS gauge shows {vals}'
            assert 'chrome' in p8.locator('#gProc').inner_text(), 'top processes missing'
            assert p8.locator('#gFt').count() == 1, 'frametime graph missing'
        self.step('desktop-game', game)
        self.shot(p8, 'deck-desktop-gaming')
        p8.click('#gameClose'); p8.wait_for_timeout(400)

        # 10. plugin SDK host
        def plugins():
            p8.click('#tSet'); p8.wait_for_timeout(400); p8.click('#tool-plug'); p8.wait_for_timeout(700)
            assert p8.locator('.plugcard').count() >= 1, 'sample plugin not listed'
            assert '집중' in p8.locator('.plugcard b').first.inner_text(), 'plugin name not localised'
            p8.locator('[data-plugin-button="start"]').click(); p8.wait_for_timeout(900)
            q = self.calls(p8, 'quick')
            assert any(c[1] == 'audio.master.set' for c in q), f'plugin step not executed: {q}'
        self.step('desktop-plugins', plugins)
        self.shot(p8, 'deck-desktop-plugins')

        # 11. pre-connection OTA check + website link
        ctx9, p9 = self.page('desktop-pair', 's=pair')
        def ota():
            block = p9.locator('.pair-ota')
            assert block.count() == 1, 'OTA block missing before pairing'
            assert '앱 2.0.0' in block.inner_text(), f'bundle state line wrong: {block.inner_text()!r}'
            p9.locator('#pair').evaluate("el => el.scrollTop = el.scrollHeight")
            p9.locator('#otaCheck').scroll_into_view_if_needed()
            p9.click('#otaCheck'); p9.wait_for_timeout(700)
            assert '2.0.1' in p9.locator('#otaOut').inner_text(), 'available bundle not reported'
            assert p9.locator('#otaApply').count() == 1, 'apply button missing'
            p9.click('#otaSite'); p9.wait_for_timeout(250)
            urls = self.calls(p9, 'openUrl')
            assert urls and 'tray-control-deck.pages.dev' in str(urls[-1]), f'website link not opened: {urls}'
            p9.click('#otaApply'); p9.wait_for_timeout(500)
            assert self.calls(p9, 'bundleApply'), 'bundle apply not requested'
            p9.wait_for_timeout(900)  # the applied bundle reloads the page
        self.step('desktop-ota', ota)
        self.shot(p9, 'deck-desktop-pair-ota')

        # 12. v2.0.0 patch notes
        ctx10, p10 = self.page('desktop-notes', 's=deck&pn=1')
        def notes():
            p10.wait_for_timeout(1200)
            assert p10.locator('.pn-overlay').count() == 1, 'v2.0.0 patch notes did not appear'
            cards = p10.locator('.pn-card h3').all_inner_texts()
            assert len(cards) == 5, f'expected five cards, found {len(cards)}'
            assert any('트랙패드' in c for c in cards), f'v2.0.0 cards missing: {cards}'
            assert '2.0.0' in p10.locator('.pn-title').inner_text(), 'patch notes show the wrong version'
        self.step('desktop-notes', notes)
        self.shot(p10, 'deck-desktop-patch-notes')

        # 13. reduced motion: the new surfaces drop every animation
        ctx11, p11 = self.page('desktop-rm', 's=deck', reduced=True)
        def rm():
            p11.click('#tPad'); p11.wait_for_timeout(500)
            dur = p11.evaluate("() => getComputedStyle(document.getElementById('padView')).animationDuration")
            assert dur in ('0.001ms', '0s'), f'reduced motion still animates the trackpad ({dur})'
            p11.click('#padClose'); p11.wait_for_timeout(300)
        self.step('desktop-reduced-motion', rm)
        self.shot(p11, 'deck-desktop-reduced-motion')
        for c in (ctx5, ctx6, ctx7, ctx8, ctx9, ctx10, ctx11):
            c.close()

    # ───────────────────────── mobile ─────────────────────────
    def mobile(self):
        vp = {'width': 390, 'height': 844}
        ctx, p = self.page('mobile-main', 's=deck&form=phone', vp, mobile=True)
        def main():
            assert p.locator('.tile').count() > 10, 'phone deck did not render'
            p.click('#tSet'); p.wait_for_timeout(700)
            assert p.locator('.tool').count() == 19, 'tool grid missing on the phone'
        self.step('mobile-main', main)
        self.shot(p, 'deck-mobile-main')

        def pad():
            p.mouse.click(5, 5); p.wait_for_timeout(400)
            p.click('#tPad'); p.wait_for_timeout(700)
            box = p.locator('#padSurf').bounding_box()
            assert box and box['width'] <= 390, f'trackpad overflows the phone ({box})'
            keys = p.locator('.kbtn').first.bounding_box()
            assert keys and keys['x'] + keys['width'] <= 390, 'keyboard row overflows the phone'
            p.fill('#padText', '폰 키보드'); p.click('#padSend'); p.wait_for_timeout(400)
            assert self.calls(p, 'keyText'), 'phone keyboard did not send'
        self.step('mobile-pad', pad)
        self.shot(p, 'deck-mobile-trackpad')
        p.click('#padClose'); p.wait_for_timeout(400)

        def mixer():
            p.click('#tSet'); p.wait_for_timeout(500); p.click('#tool-mixer'); p.wait_for_timeout(900)
            w = p.locator('.mixrow').first.bounding_box()
            assert w and w['width'] <= 390, f'mixer row overflows the phone ({w})'
        self.step('mobile-mixer', mixer)
        self.shot(p, 'deck-mobile-mixer')
        p.mouse.click(5, 5); p.wait_for_timeout(400)

        def game():
            p.click('#tGame'); p.wait_for_timeout(1800)
            cells = p.locator('#gameView .gcell').count()
            assert cells == 6, 'phone dashboard gauges missing'
            box = p.locator('#gameView .gcell').first.bounding_box()
            assert box and box['width'] <= 390, f'gauge overflows the phone ({box})'
        self.step('mobile-game', game)
        self.shot(p, 'deck-mobile-gaming')
        p.click('#gameClose'); p.wait_for_timeout(400)

        def clip():
            p.click('#tSet'); p.wait_for_timeout(500); p.click('#tool-clip'); p.wait_for_timeout(800)
            assert p.locator('#clipText').count() == 1, 'phone clipboard sheet missing'
            p.fill('#clipText', '폰에서 PC로')
            p.click('#clipSend'); p.wait_for_timeout(500)
            assert self.calls(p, 'clipSet'), 'phone clipSet not sent'
        self.step('mobile-clip', clip)
        self.shot(p, 'deck-mobile-clipboard')
        p.mouse.click(5, 5); p.wait_for_timeout(300)

        def goodnight():
            p.click('#tSet'); p.wait_for_timeout(500); p.click('#tool-gn'); p.wait_for_timeout(600)
            assert p.locator('#gnStart').count() == 1, 'phone goodnight sheet missing'
        self.step('mobile-goodnight', goodnight)
        self.shot(p, 'deck-mobile-goodnight')
        ctx.close()

    def finish(self):
        self.srv.shutdown()
        path = os.path.join(self.out, 'render-check.json')
        prev = {}
        try:
            with open(path, encoding='utf-8') as f:
                prev = json.load(f)
        except Exception:
            prev = {}
        screens = list(dict.fromkeys(list(prev.get('screens') or []) + self.results))
        errors = list(prev.get('errors') or []) + self.errors
        log = {'screens': screens, 'errors': errors, 'out': os.path.relpath(OUT, ROOT)}
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(log, f, ensure_ascii=False, indent=2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--desktop', action='store_true')
    ap.add_argument('--mobile', action='store_true')
    ap.add_argument('--out', default=None, help='screenshot directory (default: ../evidence/v2.0.0)')
    ap.add_argument('--half', type=int, default=0, help='desktop split for slow sandboxes: 1 = first, 2 = second, 0 = both')
    a = ap.parse_args()
    global OUT
    if a.out:
        OUT = os.path.abspath(a.out)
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
                r.desktop(a.half)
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
    print('NO_JS_ERRORS — every v2.0.0 surface rendered and every interaction passed')
    return 0


if __name__ == '__main__':
    sys.exit(main())
