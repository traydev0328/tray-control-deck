// TRAY Control Deck v2.0.0 — the live-PC surfaces of the player UI.
//
// Every surface here talks to the PC through the same native bridge the rest of the page uses; nothing is simulated and
// nothing is queued while offline. The module only draws, animates and asks: the Kotlin bridge owns the socket, the
// engine owns the OS calls, and a surface that cannot reach the PC says so instead of pretending.
//
//   · PC foreground app auto-switch   (engine pushes foreground.state → page follows the app rule)
//   · clipboard + image, both ways    (clipGet / clipSet / clipImageGet / clipImageSet)
//   · per-app real-time mixer         (mixerList / mixerSet, live mixer.state pushes)
//   · full-screen trackpad + keyboard (pointer / keyText / keyHotkey)
//   · PC screen mini-view             (screenSub / screenFrame / screenUnsub)
//   · one-tap goodnight               (quick: system.goodnight, pc.abort)
//   · Wake-on-LAN with a pulse        (wolInfo / wolSet / wake / awaitOnline)
//   · gaming dashboard                (telemetry gauges + frametime graph)
//   · plugin SDK host                 (plugins.js generated from plugins/*/plugin.json)
//
// Motion: transform/opacity only (composited), spring easing, and everything collapses under prefers-reduced-motion or
// the app's own reduce-motion setting (.rm).

import PLUGINS from './plugins.js';

const MAIN_IDS = ['cpu.usage.total', 'gpu.nv.0.load', 'gpu.nv.0.temp', 'gpu.nv.0.power', 'mem.load', 'gpu.nv.0.memUsed', 'gpu.nv.0.memTotal',
  'net.total.rx', 'net.total.tx', 'game.fps', 'game.low1', 'game.frametime', 'proc.top', 'sys.uptime',
  'cpu.temp.package', 'disk.total.read', 'disk.total.write'];

export function createV18(ctx) {
  const { h, esc, clamp, call, callAsync, t, icon, sheet, dialog, toast, S, pages, goTo, goToId, resubscribe, fmt, CFG, saveCfg, autoMatch, lang, openAutoProfile } = ctx;
  const reduced = () => document.documentElement.classList.contains('rm');
  const now = () => Date.now();
  const V = {
    fg: null,                      // {process,title,pid,at}
    fgHost: null,                  // true when the PC pushes foreground.state
    clip: { text: '', image: null, at: 0, hasImage: false },
    mix: { master: null, sessions: [], at: 0 },
    screen: { on: false, fps: 10, quality: 60, frames: 0, last: 0, error: null },
    pad: { drag: false, sent: 0, last: '', pointer: null },
    game: { open: false, raf: 0, hist: [] },
    plugins: [],
  };

  // ───────────────────────── motion helpers ─────────────────────────
  function pulse(el, cls = 'v18pulse') { if (!el || reduced()) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function countTo(el, to, ms = 600, dec = 0) {
    if (!el) return;
    const from = Number(el.dataset.v || el.textContent) || 0;
    el.dataset.v = String(to);
    if (reduced() || !isFinite(to)) { el.textContent = isFinite(to) ? to.toFixed(dec) : '—'; return; }
    const t0 = performance.now();
    cancelAnimationFrame(el._raf || 0);
    const step = ts => {
      const k = clamp((ts - t0) / ms, 0, 1), e = 1 - Math.pow(1 - k, 3);
      el.textContent = (from + (to - from) * e).toFixed(dec);
      if (k < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }

  // ───────────────────────── PC foreground app auto-switch ─────────────────────────
  const fgName = () => V.fg?.process || V.fg?.app || '';
  function paintFg() {
    const bar = document.querySelector('#deck .topbar');
    if (!bar) return;
    let chip = document.getElementById('tFg');
    const live = V.fg && now() - (V.fg.at || 0) < 180000;
    if (!live) { chip?.remove(); return; }
    if (!chip) {
      chip = h('button', 'pill fgchip');
      chip.id = 'tFg';
      const sp = bar.querySelector('.sp');
      bar.insertBefore(chip, sp || null);
      chip.onclick = () => openAutoInfo();
    }
    const name = fgName().replace(/\.exe$/i, '');
    if (chip.dataset.name !== name) {
      chip.dataset.name = name;
      chip.innerHTML = `${icon('app')}<span>${esc(name)}</span>`;
      pulse(chip, 'fgchip-in');
    }
    chip.title = V.fg?.title || name;
  }
  function onForeground(p) {
    if (!p) return;
    const name = p.process || p.app || '';
    if (!name) return;
    const changed = name !== fgName();
    V.fg = { process: name, app: name, title: p.title || '', pid: p.pid ?? null, at: now() };
    V.fgHost = true;
    if (changed) paintFg();
    // The rule engine lives in app.js (CFG.auto); the PC is the source of truth, the tablet only follows.
    try {
      if (CFG.auto?.on && !S.prefs.pinned && !document.hidden && !S.ambient) autoMatch(name, 'host');
    } catch { }
    if (CFG.auto?.on) { CFG.auto.host = true; saveCfg(); }
  }
  function openAutoInfo() {
    const b = h('div');
    const live = h('div', 'fgnow');
    live.innerHTML = `<span class="fglive"></span><div><b>${esc(fgName().replace(/\.exe$/i, '') || t('deck.v18.fg.none'))}</b><small>${esc(V.fg?.title || '')}</small></div>`;
    if (!reduced()) live.querySelector('.fglive').classList.add('ping');
    b.append(live,
      h('p', 'note small', esc(t('deck.v18.fg.hint'))),
      (() => { const btn = h('button', 'btn sm', esc(t('deck.v18.fg.rules'))); btn.onclick = () => { close(); openAutoProfile?.(); }; return btn; })());
    const close = sheet(t('deck.v18.fg.title'), b);
  }

  // ───────────────────────── clipboard (text + image, both ways) ─────────────────────────
  function clipStatus(el, msg, kind = '') {
    if (!el) return;
    el.textContent = msg;
    el.className = 'clipstat ' + kind + (reduced() ? '' : ' clipstat-in');
  }
  async function refreshClip() {
    const r = await callAsync('clipGet', 'text');
    if (r?.ok) {
      V.clip.text = r.text || '';
      V.clip.at = r.at || now();
    } else if (r && r.ok === false) {
      const ta = document.getElementById('clipText');
      if (ta) clipStatus(document.getElementById('clipStat'), r.message || t('deck.v18.clip.unsupported'), 'warn');
    }
    const ta = document.getElementById('clipText');
    if (ta && V.clip.text) ta.value = V.clip.text;
    return r;
  }
  async function refreshClipImage() {
    const r = await callAsync('clipGet', 'image');
    const img = document.getElementById('clipImg');
    if (r?.ok && r.dataUrl && img) { img.src = r.dataUrl; img.classList.remove('empty'); pulse(img, 'clipimg-in'); }
    return r;
  }
  function openClipboard() {
    const b = h('div', 'clipwrap');
    const stat = h('div', 'clipstat'); stat.id = 'clipStat';
    const seg = h('div', 'seg v18seg');
    const tabText = h('button', 'on', esc(t('deck.v18.clip.text')));
    const tabImg = h('button', '', esc(t('deck.v18.clip.image')));
    seg.append(tabText, tabImg);
    const paneText = h('div', 'clippane');
    const paneImg = h('div', 'clippane hidden');

    const ta = h('textarea', 'edin cliptext'); ta.id = 'clipText'; ta.rows = 5;
    ta.placeholder = t('deck.v18.clip.placeholder');
    const send = h('button', 'btn sm primary', `${icon('copy')}${esc(t('deck.v18.clip.send'))}`); send.id = 'clipSend';
    const receive = h('button', 'btn sm', `${icon('paste')}${esc(t('deck.v18.clip.receive'))}`); receive.id = 'clipRecv';
    send.onclick = async () => {
      send.disabled = true;
      const r = await callAsync('clipSet', ta.value || '');
      send.disabled = false;
      if (r?.ok) { clipStatus(stat, t('deck.v18.clip.sent'), 'ok'); pulse(send, 'okpulse'); V.clip.text = ta.value || ''; }
      else clipStatus(stat, r?.message || t('deck.v18.clip.unsupported'), 'warn');
    };
    receive.onclick = async () => {
      receive.disabled = true;
      const r = await refreshClip();
      receive.disabled = false;
      if (r?.ok) { clipStatus(stat, t('deck.v18.clip.received'), 'ok'); pulse(ta, 'okpulse'); }
      else if (r) clipStatus(stat, r.message || t('deck.v18.clip.unsupported'), 'warn');
    };
    paneText.append(ta, h('div', 'row gap'), stat);
    paneText.querySelector('.row').append(send, receive);

    const img = h('img', 'clipimg empty'); img.id = 'clipImg'; img.alt = '';
    const pick = h('input', 'hidden'); pick.type = 'file'; pick.accept = 'image/*'; pick.id = 'clipFile';
    const sendImg = h('button', 'btn sm primary', `${icon('camera')}${esc(t('deck.v18.clip.sendImage'))}`); sendImg.id = 'clipImgSend';
    const recvImg = h('button', 'btn sm', `${icon('download')}${esc(t('deck.v18.clip.receiveImage'))}`); recvImg.id = 'clipImgRecv';
    sendImg.onclick = () => pick.click();
    pick.onchange = () => {
      const f = pick.files?.[0]; if (!f) return;
      if (f.size > 4 * 1024 * 1024) { clipStatus(stat, t('deck.v18.clip.tooLarge'), 'warn'); return; }
      const fr = new FileReader();
      fr.onload = async () => {
        const r = await callAsync('clipImageSet', String(fr.result || ''));
        if (r?.ok) { img.src = String(fr.result); img.classList.remove('empty'); clipStatus(stat, t('deck.v18.clip.imageSent'), 'ok'); pulse(img, 'clipimg-in'); }
        else clipStatus(stat, r?.message || t('deck.v18.clip.unsupported'), 'warn');
      };
      fr.readAsDataURL(f);
    };
    recvImg.onclick = async () => {
      recvImg.disabled = true;
      const r = await refreshClipImage();
      recvImg.disabled = false;
      if (r?.ok) clipStatus(stat, t('deck.v18.clip.imageReceived'), 'ok');
      else if (r) clipStatus(stat, r.message || t('deck.v18.clip.imageEmpty'), 'warn');
    };
    paneImg.append(img, pick, h('div', 'row gap'), stat);
    paneImg.querySelector('.row').append(sendImg, recvImg);

    tabText.onclick = () => { tabText.classList.add('on'); tabImg.classList.remove('on'); paneText.classList.remove('hidden'); paneImg.classList.add('hidden'); };
    tabImg.onclick = () => { tabImg.classList.add('on'); tabText.classList.remove('on'); paneImg.classList.remove('hidden'); paneText.classList.add('hidden'); refreshClipImage(); };
    b.append(seg, paneText, paneImg, h('p', 'note small', esc(t('deck.v18.clip.note'))));
    refreshClip();
    return sheet(t('deck.v18.clip.title'), b);
  }

  // ───────────────────────── per-app real-time mixer ─────────────────────────
  function mixerBars() { return [...document.querySelectorAll('#mixList .mixrow')]; }
  function paintMixer() {
    const list = document.getElementById('mixList');
    if (!list) return;
    const rows = V.mix.sessions || [];
    const key = rows.map(r => r.process).join('|');
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      list.innerHTML = '';
      if (!rows.length) list.append(h('div', 'dim small', esc(t('deck.v18.mixer.empty'))));
      rows.forEach((s, i) => {
        const rowEl = h('div', 'mixrow');
        rowEl.dataset.process = s.process;
        rowEl.style.setProperty('--i', i);
        const top = h('div', 'mixtop');
        top.innerHTML = `<b>${esc(s.name || s.process?.replace(/\.exe$/i, '') || '?')}</b><span class="mixpct"></span>`;
        const mute = h('button', `ibtn sm mixmute ${s.muted ? 'on' : ''}`, icon(s.muted ? 'mute' : 'volume'));
        mute.title = s.muted ? t('deck.v18.mixer.unmute') : t('deck.v18.mixer.mute');
        const bar = h('div', 'mbar', '<i></i><em></em>');
        const range = h('input', 'mixrange'); range.type = 'range'; range.min = 0; range.max = 100; range.step = 1;
        range.value = Math.round((s.volume ?? 0) * 100);
        range.setAttribute('aria-label', s.name || s.process || '');
        const set = (vol, muted) => {
          s.volume = vol / 100; s.muted = muted;
          rowEl.querySelector('.mixpct').textContent = muted ? t('deck.v18.mixer.muted') : `${Math.round(vol)}%`;
          bar.querySelector('i').style.width = `${muted ? 0 : vol}%`;
          bar.classList.toggle('muted', muted);
          mute.innerHTML = icon(muted ? 'mute' : 'volume');
          mute.classList.toggle('on', muted);
        };
        top.append(mute);
        rowEl.append(top, bar, range);
        set(range.value, !!s.muted);
        let tmr = 0;
        range.oninput = () => { set(Number(range.value), false); pulse(bar, 'mb-live'); };
        range.onchange = () => {
          clearTimeout(tmr);
          tmr = setTimeout(async () => {
            const r = await callAsync('mixerSet', s.process, Number(range.value) / 100, false);
            if (r && r.ok === false) toast(r.message || t('deck.v18.mixer.failed', { error: r.code || '' }), 'warn');
          }, 60);
        };
        mute.onclick = async () => {
          const next = !s.muted;
          set(range.value, next);
          pulse(rowEl, 'mute-pulse');
          const r = await callAsync('mixerSet', s.process, null, next);
          if (r && r.ok === false) toast(r.message || t('deck.v18.mixer.failed', { error: r.code || '' }), 'warn');
        };
        list.append(rowEl);
      });
    } else {
      // same apps: update in place so the bar keeps its transform transition (smooth deceleration, no jump)
      rows.forEach((s, i) => {
        const rowEl = mixerBars()[i]; if (!rowEl) return;
        const r = rowEl.querySelector('.mixrange');
        if (document.activeElement !== r && r) r.value = Math.round((s.volume ?? 0) * 100);
        rowEl.querySelector('.mixpct').textContent = s.muted ? t('deck.v18.mixer.muted') : `${Math.round((s.volume ?? 0) * 100)}%`;
        const bar = rowEl.querySelector('.mbar'); if (bar) { bar.querySelector('i').style.width = `${s.muted ? 0 : Math.round((s.volume ?? 0) * 100)}%`; bar.classList.toggle('muted', !!s.muted); }
        rowEl.querySelector('.mixmute')?.classList.toggle('on', !!s.muted);
      });
    }
    const m = V.mix.master;
    const mb = document.getElementById('mixMaster');
    if (m && mb) {
      mb.querySelector('.mixpct').textContent = m.muted ? t('deck.v18.mixer.muted') : `${Math.round((m.volume ?? 0) * 100)}%`;
      mb.querySelector('.mbar i').style.width = `${m.muted ? 0 : Math.round((m.volume ?? 0) * 100)}%`;
    }
    const stamp = document.getElementById('mixStamp');
    if (stamp && V.mix.at) stamp.textContent = t('deck.v18.mixer.live', { time: new Date(V.mix.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
  }
  async function loadMixer() {
    const r = await callAsync('mixerList');
    if (!r) return null;
    if (r.ok === false) {
      const list = document.getElementById('mixList');
      if (list) { list.innerHTML = ''; list.append(h('div', 'banner', esc(r.message || t('deck.v18.mixer.unsupported')))); }
      return r;
    }
    V.mix = { master: r.master || null, sessions: r.sessions || [], at: now() };
    paintMixer();
    return r;
  }
  function openMixer() {
    const b = h('div', 'mixwrap');
    const head = h('div', 'mixrow mixmaster'); head.id = 'mixMaster';
    head.innerHTML = '<div class="mixtop"><b>' + esc(t('deck.v18.mixer.master')) + '</b><span class="mixpct"></span></div><div class="mbar"><i></i><em></em></div>';
    const mm = h('button', 'ibtn sm mixmute', icon('volume'));
    mm.onclick = async () => {
      const muted = !mm.classList.contains('on');
      mm.classList.toggle('on', muted); mm.innerHTML = icon(muted ? 'mute' : 'volume');
      pulse(head, 'mute-pulse');
      const r = await callAsync('quick', 'audio.master.mute', { mode: muted ? 'on' : 'off' });
      if (r && r.status && r.status !== 'SUCCESS') toast(r.message || t('deck.v18.mixer.failed', { error: r.code || '' }), 'warn');
    };
    head.querySelector('.mixtop').append(mm);
    const list = h('div', 'mixlist'); list.id = 'mixList';
    const stamp = h('div', 'mixstamp'); stamp.id = 'mixStamp';
    b.append(head, h('div', 'edf-h', esc(t('deck.v18.mixer.apps'))), list, stamp, h('p', 'note small', esc(t('deck.v18.mixer.note'))));
    loadMixer();
    const iv = setInterval(() => { if (!document.getElementById('mixList')) { clearInterval(iv); return; } if (now() - V.mix.at > 1200) loadMixer(); }, 1500);
    return sheet(t('deck.v18.mixer.title'), b);
  }

  // ───────────────────────── trackpad + wireless keyboard ─────────────────────────
  function openTrackpad() {
    document.getElementById('padView')?.remove();
    const el = h('div', 'v18view padview');
    el.id = 'padView';
    el.innerHTML = `<div class="v18head"><div class="vt"><b>${esc(t('deck.v18.pad.title'))}</b><small id="padStat">${esc(t('deck.v18.pad.hint'))}</small></div>
      <button class="ibtn" id="padClose" aria-label="${esc(t('deck.v18.pad.close'))}">${icon('x')}</button></div>
      <div class="padbody"><div class="padsurf" id="padSurf"><canvas class="padtrail" id="padTrail"></canvas>
        <div class="padhint"><span>${icon('mouse')}</span><p>${esc(t('deck.v18.pad.hint'))}</p></div>
        <div class="padring" id="padRing"></div></div>
        <div class="padside" id="padKeys">
          <div class="kgroup"><button class="kbtn" data-k="ESC">ESC</button><button class="kbtn" data-k="TAB">TAB</button><button class="kbtn" data-k="WIN">WIN</button></div>
          <div class="kgroup"><button class="kbtn wide" data-k="ENTER">ENTER</button><button class="kbtn" data-k="BACKSPACE">⌫</button></div>
          <div class="kgroup mods"><button class="kmod" data-m="CTRL">CTRL</button><button class="kmod" data-m="ALT">ALT</button><button class="kmod" data-m="SHIFT">SHIFT</button></div>
          <div class="kgroup arrows"><button class="kbtn" data-k="UP">▲</button><button class="kbtn" data-k="LEFT">◀</button><button class="kbtn" data-k="DOWN">▼</button><button class="kbtn" data-k="RIGHT">▶</button></div>
          <div class="kgroup media"><button class="kbtn" data-k="MEDIAPLAYPAUSE">⏯</button><button class="kbtn" data-k="MEDIAPREV">⏮</button><button class="kbtn" data-k="MEDIANEXT">⏭</button><button class="kbtn" data-k="VOLUMEMUTE">🔇</button></div>
          <div class="ktype"><input id="padText" class="edin" placeholder="${esc(t('deck.v18.pad.typePh'))}" autocomplete="off" spellcheck="false"><button class="btn sm primary" id="padSend">${esc(t('deck.v18.pad.send'))}</button></div>
        </div></div>`;
    document.body.append(el);
    requestAnimationFrame(() => el.classList.add('in'));
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), reduced() ? 1 : 260); document.removeEventListener('keydown', onKey); };
    document.getElementById('padClose').onclick = close;

    const surf = document.getElementById('padSurf');
    const trail = document.getElementById('padTrail');
    const ring = document.getElementById('padRing');
    const stat = document.getElementById('padStat');
    const cvs = trail.getContext('2d');
    let rw = 0, rh = 0;
    const sizeCanvas = () => {
      const r = surf.getBoundingClientRect();
      rw = Math.round(r.width); rh = Math.round(r.height);
      const dpr = Math.min(2, devicePixelRatio || 1);
      trail.width = Math.max(1, rw * dpr); trail.height = Math.max(1, rh * dpr);
      cvs.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    sizeCanvas();
    addEventListener('resize', sizeCanvas, { once: true });

    const points = [];
    let raf = 0;
    const fade = () => {
      raf = 0;
      cvs.clearRect(0, 0, rw, rh);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], k = i / points.length;
        const a2 = Math.max(0, 0.75 * (1 - k) * Math.min(1, (points[i].life || 0) / 14));
        cvs.strokeStyle = `rgba(130,190,255,${a2})`;
        cvs.lineWidth = 1.5 + 7 * (1 - k);
        cvs.lineCap = 'round';
        cvs.beginPath(); cvs.moveTo(a.x, a.y); cvs.lineTo(b.x, b.y); cvs.stroke();
      }
      for (const p of points) p.life -= 0.6;
      while (points.length && points[0].life <= 0) points.shift();
      if (points.length) raf = requestAnimationFrame(fade);
    };
    const addTrail = (x, y) => {
      points.push({ x, y, life: 30 });
      if (points.length > 90) points.shift();
      if (!raf && !reduced()) raf = requestAnimationFrame(fade);
    };
    const ripple = (x, y, kind = '') => {
      if (reduced()) return;
      const r = h('span', 'padrip ' + kind);
      const k = kind === 'right' ? 34 : 24;
      r.style.cssText = `left:${x - k}px;top:${y - k}px;width:${k * 2}px;height:${k * 2}px`;
      ring.append(r); setTimeout(() => r.remove(), 620);
    };

    let ptr = null, sx = 0, sy = 0, lx = 0, ly = 0, downAt = 0, moved = 0, longPress = 0, dragging = false;
    const two = new Map();
    let twoG = null; // two-finger gesture: {y, at, moved}
    const send = (kind, dx = 0, dy = 0) => {
      V.pad.sent++;
      V.pad.last = kind;
      call('pointer', kind, dx, dy);
      stat.textContent = t('deck.v18.pad.sent', { n: V.pad.sent }) + ' · ' + (kind === 'move' ? t('deck.v18.pad.moving') : kind);
    };
    surf.addEventListener('pointerdown', e => {
      two.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (two.size === 2) {
        // second finger → the single-finger gesture is abandoned, two-finger scroll begins
        clearTimeout(longPress);
        if (dragging) { send('dragEnd'); dragging = false; }
        surf.classList.remove('drag');
        ptr = null;
        const [a, b2] = [...two.values()];
        twoG = { y: (a.y + b2.y) / 2, at: now(), moved: 0 };
        return;
      }
      if (two.size > 2) return;
      ptr = e.pointerId; sx = lx = e.clientX; ly = e.clientY; moved = 0; downAt = now(); dragging = false;
      surf.setPointerCapture?.(e.pointerId);
      const r = surf.getBoundingClientRect();
      ripple(e.clientX - r.left, e.clientY - r.top);
      surf.classList.add('touch');
      longPress = setTimeout(() => { dragging = true; surf.classList.add('drag'); stat.textContent = t('deck.v18.pad.dragOn'); pulse(surf, 'dragging'); }, 620);
    });
    surf.addEventListener('pointermove', e => {
      if (two.has(e.pointerId)) two.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (two.size === 2 && twoG) {
        const [a, b2] = [...two.values()];
        const cy = (a.y + b2.y) / 2, dy = cy - twoG.y;
        if (Math.abs(dy) >= 2) { send('scroll', 0, -dy * 3); twoG.y = cy; twoG.moved += Math.abs(dy); }
        return;
      }
      if (e.pointerId !== ptr) return;
      const r = surf.getBoundingClientRect();
      addTrail(e.clientX - r.left, e.clientY - r.top);
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 6) clearTimeout(longPress);
      if (moved > 6 || dragging) send('move', dx * 2.2, dy * 2.2);
    });
    const end = e => {
      const wasTwo = two.size === 2 && twoG;
      if (two.has(e.pointerId)) two.delete(e.pointerId);
      if (wasTwo) {
        // two fingers lifted together without scrolling → right click (the system trackpad's own shortcut)
        if (two.size === 0) {
          if (now() - twoG.at < 360 && twoG.moved < 12) {
            const r = surf.getBoundingClientRect();
            ripple(e.clientX - r.left, e.clientY - r.top, 'right');
            send('rightClick');
          }
          twoG = null;
        }
        return;
      }
      if (e.pointerId !== ptr) return;
      clearTimeout(longPress);
      surf.classList.remove('touch', 'drag');
      if (dragging) { send('dragEnd'); dragging = false; }
      else if (moved < 8 && now() - downAt < 300) {
        const r = surf.getBoundingClientRect();
        ripple(e.clientX - r.left, e.clientY - r.top, 'tap');
        send('click');
      }
      ptr = null;
    };
    surf.addEventListener('pointerup', end);
    surf.addEventListener('pointercancel', end);

    // keyboard
    const mods = new Set();
    document.querySelectorAll('#padView .kmod').forEach(b => {
      b.onclick = () => { const m = b.dataset.m; if (mods.has(m)) { mods.delete(m); b.classList.remove('on'); } else { mods.add(m); b.classList.add('on'); } };
    });
    document.querySelectorAll('#padView .kbtn').forEach(b => {
      b.onclick = () => {
        const key = b.dataset.k;
        const keys = [...mods, key];
        call('keyHotkey', keys);
        pulse(b, 'keydown');
        stat.textContent = t('deck.v18.pad.keySent', { key: keys.join('+') });
        V.pad.sent++;
        if (![...mods].length || true) document.querySelectorAll('#padView .kmod.on').forEach(x => { x.classList.remove('on'); mods.delete(x.dataset.m); });
      };
    });
    const sendText = () => {
      const inp = document.getElementById('padText');
      const v = inp.value;
      if (!v) return;
      call('keyText', v);
      inp.value = '';
      pulse(inp, 'okpulse');
      stat.textContent = t('deck.v18.pad.keySent', { key: v.slice(0, 24) });
      V.pad.sent++;
    };
    document.getElementById('padSend').onclick = sendText;
    document.getElementById('padText').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendText(); } });
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
  }

  // ───────────────────────── PC screen mini-view ─────────────────────────
  function frameIn(p) {
    if (!p || !p.dataUrl) return;
    const img = document.getElementById('mvImg');
    if (!img) return;
    img.src = p.dataUrl;
    document.getElementById('mvOff')?.classList.add('hidden');
    V.screen.frames++;
    V.screen.last = now();
    const c = document.getElementById('mvCount');
    if (c) c.textContent = `${V.screen.frames}`;
    const dot = document.getElementById('mvLive');
    if (dot) dot.classList.add('on');
  }
  function openMiniView() {
    document.getElementById('mvView')?.remove();
    const el = h('div', 'v18view mvview');
    el.id = 'mvView';
    el.innerHTML = `<div class="v18head"><div class="vt"><b>${esc(t('deck.v18.view.title'))}</b><small>${esc(t('deck.v18.view.hint'))}</small></div>
      <button class="ibtn" id="mvClose" aria-label="${esc(t('deck.v18.close'))}">${icon('x')}</button></div>
      <div class="mvbody"><div class="mvframe"><img id="mvImg" alt=""><span class="mvoff" id="mvOff">${esc(t('deck.v18.view.connecting'))}</span>
        <span class="mvlive" id="mvLive"><i></i><b id="mvCount">0</b> fps</span></div>
        <div class="mvopts">
          <div class="setrow"><div>${esc(t('deck.v18.view.fps'))}</div><div class="seg v18seg" id="mvFps"><button data-v="5">5</button><button data-v="10" class="on">10</button><button data-v="15">15</button></div></div>
          <div class="setrow"><div>${esc(t('deck.v18.view.quality'))}</div><div class="seg v18seg" id="mvQ"><button data-v="40">40%</button><button data-v="60" class="on">60%</button><button data-v="80">80%</button></div></div>
          <div class="row gap"><button class="btn sm" id="mvPause">${icon('pause')}${esc(t('deck.v18.view.pause'))}</button></div>
        </div></div>`;
    document.body.append(el);
    requestAnimationFrame(() => el.classList.add('in'));
    let paused = false;
    const sub = () => call('screenSub', V.screen.fps, V.screen.quality, 960);
    const close = () => { el.classList.add('out'); call('screenUnsub'); V.screen.on = false; setTimeout(() => el.remove(), reduced() ? 1 : 240); };
    document.getElementById('mvClose').onclick = close;
    const img = document.getElementById('mvImg');
    const off = document.getElementById('mvOff');
    V.screen.on = true; V.screen.frames = 0;
    const first = call('screenSub', V.screen.fps, V.screen.quality, 960);
    if (first && first.ok === false) { off.textContent = first.message || t('deck.v18.view.unsupported'); off.classList.add('warn'); }
    document.querySelectorAll('#mvFps button').forEach(b => b.onclick = () => {
      document.querySelectorAll('#mvFps button').forEach(x => x.classList.remove('on')); b.classList.add('on');
      V.screen.fps = Number(b.dataset.v); sub();
    });
    document.querySelectorAll('#mvQ button').forEach(b => b.onclick = () => {
      document.querySelectorAll('#mvQ button').forEach(x => x.classList.remove('on')); b.classList.add('on');
      V.screen.quality = Number(b.dataset.v); sub();
    });
    document.getElementById('mvPause').onclick = e => {
      paused = !paused;
      call('screenPause', paused);
      e.currentTarget.innerHTML = paused ? `${icon('play')}${esc(t('deck.v18.view.resume'))}` : `${icon('pause')}${esc(t('deck.v18.view.pause'))}`;
      document.getElementById('mvLive')?.classList.toggle('paused', paused);
      pulse(e.currentTarget, 'okpulse');
    };
    img.addEventListener('load', () => off.classList.add('hidden'), { once: true });
    return close;
  }

  // ───────────────────────── one-tap goodnight ─────────────────────────
  function openGoodnight() {
    const opt = { mute: true, monitors: true, lock: true, shutdown: 0 };
    const b = h('div', 'gnwrap');
    const mk = (key, titleKey, hintKey) => {
      const s = h('button', `switch ${opt[key] ? 'on' : ''}`);
      s.onclick = () => { opt[key] = !opt[key]; s.classList.toggle('on', opt[key]); pulse(s.parentElement, 'okpulse'); };
      const r = h('div', 'setrow', `<div>${esc(t(titleKey))}<small>${esc(t(hintKey))}</small></div>`);
      r.append(s); return r;
    };
    const sel = h('select', 'eds'); sel.id = 'gnShutdown';
    [0, 5, 10, 30, 60].forEach(n => { const o = h('option', null, n ? t('deck.v18.gn.min', { n }) : t('deck.v18.gn.off')); o.value = String(n); sel.append(o); });
    sel.onchange = () => { opt.shutdown = Number(sel.value) || 0; };
    const big = h('button', 'btn primary gnglow', `${icon('moon')}${esc(t('deck.v18.gn.start'))}`);
    big.id = 'gnStart';
    const result = h('div', 'gnresult'); result.id = 'gnResult';
    big.onclick = async () => {
      const ok = await dialog({ title: t('deck.v18.gn.confirmTitle'), body: t('deck.v18.gn.confirmBody', { min: opt.shutdown || 0 }), okText: t('deck.v18.gn.start'), icon: 'moon' });
      if (!ok) return;
      big.disabled = true;
      pulse(big, 'gnglow-run');
      result.textContent = t('deck.v18.gn.running'); result.className = 'gnresult run';
      const r = await callAsync('quick', 'system.goodnight', { mute: opt.mute, monitors: opt.monitors, lock: opt.lock, shutdownMin: opt.shutdown });
      big.disabled = false;
      if (r?.status === 'SUCCESS') { result.textContent = r.message || t('deck.v18.gn.done'); result.className = 'gnresult ok'; pulse(result, 'okpulse'); }
      else if (r?.status) { result.textContent = (r.message || t('deck.v18.gn.partial', { detail: r.code || '' })); result.className = 'gnresult warn'; }
      else { result.textContent = t('deck.v18.gn.failed'); result.className = 'gnresult warn'; }
      if (opt.shutdown) {
        const cancel = h('button', 'btn sm', `${icon('x')}${esc(t('deck.v18.gn.cancel'))}`); cancel.id = 'gnCancel';
        cancel.onclick = async () => { const c = await callAsync('quick', 'pc.abort'); toast(c?.message || t('deck.v18.gn.cancelled')); cancel.remove(); };
        result.append(' ', cancel);
      }
    };
    b.append(h('p', 'note small', esc(t('deck.v18.gn.hint'))), mk('mute', 'deck.v18.gn.mute', 'deck.v18.gn.muteHint'), mk('monitors', 'deck.v18.gn.monitors', 'deck.v18.gn.monitorsHint'),
      mk('lock', 'deck.v18.gn.lock', 'deck.v18.gn.lockHint'),
      (() => { const r = h('div', 'setrow', `<div>${esc(t('deck.v18.gn.shutdown'))}<small>${esc(t('deck.v18.gn.shutdownHint'))}</small></div>`); r.append(sel); return r; })(),
      big, result);
    return sheet(t('deck.v18.gn.title'), b);
  }

  // ───────────────────────── Wake-on-LAN ─────────────────────────
  function openWol() {
    const info = call('wolInfo') || {};
    const b = h('div', 'wolwrap');
    const mac = h('input', 'edin'); mac.id = 'wolMac'; mac.placeholder = 'AA:BB:CC:DD:EE:FF'; mac.value = info.mac || '';
    const bc = h('input', 'edin'); bc.id = 'wolBc'; bc.placeholder = '255.255.255.255'; bc.value = info.broadcast || '';
    const note = h('div', 'wolnote'); note.id = 'wolNote';
    note.textContent = info.mac ? t('deck.v18.wol.stored', { mac: info.mac }) : t('deck.v18.wol.noInfo');
    const save = h('button', 'btn sm', `${icon('check')}${esc(t('deck.v18.wol.save'))}`); save.id = 'wolSave';
    save.onclick = async () => {
      const r = await callAsync('wolSet', mac.value.trim(), bc.value.trim());
      if (r?.ok) { note.textContent = t('deck.v18.wol.saved'); note.className = 'wolnote ok'; pulse(note, 'okpulse'); }
      else { note.textContent = r?.message || t('deck.v18.wol.invalid'); note.className = 'wolnote warn'; }
    };
    const waves = h('div', 'wolwaves', '<i></i><i></i><i></i>');
    const wake = h('button', 'btn primary wolbtn', `${icon('power')}${esc(t('deck.v18.wol.wake'))}`); wake.id = 'wolWake';
    const out = h('div', 'wolout'); out.id = 'wolOut';
    wake.onclick = async () => {
      wake.disabled = true;
      out.textContent = t('deck.v18.wol.sending'); out.className = 'wolout run';
      waves.classList.add('on'); pulse(waves, 'wave-run');
      const r = await callAsync('wake');
      out.textContent = r?.text || t('deck.v18.wol.sent', { targets: bc.value || '255.255.255.255' });
      out.className = 'wolout ok';
      const wait = await callAsync('awaitOnline', 25000);
      wake.disabled = false; waves.classList.remove('on');
      if (wait?.online) { out.textContent = t('deck.v18.wol.confirmed'); out.className = 'wolout ok'; pulse(out, 'okpulse'); }
      else { out.textContent += ' ' + t('deck.v18.wol.unconfirmed'); out.className = 'wolout warn'; }
    };
    b.append(h('p', 'note small', esc(t('deck.v18.wol.hint'))),
      h('label', 'field', `<span>${esc(t('deck.v18.wol.mac'))}</span>`), mac,
      h('label', 'field', `<span>${esc(t('deck.v18.wol.broadcast'))}</span>`), bc,
      h('div', 'row gap'), note,
      h('div', 'wolhero'), waves, wake, out);
    b.querySelector('.row.gap').append(save);
    return sheet(t('deck.v18.wol.title'), b);
  }

  // ───────────────────────── gaming dashboard ─────────────────────────
  const GAME = [
    { id: 'cpu.usage.total', key: 'deck.v18.game.cpu', unit: '%', max: 100, color: '#5b8cff' },
    { id: 'gpu.nv.0.load', key: 'deck.v18.game.gpu', unit: '%', max: 100, color: '#b26bff' },
    { id: 'gpu.nv.0.temp', key: 'deck.v18.game.temp', unit: '°C', max: 100, color: '#ff8a5b' },
    { id: 'mem.load', key: 'deck.v18.game.ram', unit: '%', max: 100, color: '#3fd6e0' },
    { id: 'game.fps', key: 'deck.v18.game.fps', unit: '', max: 240, color: '#37d58a' },
    { id: 'game.frametime', key: 'deck.v18.game.frametime', unit: 'ms', max: 33, color: '#f5b23c' },
  ];
  function gaugeSvg(color, id) {
    const R = 46, C = 2 * Math.PI * R;
    return `<svg viewBox="0 0 120 120" class="gauge" data-g="${id}">
      <circle class="gtrack" cx="60" cy="60" r="${R}" pathLength="100"/>
      <circle class="gval" cx="60" cy="60" r="${R}" pathLength="100" style="--gc:${color};stroke-dasharray:100;stroke-dashoffset:100"/>
      <circle class="gdot" cx="60" cy="60" r="3.4"/>
    </svg>`;
  }
  function openGaming() {
    document.getElementById('gameView')?.remove();
    const el = h('div', 'v18view gameview');
    el.id = 'gameView';
    el.innerHTML = `<div class="v18head"><div class="vt"><b>${esc(t('deck.v18.game.title'))}</b><small id="gameStat">${esc(t('deck.v18.game.live'))}</small></div>
      <button class="ibtn" id="gameClose" aria-label="${esc(t('deck.v18.close'))}">${icon('x')}</button></div>
      <div class="gamegrid">${GAME.map((g, gi) => `<div class="gcell" data-id="${g.id}" style="--i:${gi}">
        <div class="gwrap">${gaugeSvg(g.color, g.id)}<div class="gread"><b class="gv" id="gv-${g.id}">—</b><span>${esc(t(g.key))}${g.unit ? ' · ' + esc(g.unit) : ''}</span></div></div></div>`).join('')}
      </div>
      <div class="gamebottom">
        <div class="gcard"><div class="ghead"><b>${esc(t('deck.v18.game.frametime'))}</b><span id="gFtNow">—</span></div><canvas id="gFt" class="gft"></canvas></div>
        <div class="gcard"><div class="ghead"><b>${esc(t('deck.v18.game.net'))}</b><span id="gNetNow">—</span></div><div class="gnets"><div class="gnet"><i id="gDown"></i><em>${esc(t('deck.v18.game.down'))}</em><b id="gDownV">—</b></div><div class="gnet up"><i id="gUp"></i><em>${esc(t('deck.v18.game.up'))}</em><b id="gUpV">—</b></div></div>
        <div class="edf-h">${esc(t('deck.v18.game.top'))}</div><pre id="gProc" class="gproc">—</pre></div>
        <div class="gcard"><div class="ghead"><b>${esc(t('deck.v18.game.vram'))}</b><span id="gVram">—</span></div><div class="mbar vram"><i id="gVramBar"></i></div>
        <div class="ghead"><b>${esc(t('deck.v18.game.low'))}</b><span id="gLow">—</span></div>
        <div class="edf-h">${esc(t('deck.v18.game.power'))}</div><div class="gpower" id="gPower">—</div>
        <div class="edf-h">${esc(t('deck.v18.game.system'))}</div>
        <div class="gsys"><span>${esc(t('deck.v18.game.uptime'))}</span><b id="gUptime">—</b>
          <span>${esc(t('deck.v18.game.cputemp'))}</span><b id="gCpuTemp">—</b>
          <span>${esc(t('deck.v18.game.disk'))}</span><b id="gDisk">—</b></div></div>
      </div>`;
    document.body.append(el);
    requestAnimationFrame(() => { el.classList.add('in'); setTimeout(() => el.classList.add('sweep'), 60); });
    V.game.open = true; V.game.hist = [];
    const close = () => { V.game.open = false; el.classList.add('out'); call('subscribe', [], false, false); setTimeout(() => el.remove(), reduced() ? 1 : 240); setTimeout(() => resubscribe(), 40); };
    document.getElementById('gameClose').onclick = close;
    call('subscribe', MAIN_IDS, false, false);
    drawFt();
    const tick = () => {
      if (!V.game.open) return;
      const on = document.body.contains(el);
      if (on) updateGame();
      V.game.raf = setTimeout(tick, 500);
    };
    tick();
  }
  const num = id => { const v = S.tele?.[id]; return v && v.s == null ? Number(v.v) : null; };
  function updateGame() {
    for (const g of GAME) {
      const v = num(g.id);
      const ring = document.querySelector(`.gauge[data-g="${g.id}"] .gval`);
      const dot = document.querySelector(`.gauge[data-g="${g.id}"] .gdot`);
      const out = document.getElementById('gv-' + g.id);
      if (v == null) { if (out) out.textContent = '—'; if (ring) ring.style.strokeDashoffset = 100; continue; }
      const k = clamp(v / g.max, 0, 1);
      if (ring) ring.style.strokeDashoffset = String(100 - k * 100);
      if (dot) {
        const a = -Math.PI / 2 + k * Math.PI * 2;
        dot.setAttribute('cx', String(60 + 46 * Math.cos(a)));
        dot.setAttribute('cy', String(60 + 46 * Math.sin(a)));
      }
      if (out) countTo(out, v, 500, g.unit === 'ms' ? 1 : 0);
    }
    const ft = num('game.frametime');
    if (ft != null) { V.game.hist.push(ft); if (V.game.hist.length > 60) V.game.hist.shift(); drawFt(); }
    const nowEl = document.getElementById('gFtNow'); if (nowEl) nowEl.textContent = ft == null ? '—' : ft.toFixed(1) + ' ms';
    const rx = num('net.total.rx'), tx = num('net.total.tx');
    if (rx != null) { const e = document.getElementById('gDownV'); if (e) e.textContent = fmt(rx, 'B/s'); const b = document.getElementById('gDown'); if (b) b.style.width = clamp(rx / 12e6 * 100, 2, 100) + '%'; }
    if (tx != null) { const e = document.getElementById('gUpV'); if (e) e.textContent = fmt(tx, 'B/s'); const b = document.getElementById('gUp'); if (b) b.style.width = clamp(tx / 4e6 * 100, 2, 100) + '%'; }
    const mu = num('gpu.nv.0.memUsed'), mt = num('gpu.nv.0.memTotal');
    if (mu != null && mt) { const e = document.getElementById('gVram'); if (e) e.textContent = fmt(mu, 'B') + ' / ' + fmt(mt, 'B'); const bar = document.getElementById('gVramBar'); if (bar) bar.style.width = clamp(mu / mt * 100, 0, 100) + '%'; }
    const low = num('game.low1'); const le = document.getElementById('gLow'); if (le) le.textContent = low == null ? '—' : low.toFixed(0) + ' fps';
    const pw = num('gpu.nv.0.power'); const pe = document.getElementById('gPower'); if (pe) pe.textContent = pw == null ? '—' : pw.toFixed(0) + ' W';
    const up = num('sys.uptime'); const ue = document.getElementById('gUptime'); if (ue) ue.textContent = up == null ? '—' : fmt(up, 's');
    const ct = num('cpu.temp.package'); const ce = document.getElementById('gCpuTemp'); if (ce) ce.textContent = ct == null ? '—' : ct.toFixed(0) + ' °C';
    const dr = num('disk.total.read'), dw = num('disk.total.write'); const de = document.getElementById('gDisk');
    if (de) de.textContent = dr == null && dw == null ? '—' : fmt(dr ?? 0, 'B/s') + ' ↓ / ' + fmt(dw ?? 0, 'B/s') + ' ↑';
    const tp = S.tele?.['proc.top']; const pr = document.getElementById('gProc'); if (pr) pr.textContent = tp?.t || '—';
    const st = document.getElementById('gameStat'); if (st) st.textContent = t('deck.v18.game.live') + (num('game.fps') == null ? ' · ' + t('deck.v18.game.noData') : '');
  }
  function drawFt() {
    const c = document.getElementById('gFt'); if (!c) return;
    const w = c.clientWidth || 320, hgt = c.clientHeight || 90;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const max = 33;
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, hgt * i / 4); g.lineTo(w, hgt * i / 4); g.stroke(); }
    if (V.game.hist.length < 2) return;
    g.beginPath();
    V.game.hist.forEach((v, i) => {
      const x = (i / (V.game.hist.length - 1)) * w, y = hgt - clamp(v / max, 0, 1) * (hgt - 6) - 3;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.strokeStyle = '#f5b23c'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
    g.lineTo(w, hgt); g.lineTo(0, hgt); g.closePath();
    const grad = g.createLinearGradient(0, 0, 0, hgt);
    grad.addColorStop(0, 'rgba(245,178,60,.28)'); grad.addColorStop(1, 'rgba(245,178,60,0)');
    g.fillStyle = grad; g.fill();
  }

  // ───────────────────────── plugin SDK host ─────────────────────────
  const loc = (obj, fallback) => {
    if (obj && typeof obj === 'object') return obj[lang] || obj.en || obj.ko || fallback || '';
    return obj || fallback || '';
  };
  function validatePlugins(list) {
    const out = [], bad = [];
    for (const p of Array.isArray(list) ? list : []) {
      if (!p || !p.id || !(p.names?.ko || p.names?.en || p.name) || !Array.isArray(p.buttons)) { bad.push(p?.id || '?'); continue; }
      const buttons = p.buttons.filter(b => b && (b.labels?.ko || b.labels?.en || b.labelKey) && Array.isArray(b.steps) && b.steps.length && b.steps.length <= 12);
      if (!buttons.length) { bad.push(p.id); continue; }
      out.push({ ...p, buttons });
    }
    return { out, bad };
  }
  async function runSteps(steps, onStep) {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] || {};
      let r = null;
      if (s.action) r = await callAsync('quick', s.action, s.args || {});
      else if (s.page) { goToId(s.page); r = { ok: true }; }
      else if (s.text) { r = await callAsync('clipSet', String(s.text)); }
      else if (s.wait) { await new Promise(res => setTimeout(res, Math.min(5000, Math.max(0, Number(s.wait))))); r = { ok: true }; }
      onStep?.(i, r);
      if (r && (r.ok === false || (r.status && r.status !== 'SUCCESS'))) return { ok: false, step: i, result: r };
    }
    return { ok: true };
  }
  function openPlugins() {
    const { out, bad } = validatePlugins(PLUGINS);
    V.plugins = out;
    const b = h('div', 'plugwrap');
    b.append(h('p', 'note small', esc(t('deck.v18.plug.hint'))));
    if (bad.length) b.append(h('div', 'banner', esc(t('deck.v18.plug.ignored', { count: bad.length }))));
    if (!out.length) b.append(h('div', 'dim small', esc(t('deck.v18.plug.none'))));
    out.forEach(p => {
      const card = h('div', 'plugcard');
      card.dataset.plugin = p.id;
      card.innerHTML = `<div class="plughead"><b>${esc(loc(p.names, p.name))}</b><span>v${esc(p.version || '1.0.0')}</span></div>
        <small>${esc(p.author || '')} · ${esc(t('deck.v18.plug.buttons', { n: p.buttons.length }))}</small>
        <p>${esc(loc(p.descriptions, p.description))}</p>`;
      const row = h('div', 'plugbtns');
      p.buttons.forEach(btn => {
        const label = loc(btn.labels, btn.label);
        const el = h('button', 'btn sm', `${icon(btn.icon || 'zap')}${esc(label)}`);
        el.dataset.pluginButton = btn.id || label;
        el.onclick = async () => {
          el.disabled = true; el.classList.add('running');
          const res = await runSteps(btn.steps);
          el.disabled = false; el.classList.remove('running');
          if (res.ok) { toast(t('deck.v18.plug.done', { name: label })); pulse(card, 'okpulse'); }
          else toast(t('deck.v18.plug.failed', { error: res.result?.message || res.result?.code || String(res.step + 1).padStart(2, '0') }), 'warn');
        };
        row.append(el);
      });
      card.append(row);
      b.append(card);
    });
    b.append(h('div', 'edf-h', esc(t('deck.v18.plug.sdk'))), h('p', 'note small', esc(t('deck.v18.plug.sdkHint'))));
    return sheet(t('deck.v18.plug.title'), b);
  }

  // ───────────────────────── pairing extras: OTA check + website ─────────────────────────
  function pairExtras(card) {
    if (!card) return;
    const box = h('div', 'pair-ota');
    const state = S.bundle || call('bundleState') || {};
    const line = h('div', 'otaline');
    line.innerHTML = `<span class="otalive"></span><div><b>${esc(t('deck.v18.pair.otaTitle'))}</b><small>${esc(t('deck.v18.pair.stateLine', { native: state.nativeVersion || S.version || '—', bundle: state.activeVersion || t('deck.v18.pair.builtin') }))}</small></div>`;
    const prog = h('div', 'otaprog hidden', '<i></i>');
    const out = h('div', 'otaout'); out.id = 'otaOut';
    const check = h('button', 'btn sm', `${icon('download')}${esc(t('deck.v18.pair.check'))}`); check.id = 'otaCheck';
    let offer = null;
    check.onclick = async () => {
      check.disabled = true; out.textContent = t('deck.v18.pair.checking'); out.className = 'otaout run';
      const r = await callAsync('bundleCheck');
      check.disabled = false;
      if (!r || r.ok === false) { out.textContent = t('deck.v18.pair.failed', { error: r?.error || r?.message || '' }); out.className = 'otaout warn'; return; }
      if (r.requiresNativeUpdate) { out.textContent = t('deck.v18.pair.needApp', { version: r.requiresNativeVersion || r.minNativeVersion || '' }); out.className = 'otaout warn'; return; }
      if (!r.available) { out.textContent = t('deck.v18.pair.upToDate'); out.className = 'otaout ok'; pulse(line, 'okpulse'); return; }
      offer = r;
      out.textContent = t('deck.v18.pair.available', { version: r.version, size: Math.round((r.size || 0) / 1024) });
      out.className = 'otaout ok';
      const apply = h('button', 'btn sm primary', `${icon('refresh')}${esc(t('deck.v18.pair.apply'))}`); apply.id = 'otaApply';
      apply.onclick = async () => {
        apply.disabled = true; prog.classList.remove('hidden');
        const res = await callAsync('bundleApply');
        apply.disabled = false;
        if (res?.ok) { out.textContent = t('deck.v18.pair.applied', { version: res.version || offer.version }); out.className = 'otaout ok'; setTimeout(() => location.reload(), 900); }
        else { out.textContent = t('deck.v18.pair.failed', { error: res?.error || '' }); out.className = 'otaout warn'; }
      };
      out.after(apply); prog._progress = p => { prog.querySelector('i').style.width = p + '%'; };
    };
    const site = h('button', 'btn link', `${icon('globe')}${esc(t('deck.v18.pair.website'))}`); site.id = 'otaSite';
    site.onclick = () => call('openUrl', 'https://tray-control-deck.pages.dev/download');
    const notes = h('button', 'btn link', `${icon('note')}${esc(t('deck.v18.pair.releaseNotes'))}`); notes.id = 'otaNotes';
    notes.onclick = () => call('openUrl', 'https://tray-control-deck.pages.dev/changelog');
    const links = h('div', 'otalinks'); links.append(site, notes);
    box.append(line, prog, out, h('div', 'otarow'), links);
    box.querySelector('.otarow').append(check);
    card.append(box);
  }

  // ───────────────────────── events from the native bridge ─────────────────────────
  const handlers = {
    foreground: p => onForeground(p),
    clipboard: p => {
      if (!p) return;
      V.clip = { text: p.text ?? V.clip.text, image: p.image ?? V.clip.image, hasImage: !!p.hasImage, at: p.at || now() };
      const ta = document.getElementById('clipText');
      if (ta && document.activeElement !== ta && p.text != null) ta.value = p.text;
      const stat = document.getElementById('clipStat');
      if (stat && p.at) stat.textContent = t('deck.v18.clip.lastSync', { time: new Date(p.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) });
    },
    mixer: p => {
      if (!p) return;
      V.mix = { master: p.master ?? V.mix.master, sessions: p.sessions || V.mix.sessions, at: p.at || now() };
      paintMixer();
    },
    screenFrame: p => frameIn(p),
    wol: p => { const n = document.getElementById('wolNote'); if (n && p?.mac) n.textContent = t('deck.v18.wol.stored', { mac: p.mac }); },
  };

  // ───────────────────────── lifecycle ─────────────────────────
  function init() {
    const orig = window.deck.emit.bind(window.deck);
    window.deck.emit = (type, p) => {
      if (handlers[type]) { try { handlers[type](p); } catch (e) { console.error('v18', type, e); } return; }
      orig(type, p);
    };
    // The PC is the authority on the foreground app; the poll only backfills while no push has arrived.
    setInterval(() => { paintFg(); if (!V.fgHost) backfillForeground(); }, 1500);
    if (CFG.v18?.fg !== false) call('fgWatch', true);
  }
  let fgTried = 0;
  async function backfillForeground() {
    if (now() - fgTried < 4000) return;
    fgTried = now();
    const r = await callAsync('activeWindow');
    if (r?.ok && (r.process || r.app)) onForeground({ process: r.process || r.app, title: r.title, pid: r.pid, at: now() });
  }
  function afterBuild() { paintFg(); }

  return {
    init, afterBuild, pairExtras, on: (type, p) => handlers[type]?.(p), paintFg,
    openTrackpad, openMixer, openClipboard, openMiniView, openGoodnight, openWol, openGaming, openPlugins,    get fg() { return V.fg; }, get clip() { return V.clip; }, get mix() { return V.mix; },
    closeFlat: () => { document.getElementById('padView')?.remove(); document.getElementById('mvView')?.remove(); document.getElementById('gameView')?.remove(); },
  };
}
