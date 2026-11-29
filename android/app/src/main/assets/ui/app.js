// TRAY Control Deck — Player UI (runs locally inside the APK's WebView; the network/crypto engine is native Kotlin).
// Rules kept from the native UI: no fake data, offline taps never queued, first touch on ambient only dismisses,
// statuses always shown with icon + text (not color only), reduce-motion honoured.
import { icon } from './icons.js';
import { t, tn, locale, lang, setLang, langChoice, langName, fmtDateTime } from './i18n/i18n.js';
import { createFx, applyTheme, press as fxPress, normalizeTheme, enter as fxEnter } from './fx/themefx.js';
import BUILTIN_THEMES from './fx/builtin-themes.js';
import { showPatchNotes, patchNotesPending, markPatchNotesSeen } from './fx/patch-notes.js';
import { createV18 } from './v18.js';

const $ = (s, r = document) => r.querySelector(s);
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ───────────────────────── native bridge ─────────────────────────
const N = window.TrayNative;
const pending = new Map(); let pid = 0;
function call(method, ...args) {
  if (!N) return null;
  try { const r = N.call(method, JSON.stringify(args)); return r ? JSON.parse(r) : null; } catch (e) { console.error(method, e); return null; }
}
function callAsync(method, ...args) {
  return new Promise(res => {
    const r = call(method, ...args);
    if (r && r.pending) pending.set(r.pending, res); else res(r);
  });
}

// ───────────────────────── state ─────────────────────────
const S = {
  link: { state: 'OFFLINE', ko: '', canControl: false, error: null, host: 'PC', paired: false },
  profile: null, appState: null, media: null, mediaThumb: null, spectrum: null, fxAudio: null, update: null, pcUpdate: null, runs: {}, readback: {},
  catalog: {}, tele: {}, hist: {}, prefs: { reduceMotion: false, showRtt: true, haptics: true, gfx: 'auto', keepOn: 'charging', loopPages: null, ambientSec: -1, pinned: false, lastPage: null },
  device: {}, sync: null, rtt: null, page: 0, ambient: false, info: {},
};
const listeners = { tele: new Map() }; // sensorId → Set(fn)

// v1.7.0 device-local settings. They live in the bundle's own storage (not the native pref keys), so a new
// OTA bundle keeps the user's FX mode, night schedule, macros' button timers and click statistics.
const V17_KEY = 'tray.deck.v17';
let CFG = loadCfg();

window.deck = {
  resolve(id, json) { const f = pending.get(id); pending.delete(id); f && f(json); },
  emit(type, p) {
    switch (type) {
      case 'state': { const was = S.link; S.link = p; onLink(was); break; }
      case 'sync': S.sync = p; drawSync(); break;
      case 'profile': S.profile = p; buildDeck(); break;
      case 'appState': S.appState = p; refreshStateful(); break;
      case 'media': S.media = p; refreshMedia(); if (p && p.thumbHash && p.thumbHash !== S.mediaThumbHash) loadThumb(p.thumbHash); break;
      case 'spectrum': S.spectrum = p; drawSpectrum(); break;
      case 'fxAudio': S.fxAudio = p; pageFx?.setAudio?.(p); ambFx?.setAudio?.(p); break;
      case 'bundleProgress': { const box = document.querySelector('.bupd'); box?._progress?.(p?.percent ?? 0); break; }
      case 'bundleState': S.bundle = p; paintBundleRow(); break;
      case 'update': S.update = p; paintUpdateBanner(); break;
      case 'pcUpdate': S.pcUpdate = p; paintUpdateBanner(); break;
      case 'updateProgress': { const bar = document.querySelector('.uprog i'), lb = document.querySelector('.uprog span'); if (bar) bar.style.width = (p.percent || 0) + '%'; if (lb) lb.textContent = t('deck.update.downloading', { percent: p.percent ?? 0 }); break; }
      case 'runs': S.runs = p || {}; refreshRuns(); break;
      case 'readback': S.readback = p || {}; refreshControls(); break;
      case 'catalog': S.catalog = p || {}; refreshAllSensors(); break;
      case 'tele': for (const [id, v] of Object.entries(p)) { S.tele[id] = v; pushHist(id, v); fire(id); } break;
      case 'teleHist': for (const [id, arr] of Object.entries(p)) { S.hist[id] = arr.slice(-900); fire(id); } break;
      case 'rtt': S.rtt = p; drawTop(); break;
      case 'device': S.device = p; drawTop(); pageFx?.setLowPower(lowPower()); break;
      case 'pairStatus': { const el = $('#pairStatus'); if (el) el.textContent = p.text; break; }
      case 'event': onEvent(p); break;
      case 'back': onBack(); break;
    }
  },
};
function pushHist(id, v) { const a = S.hist[id] || (S.hist[id] = []); a.push([v.ts || Date.now(), v.s ? null : v.v]); if (a.length > 900) a.splice(0, a.length - 900); }
function fire(id) { const set = listeners.tele.get(id); if (set) for (const f of set) f(); }

// ───────────────────────── formatting (units never mixed; null ≠ 0) ─────────────────────────
function fmt(v, unit, dec = 0, status = 'OK') {
  if (status && status !== 'OK' && status !== 'WAITING') return ({ UNSUPPORTED: t('deck.unsupported'), PERMISSION_REQUIRED: t('deck.permissionRequired'), STALE: t('deck.stale'), DISCONNECTED: t('deck.disconnected'), ERROR: t('deck.error'), UNAVAILABLE: 'N/A' })[status] || status;
  if (v == null) return status === 'WAITING' ? '…' : 'N/A';
  const f = (x, d) => x.toFixed(d);
  switch (unit) {
    case 'B': return Math.abs(v) >= 2 ** 30 ? f(v / 2 ** 30, 1) + ' GiB' : Math.abs(v) >= 2 ** 20 ? f(v / 2 ** 20, 0) + ' MiB' : f(v / 1024, 0) + ' KiB';
    case 'B/s': return v >= 1e9 ? f(v / 1e9, 2) + ' GB/s' : v >= 1e6 ? f(v / 1e6, 1) + ' MB/s' : v >= 1e3 ? f(v / 1e3, 0) + ' KB/s' : f(v, 0) + ' B/s';
    case 's': { const s = Math.floor(v); return s >= 86400 ? t('deck.duration.daysHours', { days: Math.floor(s / 86400), hours: Math.floor(s % 86400 / 3600) }) : s >= 3600 ? t('deck.duration.hoursMinutes', { hours: Math.floor(s / 3600), minutes: Math.floor(s % 3600 / 60) }) : t('deck.duration.minutesSeconds', { minutes: Math.floor(s / 60), seconds: s % 60 }); }
    case 'bool': return v ? t('deck.yes') : t('deck.no');
    case '%': return f(v, dec) + '%';
    case '': case 'count': case 'level': case undefined: return f(v, dec);
    default: return f(v, dec) + ' ' + unit;
  }
}
const mmss = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ───────────────────────── toasts / dialogs / sheets ─────────────────────────
function toast(msg, kind = '') {
  const t = h('div', `toast glass ${kind}`, esc(msg));
  $('#toasts').append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 3600);
}
let overlays = 0;
function setOverlay(d) { overlays = Math.max(0, overlays + d); call('setBackState', overlays > 0); v17OverlayFx(overlays > 0); }
function closeTop() { const all = $('#overlay').children; if (!all.length) return false; const last = [...all].reverse().find(e => e.dataset.close); if (last) last._close(); return true; }
function onBack() { if (!closeTop() && S.ambient) exitAmbient(); }

function sheet(title, bodyEl) {
  const scrim = h('div', 'scrim'); const sh = h('div', 'sheet glass');
  sh.append(h('h3', null, esc(title)), bodyEl);
  // Enter and leave both animate (spring up, ease down); the DOM removal waits for the exit so nothing snaps.
  const close = () => { if (!sh.isConnected && !scrim.isConnected) return; scrim.classList.add('out'); sh.classList.add('out'); setTimeout(() => { sh.remove(); scrim.remove(); }, 320); setOverlay(-1); };
  scrim.onclick = close; sh.dataset.close = '1'; sh._close = close;
  $('#overlay').append(scrim, sh); setOverlay(1);
  return close;
}
function dialog({ title, body, okText = t('deck.run'), cancelText = t('deck.cancel'), danger = false, countdown = 0, icon: icName = 'warn' }) {
  return new Promise(res => {
    const scrim = h('div', 'scrim'); const d = h('div', 'dialog glass');
    d.innerHTML = `<div class="ic">${icon(icName)}</div><h3>${esc(title)}</h3><p>${esc(body)}</p>` +
      (countdown ? `<div class="countdown" style="--cd:${countdown}s"><span>${t('deck.safetyCheck')}</span><i></i></div>` : '') +
      `<div class="row"><button class="btn ghost" data-v="0">${esc(cancelText)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-v="1">${esc(okText)}</button></div>`;
    const ok = d.querySelector('[data-v="1"]');
    if (countdown) { ok.disabled = true; ok.style.opacity = .5; setTimeout(() => { ok.disabled = false; ok.style.opacity = 1; }, countdown * 1000); }
    const done = v => { scrim.classList.add('out'); d.classList.add('out'); setTimeout(() => { d.remove(); scrim.remove(); }, 290); setOverlay(-1); res(v); };
    d.querySelectorAll('[data-v]').forEach(b => b.onclick = () => !b.disabled && done(b.dataset.v === '1'));
    scrim.onclick = () => done(false); d.dataset.close = '1'; d._close = () => done(false);
    $('#overlay').append(scrim, d); setOverlay(1);
  });
}
// ripple on all .btn
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('.btn'); if (!b) return;
  const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2;
  const rp = h('span', 'ripple'); rp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
  b.append(rp); setTimeout(() => rp.remove(), 650);
}, true);

// ───────────────────────── screens ─────────────────────────
function show(id) { for (const s of ['pair', 'deck']) $('#' + s).classList.toggle('hidden', s !== id); }
function applyMotion() {
  document.documentElement.classList.toggle('rm', !!(S.prefs.reduceMotion || S.profile?.settings?.reduceMotion || S.profile?.settings?.animationLevel === 'none'));
  applyV17Look();
}

function onLink(was) {
  if (!S.link.paired && !S.profile) { const m = $('#pair').dataset.mode; if (m !== 'working' && m !== 'manual') renderPair(); show('pair'); return; }
  if ($('#pair').dataset.mode === 'working' && S.link.paired) { /* paired → deck */ }
  if (!S.profile) { renderWaiting(); show('pair'); return; }
  show('deck'); drawTop(); drawOffline();
  if (was && was.canControl !== S.link.canControl && richFx()) { const tb = $('#deck .topbar'); if (tb) { tb.classList.remove('linkflash', 'ok', 'bad'); void tb.offsetWidth; tb.classList.add('linkflash', S.link.canControl ? 'ok' : 'bad'); } }
  if (S.link.state === 'REVOKED' && !S.link.paired) dialog({ title: t('deck.thisDeviceWasUnpaired'), body: t('deck.thePCRemovedThisDevicePairIt'), okText: t('deck.pairAgain'), cancelText: t('deck.close') }).then(v => { if (v) { call('unpair'); S.profile = null; renderPair(); show('pair'); } });
  if (was && !was.canControl && S.link.canControl) { refreshAllTiles(); setTimeout(() => checkUpdate(false), 1500); }
  if (was && was.canControl && !S.link.canControl) refreshAllTiles();
}

// ── pairing ──
function renderPair(mode = 'intro', err = null) {
  const el = $('#pair'); el.dataset.mode = mode; el.innerHTML = '';
  const hero = h('div', 'pair-hero', `<div class="logo"><b></b><b></b><b></b><b></b></div><h1>TRAY CONTROL DECK</h1><p>${t('deck.pair.tagline')}</p>
    <div class="chips"><span class="chip">${icon('shield')}${t('deck.pair.tls')}</span><span class="chip">${icon('wifi')}${t('deck.pair.noServer')}</span><span class="chip">${icon('zap')}${t('deck.pair.noSignup')}</span></div>`);
  const card = h('div', 'pair-card glass');
  el.append(hero, card);
  if (mode === 'intro') {
    card.innerHTML = `<h2>${t('deck.pair.introTitle')}</h2><div class="steps">
      <div class="step"><div class="n">1</div><div><b>${t('deck.pair.step1Title')}</b><span>${t('deck.pair.step1Body', { link: `<b style="display:inline">${t('deck.pair.createQr')}</b>` })}</span></div></div>
      <div class="step"><div class="n">2</div><div><b>${t('deck.pair.step2Title')}</b><span>${t('deck.pair.step2Body')}</span></div></div>
      <div class="step"><div class="n">3</div><div><b>${t('deck.pair.step3Title')}</b><span>${t('deck.pair.step3Body')}</span></div></div></div>
      <div class="actions"><button class="btn primary glow-pulse" id="bScan">${icon('qr')}${t('deck.pair.scanButton')}</button><button class="btn ghost" id="bManual">${icon('keyboard')}${t('deck.pair.manualButton')}</button></div>
      <div style="text-align:center;margin-top:12px"><button class="btn link" id="bDiag">${t('deck.pair.diagnose')}</button></div>`;
    // v2.0.0: check screen updates and reach the website *before* pairing — no PC needed for either.
    v18().pairExtras(card);
    $('#bScan').onclick = async () => {
      const r = await callAsync('scanQr');
      if (!r || r.cancelled) return;
      if (r.denied) { renderPair('manual', t('deck.pair.cameraDenied')); return; }
      startPair(() => callAsync('pair', r.text));
    };
    $('#bManual').onclick = () => renderPair('manual');
    $('#bDiag').onclick = openDiagnostics;
  } else if (mode === 'manual') {
    card.innerHTML = `<h2>${t('deck.pair.manualTitle')}</h2><p style="color:var(--dim);font-size:13px;margin:-8px 0 18px;line-height:1.5">${t('deck.pair.manualBody')}</p>
      <label class="field"><span>${t('deck.pair.addressLabel')}</span><input id="mAddr" inputmode="decimal" placeholder="192.168.0.10"></label>
      <label class="field"><span>${t('deck.pair.portLabel')}</span><input id="mPort" inputmode="numeric" value="43728"></label>
      <label class="field"><span>${t('deck.pair.fingerprintLabel')}</span><input id="mFp" autocapitalize="characters" spellcheck="false"></label>
      <label class="field"><span>${t('deck.pair.codeLabel')}</span><input id="mCode" autocapitalize="characters" placeholder="XXXXX-XXXXX" spellcheck="false"></label>
      <div class="actions"><button class="btn primary" id="mGo">${icon('shield')}${t('deck.pair.connectSecurely')}</button><button class="btn ghost" id="mBack">${icon('back')}${t('deck.pair.back')}</button></div>`;
    $('#mBack').onclick = () => renderPair();
    $('#mGo').onclick = () => {
      const a = $('#mAddr').value.trim(), p = parseInt($('#mPort').value) || 43728, f = $('#mFp').value.trim(), c = $('#mCode').value.trim();
      if (!a || f.length < 20 || c.replace(/[^0-9A-Za-z]/g, '').length < 10) { toast(t('deck.pair.manualIncomplete'), 'warn'); return; }
      startPair(() => callAsync('pairManual', a, p, f, c));
    };
  } else if (mode === 'working') {
    card.innerHTML = `<div class="working"><div class="orbit"><i></i><i></i><i></i><b></b></div><p id="pairStatus">${t('deck.pair.connecting')}</p><span style="color:var(--dim);font-size:13px;margin-top:6px">${t('deck.pair.approveHint')}</span></div>`;
  }
  if (err) card.append(h('div', 'banner', esc(err)));
}
async function startPair(fn) {
  renderPair('working');
  const r = await fn();
  if (!r || !r.ok) renderPair('intro', r?.message || r?.code || t('deck.pair.failed'));
  else { toast(t('deck.pair.connectedLoading'), ''); call('haptic', 'confirm'); }
}
function renderWaiting() {
  const el = $('#pair'); el.dataset.mode = 'waiting'; el.innerHTML = '';
  const card = h('div', 'pair-card glass', `<div class="working"><div class="orbit"><i></i><i></i><i></i><b></b></div><p>${esc(linkLabel() || t('deck.pair.connecting'))}</p>
    <span style="color:var(--dim);font-size:13px;margin-top:6px">${esc(S.link.error?.message || (S.sync ? `${S.sync.phase} ${Math.round(S.sync.received / 1024)} / ${Math.round(S.sync.total / 1024)} KiB` : t('deck.pair.receivingDeck')))}</span></div>
    <div class="actions"><button class="btn primary" id="wRetry">${icon('refresh')}${t('deck.pair.reconnect')}</button><button class="btn ghost" id="wDiag">${icon('activity')}${t('deck.pair.diagnoseShort')}</button></div>`);
  el.append(h('div', 'pair-hero', `<div class="logo spin"><b></b><b></b><b></b><b></b></div><h1>${esc(S.link.host || 'TRAY')}</h1>`), card);
  $('#wRetry').onclick = () => call('retry'); $('#wDiag').onclick = openDiagnostics;
}

// ───────────────────────── deck ─────────────────────────
// Themes: built-ins bundled with this APK (themes/builtin) win for known ids; unknown ids use the copy the PC embedded in the profile.
const BUILTIN = Object.fromEntries(BUILTIN_THEMES.map(t => [t.themeId, t]));
function themeOf(id) {
  const raw = BUILTIN[id] || S.profile?.themes?.find(x => x.themeId === id) || BUILTIN.classic;
  const t = normalizeTheme(raw), k = t.tokens;
  return Object.assign(t, { bg: k.background, surface: k.surface, text: k.text, dim: k.textDim, accent: k.accent, r: k.radius, glow: k.glow, rgb: k.rgb, light: k.light,
    tr: t.motion.pageTransition, dur: Math.max(160, t.motion.durationMs + 80), press: t.motion.pressScale });
}
const lowPower = () => !!(S.prefs.reduceMotion || (S.device.thermal ?? 0) >= 3 || (!S.device.charging && (S.device.battery ?? 100) <= 15));
let pageFx = null;
/** Rich motion allowed? (not reduced-motion, not graphics saver, animation level not none/light) */
const richFx = () => !document.documentElement.classList.contains('rm') && !document.documentElement.classList.contains('gfx-saver') && !['none', 'light'].includes(S.profile?.settings?.animationLevel);
// performance guard: the fx controller reports its level; saver/static also turns off blur + CSS loops
function onGfx(level, stats) {
  S.gfx = { level, ...stats };
  document.documentElement.classList.toggle('gfx-saver', level === 'saver' || level === 'static' || S.prefs.gfx === 'saver');
  const el = document.getElementById('gfxNow'); if (el) el.textContent = gfxText();
}

// Link state comes from the native side as a code; the label is translated here so it follows the
// language chosen in the app, not the language the APK was built in.
function linkLabel() {
  const k = { OFFLINE: 'deck.link.offline', CONNECTING: 'deck.link.connecting', SYNCING: 'deck.link.syncing', ONLINE: 'deck.link.online', PAUSED: 'deck.link.paused', REVOKED: 'deck.link.revoked', ERROR: 'deck.link.error' }[S.link.state];
  return k ? t(k) : (S.link.state || '');
}

const GFX_KO = { max: t('deck.gfx.max'), balanced: t('deck.gfx.balanced'), saver: t('deck.gfx.saver'), static: t('deck.gfx.static') };
function gfxText() { const g = S.gfx; return g ? t('deck.gfx.current', { level: GFX_KO[g.level] || g.level, extra: g.fps ? t('deck.gfx.fpsCost', { fps: g.fps, cost: g.cost }) : '' }) : t('deck.gfx.notMeasured'); }
function startPageFx(i) {
  pageFx?.destroy(); pageFx = null;
  const el = track?.children[i]; if (!el || !el._theme) return;
  const t = el._theme;
  if (t.fx.background === 'none' && !t.fx.assetHash && t.fx.overlay === 'none') return;
  pageFx = createFx(el, t, { assetUrl: h => '/files/' + h, isVideo: h => (S.profile?.assetMime?.[h] || '').startsWith('video/'), lowPower: lowPower(), reduced: document.documentElement.classList.contains('rm'),
    quality: (S.prefs.gfx && S.prefs.gfx !== 'auto') ? S.prefs.gfx : fxQuality(), onQuality: onGfx });
  (el.querySelector('.scroller') || el.querySelector('.grid'))?.before(pageFx.layer);
  pageFx.start();
}
// gyro parallax: the animated background drifts opposite to the device tilt (rich motion only)
let gyro = { x: 0, y: 0, raf: 0 };
window.addEventListener('deviceorientation', e => {
  if (!richFx() || e.beta == null) return;
  gyro.x = Math.max(-1, Math.min(1, (e.gamma || 0) / 25)); gyro.y = Math.max(-1, Math.min(1, ((e.beta || 0) - 40) / 25));
  if (!gyro.raf) gyro.raf = requestAnimationFrame(() => { gyro.raf = 0; const d = document.getElementById('deck'); d?.style.setProperty('--gx', gyro.x.toFixed(3)); d?.style.setProperty('--gy', gyro.y.toFixed(3)); });
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) pageFx?.stop(); else if (!S.ambient) pageFx?.start(); });
let PHONE = new URLSearchParams(location.search).get('form') === 'phone'; // set from the native build flavour at boot (?form= only for previews)
if (PHONE) document.documentElement.classList.add('phone');
const portrait = () => window.innerHeight > window.innerWidth * 1.1;
let lastPortrait = null;
window.addEventListener('resize', () => { const p = portrait(); if (S.profile && lastPortrait !== null && p !== lastPortrait) buildDeck(); lastPortrait = p; });
const pages = () => (S.profile?.pages || []).slice().sort((a, b) => a.order - b.order);
const action = id => S.profile?.actions?.find(a => a.actionId === id);
const tileRegistry = new Map(); // tileId → {el, tile, update()}
let track, viewport;

function buildDeck() {
  applyMotion(); lastPortrait = portrait();
  const el = $('#deck'); el.innerHTML = '';
  for (const [, set] of listeners.tele) set.clear();
  for (const r of tileRegistry.values()) clearInterval(r.timer); // widget/clock intervals of the previous build
  tileRegistry.clear();
  if (!S.profile) return;
  el.append(h('div', 'topbar glass', ''), h('div', 'updbar hidden', ''), h('div', 'offline hidden', ''), h('div', 'syncbar hidden', '<i></i>'));
  viewport = h('div', 'viewport'); track = h('div', 'track'); viewport.append(track); el.append(viewport, h('div', 'dots'));
  const ps = pages();
  ps.forEach((pg, pi) => track.append(buildPage(pg, pi)));
  const want = S.prefs.lastPage ?? S.profile.homePageId;
  S.page = Math.max(0, ps.findIndex(p => p.pageId === want));
  goTo(S.page, false);
  attachPager();
  drawTop(); drawOffline(); drawSync(); paintUpdateBanner();
  if (EDIT.on) {
    const bar = h('div', 'editbar glass');
    bar.innerHTML = `<b>${esc(t('deck.edit.mode'))}</b><span class="sp"></span><button class="btn sm ghost" id="eAdd">${esc(t('deck.edit.add'))}</button><button class="btn sm ghost" id="eDash">${esc(t('deck.dashboard.add'))}</button><button class="btn sm ghost" id="eCancel">${esc(t('common.cancel'))}</button><button class="btn sm primary" id="eSave">${esc(t('deck.edit.save'))}</button>`;
    el.append(bar);
    bar.querySelector('#eCancel').onclick = () => exitEdit(false);
    bar.querySelector('#eSave').onclick = () => commitEdit();
    bar.querySelector('#eAdd').onclick = () => addTile();
    bar.querySelector('#eDash').onclick = () => addDashboardTile();
    requestAnimationFrame(() => bar.classList.add('in'));
  }
  show('deck');
  resubscribe();
  armIdle();
  v17AfterBuild();
}

function buildPage(pg, pi) {
  const t = themeOf(pg.themeId);
  const page = h('div', 'page');
  page.dataset.page = pg.pageId;
  page.style.cssText = `--pbg:${t.bg};--surface-solid:${t.surface};--text:${t.text};--dim:${t.dim};--accent:${t.accent};--r:${t.r}px;--press:${t.press}`;
  applyTheme(page, t); page._theme = t;
  if (pg.background?.assetHash) {
    const src = '/files/' + pg.background.assetHash;
    page.append(pg.background.kind === 'video' ? Object.assign(h('video', 'bgimg'), { src, muted: true, loop: true, autoplay: true, playsInline: true }) : Object.assign(h('img', 'bgimg'), { src }));
    page.append(Object.assign(h('div', 'bgdim'), { style: `background:rgba(0,0,0,${pg.background.dim ?? .35})` }));
  } else if (pg.background?.color) page.style.setProperty('--pbg', pg.background.color);
  const grid = h('div', 'grid');
  // portrait reflow: a landscape grid (cols > rows) is transposed so tiles stay usable on a vertical screen; no overlap can occur
  if (PHONE) return buildPhonePage(page, pg, t, grid);
  const flip = portrait() && pg.grid.columns > pg.grid.rows; buildFlip = flip;
  const cols = flip ? pg.grid.rows : pg.grid.columns, rows = flip ? pg.grid.columns : pg.grid.rows;
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0,1fr))`;
  grid.style.gridTemplateRows = `repeat(${rows}, minmax(0,1fr))`;
  (pg.tiles || []).forEach((tile, i) => {
    if (tile.row + tile.rowSpan > pg.grid.rows || tile.col + tile.colSpan > pg.grid.columns) return;
    const te = buildTile(tile, i, t);
    const [r, c, rs, cs] = flip ? [tile.col, tile.row, tile.colSpan, tile.rowSpan] : [tile.row, tile.col, tile.rowSpan, tile.colSpan];
    te.style.gridArea = `${r + 1} / ${c + 1} / span ${rs} / span ${cs}`;
    grid.append(te);
  });
  page.append(grid);
  return page;
}

// ── phone-only APK: compact flow layout (reading order, 3 columns portrait / 5 landscape, page scrolls vertically) ──
const PHONE_WIDE = new Set(['sensor', 'nowPlaying', 'visualizer', 'video', 'touchpad', 'joystick', 'clock']);
function buildPhonePage(page, pg, t, grid) {
  buildFlip = false;
  const pc = innerWidth < 340 ? 2 : innerWidth > innerHeight ? 5 : 3;
  grid.classList.add('phone-flow');
  grid.style.gridTemplateColumns = `repeat(${pc}, minmax(0,1fr))`;
  const tiles = (pg.tiles || []).filter(x => x.row + x.rowSpan <= pg.grid.rows && x.col + x.colSpan <= pg.grid.columns).sort((a, b) => a.row - b.row || a.col - b.col);
  tiles.forEach((tile, i) => {
    const te = buildTile(tile, i, t);
    const wide = PHONE_WIDE.has(tile.kind) || tile.colSpan > 1;
    const cs = !wide ? 1 : pc >= 5 ? Math.min(3, Math.max(2, tile.colSpan)) : pc; // portrait: wide tiles take the full width (no holes)
    const rs = tile.kind === 'slider' && !tile.control?.vertical ? 1 : Math.min(2, Math.max(tile.rowSpan, tile.kind === 'slider' || tile.kind === 'touchpad' ? 2 : 1));
    te.style.gridColumn = `span ${cs}`; te.style.gridRow = `span ${rs}`;
    grid.append(te);
  });
  const scroller = h('div', 'scroller'); scroller.append(grid); page.append(scroller);
  return page;
}

/** Success confetti in the theme's colours (DOM particles, auto-removed). */
function confetti(el) {
  if (fxMode() === 'zero') return;   // zero-lag mode: no particle burst at all
  const th = el.closest('.page')?._theme, cols = th ? [th.tokens.accent, th.tokens.accent2 || '#fff', th.tokens.accent3 || th.tokens.success, '#ffffff'] : ['#5b8cff', '#3fd6e0', '#b26bff', '#fff'];
  const box = h('div', 'confetti');
  for (let k = 0; k < 22; k++) { const i = h('i'); const a = Math.random() * Math.PI * 2, d = 40 + Math.random() * 90;
    i.style.cssText = `--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d - 30}px;--r:${Math.random() * 720 - 360}deg;background:${cols[k % cols.length]};animation-delay:${Math.random() * 60}ms;width:${4 + Math.random() * 5}px;height:${6 + Math.random() * 8}px`; box.append(i); }
  el.append(box); setTimeout(() => box.remove(), 1200);
}

/** Advanced per-tile look (v1.3): gradient, border, radius, icon size, label position/weight, badge, idle override. */
function applyTileLook(el, st) {
  const S2 = el.style;
  if (st.background2) S2.setProperty('--tbg', `linear-gradient(${st.gradientAngle ?? 135}deg, ${st.background || 'var(--td-surface, var(--surface-solid))'}, ${st.background2})`);
  if (st.borderColor || (st.borderWidth ?? -1) >= 0) { S2.borderStyle = 'solid'; if (st.borderColor) S2.borderColor = st.borderColor; if ((st.borderWidth ?? -1) >= 0) S2.borderWidth = st.borderWidth + 'px'; }
  if ((st.radius ?? -1) >= 0) S2.borderRadius = st.radius + 'px';
  S2.setProperty('--is', st.iconScale ?? 1); S2.setProperty('--tfw', st.fontWeight ?? 700);
  el.classList.toggle('lp-top', st.labelPos === 'top'); el.classList.toggle('lp-bottom', st.labelPos === 'bottom');
  if (st.idle) el.dataset.idle = st.idle;
  if (st.badge) el.append(Object.assign(h('span', 'tbadge'), { textContent: st.badge.slice(0, 8) }));
}
/** Theme with the tile's press override applied (for press effects). */
function tileTheme(el, tile) { const th = el.closest('.page')?._theme; return th && tile?.style?.press ? { ...th, motion: { ...th.motion, press: tile.style.press } } : th; }

function tileShell(tile, i) {
  const el = h('div', 'tile tdt'); el.style.setProperty('--i', i); fxEnter(el, i);
  el.append(h('span', 'tdidle'));
  if (tile.style?.accent) el.style.setProperty('--ta', tile.style.accent);
  if (tile.style?.background) el.style.setProperty('--tbg', tile.style.background);
  if (tile.style?.foreground) el.style.setProperty('--tfg', tile.style.foreground);
  el.style.setProperty('--tfs', tile.style?.fontScale ?? 1);
  applyTileLook(el, tile.style || {});
  el.setAttribute('aria-label', tile.a11yLabel || tile.label);
  const inn = h('div', 'in'); el.append(inn);
  return { el, inn };
}

function buildTile(tile, i, theme) {
  const { el, inn } = tileShell(tile, i);
  const reg = { el, tile, update: () => {} };
  tileRegistry.set(tile.tileId, reg);
  switch (tile.kind) {
    case 'action': buildAction(reg, inn); break;
    case 'sensor': buildSensor(reg, inn); break;
    case 'slider': buildSlider(reg, inn); break;
    case 'dial': buildDial(reg, inn); break;
    case 'joystick': buildJoystick(reg, inn); break;
    case 'touchpad': buildTouchpad(reg, inn); break;
    case 'video': buildVideo(reg, inn); break;
    case 'image': buildImage(reg, inn); break;
    case 'clock': buildClock(reg, inn); break;
    case 'timer': buildTimer(reg, inn); break;
    case 'note': buildNote(reg, inn); break;
    case 'weather': buildWeather(reg, inn); break;
    case 'calendar': buildCalendar(reg, inn); break;
    case 'slideshow': buildSlideshow(reg, inn); break;
    case 'nowPlaying': buildNowPlaying(reg, inn); break;
    case 'visualizer': buildVisualizer(reg, inn); break;
    case 'dashboard': buildDashboard(reg, inn); break;
    default: inn.innerHTML = `<div class="empty">${esc(tile.label)}</div>`;
  }
  reg.update();
  return el;
}

// ── action tile + gesture classifier ──
function stateActive(key) {
  if (key === 'audio.master.mute') return !!S.appState?.audio?.muted;
  if (key === 'audio.mic.mute') return !!S.appState?.mic?.muted;
  return false;
}
function buildAction(reg, inn) {
  const { tile, el } = reg;
  el.classList.add('act');
  const img = tile.style?.imageHash ? '/files/' + tile.style.imageHash : null;
  const iconRef = tile.iconRef || '';
  if (img && tile.style.imageMode !== 'icon') { el.prepend(Object.assign(h('img', 'cover'), { src: img, style: `opacity:${tile.style.imageOpacity ?? 1}` }), h('div', 'shade')); }
  const ico = iconRef.startsWith('asset:') ? `<img src="/files/${iconRef.slice(6)}">` : (img && tile.style.imageMode === 'icon') ? `<img src="${img}">` : icon(iconRef);
  inn.innerHTML = `<div class="ico tdi">${ico}</div>${tile.style?.showLabel !== false ? `<div class="lbl tdl">${esc(tile.label)}</div>` : ''}<div class="badge-off">${t('deck.offline.badge')}</div>`;
  if (tile.lock) el.append(Object.assign(h('div', 'lockic'), { innerHTML: icon('shield'), title: tile.lock.hint || t('deck.edit.lock') }));
  const status = h('div', 'status'); el.append(status);
  let lastRun = null;
  reg.update = () => {
    const tap = action(tile.bindings?.tap?.actionId);
    const local = tap && ['deck.page', 'deck.ambient', 'pc.wake'].includes(tap.type);
    el.classList.toggle('disabled', !S.link.canControl && !local);
    const act = stateActive(tile.stateKey); el.classList.toggle('active', act);
    const ss = tile.style?.states?.ACTIVE;
    if (ss) { // state-driven look: colour, icon and label swap while ACTIVE (e.g. muted → red mic-off)
      el.style.setProperty('--ta', act && ss.accent ? ss.accent : (tile.style?.accent || ''));
      if (!tile.style?.accent && !(act && ss.accent)) el.style.removeProperty('--ta');
      if (ss.background) el.style.setProperty('--tbg', act ? ss.background : (tile.style?.background || '')), (!act && !tile.style?.background) && el.style.removeProperty('--tbg');
      const ic = el.querySelector('.ico'); if (ic && ss.iconRef && !ic.querySelector('img')) ic.innerHTML = icon(act ? ss.iconRef : (tile.iconRef || ''));
      const lb = el.querySelector('.lbl'); if (lb && ss.label) lb.textContent = act ? ss.label : tile.label;
    }
    const run = S.runs[tile.tileId];
    if (run === lastRun) return; lastRun = run;
    el.classList.remove('running', 'fail'); status.innerHTML = ''; el.querySelector('.err')?.remove();
    if (!run) return;
    if (run.state === 'PENDING') status.innerHTML = '<div class="spin"></div>';
    else if (run.state === 'RUNNING') { el.classList.add('running'); status.innerHTML = '<div class="spin"></div>'; }
    else if (run.state === 'SUCCESS') { status.innerHTML = icon('ok'); const b = h('div', 'burst'); el.append(b); setTimeout(() => b.remove(), 800); call('haptic', tap?.type === 'macro.run' ? 'macro' : 'confirm'); if (richFx()) confetti(el); }
    else if (run.state === 'FAILED' || run.state === 'UNKNOWN') {
      status.innerHTML = icon(run.state === 'FAILED' ? 'fail' : 'unknown');
      void el.offsetWidth; el.classList.add('fail'); if (richFx()) { el.classList.remove('tdp-glitching'); void el.offsetWidth; el.classList.add('tdp-glitching'); setTimeout(() => el.classList.remove('tdp-glitching'), 420); }
      el.append(h('div', `err ${run.state === 'UNKNOWN' ? 'warn' : ''}`, esc((run.message || run.code || '').split('\n')[0])));
      call('haptic', 'reject');
    }
  };
  gestures(el, tile, (g, e) => onGesture(tile, g, e));
}

/** Same rule as the desktop GestureKeys.FromDrag / Android BundleRules.gesture (28 px, 700 ms). */
function classifyGesture(dx, dy, ms) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) >= 28 && ms <= 700) return ax >= ay ? (dx > 0 ? 'swipeRight' : 'swipeLeft') : (dy > 0 ? 'swipeDown' : 'swipeUp');
  return 'tap';
}
function gestures(el, tile, cb) {
  const hasLong = !!tile.bindings?.longPress, hasDouble = !!tile.bindings?.doubleTap;
  const swipes = !!(tile.bindings?.swipeUp || tile.bindings?.swipeDown || tile.bindings?.swipeLeft || tile.bindings?.swipeRight);
  const LP = S.profile?.settings?.longPressMs || 500, DT = S.profile?.settings?.doubleTapMs || 280;
  let down = null, lpTimer = null, waitSecond = null, lastTap = 0;
  // Per-button haptics: the tile's pattern when it has one, otherwise the phase default.
  const buzz = kind => { keySound(kind === 'long' ? 'long' : 'tap'); call('haptic', tile.haptic?.pattern && tile.haptic.pattern !== 'none' ? tile.haptic.pattern : kind, tile.haptic?.intensity ?? -1); };
  const clearRing = () => { el.querySelector('.lpring')?.remove(); };
  const clearTrail = () => { el._trail?.remove(); el._trail = null; };
  el.addEventListener('pointerdown', e => {
    if (pager.swiping) return;
    down = { x: e.clientX, y: e.clientY, id: e.pointerId, fired: false, moved: false, t: performance.now() };
    if (richFx()) { const r = el.getBoundingClientRect(); el.style.setProperty('--rx', (((e.clientY - r.top) / r.height - .5) * -14).toFixed(1) + 'deg'); el.style.setProperty('--ry', (((e.clientX - r.left) / r.width - .5) * 14).toFixed(1) + 'deg'); }
    el.classList.add('pressed');
    if (hasLong && richFx()) { clearRing(); const ring = h('span', 'lpring'); ring.style.setProperty('--lp', LP + 'ms'); el.append(ring); }
    const th = tileTheme(el, tile); if (th) fxPress(el, e.clientX, e.clientY, th); pageFx?.touch(e.clientX, e.clientY);
    if (waitSecond) { clearTimeout(waitSecond); waitSecond = null; down.second = true; }
    if (hasLong) lpTimer = setTimeout(() => { if (down) { down.fired = true; down.moved = true; el.classList.remove('pressed'); el.querySelector('.lpring')?.classList.add('full'); setTimeout(clearRing, 450); buzz('long'); cb('longPress', e); } }, LP);
  });
  const cancel = () => { clearTimeout(lpTimer); el.classList.remove('pressed'); clearRing(); clearTrail(); down = null; };
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerleave', () => { if (down && !down.moved) cancel(); });
  el._cancelPress = cancel;
  el.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y, dist = Math.hypot(dx, dy);
    if (dist <= 12 || down.fired) return;
    down.moved = true;
    clearTimeout(lpTimer); el.classList.remove('pressed'); clearRing();
    if (swipes && richFx()) {
      // swipe feedback is a single composited layer: translate + scale + opacity, no blur, no layout
      if (!el._trail) { el._trail = h('i', 'swipetrail'); el.append(el._trail); }
      const k = Math.min(1, dist / 110);
      el._trail.style.transform = `translate3d(${(dx * .55).toFixed(1)}px,${(dy * .55).toFixed(1)}px,0) scale(${(0.4 + k * 0.9).toFixed(2)})`;
      el._trail.style.opacity = String(Math.min(.8, dist / 90));
    }
  });
  el.addEventListener('pointerup', e => {
    if (!down || e.pointerId !== down.id) return;
    clearTimeout(lpTimer); el.classList.remove('pressed'); if (!down.fired) clearRing();
    const d = down; down = null; clearTrail();
    if (d.fired) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, dur = performance.now() - d.t;
    const g = classifyGesture(dx, dy, dur);
    if (d.second && g === 'tap') { buzz('tap'); cb('doubleTap', e); return; }
    if (g !== 'tap') {
      if (swipes && tile.bindings?.[g]) { buzz('tap'); cb(g, e); return; }
      // a swipe the tile does not map must not fire the tap action by accident
      if (d.moved) return;
    }
    if (d.moved && g === 'tap') return;
    if (hasDouble) { waitSecond = setTimeout(() => { waitSecond = null; buzz('tap'); cb('tap', e); }, DT); return; }
    const now = Date.now(); if (now - lastTap < (tile.debounceMs ?? 250)) return; lastTap = now;
    buzz('tap'); cb('tap', e);
  });
}

async function onGesture(tile, g) {
  // Editing: a tap opens the tile's editor instead of running anything.
  if (EDIT.on) { editTile(tile.tileId); return; }
  // A gesture the tile does not map falls back to its tap action instead of doing nothing.
  let key = g, binding = tile.bindings?.[key];
  if (!binding && key !== 'tap') { key = 'tap'; binding = tile.bindings?.tap; }
  const a = action(binding?.actionId);
  if (!a) return;
  statsBump(tile.tileId);
  // Locked buttons ask for the PIN / biometric before anything leaves the tablet — including local page moves.
  let confirmed = false;
  if (lockActive(tile)) {
    if (!await passGate(tile)) return;
    confirmed = true;
  }
  if (a.type === 'deck.page') { const t = a.args?.pageId || 'home'; t === 'next' ? goTo(S.page + 1) : t === 'prev' ? goTo(S.page - 1) : goToId(t === 'home' ? S.profile.homePageId : t); return; }
  if (a.type === 'deck.ambient') { enterAmbient(); return; }
  if (a.type === 'pc.wake') { wake(); return; }
  if (!S.link.canControl) { toast(t('deck.action.notConnected'), 'warn'); return; }
  if (a.confirm || a.riskClass === 'high') {
    const secs = Math.max(10, a.countdownSec || 10);
    const msg = { 'pc.shutdown': t('deck.action.shutdown', { seconds: secs }),
      'pc.restart': t('deck.action.restart', { seconds: secs }), 'pc.sleep': t('deck.action.sleep'), 'pc.lock': t('deck.action.lock') }[a.type] || t('deck.action.confirmGeneric');
    if (!await dialog({ title: a.name || a.type, body: msg, danger: a.riskClass === 'high', countdown: a.riskClass === 'high' ? 2 : 0 })) return;
    call('invoke', tile.tileId, key, true); return;
  }
  call('invoke', tile.tileId, key, confirmed);
}

async function wake() {
  if (!await dialog({ title: t('deck.wake.title'), body: t('deck.wake.body'), okText: t('deck.wake.send') })) return;
  const r = await callAsync('wake'); toast(r?.text || t('deck.wake.sent'));
  const o = await callAsync('awaitOnline', 120000);
  toast(o?.online ? t('deck.wake.onlineConfirmed') : t('deck.wake.unconfirmed'), o?.online ? '' : 'warn');
}

// ── sensor tile ──
function svgLine(points, win, min, max, w = 100, hgt = 40) {
  const now = points.length ? points[points.length - 1][0] : 0; if (!now) return { line: '', area: '' };
  const from = now - win * 1000;
  const vals = points.filter(p => p[0] >= from && p[1] != null).map(p => p[1]);
  const lo = min ?? (vals.length ? Math.min(0, Math.min(...vals)) : 0);
  const hi = max ?? (vals.length ? (Math.max(...vals) <= lo ? lo + 1 : Math.max(...vals) * 1.12) : lo + 1);
  let line = '', area = '', open = false, prevT = 0, startX = 0, lastX = 0;
  for (const [t, v] of points) {
    if (t < from) continue;
    const x = (t - from) / (win * 1000) * w;
    if (v == null || (open && t - prevT > 3000)) { if (open) { area += `L${lastX},${hgt}L${startX},${hgt}Z`; open = false; } if (v == null) continue; } // gaps stay gaps
    const y = hgt - clamp((v - lo) / (hi - lo), 0, 1) * hgt;
    if (!open) { line += `M${x.toFixed(1)},${y.toFixed(1)}`; area += `M${x.toFixed(1)},${hgt}L${x.toFixed(1)},${y.toFixed(1)}`; startX = x; open = true; }
    else { line += `L${x.toFixed(1)},${y.toFixed(1)}`; area += `L${x.toFixed(1)},${y.toFixed(1)}`; }
    prevT = t; lastX = x;
  }
  if (open) area += `L${lastX.toFixed(1)},${hgt}L${startX.toFixed(1)},${hgt}Z`;
  return { line, area };
}
let gid = 0, buildFlip = false;
function buildSensor(reg, inn) {
  const { tile } = reg; const c = tile.sensor || {}; const ids = c.sensorIds || []; const id = ids[0];
  const disp = c.display || 'number'; const gradId = 'g' + (++gid);
  inn.innerHTML = `<div class="s-head"><span class="t">${esc(tile.label)}</span><span class="st"></span></div>`;
  const val = h('div', 's-val ' + (['line', 'area', 'bar', 'vbar'].includes(disp) ? 'mid' : 'big'));
  let body = null;
  if (disp === 'line' || disp === 'area' || disp === 'netdual') {
    if (disp === 'netdual') { body = h('div', 'dual', '<span class="rx"></span><span class="tx"></span>'); inn.append(body); } else inn.append(val);
    const sp = h('div', 'spark', `<svg viewBox="0 0 100 40" preserveAspectRatio="none"><defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--ta)" stop-opacity=".45"/><stop offset="1" stop-color="var(--ta)" stop-opacity="0"/></linearGradient></defs><path class="a" fill="url(#${gradId})"/><path class="l"/>${disp === 'netdual' ? '<path class="l2" fill="none" stroke="var(--warn)" stroke-width="2"/>' : ''}</svg>`);
    inn.append(sp);
  } else if (disp === 'gauge' || disp === 'semigauge') {
    const semi = disp === 'semigauge';
    const g = h('div', 'gauge', `<svg viewBox="0 0 100 100"><path class="trk" stroke-width="9" d="${semi ? 'M12,70 A38,38 0 0 1 88,70' : 'M25.1,82.4 A38,38 0 1 1 74.9,82.4'}"/><path class="val" stroke-width="9" d="${semi ? 'M12,70 A38,38 0 0 1 88,70' : 'M25.1,82.4 A38,38 0 1 1 74.9,82.4'}" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg>`);
    g.append(val); inn.append(g); body = g;
  } else if (disp === 'bar' || disp === 'vbar') { inn.append(val, h('div', 'bar', '<i style="width:0"></i>')); }
  else if (disp === 'fps') { inn.append(val); body = h('div', 'sub'); inn.append(body); }
  else if (disp === 'topProcesses') { body = h('div', 'procs'); inn.append(body); }
  else inn.append(val);
  const st = inn.querySelector('.st');
  let shown = null;
  reg.update = () => {
    const v = S.tele[id] || { v: null, s: S.catalog[id] ? 'WAITING' : (Object.keys(S.catalog).length ? 'UNSUPPORTED' : 'WAITING') };
    reg.el.classList.toggle('warnhot', tile.sensor?.warn != null && v.v != null && v.v >= tile.sensor.warn);
    const status = v.s || 'OK'; const meta = S.catalog[id] || {}; const unit = c.unit ?? meta.unit ?? '';
    const warn = c.warn != null && status === 'OK' && v.v != null && v.v >= c.warn;
    st.innerHTML = status === 'STALE' || status === 'DISCONNECTED' ? icon('clock') : '';
    st.style.cssText = 'width:13px;height:13px;color:var(--warn)';
    const frac = status === 'OK' && v.v != null && c.max != null ? clamp((v.v - (c.min ?? 0)) / (c.max - (c.min ?? 0)), 0, 1) : null;
    const setVal = txt => { val.textContent = txt; val.classList.toggle('na', status !== 'OK'); val.classList.toggle('warn', warn); };
    // text sensors (OBS scene, song title, artist …) show the text the engine sent, never a fake number
    if (meta.kind === 'text') {
      shown = null;
      setVal(status === 'OK' && v.t ? String(v.t).slice(0, 40) : status === 'OK' ? '—' : fmt(null, unit, c.decimals ?? 0, status));
      const st2 = inn.querySelector('.st'); if (st2) st2.innerHTML = '';
      if (disp === 'gauge' || disp === 'semigauge') body.querySelector('.val').style.strokeDashoffset = 100;
      return;
    }
    // count-up animation of the displayed number (display only; data unchanged)
    if (status === 'OK' && v.v != null && typeof v.v === 'number' && !document.documentElement.classList.contains('rm')) {
      const from = shown ?? v.v, to = v.v, t0 = performance.now();
      shown = to;
      const step = now => { const p = Math.min(1, (now - t0) / 450), e = 1 - Math.pow(1 - p, 3); setVal(fmt(from + (to - from) * e, unit, c.decimals ?? 0, 'OK')); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    } else { shown = null; setVal(fmt(v.v, unit, c.decimals ?? 0, status)); }
    if (disp === 'gauge' || disp === 'semigauge') body.querySelector('.val').style.strokeDashoffset = frac == null ? 100 : (100 - frac * 100);
    if (disp === 'bar' || disp === 'vbar') {
      const s2 = ids[1] ? S.tele[ids[1]] : null;
      const f = s2?.v > 0 && v.v != null ? v.v / s2.v : frac;
      if (s2?.v != null) setVal(fmt(v.v, unit, c.decimals ?? 0, status) + ' / ' + fmt(s2.v, unit, c.decimals ?? 0));
      inn.querySelector('.bar i').style.width = ((f ?? 0) * 100) + '%';
    }
    if (disp === 'line' || disp === 'area' || disp === 'netdual') {
      const { line, area } = svgLine(S.hist[id] || [], c.windowSec || 60, c.min, c.max);
      inn.querySelector('path.l').setAttribute('d', line); inn.querySelector('path.a').setAttribute('d', area);
      if (disp === 'netdual') {
        const v2 = S.tele[ids[1]] || {}; const u2 = S.catalog[ids[1]]?.unit ?? unit;
        body.querySelector('.rx').textContent = '▼ ' + fmt(v.v, unit, 1, status); body.querySelector('.tx').textContent = '▲ ' + fmt(v2.v, u2, 1, v2.s || (v2.v == null ? 'UNAVAILABLE' : 'OK'));
        inn.querySelector('path.l2').setAttribute('d', svgLine(S.hist[ids[1]] || [], c.windowSec || 60, 0, null).line);
      }
    }
    if (disp === 'fps') { const low = S.tele[ids[1]] || {}; body.textContent = '1% LOW ' + fmt(low.v, '', 0, low.s || (low.v == null ? 'UNAVAILABLE' : 'OK')) + (v.t ? ' · ' + v.t : ''); }
    if (disp === 'topProcesses') { body.textContent = v.t || fmt(null, '', 0, status); }
  };
  for (const sid of ids) { if (!listeners.tele.has(sid)) listeners.tele.set(sid, new Set()); listeners.tele.get(sid).add(reg.update); }
}

// ── continuous controls (pointer captured: page swipe cannot steal them) ──
let seqThrottle = 0;
function controlValue(tile) {
  const c = tile.control;
  if (tile.stateKey === 'audio.master.volume' && S.appState?.audio?.volume != null) return c.min + S.appState.audio.volume / 100 * (c.max - c.min);
  if (tile.stateKey === 'media.position' && S.media?.durationSec > 0 && S.media.positionSec != null) return c.min + S.media.positionSec / S.media.durationSec * (c.max - c.min);
  return S.readback[tile.tileId] ?? null;
}
function captureDrag(el, { start, move, end }) {
  el.addEventListener('pointerdown', e => {
    if (!S.link.canControl) { toast(t('deck.thePCIsNotConnected'), 'warn'); return; }
    e.stopPropagation(); el.setPointerCapture(e.pointerId); el._drag = true; start(e);
  });
  el.addEventListener('pointermove', e => { if (el._drag) { e.stopPropagation(); move(e); } });
  const fin = e => { if (!el._drag) return; el._drag = false; end(e); };
  el.addEventListener('pointerup', fin); el.addEventListener('pointercancel', fin);
}
function buildSlider(reg, inn) {
  const { tile } = reg; const c = tile.control; const vert = !!c.vertical !== buildFlip;
  inn.innerHTML = `<div class="s-head"><span style="width:16px;height:16px;color:var(--ta)">${icon(tile.iconRef)}</span><span class="t">${esc(tile.label)}</span><b class="sv" style="color:var(--text);font-size:15px"></b></div>`;
  const ctl = h('div', `ctl ${vert ? 'v' : 'h'}`, '<div class="fill"></div><div class="knobline"></div>'); inn.append(ctl);
  let local = null, dragging = false;
  const draw = v => {
    const f = v == null ? 0 : clamp((v - c.min) / (c.max - c.min), 0, 1);
    ctl.querySelector('.fill').style[vert ? 'height' : 'width'] = f * 100 + '%';
    const k = ctl.querySelector('.knobline'); k.style[vert ? 'bottom' : 'left'] = `calc(${f * 100}% - 2px)`;
    const svEl = inn.querySelector('.sv'), nv = v == null ? '—' : String(Math.round(v)); if (svEl.textContent !== nv) { svEl.textContent = nv; if (richFx()) { svEl.classList.remove('bump'); void svEl.offsetWidth; svEl.classList.add('bump'); } }
  };
  const valAt = e => { const r = ctl.getBoundingClientRect(); const f = vert ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width; let v = c.min + clamp(f, 0, 1) * (c.max - c.min); if (c.step > 0) v = c.min + Math.round((v - c.min) / c.step) * c.step; return v; };
  let lastV = null, lastT = 0, vel = 0;
  const buzz = kind => call('haptic', tile.haptic?.pattern && tile.haptic.pattern !== 'none' ? tile.haptic.pattern : kind, tile.haptic?.intensity ?? -1);
  captureDrag(ctl, {
    start: e => { dragging = true; local = valAt(e); lastV = local; lastT = performance.now(); vel = 0; draw(local); call('control', tile.tileId, 'start', { value: local }); },
    move: e => {
      const now = performance.now(); const v = valAt(e);
      if (lastV != null && now > lastT) vel = (v - lastV) / Math.max(1, now - lastT);
      if (Math.abs(v - (lastV ?? v)) >= (c.step || 1)) buzz('tick'); // one tick per step, like a real wheel
      lastV = v; lastT = now; local = v; draw(local);
      if (now - seqThrottle > 33) { seqThrottle = now; call('control', tile.tileId, 'move', { value: local }); }
    },
    end: () => {
      dragging = false;
      const projected = c.step > 0 ? c.min + Math.round((clamp(local + vel * 140, c.min, c.max) - c.min) / c.step) * c.step : clamp(local + vel * 140, c.min, c.max);
      const to = clamp(projected, c.min, c.max);
      if (Math.abs(to - local) < (c.step || 1) / 2) { call('control', tile.tileId, 'end', { value: local }); return; }
      // Momentum: visual glide on transform/width for ~300 ms, then one final value — never a stream of stale values.
      const t0 = performance.now(), from = local, dur = 300;
      const glide = now2 => {
        const k = Math.min(1, (now2 - t0) / dur), e2 = 1 - Math.pow(1 - k, 3);
        local = from + (to - from) * e2; draw(local);
        if (k < 1) { requestAnimationFrame(glide); return; }
        call('control', tile.tileId, 'end', { value: local });
      };
      requestAnimationFrame(glide);
    },
  });
  reg.update = () => { if (!dragging) draw(controlValue(tile)); };
}
function buildDial(reg, inn) {
  const { tile } = reg; const c = tile.control;
  const d = h('div', 'dial', `<svg viewBox="0 0 100 100"><path d="M25.1,82.4 A38,38 0 1 1 74.9,82.4" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="9" stroke-linecap="round"/><path class="dv" d="M25.1,82.4 A38,38 0 1 1 74.9,82.4" fill="none" stroke="var(--ta)" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" style="filter:drop-shadow(0 0 8px var(--ta))"/></svg><div style="position:relative;text-align:center"><div class="s-val dvv" style="font-size:24px"></div><div class="sub">${esc(tile.label)}</div></div>`);
  inn.append(d);
  let local = null, dragging = false, prevA = 0;
  const draw = v => { const f = v == null ? 0 : clamp((v - c.min) / (c.max - c.min), 0, 1); d.querySelector('.dv').style.strokeDashoffset = 100 - f * 100; d.querySelector('.dvv').textContent = v == null ? '—' : Math.round(v); };
  const ang = e => { const r = d.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
  let vel = 0, lastT = 0;
  const buzz = kind => call('haptic', tile.haptic?.pattern && tile.haptic.pattern !== 'none' ? tile.haptic.pattern : kind, tile.haptic?.intensity ?? -1);
  captureDrag(d, {
    start: e => { dragging = true; local = controlValue(tile) ?? c.min; prevA = ang(e); vel = 0; lastT = performance.now(); call('control', tile.tileId, 'start', { value: local }); },
    move: e => {
      const a = ang(e), now = performance.now(); let dd = a - prevA; if (dd > 180) dd -= 360; if (dd < -180) dd += 360; prevA = a;
      if (now > lastT) vel = dd / Math.max(1, now - lastT);
      lastT = now;
      const before = local;
      local = clamp(local + dd / 270 * (c.max - c.min), c.min, c.max);
      if (c.step > 0) local = c.min + Math.round((local - c.min) / c.step) * c.step;
      if (Math.abs(local - before) >= (c.step || 1)) buzz('tick');
      draw(local);
      if (now - seqThrottle > 40) { seqThrottle = now; call('control', tile.tileId, 'move', { value: local }); }
    },
    end: () => {
      dragging = false;
      const to = clamp(local + vel * 26, c.min, c.max);
      const target = c.step > 0 ? c.min + Math.round((to - c.min) / c.step) * c.step : to;
      if (Math.abs(target - local) < (c.step || 1) / 2) { call('control', tile.tileId, 'end', { value: local }); return; }
      const t0 = performance.now(), from = local, dur = 260;
      const glide = now => {
        const k = Math.min(1, (now - t0) / dur), e2 = 1 - Math.pow(1 - k, 3);
        local = from + (target - from) * e2; draw(local);
        if (k < 1) { requestAnimationFrame(glide); return; }
        call('control', tile.tileId, 'end', { value: local });
      };
      requestAnimationFrame(glide);
    },
  });
  reg.update = () => { if (!dragging) draw(controlValue(tile)); };
}
function buildJoystick(reg, inn) {
  const { tile } = reg; const c = tile.control;
  inn.innerHTML = `<div class="s-head"><span class="t">${esc(tile.label)} · ${c.target === 'arrows' ? t('deck.control.arrows') : t('deck.control.mouse')}</span></div>`;
  const j = h('div', 'joy', '<div class="base"><div class="knob"></div></div>'); inn.append(j);
  const knob = j.querySelector('.knob'), base = j.querySelector('.base');
  let x = 0, y = 0, beat = null;
  const upd = e => { const r = base.getBoundingClientRect(); let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2); const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; } x = dx; y = dy; knob.style.transform = `translate(${dx * r.width * .31}px, ${dy * r.height * .31}px)`; };
  captureDrag(j, {
    start: e => { j.classList.add('drag'); upd(e); beat = setInterval(() => call('control', tile.tileId, 'move', { x, y }), 120); call('control', tile.tileId, 'move', { x, y }); },
    move: e => upd(e),
    end: () => { clearInterval(beat); j.classList.remove('drag'); knob.style.transform = ''; x = y = 0; call('control', tile.tileId, 'end', {}); },
  });
}
function buildTouchpad(reg, inn) {
  const { tile } = reg;
  inn.innerHTML = `<div class="s-head"><span class="t">${esc(tile.label)}</span></div>`;
  const pad = h('div', 'pad', t('deck.touchpad.hint')); inn.append(pad);
  const pts = new Map(); let t0 = 0, moved = 0, maxP = 0, acc = { x: 0, y: 0, s: 0 }, last = 0, dot = null;
  pad.addEventListener('pointerdown', e => {
    if (!S.link.canControl) { toast(t('deck.thePCIsNotConnected'), 'warn'); return; }
    e.stopPropagation(); pad.setPointerCapture(e.pointerId);
    if (!pts.size) { t0 = performance.now(); moved = 0; maxP = 0; dot = h('div', 'touchdot'); pad.append(dot); }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); maxP = Math.max(maxP, pts.size);
  });
  pad.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p) return; e.stopPropagation();
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    const r = pad.getBoundingClientRect(); if (dot) { dot.style.left = (e.clientX - r.left) + 'px'; dot.style.top = (e.clientY - r.top) + 'px'; }
    if (pts.size >= 2) acc.s += dy / 2; else { acc.x += dx; acc.y += dy; }
    const n = performance.now(); if (n - last > 16) { last = n; if (acc.x || acc.y) { call('control', tile.tileId, 'move', { dx: acc.x, dy: acc.y }); acc.x = acc.y = 0; } if (Math.abs(acc.s) >= 8) { call('control', tile.tileId, 'scroll', { dy: -acc.s * 6 }); acc.s = 0; } }
  });
  const up = e => { if (!pts.delete(e.pointerId) || pts.size) return; dot?.remove(); if (performance.now() - t0 < 250 && moved < 24) call('control', tile.tileId, maxP >= 2 ? 'tap2' : 'tap', {}); call('control', tile.tileId, 'end', {}); };
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
}

// ── media tiles ──
function buildVideo(reg, inn) {
  const { tile, el } = reg; const m = tile.media || {};
  if (!m.assetHash) { inn.innerHTML = `<div class="empty">${t('deck.video.needsSync')}</div>`; return; }
  const v = Object.assign(h('video'), { src: '/files/' + m.assetHash, muted: m.muted !== false, loop: m.loop !== false && m.mode === 'tileLoop', playsInline: true, preload: 'metadata' });
  if (m.posterHash) v.poster = '/files/' + m.posterHash;
  v.onerror = () => { v.remove(); inn.innerHTML = `<div class="empty">${icon('warn')}<br>${t('deck.video.unsupported')}<br>${t('deck.video.codecHint')}</div>`; };
  el.prepend(v);
  if (m.mode !== 'tileLoop') {
    inn.innerHTML = `<div style="margin:auto;width:56px;height:56px;color:#fff;filter:drop-shadow(0 4px 20px var(--ta))">${icon('play')}</div><div class="lbl" style="text-align:center">${esc(tile.label)}</div>`;
    el.onclick = () => { if (m.mode === 'player') { v.muted = false; v.controls = true; v.requestFullscreen?.(); } inn.style.display = 'none'; v.play().catch(() => {}); };
    v.onended = () => { inn.style.display = ''; };
  }
  reg.video = v;
}
function buildImage(reg, inn) {
  const { tile, el } = reg;
  if (!tile.style?.imageHash) { inn.innerHTML = `<div class="empty">${esc(tile.label || t('deck.image.none'))}</div>`; return; }
  el.prepend(Object.assign(h('img', 'cover'), { src: '/files/' + tile.style.imageHash, style: `object-fit:${tile.style.imageMode === 'fit' ? 'contain' : 'cover'};opacity:${tile.style.imageOpacity ?? 1}` }));
  if (tile.style.showLabel !== false && tile.label) inn.innerHTML = `<div class="lbl" style="margin-top:auto;color:#fff;text-shadow:0 2px 8px #000">${esc(tile.label)}</div>`;
}
function digits(str, prev) { return [...str].map((ch, i) => (prev && prev[i] === ch) ? ch : `<span class="digit">${ch}</span>`).join(''); }
function buildClock(reg, inn) {
  reg.el.classList.add('clock');
  inn.innerHTML = '<div class="hm"></div><div class="dt"></div>';
  let prev = '';
  const tick = () => { const d = new Date(); const s = d.toTimeString().slice(0, 5); if (s !== prev) { inn.querySelector('.hm').innerHTML = digits(s, prev); prev = s; } inn.querySelector('.dt').textContent = d.toLocaleDateString(locale(), { month: 'long', day: 'numeric', weekday: 'long' }); };
  tick(); reg.timer = setInterval(tick, 1000);
}
// ───────────────────────── widgets (run on the tablet; work while the PC is offline) ─────────────────────────
// Timer state survives page rebuilds (profile sync) but not an app restart — it is a local convenience, not PC state.
const TIMERS = new Map();
function buildTimer(reg, inn) {
  const { tile, el } = reg, w = tile.widget || {}, mode = w.timerMode || 'countdown';
  el.classList.add('widget', 'timer');
  const work = (w.workMin || 25) * 60, brk = (w.breakMin || 5) * 60, lbrk = (w.longBreakMin || 15) * 60, rounds = w.rounds || 4;
  const st = TIMERS.get(tile.tileId) || { running: false, base: 0, at: 0, phase: 'work', round: 1 };
  TIMERS.set(tile.tileId, st);
  const total = () => mode === 'stopwatch' ? 0 : mode === 'pomodoro' ? (st.phase === 'work' ? work : st.phase === 'long' ? lbrk : brk) : (w.durationSec || 300);
  const elapsed = () => st.base + (st.running ? (Date.now() - st.at) / 1000 : 0);
  const R = 46, C = 2 * Math.PI * R;
  inn.innerHTML = `<div class="tm-ring"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="${R}"/><circle class="fg" cx="50" cy="50" r="${R}" stroke-dasharray="${C}"/></svg>
    <div class="tm-mid"><div class="tm-time"></div><div class="tm-sub"></div></div></div>
    <div class="tm-btns"><button class="ctl tm-go"></button><button class="ctl tm-reset">${icon('refresh')}</button></div>`;
  const $t = inn.querySelector('.tm-time'), $s = inn.querySelector('.tm-sub'), $fg = inn.querySelector('.fg'), $go = inn.querySelector('.tm-go');
  const fmtT = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), x = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(x).padStart(2, '0'); };
  const draw = () => {
    const T = total(), e = elapsed();
    if (T && e >= T && st.running) finish();
    const left = T ? Math.max(0, T - elapsed()) : elapsed();
    $t.textContent = fmtT(left);
    $s.textContent = mode === 'stopwatch' ? t('deck.timer.title') : mode === 'pomodoro' ? `${st.phase === 'work' ? t('deck.timer.focus') : st.phase === 'long' ? t('deck.timer.longBreak') : t('deck.timer.break')} · ${st.round}/${rounds}` : t('deck.timer');
    $fg.style.strokeDashoffset = T ? C * (elapsed() / T) : C * (1 - (elapsed() % 60) / 60);
    $go.innerHTML = icon(st.running ? 'pause' : 'play');
    el.classList.toggle('running-timer', st.running); el.classList.toggle('brk', mode === 'pomodoro' && st.phase !== 'work');
  };
  function finish() {
    st.running = false; st.base = total();
    el.classList.remove('tm-done'); void el.offsetWidth; el.classList.add('tm-done'); setTimeout(() => el.classList.remove('tm-done'), 3200);
    call('haptic', 'confirm'); setTimeout(() => call('haptic', 'confirm'), 350); setTimeout(() => call('haptic', 'confirm'), 700);
    const th = el.closest('.page')?._theme; if (th) fxPress(el, null, null, th);
    if (mode === 'pomodoro') {
      const next = st.phase === 'work' ? (st.round % rounds === 0 ? 'long' : 'break') : 'work';
      if (next === 'work') st.round = st.round % rounds + 1;
      toast(next === 'work' ? t('deck.timer.breakOver') : next === 'long' ? t('deck.timer.roundsDone', { rounds }) : t('deck.timer.focusOver'));
      st.phase = next; st.base = 0; st.running = true; st.at = Date.now(); // phases chain automatically
    } else toast(t('deck.timer.done', { label: tile.label || t('deck.timer.title') }));
    if (w.onFinishActionId && S.link.canControl) call('invoke', tile.tileId, 'timerEnd', false);
  }
  $go.onclick = e => { e.stopPropagation(); if (st.running) { st.base = elapsed(); st.running = false; } else { if (total() && st.base >= total()) st.base = 0; st.at = Date.now(); st.running = true; } call('haptic', 'tick'); draw(); };
  inn.querySelector('.tm-reset').onclick = e => { e.stopPropagation(); Object.assign(st, { running: false, base: 0, phase: 'work', round: 1 }); call('haptic', 'tick'); draw(); };
  for (const b of inn.querySelectorAll('.tm-btns button')) b.addEventListener('pointerdown', e => e.stopPropagation());
  draw(); reg.timer = setInterval(draw, 250);
}
function buildNote(reg, inn) {
  const w = reg.tile.widget || {};
  reg.el.classList.add('widget', 'note');
  // tiny, safe markdown: # heading, - bullet, [ ] / [x] checklist, **bold** (text is escaped first)
  const html = esc(w.text || '').split('\n').map(l => {
    l = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^#\s/.test(l)) return `<h4>${l.slice(2)}</h4>`;
    if (/^- \[( |x)\]\s/.test(l)) return `<div class="ck ${l[3] === 'x' ? 'on' : ''}"><i></i><span>${l.slice(6)}</span></div>`;
    if (/^-\s/.test(l)) return `<div class="li">${l.slice(2)}</div>`;
    return l ? `<p>${l}</p>` : '<br>';
  }).join('');
  inn.innerHTML = `${reg.tile.label ? `<div class="nt-title">${icon('paste')}<span>${esc(reg.tile.label)}</span></div>` : ''}<div class="nt-body" style="text-align:${w.align === 'center' ? 'center' : 'left'}">${html || t('deck.note.empty')}</div>`;
}
const WEATHER_IDS = ['weather.temp', 'weather.feels', 'weather.humidity', 'weather.wind', 'weather.code', 'weather.isDay', 'weather.max', 'weather.min'];
function wxIcon(code, day) {
  if (code == null) return 'cloudoff';
  if (code === 0 || code === 1) return day ? 'sun' : 'moon';
  if (code === 2 || code === 3 || code === 45 || code === 48) return 'wxcloud';
  if (code >= 95) return 'bolt';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'wxsnow';
  return 'wxrain';
}
function buildWeather(reg, inn) {
  const { el, tile } = reg, compact = tile.widget?.weatherStyle === 'compact';
  el.classList.add('widget', 'weather');
  reg.update = () => {
    const g = id => S.tele[id] || {}, temp = g('weather.temp'), code = g('weather.code');
    const ok = temp.s === 'OK' || (temp.v != null && !temp.s);
    if (!ok) { inn.innerHTML = `<div class="wx-off">${icon('cloudoff')}<b>${t('deck.weather.off')}</b><span>${S.link.canControl ? t('deck.weather.enableHint') : t('deck.weather.connectHint')}</span></div>`; return; }
    const day = g('weather.isDay').v !== 0, c = code.v, kind = wxIcon(c, day);
    el.dataset.wx = kind;
    inn.innerHTML = `<div class="wx-sky"></div><div class="wx-main"><span class="wx-ic">${icon(kind)}</span><div><div class="wx-t">${Math.round(temp.v)}°</div><div class="wx-d">${esc(code.t || '')}</div></div></div>` +
      (compact ? '' : `<div class="wx-row"><span>${esc(temp.t || '')}</span><span>${t('deck.weather.highLow', { high: fmtNum(g('weather.max').v), low: fmtNum(g('weather.min').v) })}</span><span>${t('deck.weather.feelsHumidityWind', { feels: fmtNum(g('weather.feels').v), humidity: fmtNum(g('weather.humidity').v), wind: fmtNum(g('weather.wind').v) })}</span></div><div class="wx-src">Open‑Meteo</div>`);
  };
  for (const sid of WEATHER_IDS) { if (!listeners.tele.has(sid)) listeners.tele.set(sid, new Set()); listeners.tele.get(sid).add(reg.update); }
}
const fmtNum = v => v == null ? '—' : Math.round(v);
function buildCalendar(reg, inn) {
  const { el, tile } = reg, first = tile.widget?.firstDay === 1 ? 1 : 0;
  el.classList.add('widget', 'cal');
  let shown = '';
  const draw = () => {
    const now = new Date(), key = now.toDateString(); if (key === shown) return; shown = key;
    const y = now.getFullYear(), m = now.getMonth(), start = (new Date(y, m, 1).getDay() - first + 7) % 7, days = new Date(y, m + 1, 0).getDate();
    const names = Array.from({ length: 7 }, (_, i) => fmtDateTime(new Date(2024, 0, 7 + i), { weekday: 'short' })); const head = [...names.slice(first), ...names.slice(0, first)];
    let cells = '';
    for (let i = 0; i < start; i++) cells += '<i></i>';
    for (let d = 1; d <= days; d++) { const wd = (start + d - 1) % 7, real = (wd + first) % 7; cells += `<i class="${d === now.getDate() ? 'today' : ''} ${real === 0 ? 'sun' : real === 6 ? 'sat' : ''}" style="--i:${d}">${d}</i>`; }
    inn.innerHTML = `<div class="cal-h"><b>${t('deck.cal.monthTitle', { month: fmtDateTime(new Date(y, m, 1), { month: 'long' }) })}</b><span>${y}</span></div><div class="cal-g">${head.map((n, i) => `<u class="${(i + first) % 7 === 0 ? 'sun' : (i + first) % 7 === 6 ? 'sat' : ''}">${n}</u>`).join('')}${cells}</div>`;
  };
  draw(); reg.timer = setInterval(draw, 30000);
}
function buildSlideshow(reg, inn) {
  const { el, tile } = reg, w = tile.widget || {}, list = (w.assetHashes || []).filter(Boolean);
  el.classList.add('widget', 'slides', 'tr-' + (w.transition || 'kenburns'));
  if (!list.length) { inn.innerHTML = `<div class="empty">${icon('image')}<span>${t('deck.photos.none')}</span></div>`; return; }
  let i = 0;
  const show = () => {
    const img = h('img', 'sl'); img.src = '/files/' + list[i % list.length]; img.style.objectFit = w.fit === 'contain' ? 'contain' : 'cover';
    img.onload = () => { el.querySelectorAll('img.sl.on').forEach(o => { o.classList.remove('on'); o.classList.add('off'); setTimeout(() => o.remove(), 1400); }); requestAnimationFrame(() => img.classList.add('on')); };
    el.prepend(img); i++;
  };
  show();
  if (list.length > 1) reg.timer = setInterval(() => { if (!document.hidden && el.isConnected) show(); }, Math.max(2, w.intervalSec || 8) * 1000);
  if (tile.label && tile.style?.showLabel !== false) inn.innerHTML = `<div class="lbl tdl" style="margin-top:auto;color:#fff;text-shadow:0 2px 8px #000">${esc(tile.label)}</div>`;
}

function buildNowPlaying(reg, inn) {
  inn.classList.add('np');
  inn.innerHTML = `<div class="art"></div><div class="meta"><div class="title"></div><div class="artist"></div><div class="prog"><i></i></div><div class="time"></div></div>`;
  reg.update = () => {
    const m = S.media; const playing = m?.status === 'Playing';
    inn.querySelector('.title').textContent = m?.title || (S.link.canControl ? t('deck.nothingIsPlaying') : t('deck.pcConnectionRequired'));
    inn.querySelector('.artist').textContent = m?.artist || '';
    const art = inn.querySelector('.art');
    art.innerHTML = S.mediaThumb && m?.thumbHash === S.mediaThumbHash ? `<img src="${S.mediaThumb}">` : `<span style="width:40%;color:var(--dim)">${icon('music')}</span>`;
    art.classList.toggle('spin', playing && !!S.mediaThumb);
    reg.progress = () => {
      const m2 = S.media; if (!m2?.durationSec) { inn.querySelector('.prog').style.display = 'none'; inn.querySelector('.time').textContent = m2?.status && m2.status !== 'None' ? (m2.status === 'Playing' ? t('deck.playing') : m2.status === 'Paused' ? t('deck.paused') : m2.status) : ''; return; }
      inn.querySelector('.prog').style.display = '';
      const at = m2.positionAt ? Date.parse(m2.positionAt) : Date.now();
      const pos = m2.positionSec + (m2.status === 'Playing' ? (Date.now() - at) / 1000 * (m2.rate || 1) : 0); // extrapolated only while PC reports Playing
      inn.querySelector('.prog i').style.width = clamp(pos / m2.durationSec, 0, 1) * 100 + '%';
      inn.querySelector('.time').textContent = `${mmss(pos)} / ${mmss(m2.durationSec)} · ${m2.status === 'Playing' ? t('deck.playing') : t('deck.paused')}`;
    };
    reg.progress();
  };
  reg.timer = setInterval(() => reg.progress?.(), 500);
}
function buildVisualizer(reg, inn) {
  inn.innerHTML = `<div class="s-head"><span class="t">${esc(reg.tile.label || t('deck.pcAudio'))}</span></div><div class="eq"></div><div class="empty vz-empty"></div>`;
  const eq = inn.querySelector('.eq'); for (let i = 0; i < 32; i++) eq.append(h('i'));
  reg.update = () => {
    const b = S.spectrum; const bars = eq.children;
    inn.querySelector('.vz-empty').textContent = b ? '' : (S.link.canControl ? t('deck.noSoundVisualizerOffShownWhenAllowed') : t('deck.pcConnectionRequired'));
    eq.style.display = b ? '' : 'none';
    if (b) for (let i = 0; i < bars.length; i++) bars[i].style.height = clamp(b[i] ?? 0, 0, 1) * 100 + '%'; // real band levels only
  };
}

// ───────────────────────── refreshers ─────────────────────────
function refreshAllTiles() { for (const r of tileRegistry.values()) r.update(); }
function refreshRuns() { for (const r of tileRegistry.values()) if (r.tile.kind === 'action') r.update(); }
function refreshStateful() { for (const r of tileRegistry.values()) if (r.tile.stateKey || r.tile.kind === 'action') r.update(); drawTop(); }
function refreshControls() { for (const r of tileRegistry.values()) if (['slider', 'dial'].includes(r.tile.kind)) r.update(); }
function refreshMedia() { for (const r of tileRegistry.values()) if (r.tile.kind === 'nowPlaying' || r.tile.stateKey === 'media.position') r.update(); if (S.ambient) drawAmbient(); }
function refreshAllSensors() { for (const r of tileRegistry.values()) if (r.tile.kind === 'sensor') r.update(); }
function drawSpectrum() { for (const r of tileRegistry.values()) if (r.tile.kind === 'visualizer') r.update(); if (S.ambient) drawAmbientEq(); }
async function loadThumb(hash) { S.mediaThumbHash = hash; const r = await callAsync('thumb', hash); if (r?.dataUrl && S.mediaThumbHash === hash) { S.mediaThumb = r.dataUrl; refreshMedia(); } }

// ───────────────────────── top bar / offline / sync ─────────────────────────
function drawTop() {
  const bar = $('#deck .topbar'); if (!bar || !S.profile) return;
  if (S.profile.settings?.showStatusBar === false) { bar.classList.add('hidden'); return; }
  const ps = pages(); const pg = ps[S.page];
  const col = S.link.state === 'ONLINE' ? 'var(--ok)' : ['DEGRADED', 'SYNCING', 'CONNECTING', 'AUTHENTICATING', 'DISCOVERING', 'RECONNECTING'].includes(S.link.state) ? 'var(--warn)' : 'var(--bad)';
  const rtt = S.prefs.showRtt && S.profile.settings?.showRtt !== false && S.rtt?.median != null ? `<span class="rtt">${Math.round(S.rtt.median)} ms</span>` : '';
  const bat = S.device?.battery != null ? `<span class="rtt">${S.device.charging ? '⚡' : ''}${S.device.battery}%</span>` : '';
  bar.innerHTML = `<span class="pill"><span class="dot" style="--c:${col}"></span>${esc(S.link.host || 'PC')} · ${esc(linkLabel())}</span>${rtt}<span class="sp"></span>
    <button class="pagename" id="tPages">${esc(pg?.name || '')} <span style="color:var(--dim);font-weight:500;margin-left:6px">${S.page + 1}/${ps.length}</span></button>${bat}
    <button class="ibtn" id="tPad" aria-label="${t('deck.v18.pad.title')}" title="${t('deck.v18.pad.title')}">${icon('mouse')}</button>
    <button class="ibtn" id="tGame" aria-label="${t('deck.v18.game.title')}" title="${t('deck.v18.game.title')}">${icon('chart')}</button>
    <button class="ibtn" id="tHome" aria-label="${t('deck.top.home')}">${icon('home')}</button>
    <button class="ibtn ${S.prefs.pinned ? 'on' : ''}" id="tPin" aria-label="${S.prefs.pinned ? t('deck.top.unpin') : t('deck.top.pin')}">${icon('pin')}</button>
    <button class="ibtn" id="tPpt" aria-label="${t('deck.v17.present.title')}" title="${t('deck.v17.present.title')}">${icon('monitor')}</button>
    <button class="ibtn" id="tSet" aria-label="${t('deck.top.settings')}">${icon('settings')}</button>`;
  $('#tPages').onclick = openPages; $('#tHome').onclick = () => goToId(S.profile.homePageId);
  $('#tPad').onclick = () => v18().openTrackpad();
  $('#tGame').onclick = () => v18().openGaming();
  $('#tPin').onclick = () => { S.prefs.pinned = !S.prefs.pinned; call('setPref', 'pinned', S.prefs.pinned); call('setPinned', S.prefs.pinned); toast(S.prefs.pinned ? t('deck.pagePinnedPCAutomationWillNotChange') : t('deck.unpinPage')); drawTop(); };
  $('#tSet').onclick = openSettings;
  $('#tPpt').onclick = () => openPresent();
  paintAutoChip();
  const dots = $('#deck .dots'); if (dots) dots.innerHTML = ps.length > 12 ? `<span>${S.page + 1} / ${ps.length}</span>` : ps.map((_, i) => `<i class="${i === S.page ? 'on' : ''}"></i>`).join('');
}
function drawOffline() {
  const o = $('#deck .offline'); if (!o) return;
  if (S.link.canControl) { o.classList.add('hidden'); return; }
  o.classList.remove('hidden');
  const terminal = ['REVOKED', 'HOST_KEY_CHANGED', 'VERSION_MISMATCH'].includes(S.link.state);
  o.innerHTML = `<span style="width:18px;height:18px;color:var(--bad)">${icon('cloudoff')}</span><span class="msg">${esc(linkLabel())} — ${t('deck.offline.disabled')} ${esc(S.link.error?.message || '')}</span>${terminal ? '' : `<button class="btn link" id="oRetry">${t('deck.offline.retry')}</button>`}<button class="btn link" id="oDiag">${t('deck.offline.diagnostics')}</button>`;
  $('#oRetry') && ($('#oRetry').onclick = () => call('retry')); $('#oDiag').onclick = openDiagnostics;
}
function drawSync() {
  const s = $('#deck .syncbar'); if (!s) { if (!S.profile && S.link.paired) renderWaiting(); return; }
  s.classList.toggle('hidden', !S.sync); if (S.sync) s.firstChild.style.width = (S.sync.total > 0 ? S.sync.received / S.sync.total * 100 : 0) + '%';
}

// ───────────────────────── pager ─────────────────────────
const pager = { swiping: false };
function loop() { return S.prefs.loopPages ?? !!S.profile?.loopPages; }
function goTo(i, anim = true) {
  const n = pages().length; if (!n) return;
  if (loop()) i = (i + n) % n; else i = clamp(i, 0, n - 1);
  const changed = i !== S.page; S.page = i;
  if (changed && anim && richFx()) pageSplash(pages()[i]?.name, themeOf(pages()[i].themeId));
  const t = themeOf(pages()[i].themeId);
  track.style.setProperty('--dur', (t.dur || 300) + 'ms');
  track.classList.toggle('anim', anim);
  track.style.transform = `translateX(${-i * 100}%)`;
  track.style.transitionTimingFunction = t.tr === 'spring' ? 'cubic-bezier(.2,1.35,.35,1)' : '';
  [...track.children].forEach((p, k) => {
    const off = k - i, side = Math.sign(off);
    const tf = off === 0 ? '' : { parallax: 'scale(.92)', zoom: 'scale(.78)', cube: `perspective(1400px) rotateY(${-side * 38}deg) scale(.9)`, flip: `perspective(1400px) rotateY(${-side * 80}deg)`, glitch: 'scale(.97)' }[t.tr] || '';
    p.style.opacity = (t.tr === 'fade' || t.tr === 'zoom' || t.tr === 'flip') && off !== 0 ? 0 : 1;
    p.style.transform = tf; p.style.transformOrigin = side > 0 ? 'left center' : 'right center';
    p.style.transition = `opacity ${t.dur}ms, transform ${t.dur}ms var(--out)`;
    // only the visible page (±1) plays media; others release decoders
    p.querySelectorAll('video').forEach(v => { if (Math.abs(off) === 0 && v.closest('.tile') && (v.loop || v.classList.contains('bgimg'))) v.play().catch(() => {}); else if (Math.abs(off) > 0) v.pause(); });
  });
  if (changed && anim) {
    // replay entrance animation on the newly shown page
    track.children[i].querySelectorAll('.tile').forEach((el, k) => fxEnter(el, k));
    if (t.tr === 'glitch') { const pe = track.children[i]; pe.classList.remove('tdp-glitching'); void pe.offsetWidth; pe.classList.add('tdp-glitching'); setTimeout(() => pe.classList.remove('tdp-glitching'), 420); }
  }
  if (changed || !pageFx) startPageFx(i);
  const pg = pages()[i]; S.prefs.lastPage = pg.pageId; call('setPref', 'lastPage', pg.pageId); call('pageSelected', pg.pageId, true);
  drawTop(); resubscribe();
}
function pageSplash(name, t) {
  if (!name) return;
  $('#deck .pgsplash')?.remove();
  const sp = h('div', 'pgsplash'); sp.textContent = name; sp.style.setProperty('--sa', t.accent);
  $('#deck').append(sp); setTimeout(() => sp.remove(), 1300);
}
function goToId(id) { const i = pages().findIndex(p => p.pageId === id); if (i >= 0) goTo(i); }
function attachPager() {
  let sx = 0, sy = 0, active = false, decided = false, w = 1, pointer = null;
  viewport.addEventListener('pointerdown', e => { if (e.target.closest('.ctl,.dial,.joy,.pad')) return; active = true; decided = false; pager.swiping = false; sx = e.clientX; sy = e.clientY; w = viewport.clientWidth; pointer = e.pointerId; });
  viewport.addEventListener('pointermove', e => {
    if (!active || e.pointerId !== pointer) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!decided) { if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.2) { decided = true; pager.swiping = true; track.classList.remove('anim'); viewport.setPointerCapture(pointer); document.querySelectorAll('.tile.pressed').forEach(t => t._cancelPress?.()); } else if (Math.abs(dy) > 20) active = false; return; }
    const n = pages().length; let off = dx; if (!loop() && ((S.page === 0 && dx > 0) || (S.page === n - 1 && dx < 0))) off = dx * .3; // rubber band
    track.style.transform = `translateX(calc(${-S.page * 100}% + ${off}px))`;
  });
  const up = e => {
    if (!active || e.pointerId !== pointer) return; active = false;
    if (!decided) return;
    const dx = e.clientX - sx; setTimeout(() => pager.swiping = false, 50);
    if (Math.abs(dx) > w * .18) { call('haptic', 'tick'); goTo(S.page + (dx < 0 ? 1 : -1)); } else goTo(S.page);
  };
  viewport.addEventListener('pointerup', up); viewport.addEventListener('pointercancel', up);
}

// ───────────────────────── subscriptions & idle ─────────────────────────
function resubscribe() {
  const ps = pages(); const ids = new Set(); let spectrum = false;
  for (const k of [S.page - 1, S.page, S.page + 1]) { const pg = ps[k]; if (!pg) continue; for (const t of pg.tiles) { (t.sensor?.sensorIds || []).forEach(x => ids.add(x)); if (t.kind === 'weather') WEATHER_IDS.forEach(x => ids.add(x)); if (t.kind === 'dashboard') ((t.dashboard?.items?.length ? t.dashboard.items : DASH_DEFAULT.items) || []).forEach(it => { const id2 = dashResolve(it.sensorId); if (id2) ids.add(id2); }); if (t.kind === 'visualizer' && k === S.page) spectrum = true; } }
  if (S.ambient) { (S.profile?.ambient?.sensorIds || []).forEach(x => ids.add(x)); if (S.profile?.ambient?.mode === 'media') spectrum = true; }
  const fxAudio = audioThemeOn();
  call('subscribe', [...ids], spectrum, fxAudio);
}
/** True when the page or ambient theme asks for sound reaction (theme JSON: fx.audio.on). */
function audioThemeOn() {
  try {
    const ids = [pages()[S.page]?.themeId, S.profile?.ambient?.themeId].filter(Boolean);
    return ids.some(id => themeOf(id)?.fx?.audio?.on === true);
  } catch { return false; }
}
let idleTimer = null;
function armIdle() {
  clearTimeout(idleTimer);
  const sec = S.prefs.ambientSec >= 0 ? S.prefs.ambientSec : (S.profile?.ambient?.enabled ? S.profile.ambient.timeoutSec : 0);
  if (sec > 0 && !S.ambient) idleTimer = setTimeout(enterAmbient, sec * 1000);
}
document.addEventListener('pointerdown', () => { if (!S.ambient) armIdle(); }, true);

// ───────────────────────── ambient (LIVING DECK) ─────────────────────────
let ambTimer = null, shiftTimer = null, slideTimer = null, ambFx = null;
function isNight(a) { try { const n = new Date(); const m = n.getHours() * 60 + n.getMinutes(); const [sh, sm] = a.nightStart.split(':').map(Number), [eh, em] = a.nightEnd.split(':').map(Number); const s = sh * 60 + sm, e = eh * 60 + em; return s <= e ? m >= s && m < e : m >= s || m < e; } catch { return false; } }
function enterAmbient() {
  if (S.ambient || !S.profile) return;
  S.ambient = true; call('reportAmbient', 'enter'); resubscribe();
  const el = $('#ambient'); el.classList.remove('hidden'); el.innerHTML = ''; if (richFx()) { el.style.animation = 'ambIn 1.1s cubic-bezier(.16,1,.3,1) both'; setTimeout(() => el.style.animation = '', 1150); }
  el.append(h('div', 'aurora', '<i></i><i></i><i></i>'), h('div', 'content'), h('div', 'amb-status'));
  pageFx?.stop();
  const at = themeOf(S.profile.ambient.themeId); applyTheme(el, at);
  if (at.fx.background !== 'none') { ambFx = createFx(el, at, { assetUrl: h => '/files/' + h, lowPower: true, maxFps: 30, reduced: document.documentElement.classList.contains('rm') }); el.querySelector('.aurora').classList.add('hidden'); ambFx.start(); }
  // the first touch only dismisses — the whole gesture is swallowed
  el.onpointerdown = e => { e.stopPropagation(); e.preventDefault(); el.onpointerup = ev => { ev.stopPropagation(); exitAmbient(); }; };
  drawAmbient();
  ambTimer = setInterval(drawAmbientClock, 1000);
  const a = S.profile.ambient;
  if (a.burnInShift) { let k = 0; shiftTimer = setInterval(() => { const s = [[0, 0], [8, 5], [-6, 7], [5, -6], [-7, -4]][++k % 5]; $('#ambient .content').style.transform = `translate(${s[0]}px, ${s[1]}px)`; }, 60000); }
  setOverlay(1);
}
function exitAmbient() {
  if (!S.ambient) return;
  S.ambient = false; clearInterval(ambTimer); clearInterval(shiftTimer); clearInterval(slideTimer);
  ambFx?.destroy(); ambFx = null; pageFx?.start();
  const el = $('#ambient'); el.style.animation = richFx() ? 'ambOut .45s cubic-bezier(.16,1,.3,1) both' : 'fade .25s reverse both'; setTimeout(() => { el.classList.add('hidden'); el.style.animation = ''; el.innerHTML = ''; }, richFx() ? 440 : 240);
  call('setScreen', false, -1); call('reportAmbient', 'exit'); resubscribe(); armIdle(); setOverlay(-1);
}
function drawAmbient() {
  const a = S.profile.ambient; const c = $('#ambient .content'); if (!c) return;
  const night = isNight(a); const lowBat = !S.device.charging && (S.device.battery ?? 100) <= a.lowBatteryPercent; const hot = (S.device.thermal ?? 0) >= 3;
  call('setScreen', true, night ? a.nightBrightness : (lowBat || hot) ? Math.min(a.brightness, .25) : a.brightness);
  $('#ambient').classList.toggle('night', night);
  $('#ambient .aurora').classList.toggle('hidden', night || hot || lowBat || !!ambFx);
  if (ambFx) (night || hot || lowBat) ? ambFx.stop() : ambFx.start();
  $('#ambient .amb-status').textContent = (S.link.canControl ? t('deck.pcConnected') : t('deck.pcOfflineShowingTheLastValues')) + (hot ? t('deck.effectsReducedDeviceIsHot') : '') + (lowBat ? t('deck.lowBattery') : '') + t('deck.touchTheScreenToGoBack');
  c.innerHTML = '';
  const mode = a.mode;
  if (mode === 'media') {
    const m = S.media;
    c.innerHTML = `<div class="amb-media"><div class="art">${S.mediaThumb && m?.thumbHash === S.mediaThumbHash ? `<img src="${S.mediaThumb}">` : '♪'}</div><div style="flex:1;min-width:0"><div class="amb-clk" style="font-size:28px;color:var(--dim)"></div><div style="font-size:min(6vw,44px);font-weight:800;margin:8px 0">${esc(m?.title || t('deck.nothingIsPlaying'))}</div><div style="color:var(--accent2);font-size:22px">${esc(m?.artist || '')}</div><div class="eq" style="height:22vh;margin-top:4vh"></div></div></div>`;
    const eq = c.querySelector('.eq'); for (let i = 0; i < 32; i++) eq.append(h('i')); drawAmbientEq();
  } else if (mode === 'sensor') {
    c.innerHTML = `<div class="amb-time" style="font-size:min(14vw,16vh)"></div><div class="amb-cards"></div>`;
    for (const id of (a.sensorIds || []).slice(0, 4)) {
      const card = h('div', 'glass'); const fake = { tileId: 'amb-' + id, kind: 'sensor', label: S.catalog[id]?.name || id, sensor: { sensorIds: [id], display: 'area', windowSec: 300 } };
      const reg = { el: card, tile: fake, update: () => {} }; const inn = h('div', 'in'); inn.style.cssText = 'position:relative;display:flex;flex-direction:column;flex:1;padding:0'; card.append(inn); card.style.setProperty('--ta', 'var(--accent2)');
      buildSensor(reg, inn); reg.update(); c.querySelector('.amb-cards').append(card);
    }
  } else if (mode === 'slideshow' && a.photoHashes?.length) {
    c.innerHTML = '<div class="slides" style="position:absolute;inset:0"></div><div class="amb-time" style="position:absolute;right:5vw;bottom:6vh;font-size:min(12vw,14vh);text-shadow:0 4px 30px #000"></div>';
    const sl = c.querySelector('.slides'); a.photoHashes.forEach((hsh, i) => sl.append(Object.assign(h('img'), { src: '/files/' + hsh, style: `opacity:${i ? 0 : 1}` })));
    let k = 0; slideTimer = setInterval(() => { const imgs = sl.children; imgs[k].style.opacity = 0; k = (k + 1) % imgs.length; imgs[k].style.opacity = 1; }, clamp(a.slideSec || 10, 3, 600) * 1000);
  } else if (mode === 'video' && a.videoHash && !(S.device.thermal >= 3)) {
    c.innerHTML = `<div class="slides" style="position:absolute;inset:0"><video src="/files/${a.videoHash}" autoplay muted loop playsinline></video></div><div class="amb-time" style="position:absolute;right:5vw;bottom:6vh;font-size:min(10vw,12vh)"></div>`;
  } else {
    c.innerHTML = `<div class="amb-time"></div><div class="amb-date"></div>`;
  }
  drawAmbientClock(true);
}
let ambPrev = '';
function drawAmbientClock(force) {
  const d = new Date(); const s = d.toTimeString().slice(0, 5);
  const t = $('#ambient .amb-time'); if (t && (force || s !== ambPrev)) t.innerHTML = digits(s, force ? '' : ambPrev).replace(':', '<span class="colon">:</span>');
  ambPrev = s;
  const dt = $('#ambient .amb-date'); if (dt) dt.textContent = d.toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const clk = $('#ambient .amb-clk'); if (clk) clk.textContent = s;
}
function drawAmbientEq() { const eq = $('#ambient .eq'); if (!eq) return; const b = S.spectrum; [...eq.children].forEach((bar, i) => bar.style.height = (b ? clamp(b[i] ?? 0, 0, 1) * 100 : 0) + '%'); }

// ───────────────────────── what's new (v1.5.0) ─────────────────────────
// After an update the first launch of the new version shows the animated patch notes once; the settings row
// re-opens them at any time. The flag lives in localStorage, so a reinstall shows them again (honest by design).
const SEEN_KEY = 'tray.deck.seenVersion';
function maybePatchNotes(force) {
  const v = S.version || '';
  if (!v) return;
  // Preview harness: keep the screenshots clean unless ?pn is given.
  if (window.__TRAY_DEV__ && !/[?&]pn=/.test(location.search) && !force) return;
  if (!force && !patchNotesPending(localStorage, SEEN_KEY, v)) return;
  markPatchNotesSeen(localStorage, SEEN_KEY, v);
  setTimeout(() => showPatchNotes({ t, version: v }), force ? 60 : 700);
}

// ───────────────────────── in-app update (v1.5.0) ─────────────────────────
// The native side reads https://tray-control-deck.pages.dev/api/version, downloads the right edition and checks the
// SHA-256 before the Android installer ever sees the file. The page only shows what came back.
let updateChecked = 0;
async function checkUpdate(force) {
  if (!force && Date.now() - updateChecked < 6 * 3600 * 1000) return S.update;
  updateChecked = Date.now();
  try { const r = await callAsync('updateCheck'); if (r?.ok) { S.update = r; paintUpdateBanner(); } return r; } catch { return null; }
}
function paintUpdateBanner() {
  const el = $('#deck .updbar'); if (!el) return;
  const u = S.update, pc = S.pcUpdate;
  const hasNet = u?.ok && u.available;
  const hasPc = pc && pc.version && pc.fileName;
  if (!hasNet && !hasPc) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  const version = hasNet ? (u.latest || '') : (pc.version || '');
  const sub = hasNet ? t('deck.update.current', { current: u.current || '' }) : t('deck.update.fromPc', { host: S.link.host || 'PC' });
  el.innerHTML = `<span class="ub-ic">${icon('download')}</span><div class="ub-tx"><b>${esc(t('deck.update.available', { version }))}</b><small>${esc(sub)}</small></div><button class="btn sm primary" id="ubGo">${esc(t('deck.update.now'))}</button><button class="btn sm ghost icon" id="ubX" aria-label="${esc(t('deck.update.later'))}">${icon('x')}</button>`;
  $('#ubGo').onclick = () => (hasPc && !hasNet ? openPcUpdate() : openUpdate());
  $('#ubX').onclick = () => { el.classList.add('hidden'); };
}
/** Update handed over by the PC over the LAN: same verification, no internet needed on the tablet. */
function openPcUpdate() {
  const pc = S.pcUpdate; if (!pc) return;
  let close = null;
  const box = h('div');
  const bar = h('div', 'uprog', '<i></i><span></span>');
  const go = h('button', 'btn primary', esc(t('deck.update.download')));
  go.onclick = async () => {
    go.disabled = true; go.style.opacity = .5;
    bar.querySelector('span').textContent = t('deck.update.downloading', { percent: 0 });
    const r = await callAsync('updateFromPc', pc.fileName, pc.sha256);
    if (!r?.ok) { toast(t('deck.update.failed', { error: r?.error || '' }), 'warn'); go.disabled = false; go.style.opacity = 1; return; }
    bar.querySelector('i').style.width = '100%'; bar.querySelector('span').textContent = t('deck.update.verified');
    const ok = await dialog({ title: t('deck.update.verifiedTitle'), body: t('deck.update.verifiedBody', { name: pc.fileName || '' }), okText: t('deck.update.install') });
    if (ok) { const ins = await callAsync('updateInstall', r.path); if (!ins?.ok) toast(t('deck.update.failed', { error: ins?.error || '' }), 'warn'); }
    close();
  };
  box.append(h('p', null, esc(t('deck.update.fromPcBody', { host: S.link.host || 'PC' }))),
    h('dl', 'kv', `<dt>${esc(t('deck.update.latest'))}</dt><dd>${esc(pc.version || '')}</dd><dt>${esc(t('deck.update.file'))}</dt><dd>${esc(pc.fileName || '')}</dd><dt>${esc(t('deck.update.sha'))}</dt><dd class="mono" style="word-break:break-all;font-size:11px">${esc(pc.sha256 || '')}</dd>`),
    bar, h('div', { class: 'row', style: { marginTop: '12px' } }, go));
  close = sheet(t('deck.update.fromPcTitle', { version: pc.version || '' }), box);
}
function openUpdate() {
  const u = S.update; if (!u?.ok) return;
  let close = null;
  const ed = { on: u.target ? (/_EN\./.test(u.target.fileName || '') ? 'en' : 'ko') : 'ko' };
  const pick = () => (ed.on === 'en' ? (u.target && /_EN\./.test(u.target.fileName || '') ? u.target : u.otherEdition) : (u.target && !/_EN\./.test(u.target.fileName || '') ? u.target : null)) || u.target;
  const body = h('div');
  const fill = () => {
    body.innerHTML = '';
    const g = pick();
    body.append(h('dl', 'kv',
      `<dt>${esc(t('deck.update.installed'))}</dt><dd>${esc(u.current || '')}</dd><dt>${esc(t('deck.update.latest'))}</dt><dd>${esc(u.latest || '')}</dd>` +
      (g ? `<dt>${esc(t('deck.update.file'))}</dt><dd>${esc(g.fileName || '')}</dd><dt>${esc(t('deck.update.sha'))}</dt><dd class="mono" style="word-break:break-all;font-size:11px">${esc(g.sha256 || '')}</dd>` : '') +
      `<div class="dim small" style="margin-top:8px">${esc(t('deck.update.verifyHint'))}</div>`));
    const bar = h('div', 'uprog', '<i></i><span></span>'); body.append(bar);
    const go = h('button', 'btn primary', esc(t('deck.update.download')));
    go.onclick = async () => {
      if (!g) return;
      go.disabled = true; go.style.opacity = .5;
      const r = await callAsync('updateDownload', g.downloadUrl, g.sha256, g.fileName);
      if (!r?.ok) { toast(t('deck.update.failed', { error: r?.error || '' }), 'warn'); go.disabled = false; go.style.opacity = 1; return; }
      bar.querySelector('i').style.width = '100%'; bar.querySelector('span').textContent = t('deck.update.verified');
      const ok = await dialog({ title: t('deck.update.verifiedTitle'), body: t('deck.update.verifiedBody', { name: g.fileName || '' }), okText: t('deck.update.install') });
      if (ok) { const ins = await callAsync('updateInstall', r.path); if (!ins?.ok) toast(t('deck.update.failed', { error: ins?.error || '' }), 'warn'); }
      close();
    };
    body.append(h('div', { class: 'row', style: { marginTop: '12px', gap: '8px' } }, go,
      u.releaseNotesUrl ? (() => { const x = h('button', 'btn ghost', esc(t('deck.update.notes'))); x.onclick = () => call('openUrl', u.releaseNotesUrl); return x; })() : null));
  };
  fill();
  const box = h('div');
  box.append(h('p', null, esc(t('deck.update.body'))), seg([['ko', t('deck.update.editionKo')], ['en', t('deck.update.editionEn')]], ed.on, v => { ed.on = v; fill(); }), body);
  close = sheet(t('deck.update.title', { version: u.latest || '' }), box);
}

// ───────────────────────── sheets: pages / settings / diagnostics ─────────────────────────
function openPages() {
  const g = h('div', 'pagegrid');
  pages().forEach((p, i) => { const b = h('button', `pg ${i === S.page ? 'on' : ''}`, `<b>${esc(p.name)}</b><span>${p.grid.columns}×${p.grid.rows} · ${t('deck.pages.tiles', { count: p.tiles.length })}</span>`); b.style.animationDelay = i * 30 + 'ms'; b.onclick = () => { close(); goTo(i); }; g.append(b); });
  const close = sheet(t('deck.page'), g);
}
function seg(opts, cur, onPick) { const s = h('div', 'seg'); opts.forEach(([v, l]) => { const b = h('button', v === cur ? 'on' : '', esc(l)); b.onclick = () => { s.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); onPick(v); }; s.append(b); }); return s; }
function sw(on, onChange) { const s = h('button', `switch ${on ? 'on' : ''}`); s.onclick = () => { s.classList.toggle('on'); onChange(s.classList.contains('on')); }; return s; }
function row(title, sub, ctl) { const r = h('div', 'setrow', `<div>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`); r.append(ctl); return r; }
function openSettings() {
  const info = call('info') || {}; const b = h('div');
  const set = (k, v) => { S.prefs[k] = v; call('setPref', k, v); };
  b.append(
    row(t('deck.settings.keepOn'), t('deck.settings.keepOnHint'), seg([['always', t('deck.settings.always')], ['charging', t('deck.settings.charging')], ['never', t('deck.settings.system')]], S.prefs.keepOn, v => set('keepOn', v))),
    row(t('deck.settings.reduceMotion'), t('deck.settings.reduceMotionHint'), sw(S.prefs.reduceMotion, v => { set('reduceMotion', v); applyMotion(); })),
    (() => { const r = row(t('deck.settings.gfx'), t('deck.settings.gfxHint'),
      seg([['auto', t('deck.settings.auto')], ['max', t('deck.gfx.max')], ['balanced', t('deck.gfx.balanced')], ['saver', t('deck.gfx.saver')]], S.prefs.gfx || 'auto', v => { set('gfx', v); startPageFx(S.page); onGfx(pageFx?.level?.() || v, pageFx?.stats?.() || {}); }));
      const now = h('span'); now.id = 'gfxNow'; now.textContent = gfxText(); r.querySelector('small').prepend(now, h('br')); return r; })(),
    row(t('deck.settings.perf'), t('deck.settings.perfHint'), seg([['auto', t('deck.settings.auto')], ['quality', t('deck.settings.perfQuality')], ['eco', t('deck.settings.perfEco')]], perfMode(), v => setPerf(v))),
    row(t('deck.settings.mic'), t('deck.settings.micHint'), sw(!!S.prefs.mic, v => setMic(v))),
    row(t('deck.settings.editor'), t('deck.settings.editorHint'), (() => { const b2 = h('button', 'btn sm', esc(t('deck.edit.enter'))); b2.id = 'edOpen'; b2.onclick = () => { close(); enterEdit(); }; return b2; })()),
    row(t('deck.settings.presets'), t('deck.settings.presetsHint'), (() => { const b2 = h('button', 'btn sm', esc(t('deck.presets.open'))); b2.id = 'psOpen'; b2.onclick = () => { close(); openPresets(true); }; return b2; })()),
    row(t('deck.settings.backup'), t('deck.settings.backupHint'), (() => {
      const ex = h('button', 'btn sm ghost', esc(t('deck.backup.export'))); ex.id = 'bkEx';
      ex.onclick = () => { close(); exportDeck(); };
      const im = h('button', 'btn sm ghost', esc(t('deck.backup.import'))); im.id = 'bkIm';
      im.onclick = () => { close(); importDeck(); };
      const wrap = h('div', 'row'); wrap.style.cssText = 'gap:8px;flex-wrap:nowrap'; wrap.append(ex, im); return wrap;
    })()),
    row(t('deck.settings.bundle'), (() => { const s2 = h('span'); s2.id = 'bundleNow'; s2.textContent = t('deck.bundle.builtin'); return s2; })(),
      (() => { const b2 = h('button', 'btn sm', esc(t('deck.bundle.open'))); b2.id = 'bOpen'; b2.onclick = () => openBundleUpdate(); return b2; })()),
    row(t('deck.settings.rtt'), t('deck.settings.rttHint'), sw(S.prefs.showRtt, v => { set('showRtt', v); drawTop(); })),
    row(t('deck.settings.haptics'), t('deck.settings.hapticsHint'), h('div', { class: 'row', style: { gap: '10px', flexWrap: 'nowrap' } }, sw(S.prefs.haptics, v => { set('haptics', v); if (v) call('haptic', 'tap'); }),
      (() => { const r = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round((S.prefs.hapticStrength ?? .8) * 100), class: 'hstr', style: 'width:110px' }); r.oninput = () => { S.prefs.hapticStrength = r.value / 100; }; r.onchange = () => { set('hapticStrength', r.value / 100); call('haptic', 'tap'); }; return r; })())),
    row(t('deck.settings.pageLoop'), t('deck.settings.pageLoopHint'), sw(!!loop(), v => set('loopPages', v))),
    row(t('deck.settings.ambient'), null, seg([[-1, 'PC'], [60, t('deck.settings.min1')], [300, t('deck.settings.min5')], [600, t('deck.settings.min10')], [0, t('deck.settings.off')]], S.prefs.ambientSec, v => { set('ambientSec', v); armIdle(); })),
    row(t('deck.settings.language'), null, seg([['ko', langName('ko')], ['en', langName('en')], ['ja', langName('ja')], ['zh-CN', langName('zh-CN')]], lang, v => setLang(v))),
    row(t('patchnotes.open'), S.version || '', (() => { const b = h('button', 'btn sm', esc(t('patchnotes.open'))); b.onclick = () => maybePatchNotes(true); return b; })()),
    row(t('deck.update.settingsRow'), `${info.app || ''}${S.update?.available ? ' → ' + (S.update.latest || '') : ''}`,
      (() => { const b = h('button', 'btn sm', esc(t('deck.update.check'))); b.onclick = async () => { b.disabled = true; const r = await checkUpdate(true); b.disabled = false; if (!r?.ok) toast(t('deck.update.checkFailed'), 'warn'); else if (r.available) openUpdate(); else toast(t('deck.update.upToDate')); }; return b; })()),
  );
  v17Settings(b, () => close());
  const kv = h('dl', 'kv', `<dt>PC</dt><dd>${esc(info.hostName || '-')}</dd><dt>${t('deck.settings.kvAddress')}</dt><dd>${esc(info.addresses || '-')}</dd><dt>${t('deck.settings.kvFingerprint')}</dt><dd>${esc(info.fingerprint || '-')}</dd><dt>Wake‑on‑LAN</dt><dd>${esc(info.wol || t('deck.settings.kvNoInfo'))}</dd><dt>${t('deck.settings.kvApp')}</dt><dd>${esc(info.app || '')}</dd><dt>${t('deck.settings.kvDevice')}</dt><dd>${esc(info.device || '')}</dd><dt>${t('deck.settings.kvDisplay')}</dt><dd>${esc(info.display || '')}</dd><dt>${t('deck.settings.kvCache')}</dt><dd>${esc(info.cache || '')}</dd>`);
  kv.style.margin = '18px 4px';
  const acts = h('div', 'actions');
  const d = h('button', 'btn ghost', icon('activity') + t('deck.settings.diagnostics')); d.id = 'diagOpen'; d.onclick = () => { close(); openDiagnostics(); };
  const u = h('button', 'btn danger', icon('x') + t('deck.settings.unpair'));
  u.onclick = async () => { if (await dialog({ title: t('deck.settings.unpairTitle'), body: t('deck.settings.unpairBody'), okText: t('deck.settings.unpairOk'), danger: true })) { close(); call('unpair'); S.profile = null; renderPair(); show('pair'); } };
  acts.append(d, u); b.append(kv, acts);
  const close = sheet(t('deck.settings.title'), b);
  paintBundleRow();
}
async function openDiagnostics() {
  const list = h('ul', 'diag', t('deck.diag.intro'));
  sheet(t('deck.connectionDiagnostics'), list);
  v17DiagBadge(list);
  const r = await callAsync('diagnostics');
  const keep = [...list.children];
  list.innerHTML = '';
  (r?.rows || []).forEach(([a, b], i) => { const li = h('li', null, `<b>${esc(a)}</b>${esc(b)}`); li.style.animationDelay = i * 60 + 'ms'; list.append(li); });
  if (r?.logs?.length) list.append(h('li', null, `<b>${t('deck.diag.recentLogs')}</b><div class="procs" style="white-space:pre-wrap">${esc(r.logs.slice(-30).join('\n'))}</div>`));
  list.prepend(...keep);   // the live FPS badge stays on top of the finished diagnostics list
}

// ───────────────────────── events ─────────────────────────
async function onEvent(e) {
  switch (e.kind) {
    case 'toast': toast(e.message, 'warn'); break;
    case 'alert': toast((e.state === 'RECOVERED' ? t('deck.event.recovered') : '⚠ ') + e.message, e.state === 'RECOVERED' ? '' : 'warn'); break;
    case 'pageSuggest': if (!S.prefs.pinned) { if (e.relative === 'next') goTo(S.page + 1); else if (e.relative === 'prev') goTo(S.page - 1); else if (e.pageId) goToId(e.pageId === 'home' ? S.profile.homePageId : e.pageId); } break;
    case 'ambient': enterAmbient(); break;
    case 'confirm': { const ok = await dialog({ title: t('deck.event.macroConfirm'), body: e.message, okText: t('deck.event.continue'), cancelText: t('deck.event.stop') }); call('answerConfirm', e.confirmId, ok); break; }
  }
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// v1.6.0 — OTA web bundle, 60 fps budget, in-app editor, gestures, dashboard, lock gate,
//          sound-reactive theme, backup/restore, preset store.
//
// Animation rule for everything below: only `transform`, `opacity` and `clip-path` are animated, so the compositor
// does the work and the S23 Ultra keeps 60 fps. Blur (`backdrop-filter`) and particle counts are the *only* things
// "eco" mode removes — the movement itself stays, it just stops sampling the backdrop.
// ═══════════════════════════════════════════════════════════════════════════════════════════════

// ───────────────────────── 1. performance budget (60 fps on the phone) ─────────────────────────
const PERF = { mode: 'auto', level: 'hi', avg: 0, slow: 0, fast: 0, frames: 0, last: 0, watch: 0 };
function perfMode() { return S.prefs?.perf || S.profile?.settings?.performance || 'auto'; }
function applyPerf() {
  const eco = fxMode() === 'high' ? perfMode() === 'eco' : true;   // High keeps the blur unless the old 60fps switch asks for low load
  document.documentElement.classList.toggle('perf-eco', eco);
  document.documentElement.classList.toggle('perf-hi', !eco);
  document.documentElement.dataset.perf = PERF.level;
}
/** Auto: measures real frame time for a second at a time; two slow windows in a row → eco, two fast → back to hi. */
function startPerfWatch() {
  if (PERF.watch) return;
  const tick = ts => requestAnimationFrame(tick);
  requestAnimationFrame(tick);
  const iv = setInterval(() => {
    const m = perfMode();
    if (m === 'eco') { if (PERF.level !== 'eco') { PERF.level = 'eco'; applyPerf(); } return; }
    if (m === 'quality') { if (PERF.level !== 'hi') { PERF.level = 'hi'; applyPerf(); } return; }
    const f = perfFrames();
    if (!f.n) return;
    PERF.avg = f.sum / f.n;
    if (PERF.avg > 21) { PERF.slow++; PERF.fast = 0; } else if (PERF.avg < 15) { PERF.fast++; PERF.slow = 0; } else { PERF.slow = PERF.fast = 0; }
    const next = PERF.slow >= 2 ? 'eco' : PERF.fast >= 3 ? 'hi' : PERF.level;
    if (next !== PERF.level) { PERF.level = next; applyPerf(); }
  }, 1200);
  PERF.watch = iv;
}
let _perfFrames = { n: 0, sum: 0, last: 0 };
function perfFrames() { const r = { n: _perfFrames.n, sum: _perfFrames.sum }; _perfFrames = { n: 0, sum: 0, last: 0 }; return r; }
(function perfSampler() {
  const step = ts => {
    if (_perfFrames.last) {
      const dt = ts - _perfFrames.last;
      if (dt > 0 && dt < 400 && document.visibilityState === 'visible') { _perfFrames.n++; _perfFrames.sum += dt; }
    }
    _perfFrames.last = ts;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})();
function setPerf(mode) {
  S.prefs.perf = mode; call('setPref', 'perf', mode);
  PERF.slow = PERF.fast = 0;
  if (mode === 'eco') PERF.level = 'eco'; else if (mode === 'quality') PERF.level = 'hi';
  applyPerf();
  startPageFx(S.page);
}

// ───────────────────────── 2. OTA web bundle (update centre) ─────────────────────────
const BUNDLE_STEPS = ['download', 'verify', 'activate'];
function bundleVersion() { return S.bundle?.activeVersion || ''; }
function openBundleUpdate() {
  let close = null;
  const box = h('div', 'bupd');
  const head = h('div', 'bupd-head');
  const nowV = bundleVersion() || t('deck.bundle.builtin');
  head.innerHTML = `<div class="bupd-ring"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" class="tr"/><circle cx="22" cy="22" r="19" class="fl"/></svg><b class="tick">${icon('ok')}</b></div>
    <div><b>${esc(t('deck.bundle.installed', { version: nowV }))}</b><small>${esc(t('deck.bundle.native', { version: S.version || '' }))}</small></div>`;
  const bar = h('div', 'bupd-bar', '<i></i>');
  const steps = h('div', 'bupd-steps');
  const stepKey = k => ({ download: 'deck.bundle.step.download', verify: 'deck.bundle.step.verify', activate: 'deck.bundle.step.activate' }[k]);
  BUNDLE_STEPS.forEach((k, i) => { const r = h('div', 'bupd-step', `<span class="si">${i + 1}</span><span class="st">${esc(t(stepKey(k)))}</span><span class="sd"></span>`); r.dataset.step = k; steps.append(r); });
  const notes = h('div', 'bupd-notes');
  const noteLines = ['deck.bundle.note.1', 'deck.bundle.note.2', 'deck.bundle.note.3', 'deck.bundle.note.4', 'deck.bundle.note.5'];
  noteLines.forEach((k, i) => { const c = h('div', 'bupd-note', esc(t(k))); c.style.setProperty('--d', i * 90 + 'ms'); notes.append(c); });
  const row2 = h('div', 'row');
  const go = h('button', 'btn primary', esc(t('deck.bundle.apply')));
  const check = h('button', 'btn ghost', esc(t('deck.bundle.check')));
  row2.append(go, check);
  box.append(head, bar, steps, notes, row2);
  const mark = (k, state, sub) => { const r = steps.querySelector(`[data-step="${k}"]`); if (!r) return; r.classList.remove('on', 'done', 'fail'); if (state) r.classList.add(state); if (sub) r.querySelector('.sd').textContent = sub; };
  const setBar = pct => { bar.firstChild.style.transform = `scaleX(${Math.max(0, Math.min(100, pct)) / 100})`; };
  box._progress = pct => { setBar(pct); mark('download', 'on', pct + '%'); };

  check.onclick = async () => {
    check.disabled = true; check.style.opacity = .5;
    const r = await callAsync('bundleCheck');
    check.disabled = false; check.style.opacity = 1;
    if (!r?.ok) { toast(t('deck.bundle.failed', { error: r?.error || '' }), 'warn'); return; }
    if (r.requiresNativeUpdate) { await dialog({ title: t('deck.bundle.needsApp'), body: t('deck.bundle.needsAppBody', { version: r.minNativeVersion || '' }), okText: t('common.confirm') }); return; }
    if (!r.available) { toast(t('deck.bundle.upToDate')); return; }
    toast(t('deck.bundle.available', { version: r.version || '' }));
  };
  go.onclick = async () => {
    const info = await callAsync('bundleCheck');
    if (!info?.ok) { toast(t('deck.bundle.failed', { error: info?.error || '' }), 'warn'); return; }
    if (info.requiresNativeUpdate) { await dialog({ title: t('deck.bundle.needsApp'), body: t('deck.bundle.needsAppBody', { version: info.minNativeVersion || '' }), okText: t('common.confirm') }); return; }
    go.disabled = true; go.style.opacity = .5;
    mark('download', 'on', '0%'); mark('verify', '', ''); mark('activate', '', '');
    const r = await callAsync('bundleApply');
    if (!r?.ok) {
      mark('download', 'fail', r?.error || '');
      go.disabled = false; go.style.opacity = 1;
      toast(t('deck.bundle.failed', { error: r?.error || '' }), 'warn'); return;
    }
    setBar(100); mark('download', 'done', '100%');
    mark('verify', 'done', r.sha256 ? r.sha256.slice(0, 10) + '…' : '');
    mark('activate', 'done', 'v' + (r.version || ''));
    S.bundle = r.state || S.bundle;
    box.classList.add('done');
    paintBundleRow();
    const ok = await dialog({ title: t('deck.bundle.ready', { version: r.version || '' }), body: t('deck.bundle.readyBody'), okText: t('deck.bundle.reload'), icon: 'refresh' });
    if (ok) location.reload();
  };
  const box2 = h('div');
  box2.append(h('p', null, esc(t('deck.bundle.body'))), box);
  close = sheet(t('deck.bundle.title'), box2);
}
function paintBundleRow() {
  const el = $('#bundleNow'); if (!el) return;
  const v = bundleVersion();
  el.textContent = v ? t('deck.bundle.installed', { version: v }) : t('deck.bundle.builtin');
}

// ───────────────────────── 3. PIN / biometric gate ─────────────────────────
const LOCK = { fails: 0, until: 0 };
const b64ToBuf = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const bufToB64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
async function pbkdf2(pin, saltB64, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: b64ToBuf(saltB64), iterations, hash: 'SHA-256' }, key, 256);
  return bufToB64(bits);
}
async function hashPin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltB64 = btoa(String.fromCharCode(...salt));
  const h = await pbkdf2(pin, saltB64, 120000);
  return `pbkdf2-sha256$120000$${saltB64}$${h}`;
}
async function verifyPin(pin, stored) {
  try {
    const [algo, iter, salt, hash] = String(stored).split('$');
    if (algo !== 'pbkdf2-sha256' || !salt || !hash) return false;
    const got = await pbkdf2(pin, salt, Math.max(1000, Math.min(1000000, parseInt(iter, 10) || 120000)));
    return got.length === hash.length && got === hash;
  } catch { return false; }
}
function lockActive(tile) {
  const lk = tile?.lock;
  return !!lk && ['pin', 'biometric', 'both'].includes(lk.mode) && (!!lk.pinHash || lk.mode !== 'pin');
}
/** Returns true when the gate was passed. Never unlocks because it failed — only an explicit success does. */
async function passGate(tile) {
  const lk = tile.lock || {};
  const hint = lk.hint ? `\n${lk.hint}` : '';
  if (Date.now() < LOCK.until) {
    toast(t('deck.lock.wait', { seconds: Math.ceil((LOCK.until - Date.now()) / 1000) }), 'warn');
    return false;
  }
  if (lk.mode === 'biometric' || lk.mode === 'both') {
    const st = await callAsync('bioStatus');
    if (st?.available) {
      const r = await callAsync('bioPrompt', tile.tileId, tile.label || t('deck.lock.title'), t('deck.lock.reason'));
      if (r?.ok) return true;
      if (r?.error && r.error !== 'cancelled') toast(t('deck.lock.bioFailed'), 'warn');
      if (lk.mode === 'biometric') return false;
    } else if (lk.mode === 'biometric') {
      toast(t('deck.lock.noBiometric'), 'warn');
      if (!lk.pinHash) return false;
    }
  }
  if (!lk.pinHash) return false;
  const pin = await askPin(t('deck.lock.title'), t('deck.lock.pinBody') + hint);
  if (pin == null) return false;
  if (await verifyPin(pin, lk.pinHash)) { LOCK.fails = 0; return true; }
  LOCK.fails++;
  if (LOCK.fails >= 5) { LOCK.until = Date.now() + (lk.lockoutSec || 60) * 1000; LOCK.fails = 0; }
  call('haptic', 'reject');
  toast(t('deck.lock.wrong'), 'warn');
  return false;
}
function askPin(title, body) {
  return new Promise(res => {
    const scrim = h('div', 'scrim');
    const d = h('div', 'dialog glass pinpad');
    d.innerHTML = `<div class="ic">${icon('lock')}</div><h3>${esc(title)}</h3><p>${esc(body)}</p><div class="pindots"></div><div class="pinkeys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, 'del'].map(k => k === '' ? '<i></i>' : `<button class="pk" data-k="${k}">${k === 'del' ? icon('x') : k}</button>`).join('')}</div>`;
    let pin = '';
    const dots = d.querySelector('.pindots');
    const draw = () => { dots.innerHTML = pin.split('').map(() => '<i></i>').join('') + Array.from({ length: Math.max(0, 4 - pin.length) }, () => '<i class="e"></i>').join(''); };
    draw();
    const done = v => { clearTimeout(t); scrim.remove(); d.remove(); setOverlay(-1); res(v); };
    d.querySelectorAll('.pk').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (k === 'del') pin = pin.slice(0, -1); else if (pin.length < 12) pin += k;
      call('haptic', 'tick'); draw();
      if (pin.length >= 4) { clearTimeout(t); t = setTimeout(() => done(pin), 420); }
    });
    let t = setTimeout(() => done(null), 45000);
    scrim.onclick = () => done(null); d.dataset.close = '1'; d._close = () => done(null);
    $('#overlay').append(scrim, d); setOverlay(1);
  });
}

// ───────────────────────── 4. live PC dashboard tile ─────────────────────────
const DASH_DEFAULT = { windowSec: 60, items: [
  { sensorId: 'cpu.usage.total', label: 'CPU', unit: '%', style: 'line', min: 0, max: 100 },
  { sensorId: 'gpu.nv.0.load', label: 'GPU', unit: '%', style: 'line', min: 0, max: 100 },
  { sensorId: 'gpu.nv.0.temp', label: 'GPU', unit: '°C', style: 'gauge' },
  { sensorId: 'mem.load', label: 'RAM', unit: '%', style: 'bar', min: 0, max: 100 },
  { sensorId: 'net.total.rx', label: 'NET', unit: 'B/s', style: 'line' },
  { sensorId: 'game.fps', label: 'FPS', unit: '', style: 'line' },
] };
const DASH_ALIASES = {
  cpu: ['cpu.usage.total', 'cpu.usage', 'cpu.load'], gpu: ['gpu.nv.0.load', 'gpu.load', 'gpu.amd.0.load'],
  gpuTemp: ['gpu.nv.0.temp', 'gpu.temp', 'gpu.amd.0.temp'], ram: ['mem.load', 'mem.percent'], ramUsed: ['mem.used'],
  netRx: ['net.total.rx', 'net.rx'], netTx: ['net.total.tx', 'net.tx'], fps: ['game.fps', 'presentmon.fps'],
};
function dashResolve(id) {
  const list = DASH_ALIASES[id];
  if (list) { for (const x of list) if (x in S.catalog) return x; }
  return (id in S.catalog) ? id : null;
}
function dashSeries(id, win) {
  const hist = S.hist[id] || [];
  const now = hist.length ? hist[hist.length - 1][0] : Date.now();
  return hist.filter(p => p[0] >= now - win * 1000 && p[1] != null);
}
function buildDashboard(reg, inn) {
  const { tile } = reg;
  const cfg = (tile.dashboard?.items?.length ? tile.dashboard : DASH_DEFAULT);
  const win = cfg.windowSec || tile.dashboard?.windowSec || 60;
  inn.innerHTML = `<div class="dash"></div>`;
  const box = inn.querySelector('.dash');
  const rows = [];
  for (const item of cfg.items.slice(0, 8)) {
    const id = dashResolve(item.sensorId) || item.sensorId;
    const row = h('div', `drow ${item.style || 'line'}`);
    row.innerHTML = `<div class="dh"><span class="dl">${esc(item.label || id)}</span><b class="dv">—</b></div>
      <div class="dg"><svg viewBox="0 0 100 26" preserveAspectRatio="none"><path class="a" d=""></path><path class="l" d=""></path></svg><i class="fill"></i></div>`;
    box.append(row);
    rows.push({ item, id, el: row, val: row.querySelector('.dv'), line: row.querySelector('path.l'), area: row.querySelector('path.a'), fill: row.querySelector('.fill'), shown: null, target: null, anim: 0 });
  }
  const unitOf = id => S.catalog[id]?.unit ?? '';
  const tones = ['var(--accent)', 'var(--accent2)', 'var(--accent3)', 'var(--ok)', 'var(--warn)', 'var(--accent)'];
  rows.forEach((r, i) => r.el.style.setProperty('--dc', tones[i % tones.length]));
  const draw = () => {
    rows.forEach(r => {
      const v = S.tele[r.id] || {};
      const status = v.s || 'OK';
      const unit = r.item.unit ?? unitOf(r.id);
      const num = status === 'OK' ? (typeof v.v === 'number' ? v.v : null) : null;
      // count-up: animate the shown number toward the target instead of snapping
      if (num != null) {
        if (r.shown == null || cfg.countUp === false) r.shown = num;
        r.target = num;
        if (!r.anim) {
          const step = () => {
            if (!r.el.isConnected) { r.anim = 0; return; }
            if (r.target == null || r.shown == null) { r.anim = 0; return; }
            const d = r.target - r.shown;
            if (Math.abs(d) < (Math.abs(r.target) > 100 ? 1 : 0.02)) { r.shown = r.target; r.anim = 0; r.val.textContent = fmt(r.shown, unit, unit === '%' ? 0 : 1); return; }
            r.shown += d * 0.22; r.val.textContent = fmt(r.shown, unit, unit === '%' ? 0 : 1);
            r.anim = requestAnimationFrame(step);
          };
          r.anim = requestAnimationFrame(step);
        }
      } else {
        r.shown = null; r.val.textContent = fmt(v.v, unit, 0, status);
      }
      const pts = dashSeries(r.id, win);
      const { line, area } = svgLine(pts, win, r.item.min, r.item.max, 100, 26);
      r.line.setAttribute('d', line); r.area.setAttribute('d', area);
      const lo = r.item.min ?? 0, hi = r.item.max ?? Math.max(1, ...pts.map(p => p[1] || 0));
      const f = num == null ? 0 : clamp((num - lo) / (hi - lo || 1), 0, 1);
      r.fill.style.transform = `scaleX(${f})`;
      r.el.classList.toggle('is-off', status !== 'OK');
    });
  };
  reg.update = draw;
  for (const r of rows) { if (!listeners.tele.has(r.id)) listeners.tele.set(r.id, new Set()); listeners.tele.get(r.id).add(draw); }
  draw();
}

// ───────────────────────── 5. deck editor (no PC Studio needed) ─────────────────────────
// The editor edits a *copy* of the profile (S.profile is swapped while editing), so nothing changes on the PC until
// the user saves. Saving goes through profile.edit: the PC validates it, makes a revision and broadcasts it to every deck.
const EDIT = { on: false, real: null, tileId: null };
const EDIT_ICONS = ['power', 'volume', 'mute', 'mic', 'play', 'next', 'prev', 'app', 'folder', 'keyboard', 'mouse', 'monitor', 'camera', 'record', 'bolt', 'wifi', 'clock', 'timer', 'note', 'calendar', 'grid', 'music', 'gamepad', 'video', 'globe', 'star', 'lock', 'shield', 'home', 'settings', 'activity'];
function enterEdit() {
  if (!S.profile || S._real) return;
  EDIT.real = S.profile;
  EDIT.on = true;
  S.profile = JSON.parse(JSON.stringify(S.profile));
  document.documentElement.classList.add('editing');
  buildDeck();
  toast(t('deck.edit.hint'), '');
}
function exitEdit(save) {
  if (!EDIT.on) return;
  EDIT.on = false; EDIT.tileId = null;
  document.documentElement.classList.remove('editing');
  if (!save && EDIT.real) S.profile = EDIT.real;
  EDIT.real = null;
  buildDeck();
}
async function commitEdit() {
  const d = S.profile;
  if (!d) return;
  const close = sheet(t('deck.edit.saving'), h('div', 'dim small', esc(t('deck.edit.savingBody'))));
  const r = await callAsync('profileEdit', d, d.revision ?? -1, t('deck.edit.note'));
  close();
  if (r?.ok) {
    d.revision = r.revision;
    const real = EDIT.real; EDIT.real = null; EDIT.on = false;
    document.documentElement.classList.remove('editing');
    S.profile = d;
    toast(t('deck.edit.saved', { revision: r.revision }));
    buildDeck();
    return;
  }
  const issues = (r?.issues || []).map(i => `• ${i.message || i}`).slice(0, 6).join('\n');
  const stale = r?.error === 'revision';
  await dialog({ title: t('deck.edit.failed'), body: (stale ? t('deck.edit.stale') + '\n' : '') + (issues || r?.error || ''), okText: t('common.confirm') });
}
function editTile(tileId) {
  const pg = pages()[S.page];
  const tile = pg?.tiles.find(x => x.tileId === tileId);
  if (!tile) return;
  EDIT.tileId = tileId;
  const b = h('div', 'ed');
  const field = (label, ctl) => { const r = h('label', 'edf'); r.append(h('span', null, esc(label)), ctl); return r; };
  const input = (v, on, ph) => { const i = h('input', 'edin'); i.value = v ?? ''; if (ph) i.placeholder = ph; i.oninput = () => on(i.value); return i; };
  const sel = (opts, cur, on) => { const s = h('select', 'eds'); opts.forEach(([v, l]) => { const o = h('option', null, esc(l)); o.value = v; if (v === cur) o.selected = true; s.append(o); }); s.onchange = () => on(s.value); return s; };
  const label = field(t('deck.edit.label'), input(tile.label, v => { tile.label = v; }));
  const iconGrid = h('div', 'edicons');
  EDIT_ICONS.forEach(n => { const c = h('button', `ic ${tile.iconRef === n ? 'on' : ''}`, icon(n)); c.title = n; c.onclick = () => { tile.iconRef = n; iconGrid.querySelectorAll('button').forEach(x => x.classList.remove('on')); c.classList.add('on'); }; iconGrid.append(c); });
  const colors = ['', '#5b8cff', '#3fd6e0', '#b26bff', '#37d58a', '#f5b23c', '#ff5a64', '#ffffff'];
  const swatches = h('div', 'edcolors');
  colors.forEach(c => {
    const s = h('button', 'sw' + (((tile.style?.accent || '') === c) ? ' on' : ''));
    s.style.background = c || 'var(--surface2)'; if (!c) s.textContent = '×';
    s.onclick = () => { tile.style = { ...(tile.style || {}), accent: c || null }; swatches.querySelectorAll('.sw').forEach(x => x.classList.remove('on')); s.classList.add('on'); };
    swatches.append(s);
  });
  const actOpts = [['', t('deck.edit.none')], ...(S.profile.actions || []).map(a => [a.actionId, a.name || a.type])];
  const gestureRow = (key, labelKey) => field(t(labelKey), sel(actOpts, tile.bindings?.[key]?.actionId || '', v => {
    tile.bindings = { ...(tile.bindings || {}) };
    if (v) tile.bindings[key] = { actionId: v }; else delete tile.bindings[key];
  }));
  const haptics = ['light', 'short', 'double', 'heavy', 'tick', 'success', 'warning', 'none'];
  const hapName = k => ({ light: 'deck.haptic.light', short: 'deck.haptic.short', double: 'deck.haptic.double', heavy: 'deck.haptic.heavy', tick: 'deck.haptic.tick', success: 'deck.haptic.success', warning: 'deck.haptic.warning', none: 'deck.haptic.none' }[k]);
  const hap = field(t('deck.edit.haptic'), seg(haptics.map(k => [k, t(hapName(k))]), tile.haptic?.pattern || 'light', v => { tile.haptic = { pattern: v, intensity: tile.haptic?.intensity ?? 0.8 }; call('haptic', v, tile.haptic.intensity); }));
  const hapI = Object.assign(h('input', 'edrange'), { type: 'range', min: 0, max: 100, step: 5, value: Math.round((tile.haptic?.intensity ?? 0.8) * 100) });
  hapI.onchange = () => { tile.haptic = { pattern: tile.haptic?.pattern || 'light', intensity: hapI.value / 100 }; call('haptic', tile.haptic?.pattern === 'none' ? 'tick' : (tile.haptic?.pattern || 'tick'), tile.haptic.intensity); };
  const lockSw = sw(!!tile.lock, v => { tile.lock = v ? { mode: 'both', pinHash: '', lockoutSec: 60 } : null; renderLock(); });
  const lockBox = h('div', 'edlock');
  const renderLock = () => {
    lockBox.innerHTML = '';
    if (!tile.lock) return;
    lockBox.append(field(t('deck.edit.lockMode'), seg([['pin', t('deck.lock.modePin')], ['biometric', t('deck.lock.modeBio')], ['both', t('deck.lock.modeBoth')]], tile.lock.mode, v => { tile.lock.mode = v; })),
      field(t('deck.edit.pin'), (() => {
        const b2 = h('button', 'btn sm ghost', esc(tile.lock.pinHash ? t('deck.edit.pinChange') : t('deck.edit.pinSet')));
        b2.onclick = async () => {
          const p1 = await askPin(t('deck.edit.pinSet'), t('deck.edit.pinRule'));
          if (!p1) return;
          const p2 = await askPin(t('deck.edit.pinSet'), t('deck.edit.pinAgain'));
          if (p1 !== p2) { toast(t('deck.edit.pinMismatch'), 'warn'); return; }
          tile.lock.pinHash = await hashPin(p1);
          toast(t('deck.edit.pinSaved')); renderLock();
        };
        return b2;
      })()),
      field(t('deck.edit.lockHint'), input(tile.lock.hint || '', v => { tile.lock.hint = v || null; })));
  };
  renderLock();
  const pad = h('div', 'edpad');
  const move = (dr, dc) => {
    const g = pg.grid, nx = tile.col + dc, ny = tile.row + dr;
    if (nx < 0 || ny < 0 || nx + tile.colSpan > g.columns || ny + tile.rowSpan > g.rows) return;
    const clash = pg.tiles.some(o => o !== tile && o.row < ny + tile.rowSpan && o.row + o.rowSpan > ny && o.col < nx + tile.colSpan && o.col + o.colSpan > nx);
    if (clash) { toast(t('deck.edit.occupied'), 'warn'); return; }
    tile.row = ny; tile.col = nx; buildDeck(); close();
  };
  [['left', 0, -1], ['up', -1, 0], ['down', 1, 0], ['right', 0, 1]].forEach(([k, dr, dc]) => {
    const bt = h('button', 'btn sm ghost', esc(t({ up: 'deck.edit.move.up', left: 'deck.edit.move.left', right: 'deck.edit.move.right', down: 'deck.edit.move.down' }[k]))); bt.onclick = () => move(dr, dc); pad.append(bt);
  });
  const del = h('button', 'btn danger', esc(t('deck.edit.delete')));
  del.onclick = async () => {
    if (!await dialog({ title: t('deck.edit.deleteTitle'), body: t('deck.edit.deleteBody', { label: tile.label || tile.kind }), okText: t('deck.edit.delete'), danger: true })) return;
    pg.tiles = pg.tiles.filter(x => x !== tile); buildDeck(); close();
  };
  b.append(label, field(t('deck.edit.icon'), iconGrid), field(t('deck.edit.accent'), swatches),
    gestureRow('tap', 'deck.edit.tap'), gestureRow('longPress', 'deck.edit.long'), gestureRow('doubleTap', 'deck.edit.double'),
    gestureRow('swipeUp', 'deck.edit.swipeUp'), gestureRow('swipeDown', 'deck.edit.swipeDown'), gestureRow('swipeLeft', 'deck.edit.swipeLeft'), gestureRow('swipeRight', 'deck.edit.swipeRight'),
    hap, field(t('deck.edit.hapticStrength'), hapI), field(t('deck.edit.lock'), lockSw), lockBox, field(t('deck.edit.position'), pad), del);
  if (tile.kind === 'dashboard') {
    const items = h('div', 'eddash');
    const cfg = tile.dashboard?.items?.length ? tile.dashboard : DASH_DEFAULT;
    cfg.items.forEach((it, i) => {
      const rowEl = h('div', 'eddrow', `<span>${esc(it.label || it.sensorId)}</span>`);
      const chip = h('button', 'btn sm ghost', esc(t('deck.edit.remove')));
      chip.onclick = () => { tile.dashboard = { windowSec: cfg.windowSec, countUp: true, items: cfg.items.filter((_, k) => k !== i) }; rowEl.remove(); };
      rowEl.append(chip); items.append(rowEl);
    });
    b.append(field(t('deck.edit.dashboard'), items));
  }
  const close = sheet(`${t('deck.edit.tile')} · ${tile.kind}`, b);
}
function addTile() {
  const pg = pages()[S.page]; if (!pg) return;
  const g = pg.grid;
  let spot = null;
  for (let r = 0; r < g.rows && !spot; r++) for (let c = 0; c < g.columns; c++) {
    if (pg.tiles.some(t2 => t2.row <= r && t2.row + t2.rowSpan > r && t2.col <= c && t2.col + t2.colSpan > c)) continue;
    spot = { r, c }; break;
  }
  if (!spot) { toast(t('deck.edit.full'), 'warn'); return; }
  if (!EDIT.on) enterEdit();
  const pg2 = pages()[S.page];
  const tile = { tileId: 't' + Math.random().toString(16).slice(2, 10), kind: 'action', row: spot.r, col: spot.c, rowSpan: 1, colSpan: 1, label: t('deck.edit.newTile'), iconRef: 'star', style: {}, bindings: {} };
  pg2.tiles.push(tile);
  buildDeck();
  setTimeout(() => editTile(tile.tileId), 80);
}
function addDashboardTile() {
  if (!EDIT.on) enterEdit();
  const pg = pages()[S.page]; if (!pg) return;
  const g = pg.grid;
  const tile = { tileId: 'd' + Math.random().toString(16).slice(2, 10), kind: 'dashboard', row: 0, col: 0, rowSpan: Math.min(2, g.rows), colSpan: Math.min(2, g.columns), label: t('deck.dashboard.title'), iconRef: 'activity', style: {}, bindings: {}, dashboard: JSON.parse(JSON.stringify(DASH_DEFAULT)) };
  let placed = false;
  for (let r = 0; r + tile.rowSpan <= g.rows && !placed; r++) for (let c = 0; c + tile.colSpan <= g.columns; c++) {
    if (pg.tiles.some(o => o.row < r + tile.rowSpan && o.row + o.rowSpan > r && o.col < c + tile.colSpan && o.col + o.colSpan > c)) continue;
    tile.row = r; tile.col = c; placed = true; break;
  }
  if (!placed) { toast(t('deck.edit.full'), 'warn'); return; }
  pg.tiles.push(tile); buildDeck();
}

// ───────────────────────── 6. backup / restore ─────────────────────────
function deckDoc() {
  return { kind: 'traydeck.deck', schemaVersion: 1, appVersion: S.version || '', exportedAt: new Date().toISOString(), device: navigator.userAgent, profile: S.profile };
}
async function exportDeck() {
  if (!S.profile) return;
  const name = `tray-deck-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.json`;
  const r = await callAsync('backupSave', JSON.stringify(deckDoc()), name);
  if (r?.ok) toast(t('deck.backup.saved', { name: r.name || name })); else toast(t('deck.backup.failed', { error: r?.error || '' }), 'warn');
}
async function importDeck() {
  const r = await callAsync('backupOpen');
  if (r?.cancelled) return;
  if (!r?.ok) { toast(t('deck.backup.openFailed', { error: r?.error || '' }), 'warn'); return; }
  let doc;
  try { doc = JSON.parse(r.text); } catch { toast(t('deck.backup.invalid'), 'warn'); return; }
  if (doc?.kind !== 'traydeck.deck' || !doc.profile || !Array.isArray(doc.profile.pages)) { toast(t('deck.backup.invalid'), 'warn'); return; }
  const tiles = (doc.profile.pages || []).reduce((n, p) => n + (p.tiles?.length || 0), 0);
  if (!await dialog({ title: t('deck.backup.confirmTitle'), body: t('deck.backup.confirmBody', { name: doc.profile.name || r.name || '', pages: doc.profile.pages.length, tiles }), okText: t('deck.backup.restore') })) return;
  const res = await callAsync('deckRestore', doc.profile, doc.profile.name || t('deck.backup.imported'));
  if (res?.ok) { toast(t('deck.backup.restored', { name: doc.profile.name || '' })); if (res.issues?.length) toast(t('deck.backup.missing', { count: res.issues.length }), 'warn'); }
  else toast(t('deck.backup.failed', { error: res?.error || (res?.issues || []).join(', ') }), 'warn');
}

// ───────────────────────── 7. community preset store ─────────────────────────
function openPresets(force = false) {
  const b = h('div', 'pres');
  const list = h('div', 'preslist', `<div class="dim small">${esc(t('deck.presets.loading'))}</div>`);
  b.append(list);
  const close = sheet(t('deck.presets.title'), b);
  const draw = (presets, error) => {
    list.innerHTML = '';
    if (error) list.append(h('div', 'dim small', esc(t('deck.presets.offline', { error }))));
    if (!presets.length) { list.append(h('div', 'dim small', esc(t('deck.presets.empty')))); return; }
    presets.forEach((p, i) => {
      const lang2 = lang;
      const name = p.names?.[lang2] || p.name;
      const desc = p.descriptions?.[lang2] || p.description || '';
      const card = h('div', 'pcard');
      card.style.setProperty('--d', i * 60 + 'ms');
      card.innerHTML = `<div class="pc-h"><b>${esc(name)}</b><span class="pc-cat">${esc(t({ game: 'deck.presets.cat.game', stream: 'deck.presets.cat.stream', coding: 'deck.presets.cat.coding', general: 'deck.presets.cat.general' }[p.category] || 'deck.presets.cat.general'))}</span></div>
        <div class="pc-m">${esc(p.author || t('deck.presets.community'))} · ${esc(t('deck.presets.size', { pages: p.pages || 0 }))}</div>
        ${desc ? `<p class="pc-d">${esc(desc)}</p>` : ''}
        <div class="pc-tags">${(p.tags || []).slice(0, 4).map(x => `<span>${esc(x)}</span>`).join('')}</div>`;
      const go = h('button', 'btn sm primary', esc(t('deck.presets.import')));
      go.onclick = async () => {
        go.disabled = true; go.style.opacity = .5;
        const ok = await dialog({ title: t('deck.presets.importTitle', { name }), body: t('deck.presets.importBody'), okText: t('deck.presets.import') });
        if (!ok) { go.disabled = false; go.style.opacity = 1; return; }
        const r = await callAsync('presetImport', p.id);
        if (r?.ok) {
          toast(t('deck.presets.imported', { name: r.name || name }));
          if (r.warnings?.length) toast(t('deck.presets.warnings', { count: r.warnings.length }), 'warn');
          close(); setTimeout(() => { S.prefs.lastPage = r.profileId; }, 10);
        } else { toast(t('deck.backup.failed', { error: (r?.issues || [r?.error]).filter(Boolean).join(', ') }), 'warn'); go.disabled = false; go.style.opacity = 1; }
      };
      card.append(go); list.append(card);
    });
  };
  callAsync('presetsList', force).then(r => draw(r?.presets || [], r?.error)).catch(() => draw([], 'error'));
}

// ───────────────────────── 8. sound-reactive theme (device microphone) ─────────────────────────
async function setMic(on) {
  if (on) {
    let r = await callAsync('fxMic', true);
    if (r?.error === 'permission') {
      const p = await callAsync('micPermission');
      if (!p?.ok) { toast(t('deck.settings.micHint'), 'warn'); S.prefs.mic = false; call('setPref', 'mic', false); return; }
      r = await callAsync('fxMic', true);
    }
    if (!r?.ok) { toast(t('deck.settings.micHint'), 'warn'); S.prefs.mic = false; call('setPref', 'mic', false); return; }
  } else {
    call('fxMic', false);
  }
  S.prefs.mic = on; call('setPref', 'mic', on);
  toast(on ? t('deck.mic.on') : t('deck.mic.off'));
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// v1.7.0 — twelve features for the deck. All of it is Web UI, so a v1.6.0 / v1.6.1 native host gets
// it through the OTA bundle without a new APK.
//
//  1  Adaptive FX ................. High / Balanced / Zero-lag + live FPS badge + overlays pause the scenery
//  2  Auto profile switcher ....... rules (process/app keyword → page), host poll or a labelled test mode
//  3  Macro recorder .............. typing / key combos / actions / real ms delays, timeline, preview
//  4  Audio visualizer deck ....... PC audio · microphone · built-in beat, per-button bass/mid/treble
//  5  Web remote deck ............. ?mode=remote — compact grid, connection facts, instant feedback
//  6  Combo button ................ up to 10 steps (actions + delays) from one tap
//  7  Live button timer ........... countdown ring on any button (pomodoro / stream / break)
//  8  Key-sound packs ............. mechanical blue / synth / 8-bit, synthesized with Web Audio
//  9  OLED true-black night ....... #000000 theme with an optional schedule
// 10  QR deck share ............... real scannable QR of a share payload + JSON export / import
// 11  Click stats & heatmap ....... per-button counts, top 5, on-deck heat overlay
// 12  Presentation remote ......... PPT-style big-thumb remote + a dedicated deck page preset
//
// Rules: every string goes through t(); animations stay on transform/opacity; anything that needs a
// native endpoint degrades to a labelled local mode instead of failing silently.
// ═══════════════════════════════════════════════════════════════════════════════════════════════

function v17Defaults() {
  return {
    fx: 'balanced', oled: false, oledAuto: false, oledStart: '22:00', oledEnd: '07:00',
    sound: 'off', soundVol: 0.5, audio: { on: false, source: 'demo' },
    auto: { on: false, pollSec: 6, rules: [], host: null, last: null },
    timers: {}, stats: {}, heat: false,
    present: { notes: '', sec: 600, startedAt: 0, left: 600 },
  };
}
function loadCfg() {
  const def = v17Defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(V17_KEY) || '{}') || {};
    return {
      ...def, ...raw,
      audio: { ...def.audio, ...(raw.audio || {}) },
      auto: { ...def.auto, ...(raw.auto || {}) },
      present: { ...def.present, ...(raw.present || {}) },
      timers: raw.timers && typeof raw.timers === 'object' ? raw.timers : {},
      stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : {},
    };
  } catch { return def; }
}
function saveCfg() { try { localStorage.setItem(V17_KEY, JSON.stringify(CFG)); } catch { } }
const rid = p => (p || 'x') + Math.random().toString(36).slice(2, 7) + (Date.now() % 46656).toString(36);

// ───────────────────────── 1. Adaptive FX (60 fps without giving up the look) ─────────────────────────
const FPS = { n: 0, sum: 0, last: 0, fps: 0, ms: 0 };
(function fpsSampler() {
  const step = ts => {
    if (FPS.last) { const dt = ts - FPS.last; if (dt > 0 && dt < 500 && !document.hidden) { FPS.n++; FPS.sum += dt; } }
    FPS.last = ts; requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})();
setInterval(() => { if (FPS.n) { FPS.ms = FPS.sum / FPS.n; FPS.fps = Math.round(1000 / FPS.ms); FPS.n = 0; FPS.sum = 0; } }, 700);
const fpsText = () => (FPS.fps ? t('deck.v17.fx.live', { fps: FPS.fps, ms: FPS.ms.toFixed(1) }) : t('deck.v17.fx.measuring'));
const fxMode = () => (CFG.fx === 'high' || CFG.fx === 'zero' ? CFG.fx : 'balanced');
const fxName = () => ({ high: 'deck.v17.fx.high', balanced: 'deck.v17.fx.balanced', zero: 'deck.v17.fx.zero' }[fxMode()]);
const fxLabel = () => t(fxName());
const fxQuality = () => ({ high: 'max', balanced: 'balanced', zero: 'saver' }[fxMode()]);

function applyV17Look() {
  const root = document.documentElement, fx = fxMode();
  root.classList.toggle('fx-high', fx === 'high');
  root.classList.toggle('fx-bal', fx === 'balanced');
  root.classList.toggle('fx-zero', fx === 'zero');
  applyPerf();     // perf-eco follows the FX mode: only High keeps the backdrop blur
  applyOled();
  v17HeatMap();
  v17SyncMeters();
}
function setFxMode(m) {
  CFG.fx = m === 'high' || m === 'zero' ? m : 'balanced';
  saveCfg(); applyV17Look(); startPageFx(S.page); renderFxNow();
}
function renderFxNow() {
  const el = $('#fxNow'); if (el) el.textContent = `${fxLabel()} · ${fpsText()}`;
}
/** Live frame-time readout inside the diagnostics sheet (the place a user looks when frames stutter). */
function v17DiagBadge(list) {
  const li = h('li', 'diag-fps', `<b>${esc(t('deck.v17.fx.diagTitle'))}</b><span id="diagFps">…</span>
    <div class="fpsbar"><i></i></div><small>${esc(t('deck.v17.fx.diagHint'))}</small>`);
  list.append(li);
  const paint = () => {
    if (!li.isConnected) { clearInterval(iv); return; }
    const s = li.querySelector('#diagFps'); if (s) s.textContent = `${fpsText()} · ${fxLabel()}`;
    const bar = li.querySelector('.fpsbar i'); if (bar) bar.style.transform = `scaleX(${clamp(FPS.fps ? FPS.fps / 60 : 0, 0, 1)})`;
  };
  const iv = setInterval(paint, 500); paint();
}
/** A sheet/dialog covers the deck → stop drawing the scenery behind the scrim. */
function v17OverlayFx(open) {
  document.documentElement.classList.toggle('ovopen', open);
  try { if (open) pageFx?.stop(); else if (!document.hidden && !S.ambient) pageFx?.start(); } catch { }
}

// ───────────────────────── 9. OLED true black (early: applyV17Look uses it) ─────────────────────────
const minutesOf = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
function oledWindow(now = new Date()) {
  const cur = now.getHours() * 60 + now.getMinutes(), a = minutesOf(CFG.oledStart), b = minutesOf(CFG.oledEnd);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;   // a window may wrap midnight
}
function applyOled() {
  const on = !!CFG.oled || (!!CFG.oledAuto && oledWindow());
  document.documentElement.classList.toggle('oled', on);
  const st = $('#oledNow'); if (st) st.textContent = on ? t('deck.v17.oled.onNow') : t('deck.v17.oled.offNow');
  return on;
}
function setOled(on) { CFG.oled = !!on; saveCfg(); applyOled(); }
function setOledAuto(on, start, end) {
  CFG.oledAuto = !!on;
  if (start) CFG.oledStart = start;
  if (end) CFG.oledEnd = end;
  saveCfg(); applyOled();
}

// ───────────────────────── 8. key-sound packs (synthesized, no assets) ─────────────────────────
const SFX = { ctx: null, gain: null, noise: null };
function sfxCtx() {
  if (SFX.ctx) return SFX.ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    SFX.ctx = new AC();
    SFX.gain = SFX.ctx.createGain();
    SFX.gain.gain.value = clamp(CFG.soundVol ?? .5, 0, 1) * .6;
    SFX.gain.connect(SFX.ctx.destination);
  } catch { SFX.ctx = null; }
  return SFX.ctx;
}
function sfxNoise(c) {
  if (SFX.noise) return SFX.noise;
  const len = Math.floor(c.sampleRate * .12), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  SFX.noise = buf; return buf;
}
/** kind: tap | long — the pack decides the timbre, the kind nudges pitch/length. */
function keySound(kind = 'tap') {
  if (!CFG.sound || CFG.sound === 'off') return;
  const c = sfxCtx(); if (!c) return;
  if (c.state === 'suspended') c.resume().catch(() => { });
  const t0 = c.currentTime + .001, base = kind === 'long' ? .86 : 1;
  const g = c.createGain(); g.connect(SFX.gain);
  try {
    if (CFG.sound === 'blue') {                       // mechanical blue: noise click + low thock
      const src = c.createBufferSource(); src.buffer = sfxNoise(c);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400 * base; bp.Q.value = .9;
      g.gain.setValueAtTime(.55, t0); g.gain.exponentialRampToValueAtTime(.001, t0 + .06);
      src.connect(bp).connect(g); src.start(t0); src.stop(t0 + .09);
      const thock = c.createOscillator(), tg = c.createGain();
      thock.type = 'triangle'; thock.frequency.setValueAtTime(190 * base, t0);
      tg.gain.setValueAtTime(.18, t0); tg.gain.exponentialRampToValueAtTime(.001, t0 + .07);
      thock.connect(tg).connect(SFX.gain); thock.start(t0); thock.stop(t0 + .08);
    } else if (CFG.sound === 'synth') {                // soft synth blip
      const o = c.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(880 * base, t0); o.frequency.exponentialRampToValueAtTime(420 * base, t0 + .09);
      g.gain.setValueAtTime(.25, t0); g.gain.exponentialRampToValueAtTime(.001, t0 + .12);
      o.connect(g); o.start(t0); o.stop(t0 + .13);
    } else if (CFG.sound === 'retro') {                // 8-bit two-step arpeggio
      [660, 990].forEach((f, i) => {
        const o = c.createOscillator(), og = c.createGain();
        o.type = 'square'; o.frequency.value = f * base;
        og.gain.setValueAtTime(.12, t0 + i * .045); og.gain.exponentialRampToValueAtTime(.001, t0 + i * .045 + .06);
        o.connect(og).connect(SFX.gain); o.start(t0 + i * .045); o.stop(t0 + i * .045 + .07);
      });
    }
  } catch { }
}
function setSoundPack(p) { CFG.sound = ['off', 'blue', 'synth', 'retro'].includes(p) ? p : 'off'; saveCfg(); keySound('tap'); }
function setSoundVol(v) { CFG.soundVol = clamp(v, 0, 1); saveCfg(); if (SFX.gain) SFX.gain.gain.value = CFG.soundVol * .6; }

// ───────────────────────── 2. auto profile switcher ─────────────────────────
const autoRules = () => (CFG.auto.rules = Array.isArray(CFG.auto.rules) ? CFG.auto.rules : []);
let autoPollAt = 0, autoBusy = false;
async function autoProfileTick(now) {
  if (!CFG.auto.on || autoBusy) return;
  // v2.0.0: the PC pushes foreground.state the moment the active window changes, so the poll is only a backfill.
  const pushed = V18?.fg;
  if (pushed && Date.now() - (pushed.at || 0) < 15000) { CFG.auto.host = true; return; }
  if (CFG.auto.host === false) return;
  if (now < autoPollAt) return;
  autoPollAt = now + Math.max(3, CFG.auto.pollSec || 6) * 1000;
  autoBusy = true;
  let r = null;
  try { r = await callAsync('activeWindow'); } catch { r = null; }
  autoBusy = false;
  if (!r || r.ok !== true) {
    // v1.6.x native builds have no active-window call: remember that once and stop asking (honest, not silent).
    if (CFG.auto.host !== false) { CFG.auto.host = false; saveCfg(); paintAutoChip(); }
    return;
  }
  if (CFG.auto.host !== true) { CFG.auto.host = true; saveCfg(); paintAutoChip(); }
  const name = r.process || r.app || r.title || '';
  if (name) autoMatch(name, 'host');
}
function autoMatch(name, from) {
  const low = String(name || '').toLowerCase();
  const rule = autoRules().find(r => r.on !== false && r.keyword && low.includes(String(r.keyword).toLowerCase()));
  if (!rule) return null;
  const pg = pages().find(p => p.pageId === rule.pageId);
  CFG.auto.last = { ruleId: rule.ruleId, keyword: rule.keyword, pageId: rule.pageId, at: Date.now(), from };
  saveCfg(); paintAutoChip();
  if (!S.prefs.pinned && pg) goToId(rule.pageId);
  toast(t('deck.v17.auto.matched', { keyword: rule.keyword, page: pg?.name || rule.pageId }));
  return rule;
}
function autoStatusText() {
  if (!CFG.auto.on) return t('deck.v17.auto.off');
  if (CFG.auto.host === false) return t('deck.v17.auto.noHost');
  if (CFG.auto.host === true) return t('deck.v17.auto.host');
  return t('deck.v17.auto.waiting');
}
function paintAutoChip() {
  const st = $('#autoStatus'); if (st) st.textContent = autoStatusText();
  const bar = $('#deck .topbar'); if (!bar) return;
  const last = CFG.auto.last;
  const show = !!CFG.auto.on && !!last && Date.now() - last.at < 120000;
  let el = $('#tAuto');
  if (!el && show) {
    el = h('button', 'pill autochip', '');
    el.id = 'tAuto'; el.title = t('deck.v17.auto.title');
    el.onclick = () => openAutoProfile();
    bar.insertBefore(el, bar.querySelector('.sp') || null);
  }
  if (!el) return;
  el.classList.toggle('hidden', !show);
  if (show) el.innerHTML = `${icon('app')}<span>${esc(last.keyword)}</span>`;
}
function openAutoProfile() {
  const b = h('div', 'auto');
  const status = h('small'); status.id = 'autoStatus';
  const head = h('div', 'autohead');
  head.innerHTML = `<span class="dotline">${icon('activity')}</span>`;
  const txt = h('div');
  txt.append(h('b', null, esc(t('deck.v17.auto.status'))), status);
  head.append(txt, sw(!!CFG.auto.on, v => { CFG.auto.on = v; saveCfg(); autoPollAt = 0; paintAutoChip(); status.textContent = autoStatusText(); }));
  const list = h('div', 'autolist');
  const drawList = () => {
    list.innerHTML = '';
    status.textContent = autoStatusText();
    if (!autoRules().length) list.append(h('div', 'dim small', esc(t('deck.v17.auto.empty'))));
    autoRules().forEach(r => {
      const pg = pages().find(p => p.pageId === r.pageId);
      const rowEl = h('div', 'autorow');
      rowEl.innerHTML = `<b>${esc(r.keyword)}</b><span>→ ${esc(pg?.name || r.pageId)}</span>`;
      const right = h('div', 'row');
      right.append(sw(r.on !== false, v => { r.on = v; saveCfg(); }),
        (() => { const d = h('button', 'ibtn sm', icon('x')); d.onclick = () => { CFG.auto.rules = autoRules().filter(x => x !== r); saveCfg(); drawList(); paintAutoChip(); }; return d; })());
      rowEl.append(right); list.append(rowEl);
    });
  };
  drawList();
  b.append(head,
    row(t('deck.v17.auto.poll'), t('deck.v17.auto.pollHint'), seg([[3, '3s'], [6, '6s'], [15, '15s']], CFG.auto.pollSec, v => { CFG.auto.pollSec = v; saveCfg(); autoPollAt = 0; })),
    h('div', 'edf-h', esc(t('deck.v17.auto.rules'))), list);
  const add = h('div', 'addrule');
  const inp = h('input', 'edin'); inp.placeholder = t('deck.v17.auto.keywordPh'); inp.id = 'autoKw';
  const sel = h('select', 'eds'); sel.id = 'autoPg';
  pages().forEach(p => { const o = h('option', null, esc(p.name || p.pageId)); o.value = p.pageId; sel.append(o); });
  const btn = h('button', 'btn sm primary', esc(t('deck.v17.auto.add'))); btn.id = 'autoAdd';
  btn.onclick = () => {
    const kw = inp.value.trim(); if (!kw) { toast(t('deck.v17.auto.keywordRequired'), 'warn'); return; }
    autoRules().push({ ruleId: rid('r'), keyword: kw.slice(0, 40), pageId: sel.value, on: true });
    saveCfg(); inp.value = ''; drawList(); autoPollAt = 0;
  };
  add.append(inp, sel, btn);
  const sim = h('div', 'addrule');
  const sinp = h('input', 'edin'); sinp.placeholder = t('deck.v17.auto.simPh'); sinp.id = 'autoSim';
  const sbtn = h('button', 'btn sm', esc(t('deck.v17.auto.simGo'))); sbtn.id = 'autoSimGo';
  sbtn.onclick = () => {
    const name = sinp.value.trim(); if (!name) return;
    if (!autoMatch(name, 'test')) toast(t('deck.v17.auto.noMatch', { name }), 'warn');
    status.textContent = autoStatusText();
  };
  sim.append(sinp, sbtn);
  b.append(h('div', 'edf-h', esc(t('deck.v17.auto.addRule'))), add, h('div', 'edf-h', esc(t('deck.v17.auto.test'))), sim, h('p', 'note small', esc(t('deck.v17.auto.note'))));
  return sheet(t('deck.v17.auto.title'), b);
}

// ───────────────────────── 7. live button timer ─────────────────────────
const TIMER_PRESETS = [60, 300, 600, 1500, 2700, 5400];
const timerOf = tileId => (CFG.timers ? CFG.timers[tileId] : null) || null;
function timerArm(tileId, sec) {
  if (!sec || sec <= 0) { delete CFG.timers[tileId]; saveCfg(); v17Timers(); return; }
  CFG.timers[tileId] = { sec, left: sec, end: Date.now() + sec * 1000, paused: false };
  saveCfg(); v17Timers();
}
function timerToggle(tileId) {
  const tm = timerOf(tileId); if (!tm) return;
  if (tm.paused) { tm.end = Date.now() + tm.left * 1000; tm.paused = false; }
  else { tm.left = Math.max(0, Math.round((tm.end - Date.now()) / 1000)); tm.paused = true; }
  saveCfg(); v17Timers();
}
function timerReset(tileId) {
  const tm = timerOf(tileId); if (!tm) return;
  tm.left = tm.sec; tm.end = Date.now() + tm.sec * 1000; tm.paused = false; saveCfg(); v17Timers();
}
const timerLeft = tm => (tm.paused ? tm.left : Math.max(0, Math.round((tm.end - Date.now()) / 1000)));
/** Adds (or redraws) the countdown badge on every button that has a timer. */
function v17Timers() {
  for (const r of tileRegistry.values()) {
    const tm = timerOf(r.tile.tileId);
    let badge = r.el.querySelector('.btm');
    if (!tm) { badge?.remove(); r.el.classList.remove('tmrun', 'tmdone'); continue; }
    const left = timerLeft(tm);
    if (!badge) {
      badge = h('button', 'btm');
      badge.onpointerdown = e => e.stopPropagation();
      badge.onclick = e => { e.stopPropagation(); timerToggle(r.tile.tileId); };
      badge.ondblclick = e => { e.stopPropagation(); timerReset(r.tile.tileId); };
      r.el.append(badge);
    }
    badge.style.setProperty('--tp', ((tm.sec ? clamp(1 - left / tm.sec, 0, 1) : 0) * 100).toFixed(1) + '%');
    const iconName = left === 0 ? 'ok' : tm.paused ? 'pause' : 'timer';
    badge.innerHTML = `${icon(iconName)}<b>${mmss(left)}</b>`;
    badge.classList.toggle('paused', !!tm.paused);
    r.el.classList.toggle('tmrun', !tm.paused && left > 0);
    r.el.classList.toggle('tmdone', left === 0);
  }
}
function openTimers() {
  const b = h('div', 'tms');
  const draw = () => {
    b.innerHTML = '';
    const act = pages()[S.page];
    const tiles = (act?.tiles || []).filter(x => x.kind === 'action');
    if (!tiles.length) { b.append(h('div', 'dim small', esc(t('deck.v17.timer.noButtons')))); return; }
    tiles.slice(0, 30).forEach(tl => {
      const tm = timerOf(tl.tileId);
      const r = h('div', 'tmrow');
      r.innerHTML = `<span class="tmi">${esc(tl.label || tl.tileId)}</span>`;
      const sel = h('select', 'eds');
      [[0, t('deck.v17.timer.none')], ...TIMER_PRESETS.map(s => [s, t('deck.v17.timer.min', { n: Math.round(s / 60) })])].forEach(([v, l]) => {
        const o = h('option', null, esc(l)); o.value = String(v); if (tm && tm.sec === v) o.selected = true; sel.append(o);
      });
      sel.onchange = () => { timerArm(tl.tileId, Number(sel.value)); draw(); };
      const ctl = h('div', 'row');
      ctl.append(sel);
      if (tm) {
        const p = h('button', 'btn sm ghost', esc(tm.paused ? t('deck.v17.timer.resume') : t('deck.v17.timer.pause')));
        p.onclick = () => { timerToggle(tl.tileId); draw(); };
        const rs = h('button', 'btn sm ghost', esc(t('deck.v17.timer.reset')));
        rs.onclick = () => { timerReset(tl.tileId); draw(); };
        ctl.append(p, rs);
      }
      r.append(ctl); b.append(r);
    });
    b.append(h('p', 'note small', esc(t('deck.v17.timer.hint'))));
  };
  draw();
  return sheet(t('deck.v17.timer.title'), b);
}

// ───────────────────────── 11. click stats & heatmap ─────────────────────────
let statsSaveAt = 0;
function statsBump(tileId) {
  if (!tileId) return;
  const s = CFG.stats[tileId] || (CFG.stats[tileId] = { n: 0, last: 0 });
  s.n++; s.last = Date.now();
  if (Date.now() - statsSaveAt > 4000) { statsSaveAt = Date.now(); saveCfg(); }
  v17HeatMap();
}
function statsTop(n = 5) {
  const label = id => {
    for (const pg of pages()) { const tl = (pg.tiles || []).find(x => x.tileId === id); if (tl) return tl.label || tl.tileId; }
    return id;
  };
  return Object.entries(CFG.stats)
    .map(([tileId, s]) => ({ tileId, n: s.n || 0, last: s.last || 0 }))
    .sort((a, b) => b.n - a.n).slice(0, n).map(r => ({ ...r, label: label(r.tileId) }));
}
const statsTotal = () => Object.values(CFG.stats).reduce((n, s) => n + (s.n || 0), 0);
function v17HeatMap() {
  const on = !!CFG.heat;
  document.documentElement.classList.toggle('heat', on);
  if (!on) { for (const r of tileRegistry.values()) r.el.style.removeProperty('--heat'); return; }
  const max = Math.max(1, ...Object.values(CFG.stats).map(s => s.n || 0));
  for (const r of tileRegistry.values()) {
    const s = CFG.stats[r.tile.tileId];
    r.el.style.setProperty('--heat', clamp((s?.n || 0) / max, 0, 1).toFixed(2));
    r.el.dataset.hits = s ? String(s.n) : '';
  }
}
function openStats() {
  const b = h('div', 'stx');
  const draw = () => {
    b.innerHTML = '';
    const top = statsTop(5), total = statsTotal(), max = Math.max(1, ...top.map(x => x.n));
    const head = h('div', 'sthead');
    head.innerHTML = `<div><b>${total}</b><small>${esc(t('deck.v17.stats.total'))}</small></div>
      <div><b>${Object.keys(CFG.stats).length}</b><small>${esc(t('deck.v17.stats.buttons'))}</small></div>`;
    const list = h('div', 'stlist');
    if (!top.length) list.append(h('div', 'dim small', esc(t('deck.v17.stats.empty'))));
    top.forEach((x, i) => {
      const r = h('div', 'strow');
      r.innerHTML = `<span class="rank">${i + 1}</span><span class="slbl">${esc(x.label)}</span><span class="sbar"><i style="transform:scaleX(${(x.n / max).toFixed(3)})"></i></span><b>${x.n}</b>`;
      list.append(r);
    });
    const clr = h('button', 'btn danger', esc(t('deck.v17.stats.clear')));
    clr.onclick = async () => {
      if (!await dialog({ title: t('deck.v17.stats.clearTitle'), body: t('deck.v17.stats.clearBody'), okText: t('deck.v17.stats.clear'), danger: true })) return;
      CFG.stats = {}; saveCfg(); v17HeatMap(); draw();
    };
    b.append(head, list,
      row(t('deck.v17.stats.heat'), t('deck.v17.stats.heatHint'), sw(!!CFG.heat, v => { CFG.heat = v; saveCfg(); v17HeatMap(); draw(); })),
      clr);
  };
  draw();
  return sheet(t('deck.v17.stats.title'), b);
}

// ───────────────────────── 4. audio visualizer deck ─────────────────────────
const AV = { on: false, mode: 'idle', an: null, stream: null, gate: null, demoAt: 0, bands: { b: 0, m: 0, t: 0 }, tick: 0 };
function avStop() {
  clearInterval(AV.demoAt); AV.demoAt = 0;
  try { AV.stream?.getTracks().forEach(t => t.stop()); } catch { }
  AV.stream = null; AV.an = null; AV.gate = null;
  AV.mode = 'idle'; AV.bands = { b: 0, m: 0, t: 0 };
  v17SyncMeters();
}
/** Built-in beat: works everywhere (no PC, no microphone), so the deck can be demonstrated on its own. */
function avDemoGraph(c) {
  AV.gate = c.createGain(); AV.gate.gain.value = 1;          // the analysis bus
  AV.an = c.createAnalyser(); AV.an.fftSize = 256; AV.an.smoothingTimeConstant = .72;
  const mute = c.createGain(); mute.gain.value = .0001;      // inaudible output, but the graph is still pulled
  AV.gate.connect(AV.an); AV.an.connect(mute); mute.connect(c.destination);
  let step = 0;
  const kick = tt => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(120, tt); o.frequency.exponentialRampToValueAtTime(48, tt + .16);
    g.gain.setValueAtTime(.9, tt); g.gain.exponentialRampToValueAtTime(.001, tt + .22);
    o.connect(g).connect(AV.gate); o.start(tt); o.stop(tt + .24);
  };
  const hat = tt => {
    const len = Math.floor(c.sampleRate * .05), bb = c.createBuffer(1, len, c.sampleRate), d = bb.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const s = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
    s.buffer = bb; hp.type = 'highpass'; hp.frequency.value = 6500;
    g.gain.value = .5; s.connect(hp).connect(g).connect(AV.gate); s.start(tt);
  };
  clearInterval(AV.demoAt);
  AV.demoAt = setInterval(() => {
    if (!AV.an) return;
    const tt = c.currentTime;
    if (step % 4 === 0) kick(tt);
    hat(tt + .25); if (step % 2 === 0) hat(tt + .5);
    step++;
  }, 500);
}
async function avStart(source) {
  const src = ['pc', 'mic', 'demo'].includes(source) ? source : 'demo';
  avStop();
  CFG.audio.source = src; CFG.audio.on = true; saveCfg();
  AV.on = true;
  if (src === 'pc') { AV.mode = S.spectrum ? 'pc' : 'pc-wait'; v17SyncMeters(); return; }
  const c = sfxCtx();
  if (!c) { AV.mode = 'unavailable'; v17SyncMeters(); return; }
  if (c.state === 'suspended') await c.resume().catch(() => { });
  try {
    if (src === 'mic') {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no getUserMedia');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      AV.stream = stream;
      const node = c.createMediaStreamSource(stream);
      AV.an = c.createAnalyser(); AV.an.fftSize = 256; AV.an.smoothingTimeConstant = .7;
      node.connect(AV.an);
      AV.mode = 'mic';
    } else {
      avDemoGraph(c); AV.mode = 'demo';
    }
  } catch {
    // No WebView microphone (or the user declined): the native analyser may still be available, and the
    // built-in beat always is. Say which one is running instead of showing a dead meter.
    const native = await callAsync('fxMic', true);
    if (native?.ok) { AV.mode = 'native'; }
    else if (native?.error === 'permission') {
      const p = await callAsync('micPermission');
      if (p?.ok) { const again = await callAsync('fxMic', true); AV.mode = again?.ok ? 'native' : 'demo'; } else AV.mode = 'demo';
    } else AV.mode = 'demo';
    if (AV.mode === 'demo') avDemoGraph(c);
  }
  v17SyncMeters();
  toast(avModeText());
}
function avModeText() {
  return t({ pc: 'deck.v17.audio.mode.pc', 'pc-wait': 'deck.v17.audio.mode.pcWait', mic: 'deck.v17.audio.mode.mic', native: 'deck.v17.audio.mode.native', demo: 'deck.v17.audio.mode.demo', unavailable: 'deck.v17.audio.mode.unavailable' }[AV.mode] || 'deck.v17.audio.mode.idle');
}
function avBandsFromSpectrum(sp) {
  if (!sp || !sp.length) return { b: 0, m: 0, t: 0 };
  const n = sp.length, avg = (a, b) => { let s = 0, k = 0; for (let i = a; i < b && i < n; i++) { s += sp[i] || 0; k++; } return k ? s / k : 0; };
  return { b: avg(0, Math.max(2, Math.round(n * .18))), m: avg(Math.round(n * .18), Math.round(n * .55)), t: avg(Math.round(n * .55), n) };
}
function avBandsFromAnalyser() {
  if (!AV.an) return { b: 0, m: 0, t: 0 };
  const buf = new Uint8Array(AV.an.frequencyBinCount);
  AV.an.getByteFrequencyData(buf);
  const n = buf.length, avg = (a, b) => { let s = 0, k = 0; for (let i = a; i < b && i < n; i++) { s += buf[i]; k++; } return k ? (s / k) / 255 : 0; };
  return { b: avg(1, Math.max(3, Math.round(n * .12))), m: avg(Math.round(n * .12), Math.round(n * .45)), t: avg(Math.round(n * .45), n) };
}
(function avLoop() {
  const step = () => {
    AV.tick++;
    const every = fxMode() === 'zero' ? 6 : fxMode() === 'balanced' ? 2 : 1;
    if (AV.on && AV.tick % every === 0 && !document.hidden) {
      let bands;
      if (AV.mode === 'pc' || AV.mode === 'pc-wait') {
        if (S.spectrum) { AV.mode = 'pc'; bands = avBandsFromSpectrum(S.spectrum); } else bands = { b: 0, m: 0, t: 0 };
      } else if (AV.mode === 'native') {
        const lv = S.fxAudio?.level ?? 0, beat = S.fxAudio?.beat ? 1 : 0;
        bands = { b: clamp(lv * 1.2 + beat * .25, 0, 1), m: clamp(lv * .9, 0, 1), t: clamp((S.fxAudio?.peak ?? 0) * .8, 0, 1) };
      } else if (AV.an) bands = avBandsFromAnalyser();
      else bands = { b: 0, m: 0, t: 0 };
      const sm = AV.bands;
      AV.bands = { b: sm.b + (bands.b - sm.b) * .45, m: sm.m + (bands.m - sm.m) * .45, t: sm.t + (bands.t - sm.t) * .45 };
      v17SyncMeters();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})();
function v17SyncMeters() {
  const root = document.documentElement, b = AV.bands;
  root.style.setProperty('--vzb', b.b.toFixed(3));
  root.style.setProperty('--vzm', b.m.toFixed(3));
  root.style.setProperty('--vzt', b.t.toFixed(3));
  const on = AV.on && CFG.audio.on;
  root.classList.toggle('avon', !!on);
  if (!on) return;
  const meters = document.querySelectorAll('.tile.act .vz');
  for (let i = 0; i < meters.length; i++) {
    const m = meters[i], k = i % 3;
    m.style.setProperty('--b', (b.b * (k === 0 ? 1 : .45)).toFixed(3));
    m.style.setProperty('--m', (b.m * (k === 1 ? 1 : .45)).toFixed(3));
    m.style.setProperty('--t', (b.t * (k === 2 ? 1 : .45)).toFixed(3));
  }
}
function v17AddMeters() {
  for (const r of tileRegistry.values()) {
    if (r.tile.kind !== 'action') continue;
    if (!r.el.querySelector('.vz')) {
      const vz = h('div', 'vz', '<i></i><i></i><i></i>');
      vz.setAttribute('aria-hidden', 'true');
      r.el.append(vz);
    }
  }
  v17SyncMeters();
}
function openAudioDeck() {
  const b = h('div', 'av');
  const draw = () => {
    b.innerHTML = '';
    const st = h('div', 'avstate', esc(`${avModeText()} · ${CFG.audio.on ? t('deck.v17.audio.onState') : t('deck.v17.audio.offState')}`));
    const rows = h('div', 'avrows');
    [['b', t('deck.v17.audio.bass')], ['m', t('deck.v17.audio.mid')], ['t', t('deck.v17.audio.treble')]].forEach(([k, label]) => {
      const r = h('div', 'avrow');
      r.innerHTML = `<span>${esc(label)}</span><div class="avb"><i class="${k}"></i></div>`;
      rows.append(r);
    });
    b.append(st, rows,
      row(t('deck.v17.audio.source'), t('deck.v17.audio.sourceHint'),
        seg([['pc', t('deck.v17.audio.srcPc')], ['mic', t('deck.v17.audio.srcMic')], ['demo', t('deck.v17.audio.srcDemo')]], CFG.audio.source, v => { avStart(v).then(draw); })),
      row(t('deck.v17.audio.enable'), t('deck.v17.audio.enableHint'), sw(!!AV.on && !!CFG.audio.on, v => {
        CFG.audio.on = v; saveCfg();
        if (v) avStart(CFG.audio.source || 'demo').then(draw);
        else { AV.on = false; avStop(); document.documentElement.classList.remove('avon'); draw(); }
      })),
      h('p', 'note small', esc(t('deck.v17.audio.note'))));
    const paint = () => {
      if (!b.isConnected) { clearInterval(iv); return; }
      const s = AV.bands;
      rows.querySelector('.b').style.transform = `scaleX(${s.b.toFixed(3)})`;
      rows.querySelector('.m').style.transform = `scaleX(${s.m.toFixed(3)})`;
      rows.querySelector('.t').style.transform = `scaleX(${s.t.toFixed(3)})`;
    };
    const iv = setInterval(paint, fxMode() === 'zero' ? 180 : 60);
    paint();
  };
  draw();
  return sheet(t('deck.v17.audio.title'), b);
}

// ───────────────────────── 3 + 6. macro recorder / combo button ─────────────────────────
const MACRO_CAP = 45;                 // UI steps; each may add one delay step (the PC engine caps at 100)
const textCap = s => (String(s).length > 40 ? String(s).slice(0, 40) + '…' : String(s));
const keyCapOf = keys => (keys || []).map(k => `<b class="kc">${esc(k)}</b>`).join('');
function stepLabel(s) {
  if (s.kind === 'text') return `<span class="mt">“${esc(textCap(s.value))}”</span>`;
  if (s.kind === 'hotkey') return keyCapOf(s.keys);
  if (s.kind === 'delay') return `<span class="mdl">${icon('timer')}${esc(t('deck.v17.macro.delay'))}</span>`;
  return `<span class="ma">${esc(s.label || s.actionId)}</span>`;
}
/** Serializes a draft into a MacroDef the PC engine runs; typing/keys ride as inline actions. */
function macroToEngine(d) {
  const steps = [];
  for (const s of d.steps) {
    const delay = clamp(Math.round(s.delay || 0), 0, 600000);
    if (delay > 0) steps.push({ stepId: rid('s'), kind: 'delay', delayMs: delay });
    if (s.kind === 'delay') { if (!delay) steps.push({ stepId: rid('s'), kind: 'delay', delayMs: 500 }); continue; }
    if (s.kind === 'text') {
      steps.push({ stepId: rid('s'), kind: 'action', inline: { actionId: rid('a'), type: 'keyboard.text', name: textCap(s.value), args: { text: s.value }, enabled: true, riskClass: 'low', confirm: false, countdownSec: 0 } });
    } else if (s.kind === 'hotkey') {
      steps.push({ stepId: rid('s'), kind: 'action', inline: { actionId: rid('a'), type: 'keyboard.hotkey', name: (s.keys || []).join('+'), args: { keys: s.keys }, enabled: true, riskClass: 'low', confirm: false, countdownSec: 0 } });
    } else if (s.kind === 'action' && s.actionId) {
      steps.push({ stepId: rid('s'), kind: 'action', actionId: s.actionId });
    }
  }
  return { macroId: rid('m'), name: (d.name || t('deck.v17.macro.defaultName')).slice(0, 40), steps, timeoutSec: 300, allowLongRunning: false };
}
/** Free cell on the current page, else any page, else a new page — the button a macro gets. */
function v17PlaceButton(p, o) {
  const cellIn = pg => {
    for (let r = 0; r < pg.grid.rows; r++) for (let c = 0; c < pg.grid.columns; c++) {
      if (!(pg.tiles || []).some(x => x.row <= r && x.row + x.rowSpan > r && x.col <= c && x.col + x.colSpan > c)) return { r, c };
    }
    return null;
  };
  const order = [pages()[S.page]?.pageId].filter(Boolean).concat(p.pages.map(x => x.pageId));
  for (const pid of order) {
    const pg = p.pages.find(x => x.pageId === pid); if (!pg) continue;
    const cell = cellIn(pg); if (!cell) continue;
    pg.tiles.push({ tileId: rid('t'), kind: 'action', row: cell.r, col: cell.c, rowSpan: 1, colSpan: 1, label: o.label, iconRef: o.iconRef || 'builtin:star', style: o.accent ? { accent: o.accent } : {}, bindings: { tap: { actionId: o.actionId } } });
    return { pageId: pid, page: pg.name };
  }
  const pg = { pageId: rid('p'), name: o.pageName || t('deck.v17.macro.pageName'), order: p.pages.length, themeId: 'midnight-glass', grid: { columns: 5, rows: 3 }, tiles: [] };
  pg.tiles.push({ tileId: rid('t'), kind: 'action', row: 0, col: 0, rowSpan: 1, colSpan: 1, label: o.label, iconRef: o.iconRef || 'builtin:star', style: o.accent ? { accent: o.accent } : {}, bindings: { tap: { actionId: o.actionId } } });
  p.pages.push(pg);
  return { pageId: pg.pageId, page: pg.name };
}
async function macroCommit(d, attach, existing) {
  if (!S.profile) { toast(t('deck.v17.macro.needProfile'), 'warn'); return false; }
  if (!d.steps.length) { toast(t('deck.v17.macro.empty'), 'warn'); return false; }
  const p = JSON.parse(JSON.stringify(S.profile));
  let macroId;
  if (existing) {
    const old = p.macros.find(m => m.macroId === existing.macroId);
    if (old) { old.name = (d.name || old.name).slice(0, 40); old.steps = macroToEngine(d).steps; macroId = old.macroId; }
    else macroId = existing.macroId;
  } else {
    const macro = macroToEngine(d);
    macroId = macro.macroId;
    p.macros = [...(p.macros || []), macro];
  }
  const actionId = 'macro-' + macroId;
  if (!(p.actions || []).some(a => a.actionId === actionId)) {
    p.actions = [...(p.actions || []), { actionId, type: 'macro.run', name: (d.name || 'MACRO').slice(0, 40), args: { macroId }, enabled: true, riskClass: 'medium', confirm: false, countdownSec: 0 }];
  }
  const placed = attach ? v17PlaceButton(p, { label: (d.name || t('deck.v17.macro.defaultName')).slice(0, 18), iconRef: d.icon || 'builtin:record', accent: d.accent || '#b26bff', actionId }) : null;
  const r = await callAsync('profileEdit', p, S.profile.revision ?? -1, t('deck.v17.macro.note'));
  if (!r?.ok) {
    toast(t('deck.v17.macro.failed', { error: r?.error || (r?.issues || []).map(i => i.message || i).join(', ') }), 'warn');
    return false;
  }
  if (typeof r.revision === 'number') p.revision = r.revision;
  S.profile = p;
  buildDeck();
  toast(t(placed ? 'deck.v17.macro.saved' : 'deck.v17.macro.savedNoButton', { name: d.name || '' }));
  return true;
}
async function macroDelete(m) {
  if (!S.profile) return;
  const p = JSON.parse(JSON.stringify(S.profile));
  p.macros = (p.macros || []).filter(x => x.macroId !== m.macroId);
  const actionIds = new Set((p.actions || []).filter(a => a.type === 'macro.run' && a.args?.macroId === m.macroId).map(a => a.actionId));
  p.actions = (p.actions || []).filter(a => !actionIds.has(a.actionId));
  p.pages.forEach(pg => { pg.tiles = (pg.tiles || []).filter(tl => !Object.values(tl.bindings || {}).some(b => actionIds.has(b?.actionId))); });
  const r = await callAsync('profileEdit', p, S.profile.revision ?? -1, t('deck.v17.macro.deleteNote'));
  if (!r?.ok) { toast(t('deck.v17.macro.failed', { error: r?.error || '' }), 'warn'); return; }
  if (typeof r.revision === 'number') p.revision = r.revision;
  S.profile = p; buildDeck(); toast(t('deck.v17.macro.deleted', { name: m.name || m.macroId }));
}
function macroFromEngine(m) {
  const steps = [];
  for (const s of m.steps || []) {
    if (s.kind === 'delay') {
      if (steps.length) steps[steps.length - 1].delay = (steps[steps.length - 1].delay || 0) + (s.delayMs || 0);
      else steps.push({ kind: 'delay', delay: s.delayMs || 0 });
      continue;
    }
    if (s.kind === 'action') {
      const inl = s.inline;
      if (inl?.type === 'keyboard.text') steps.push({ kind: 'text', value: inl.args?.text || '', delay: 0 });
      else if (inl?.type === 'keyboard.hotkey') steps.push({ kind: 'hotkey', keys: inl.args?.keys || [], delay: 0 });
      else steps.push({ kind: 'action', actionId: s.actionId, label: s.actionId, delay: 0 });
    }
  }
  return { name: m.name, steps };
}
async function exportMacroJson(d) {
  const name = `tray-macro-${(d.name || 'macro').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 24) || 'macro'}.json`;
  const r = await callAsync('backupSave', JSON.stringify({ kind: 'traydeck.macro', schemaVersion: 1, exportedAt: new Date().toISOString(), name: d.name, steps: d.steps }, null, 2), name);
  if (r?.ok) toast(t('deck.v17.macro.exported', { name: r.name || name }));
  else toast(t('deck.backup.failed', { error: r?.error || '' }), 'warn');
}
async function importMacroJson(onText) {
  const r = await callAsync('backupOpen');
  if (r?.cancelled) return;
  if (!r?.ok || !r.text) { toast(t('deck.backup.openFailed', { error: r?.error || '' }), 'warn'); return; }
  onText(r.text);
}
function openMacroEditor(mode, draft, existing) {
  const d = draft;
  const b = h('div', 'mrec');
  let recording = false, lastAt = 0, buf = '', bufAt = 0, flushTimer = 0, previewTimer = 0, previewing = false;

  const nameInput = h('input', 'edin'); nameInput.id = 'mName'; nameInput.value = d.name || '';
  nameInput.oninput = () => { d.name = nameInput.value; };
  nameInput.placeholder = t('deck.v17.macro.namePh');
  b.append(h('label', 'edf', `<span>${esc(t('deck.v17.macro.name'))}</span>`), nameInput);

  const cap = h('div', 'mcap');
  const head = h('div', 'mcap-h');
  const recBtn = h('button', 'btn sm primary', icon('record') + t('deck.v17.macro.start'));
  recBtn.id = 'mRec';
  const cnt = h('span', 'mcount', '0');
  head.append(recBtn, h('span', 'sp'), cnt);
  const pad = h('textarea', 'mpad');
  pad.id = 'mPad';
  pad.setAttribute('autocapitalize', 'off');
  pad.setAttribute('autocorrect', 'off');
  pad.setAttribute('spellcheck', 'false');
  pad.setAttribute('rows', '3');
  pad.placeholder = t('deck.v17.macro.padPh');
  cap.append(head, pad, h('div', 'mhint', esc(t('deck.v17.macro.hint'))));
  if (mode === 'record') b.append(cap);

  const timeline = h('div', 'mtl');
  b.append(h('div', 'edf-h', esc(t('deck.v17.macro.timeline'))), timeline);

  const drawTimeline = () => {
    timeline.innerHTML = '';
    cnt.textContent = String(d.steps.length);
    if (!d.steps.length) { timeline.append(h('div', 'dim small', esc(t('deck.v17.macro.empty')))); return; }
    d.steps.forEach((s, i) => {
      const r = h('div', 'mrow');
      r.dataset.i = String(i);
      r.innerHTML = `<span class="mi">${i + 1}</span><span class="mk">${stepLabel(s)}</span>`;
      const delay = h('input', 'mdelay');
      delay.type = 'number'; delay.min = '0'; delay.step = '10'; delay.value = String(Math.round(s.delay || 0));
      delay.title = t('deck.v17.macro.delayTitle');
      delay.onchange = () => { s.delay = clamp(Number(delay.value) || 0, 0, 600000); };
      const ms = h('label', 'mms');
      ms.append(delay, h('span', null, ' ms'));
      const up = h('button', 'mi-b', icon('prev')); up.title = t('deck.v17.macro.up');
      up.onclick = () => { if (i === 0) return; [d.steps[i - 1], d.steps[i]] = [d.steps[i], d.steps[i - 1]]; drawTimeline(); };
      const dn = h('button', 'mi-b', icon('next')); dn.title = t('deck.v17.macro.down');
      dn.onclick = () => { if (i === d.steps.length - 1) return; [d.steps[i + 1], d.steps[i]] = [d.steps[i], d.steps[i + 1]]; drawTimeline(); };
      const del = h('button', 'mi-b danger', icon('x')); del.title = t('deck.v17.macro.remove');
      del.onclick = () => { d.steps.splice(i, 1); drawTimeline(); };
      if (s.kind === 'text') {
        const ed = h('input', 'mtx'); ed.value = s.value;
        ed.onchange = () => { s.value = ed.value; drawTimeline(); };
        r.querySelector('.mk').replaceWith(ed);
      }
      const tools = h('div', 'mtools'); tools.append(ms, up, dn, del);
      r.append(tools);
      timeline.append(r);
    });
  };

  // ── capture: text through `input` (so IME / Korean works) + keys through `keydown` ──
  let prevVal = '';
  const flushText = now => {
    if (!buf) return;
    if (d.steps.length < MACRO_CAP) {
      d.steps.push({ kind: 'text', value: buf, delay: Math.max(0, Math.round((bufAt || now) - (lastAt || bufAt))) });
      lastAt = now;
    }
    buf = ''; bufAt = 0;
    pad.value = ''; prevVal = '';        // the pad is a scratch buffer: each step starts clean
    drawTimeline();
  };
  const addKey = (keys, now) => {
    if (d.steps.length >= MACRO_CAP) { toast(t('deck.v17.macro.full', { cap: MACRO_CAP }), 'warn'); return; }
    const delay = Math.max(0, Math.round(now - (lastAt || now)));
    const prev = d.steps[d.steps.length - 1];
    // a held key repeats keydown; keep the first press only
    if (prev?.kind === 'hotkey' && delay < 30 && JSON.stringify(prev.keys) === JSON.stringify(keys)) return;
    d.steps.push({ kind: 'hotkey', keys, delay });
    lastAt = now; drawTimeline();
  };
  pad.addEventListener('input', () => {
    if (!recording) { pad.value = ''; prevVal = ''; return; }
    const now = performance.now(), v = pad.value;
    if (v.length > prevVal.length) { if (!buf) bufAt = now; buf += v.slice(prevVal.length); }
    else if (v.length < prevVal.length) { flushText(now); addKey(['BACKSPACE'], now); prevVal = pad.value; return; }
    prevVal = v;
    if (v.length > 120) { pad.value = ''; prevVal = ''; }   // the pad is a scratch buffer, not a document
    clearTimeout(flushTimer);
    if (buf) flushTimer = setTimeout(() => { flushText(performance.now()); }, 650);
  });
  pad.addEventListener('keydown', e => {
    if (!recording || e.isComposing || e.keyCode === 229) return;
    // Modifiers alone are not a step; the key they modify is recorded with them (Ctrl+Shift+P = one step).
    if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'OS', 'AltGraph', 'Dead', 'Unidentified'].includes(e.key)) return;
    if (e.key === ' ') {                                  // a space belongs to the text being typed
      if (!buf) bufAt = performance.now();
      return;                                             // the `input` handler adds it to the same text step
    }
    const mods = [];
    if (e.ctrlKey) mods.push('CTRL');
    if (e.altKey) mods.push('ALT');
    if (e.shiftKey) mods.push('SHIFT');
    if (e.metaKey) mods.push('WIN');
    const named = { Enter: 'ENTER', Tab: 'TAB', Escape: 'ESC', ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', Backspace: 'BACKSPACE', Delete: 'DELETE', Insert: 'INSERT', Home: 'HOME', End: 'END', PageUp: 'PAGEUP', PageDown: 'PAGEDOWN', F1: 'F1', F2: 'F2', F3: 'F3', F4: 'F4', F5: 'F5', F6: 'F6', F7: 'F7', F8: 'F8', F9: 'F9', F10: 'F10', F11: 'F11', F12: 'F12' }[e.key];
    if (!named && !mods.length) return;                    // plain characters arrive through `input`
    if (e.key === 'Backspace' && !mods.length) return;      // the `input` diff already records it
    e.preventDefault();
    const now = performance.now();
    flushText(now);
    addKey([...mods, named || (e.key.length === 1 ? e.key.toUpperCase() : e.key.toUpperCase())], now);
  });
  const setRecording = on => {
    recording = on;
    pad.readOnly = !on;
    recBtn.classList.toggle('rec', on);
    recBtn.innerHTML = on ? icon('pause') + t('deck.v17.macro.pause') : icon('record') + t('deck.v17.macro.start');
    cap.classList.toggle('on', on);
    if (on) { pad.value = ''; prevVal = ''; lastAt = performance.now(); pad.focus(); toast(t('deck.v17.macro.recording')); }
    else flushText(performance.now());
  };
  recBtn.onclick = () => setRecording(!recording);

  // ── extra steps: an action from this deck, or a plain delay ──
  const addWrap = h('div', 'madd');
  const sel = h('select', 'eds');
  const blank = h('option', null, esc(t('deck.v17.macro.addAction'))); blank.value = ''; sel.append(blank);
  (S.profile?.actions || []).slice(0, 200).forEach(a => { const o = h('option', null, esc(a.name || a.type)); o.value = a.actionId; sel.append(o); });
  sel.onchange = () => {
    const a = (S.profile?.actions || []).find(x => x.actionId === sel.value);
    if (!a) return;
    d.steps.push({ kind: 'action', actionId: a.actionId, label: a.name || a.type, delay: 120 });
    sel.value = ''; drawTimeline();
  };
  const addDelay = h('button', 'btn sm ghost', esc(t('deck.v17.macro.addDelay')));
  addDelay.onclick = () => { d.steps.push({ kind: 'delay', delay: 500 }); drawTimeline(); };
  addWrap.append(sel, addDelay);

  // ── preview: walks the timeline with the recorded delays, without executing anything ──
  const prevBtn = h('button', 'btn sm', icon('play') + t('deck.v17.macro.preview'));
  prevBtn.id = 'mPrev';
  prevBtn.onclick = () => {
    if (previewing) {
      clearTimeout(previewTimer); previewing = false; prevBtn.classList.remove('on');
      timeline.querySelectorAll('.mrow').forEach(r => r.classList.remove('on'));
      return;
    }
    if (!d.steps.length) return;
    previewing = true; prevBtn.classList.add('on');
    let i = 0;
    const step = () => {
      if (!previewing || !timeline.isConnected) return;
      if (i >= d.steps.length) {
        previewing = false; prevBtn.classList.remove('on');
        timeline.querySelectorAll('.mrow').forEach(r => r.classList.remove('on'));
        return;
      }
      const s = d.steps[i];
      timeline.querySelectorAll('.mrow').forEach(r => r.classList.toggle('on', Number(r.dataset.i) === i));
      timeline.querySelector(`.mrow[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' });
      keySound(s.kind === 'hotkey' ? 'long' : 'tap');
      const wait = clamp(s.delay || 220, 60, 4000);
      i++;
      previewTimer = setTimeout(step, wait);
    };
    step();
  };
  const foot = h('div', 'mfoot');
  const saveBtn = h('button', 'btn primary', esc(t('deck.v17.macro.save')));
  saveBtn.id = 'mSave';
  const stopAll = () => { clearTimeout(flushTimer); clearTimeout(previewTimer); previewing = false; setRecording(false); };
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    const ok = await macroCommit(d, true, existing);
    saveBtn.disabled = false;
    if (ok) { stopAll(); close(); }
  };
  const expBtn = h('button', 'btn sm ghost', esc(t('deck.v17.macro.export'))); expBtn.id = 'mExp';
  expBtn.onclick = () => exportMacroJson(d);
  const impBtn = h('button', 'btn sm ghost', esc(t('deck.v17.macro.import'))); impBtn.id = 'mImp';
  impBtn.onclick = () => importMacroJson(txt => {
    try {
      const doc = JSON.parse(txt);
      const src = doc?.steps ? doc : doc?.macro;
      if (!src?.steps) throw new Error('shape');
      d.name = String(src.name || d.name);
      d.steps = src.steps.map(s => ({ kind: ['text', 'hotkey', 'action', 'delay'].includes(s.kind) ? s.kind : 'text', value: s.value, keys: s.keys, actionId: s.actionId, label: s.label, delay: clamp(Number(s.delay) || 0, 0, 600000) })).slice(0, MACRO_CAP);
      nameInput.value = d.name; drawTimeline(); toast(t('deck.v17.macro.imported'));
    } catch { toast(t('deck.v17.macro.importFailed'), 'warn'); }
  });
  foot.append(prevBtn, expBtn, impBtn, h('span', 'sp'), saveBtn);
  b.append(addWrap, foot, h('p', 'note small', esc(t(mode === 'combo' ? 'deck.v17.combo.note' : 'deck.v17.macro.note2'))));

  const close = sheet(t(mode === 'combo' ? 'deck.v17.combo.title' : 'deck.v17.macro.recTitle'), b);
  drawTimeline();
  return close;
}
function openMacroStudio(mode) {
  const b = h('div', 'mstudio');
  const draw = () => {
    b.innerHTML = '';
    const macros = (S.profile?.macros || []);
    const list = h('div', 'mlist');
    if (!macros.length) list.append(h('div', 'dim small', esc(t('deck.v17.macro.none'))));
    macros.forEach(m => {
      const steps = (m.steps || []).length;
      const card = h('div', 'mcard');
      card.innerHTML = `<div class="mh"><b>${esc(m.name || m.macroId)}</b><span>${esc(t('deck.v17.macro.steps', { count: steps }))}</span></div>`;
      const row2 = h('div', 'row');
      const play = h('button', 'btn sm ghost', esc(t('deck.v17.macro.run')));
      play.onclick = () => {
        const tile = pages().flatMap(pg => pg.tiles).find(tl => Object.values(tl.bindings || {}).some(b => b?.actionId === 'macro-' + m.macroId));
        if (!tile) { toast(t('deck.v17.macro.noButton'), 'warn'); return; }
        if (EDIT.on) { toast(t('deck.v17.macro.inEdit'), 'warn'); return; }
        if (!S.link.canControl) { toast(t('deck.v17.macro.offline'), 'warn'); return; }
        call('invoke', tile.tileId, 'tap', false);
        toast(t('deck.v17.macro.running', { name: m.name || m.macroId }));
      };
      const edit = h('button', 'btn sm ghost', esc(t('deck.v17.macro.edit')));
      edit.onclick = () => { const d = macroFromEngine(m); closeStudio(); openMacroEditor('record', d, m); };
      const del = h('button', 'btn sm ghost danger', esc(t('deck.v17.macro.delete')));
      del.onclick = async () => {
        if (!await dialog({ title: t('deck.v17.macro.deleteTitle'), body: t('deck.v17.macro.deleteBody', { name: m.name || m.macroId }), okText: t('deck.v17.macro.delete'), danger: true })) return;
        await macroDelete(m);
        draw();
      };
      row2.append(play, edit, del);
      card.append(row2);
      list.append(card);
    });
    const newRec = h('button', 'btn primary', icon('record') + t('deck.v17.macro.newRec'));
    newRec.id = 'mNewRec';
    newRec.onclick = () => { closeStudio(); openMacroEditor('record', { name: t('deck.v17.macro.defaultName'), steps: [] }); };
    const newCombo = h('button', 'btn', icon('grid') + t('deck.v17.combo.new'));
    newCombo.id = 'mNewCombo';
    newCombo.onclick = () => { closeStudio(); openMacroEditor('combo', { name: t('deck.v17.combo.defaultName'), steps: [] }); };
    const newWrap = h('div', 'actions');
    newWrap.append(newRec, newCombo);
    b.append(newWrap, h('div', 'edf-h', esc(t('deck.v17.macro.savedList'))), list, h('p', 'note small', esc(t('deck.v17.macro.note'))));
  };
  draw();
  const closeStudio = sheet(t(mode === 'combo' ? 'deck.v17.combo.title' : 'deck.v17.macro.title'), b);
  return closeStudio;
}

// ───────────────────────── 10. QR deck share ─────────────────────────
const utf8B64 = str => { const bytes = new TextEncoder().encode(str); let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64Utf8 = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const arr = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) arr[i] = b.charCodeAt(i); return new TextDecoder().decode(arr); };
/** Compact share format (v2). Field names are short and defaults are omitted so a whole page still fits one QR. */
function packTile(tl) {
  const o = { r: tl.row, c: tl.col };
  if (tl.kind && tl.kind !== 'action') o.k = tl.kind;
  if (tl.rowSpan > 1) o.rs = tl.rowSpan;
  if (tl.colSpan > 1) o.cs = tl.colSpan;
  if (tl.label) o.l = tl.label;
  const icon = String(tl.iconRef || '').replace(/^builtin:/, '');
  if (icon && icon !== 'star') o.i = icon;
  const st = {};
  for (const [k, v] of Object.entries(tl.style || {})) {
    if (v == null || v === '') continue;
    if (k === 'imageOpacity' && v === 1) continue;
    if (k === 'fontScale' && v === 1) continue;
    if (k === 'animation' && v === 'default') continue;
    if (k === 'showLabel' && v === true) continue;
    st[k] = v;
  }
  if (Object.keys(st).length) o.st = st;
  const b = {};
  for (const [g, v] of Object.entries(tl.bindings || {})) if (v?.actionId) b[g] = v.actionId;
  if (Object.keys(b).length) o.b = b;
  if (tl.haptic) o.h = tl.haptic;
  if (tl.lock) o.y = tl.lock;
  if (tl.control) o.c = tl.control;
  if (tl.dashboard) o.d = tl.dashboard;
  if (tl.widget) o.w = tl.widget;
  if (tl.sensor) o.s = tl.sensor;
  if (tl.stateKey) o.q = tl.stateKey;
  return o;
}
function unpackTile(o) {
  const icon = o.i || 'star';
  const tl = {
    tileId: 'sh-' + Math.random().toString(36).slice(2, 9), kind: o.k || 'action', row: o.r | 0, col: o.c | 0,
    rowSpan: o.rs || 1, colSpan: o.cs || 1, label: o.l || '', iconRef: icon.includes(':') ? icon : 'builtin:' + icon,
    style: o.st || {}, bindings: {},
  };
  for (const [g, id] of Object.entries(o.b || {})) if (id) tl.bindings[g] = { actionId: id };
  if (o.h) tl.haptic = o.h;
  if (o.y) tl.lock = o.y;
  if (o.c) tl.control = o.c;
  if (o.d) tl.dashboard = o.d;
  if (o.w) tl.widget = o.w;
  if (o.s) tl.sensor = o.s;
  if (o.q) tl.stateKey = o.q;
  return tl;
}
function deckShareDoc(whole) {
  const pg = pages()[S.page];
  const pagesOut = whole ? (S.profile?.pages || []).slice() : (pg ? [pg] : []);
  const used = new Set();
  const pagesPacked = pagesOut.map(p => {
    const tiles = (p.tiles || []).map(tl => { const o = packTile(tl); for (const id of Object.values(o.b || {})) used.add(id); return o; });
    return { i: p.pageId, n: p.name || p.pageId, th: p.themeId, g: [p.grid.columns, p.grid.rows], t: tiles };
  });
  const acts = (S.profile?.actions || []).filter(a => used.has(a.actionId));
  const macros = (S.profile?.macros || []).filter(m => acts.some(a => a.type === 'macro.run' && a.args?.macroId === m.macroId));
  return {
    v: 2, k: 'traydeck.share', n: S.profile?.name || 'DECK', p: pagesPacked,
    a: acts.map(a => [a.actionId, a.type, a.name || '', a.args || {}]),
    m: macros.map(m => [m.macroId, m.name || '', m.steps || []]),
  };
}
/** v1 (older build) and v2 payloads both become the profile-shaped document the importer uses. */
function unpackShareDoc(d) {
  if (d?.v === 1 && Array.isArray(d.pages)) return d;
  if (d?.v !== 2 || !Array.isArray(d.p)) throw new Error('format');
  return {
    kind: 'traydeck.share', v: 2, name: d.n || 'DECK',
    pages: d.p.map(p => ({ pageId: p.i, name: p.n || p.i, order: 0, themeId: p.th || 'midnight-glass',
      grid: { columns: (p.g || [5, 3])[0], rows: (p.g || [5, 3])[1] }, tiles: (p.t || []).map(unpackTile) })),
    actions: (d.a || []).map(([actionId, type, name, args]) => ({ actionId, type, name, args: args || {}, enabled: true, riskClass: 'low', confirm: false, countdownSec: 0 })),
    macros: (d.m || []).map(([macroId, name, steps]) => ({ macroId, name, steps, timeoutSec: 300, allowLongRunning: false })),
  };
}
const b64urlOf = bytes => { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const bytesOfB64url = s => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
/** JSON -> deflate-raw -> base64url (`z1.`), or plain base64url (`j1.`) where CompressionStream is missing. */
async function sharePack(doc) {
  const json = JSON.stringify(doc);
  const bytes = new TextEncoder().encode(json);
  try {
    if (typeof CompressionStream === 'function') {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      const packed = new Uint8Array(await new Response(stream).arrayBuffer());
      return { doc, json, payload: 'z1.' + b64urlOf(packed), packed: packed.length };
    }
  } catch { }
  return { doc, json, payload: 'j1.' + b64urlOf(bytes), packed: bytes.length };
}
async function shareUnpack(text) {
  const raw = String(text || '').trim();
  if (raw.startsWith('{')) return JSON.parse(raw);
  if (raw.startsWith('z1.')) {
    const bytes = bytesOfB64url(raw.slice(3));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(new TextDecoder().decode(await new Response(stream).arrayBuffer()));
  }
  if (raw.startsWith('j1.')) return JSON.parse(new TextDecoder().decode(bytesOfB64url(raw.slice(3))));
  return JSON.parse(b64Utf8(raw));
}
/** Real QR (byte mode, ECC L) drawn straight into a canvas — the phone's camera reads it, nothing is uploaded. */
function drawQr(canvas, text) {
  if (!window.qrcode) return false;
  try {
    const qr = window.qrcode(0, 'L');
    qr.addData(text, 'Byte'); qr.make();
    const n = qr.getModuleCount(), quiet = 4;
    const scale = Math.max(2, Math.floor(560 / (n + quiet * 2)));
    const size = (n + quiet * 2) * scale;
    canvas.width = size; canvas.height = size;
    canvas.width = canvas.height = Math.max(size, 220);
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.fillStyle = '#000';
    const off = Math.floor((canvas.width - n * scale) / 2);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(off + c * scale, off + r * scale, scale, scale);
    return { size: canvas.width, modules: n };
  } catch { return false; }
}
/** Tap the QR → full-screen at the largest size the screen allows (a dense code needs the extra pixels). */
function showQrFull(text) {
  const scrim = h('div', 'qrfull');
  const canvas = h('canvas', 'qfull-img');
  const info = drawQr(canvas, text);
  const close = () => { scrim.remove(); setOverlay(-1); };
  scrim.onclick = close;
  scrim.append(canvas, h('div', 'qfull-hint', esc(t('deck.v17.share.closeHint'))));
  document.body.append(scrim); setOverlay(1);
  return info;
}
function openShare() {
  const b = h('div', 'share');
  let whole = false;
  const draw = async () => {
    b.innerHTML = `<div class="dim small">${esc(t('deck.v17.share.packing'))}</div>`;
    const { doc, json, payload } = await sharePack(deckShareDoc(whole));
    b.innerHTML = '';
    b.append(row(t('deck.v17.share.scope'), t('deck.v17.share.scopeHint'),
      seg([['page', t('deck.v17.share.scopePage')], ['deck', t('deck.v17.share.scopeDeck')]], whole ? 'deck' : 'page', v => { whole = v === 'deck'; draw(); })));
    const card = h('div', 'qcard');
    const canvas = h('canvas', 'qimg'); canvas.id = 'qimg';
    const ok = payload.length <= 2400 ? drawQr(canvas, payload) : false;
    const facts = h('div', 'qfacts');
    facts.innerHTML = `<b>${esc(t('deck.v17.share.pages', { count: doc.p.length }))}</b>
      <span>${esc(t('deck.v17.share.items', { actions: doc.a.length, macros: doc.m.length }))}</span>
      <span>${esc(t('deck.v17.share.size', { bytes: payload.length }))}</span>`;
    if (ok) {
      card.append(canvas, facts);
      canvas.onclick = () => showQrFull(payload);
      card.append(h('div', 'qhint', esc(t('deck.v17.share.tapHint'))));
      if (payload.length > 1500) card.append(h('div', 'qwarn', esc(t('deck.v17.share.tooBig'))));
    } else {
      card.append(h('div', 'qnone', icon('warn') + esc(t('deck.v17.share.noQr'))), facts);
    }
    const ta = h('textarea', 'qtext'); ta.id = 'qtext'; ta.value = payload; ta.readOnly = true;
    const acts = h('div', 'actions');
    const copy = h('button', 'btn ghost', esc(t('deck.v17.share.copy'))); copy.id = 'qCopy';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(payload); toast(t('deck.v17.share.copied')); }
      catch { ta.focus(); ta.select(); toast(t('deck.v17.share.copyManual'), 'warn'); }
    };
    const save = h('button', 'btn ghost', esc(t('deck.v17.share.file'))); save.id = 'qSave';
    save.onclick = async () => {
      const r = await callAsync('backupSave', JSON.stringify(doc, null, 2), `tray-deck-share-${new Date().toISOString().slice(0, 10)}.json`);
      if (r?.ok) toast(t('deck.v17.share.saved', { name: r.name || '' })); else toast(t('deck.backup.failed', { error: r?.error || '' }), 'warn');
    };
    acts.append(copy, save);
    b.append(card, acts, h('div', 'edf-h', esc(t('deck.v17.share.payload'))), ta, h('p', 'note small', esc(t('deck.v17.share.note'))));

    b.append(h('div', 'edf-h', esc(t('deck.v17.share.importTitle'))));
    const inp = h('textarea', 'qtext'); inp.id = 'qin'; inp.placeholder = t('deck.v17.share.importPh');
    const imp = h('button', 'btn primary', esc(t('deck.v17.share.import'))); imp.id = 'qImp';
    imp.onclick = async () => {
      let doc2 = null;
      try { doc2 = unpackShareDoc(await shareUnpack(inp.value)); } catch { toast(t('deck.v17.share.invalid'), 'warn'); return; }
      await shareImport(doc2);
    };
    b.append(inp, imp);
  };
  draw();
  return sheet(t('deck.v17.share.title'), b);
}
async function shareImport(doc) {
  if (!S.profile) return;
  const tiles = doc.pages.reduce((n, p) => n + (p.tiles?.length || 0), 0);
  if (!await dialog({ title: t('deck.v17.share.importTitle'), body: t('deck.v17.share.importBody', { name: doc.name || '', pages: doc.pages.length, tiles }), okText: t('deck.v17.share.import') })) return;
  const p = JSON.parse(JSON.stringify(S.profile));
  const actionIds = new Set((p.actions || []).map(a => a.actionId));
  (doc.actions || []).forEach(a => { if (a?.actionId && !actionIds.has(a.actionId)) { p.actions.push(a); actionIds.add(a.actionId); } });
  const macroIds = new Set((p.macros || []).map(m => m.macroId));
  (doc.macros || []).forEach(m => { if (m?.macroId && !macroIds.has(m.macroId)) { p.macros.push(m); macroIds.add(m.macroId); } });
  const used = new Set(p.pages.map(x => x.pageId));
  doc.pages.forEach(pg => {
    let id = pg.pageId, n = 1;
    while (used.has(id)) id = `${pg.pageId}-${n++}`;
    used.add(id);
    const tiles2 = (pg.tiles || []).map(tl => ({ ...tl, tileId: `${tl.tileId}-${Math.random().toString(36).slice(2, 6)}` }));
    p.pages.push({ ...pg, pageId: id, name: pg.name || id, order: p.pages.length, tiles: tiles2 });
  });
  const r = await callAsync('profileEdit', p, S.profile.revision ?? -1, t('deck.v17.share.importNote'));
  if (!r?.ok) { toast(t('deck.v17.share.importFailed', { error: r?.error || (r?.issues || []).map(i => i.message || i).slice(0, 3).join(', ') }), 'warn'); return; }
  if (typeof r.revision === 'number') p.revision = r.revision;
  S.profile = p; buildDeck(); toast(t('deck.v17.share.imported', { pages: doc.pages.length }));
}

// ───────────────────────── 5. web remote deck ─────────────────────────
let remoteEl = null;
function drawRemote() {
  if (!remoteEl) return;
  remoteEl.innerHTML = '';
  const info = call('info') || {};
  const url = (() => { try { const u = new URL(location.href); u.searchParams.set('mode', 'remote'); return u.toString(); } catch { return ''; } })();
  const head = h('div', 'rhead');
  const back = h('button', 'ibtn', icon('back')); back.id = 'rBack'; back.onclick = () => closeRemote();
  head.append(back, h('h2', null, esc(t('deck.v17.remote.title'))), h('span', 'sp'));
  const conn = h('div', 'rcard');
  conn.innerHTML = `<div class="rl">${icon('wifi')}<div><b>${esc(info.hostName || t('deck.v17.remote.noHost'))}</b>
      <small>${esc(info.addresses || '')}</small></div></div>
    <div class="rl">${icon('shield')}<div><b>${esc(t('deck.v17.remote.fingerprint'))}</b><small class="mono">${esc((info.fingerprint || '').slice(0, 24) || '—')}</small></div></div>
    <div class="rl">${icon('open')}<div><b>${esc(t('deck.v17.remote.url'))}</b><small class="mono rurl">${esc(url || '—')}</small></div></div>`;
  const copy = h('button', 'btn sm ghost', esc(t('deck.v17.remote.copy')));
  copy.onclick = async () => { try { await navigator.clipboard.writeText(url); toast(t('deck.v17.share.copied')); } catch { toast(t('deck.v17.remote.copyFailed'), 'warn'); } };
  conn.append(copy);
  remoteEl.append(head, conn);
  const grid = h('div', 'rgrid');
  (S.profile?.pages || []).slice().sort((a, b) => a.order - b.order).forEach(pg => {
    const card = h('div', 'rpage');
    card.innerHTML = `<div class="rp-h"><b>${esc(pg.name || pg.pageId)}</b><span>${pg.grid.columns}×${pg.grid.rows}</span></div>`;
    const btns = h('div', 'rbtns');
    const acts = (pg.tiles || []).filter(tl => tl.kind === 'action');
    if (!acts.length) btns.append(h('div', 'rp-empty', esc(t('deck.v17.remote.noButtons'))));
    acts.forEach(tl => {
      const chip = h('button', 'rbtn');
      chip.innerHTML = `${icon(tl.iconRef || 'star')}<span>${esc(tl.label || '')}</span>`;
      chip.onclick = () => remotePress(chip, tl);
      btns.append(chip);
    });
    card.append(btns); grid.append(card);
  });
  remoteEl.append(grid, h('p', 'note small', esc(t('deck.v17.remote.note'))));
}
function remotePress(chip, tile) {
  chip.classList.add('on');
  setTimeout(() => chip.classList.remove('on'), 260);
  keySound('tap'); call('haptic', 'tap');
  statsBump(tile.tileId);
  if (!S.link.canControl) { toast(t('deck.v17.remote.offline'), 'warn'); return; }
  call('invoke', tile.tileId, 'tap', false);
}
function openRemote() {
  if (!remoteEl) {
    remoteEl = h('div', 'screen rdeck hidden');
    remoteEl.id = 'remote';
    document.body.append(remoteEl);
  }
  remoteEl.classList.remove('hidden');
  drawRemote();
  call('setBackState', true);
}
function closeRemote() {
  remoteEl?.classList.add('hidden');
  call('setBackState', overlays > 0);
}

// ───────────────────────── 12. presentation remote (PPT) ─────────────────────────
const PRESET = [
  { id: 'prev', keys: ['LEFT'], icon: 'prev', accent: '#3fd6e0', labelKey: 'deck.v17.present.prev' },
  { id: 'next', keys: ['RIGHT'], icon: 'next', accent: '#5b8cff', labelKey: 'deck.v17.present.next' },
  { id: 'start', keys: ['F5'], icon: 'play', accent: '#37d58a', labelKey: 'deck.v17.present.start' },
  { id: 'end', keys: ['ESC'], icon: 'x', accent: '#ff5a64', labelKey: 'deck.v17.present.end' },
  { id: 'black', keys: ['B'], icon: 'monitor', accent: '#93a0bb', labelKey: 'deck.v17.present.black' },
  { id: 'white', keys: ['W'], icon: 'sun', accent: '#f3f6fc', labelKey: 'deck.v17.present.white' },
];
function presentTile(id) {
  const keys = PRESET.find(x => x.id === id)?.keys;
  if (!keys) return null;
  const act = (S.profile?.actions || []).find(a => a.type === 'keyboard.hotkey' && JSON.stringify(a.args?.keys || []) === JSON.stringify(keys));
  if (!act) return null;
  return pages().flatMap(pg => pg.tiles).find(tl => Object.values(tl.bindings || {}).some(b => b?.actionId === act.actionId)) || null;
}
async function ensurePresentPreset() {
  if (!S.profile) { toast(t('deck.v17.macro.needProfile'), 'warn'); return null; }
  const p = JSON.parse(JSON.stringify(S.profile));
  let page = p.pages.find(x => x.pageId === 'present');
  if (!page) {
    page = { pageId: 'present', name: t('deck.v17.present.pageName'), order: p.pages.length, themeId: 'midnight-glass', grid: { columns: 5, rows: 3 }, tiles: [] };
    p.pages.push(page);
  }
  page.tiles = page.tiles || [];
  let added = 0;
  PRESET.forEach((k, i) => {
    let act = (p.actions || []).find(a => a.type === 'keyboard.hotkey' && JSON.stringify(a.args?.keys || []) === JSON.stringify(k.keys));
    if (!act) {
      act = { actionId: 'ppt-' + k.id, type: 'keyboard.hotkey', name: t(k.labelKey), args: { keys: k.keys }, enabled: true, riskClass: 'low', confirm: false, countdownSec: 0 };
      p.actions.push(act);
    }
    if (page.tiles.some(tl => Object.values(tl.bindings || {}).some(b => b?.actionId === act.actionId))) return;
    const row = i % 3, col = Math.floor(i / 3) * 2;            // two columns of three bigh thumb buttons
    if (page.tiles.some(tl => tl.row < row + 1 && tl.row + tl.rowSpan > row && tl.col < col + 2 && tl.col + tl.colSpan > col)) return;
    page.tiles.push({ tileId: rid('t'), kind: 'action', row, col, rowSpan: 1, colSpan: 2, label: t(k.labelKey), iconRef: 'builtin:' + k.icon, style: { accent: k.accent }, bindings: { tap: { actionId: act.actionId } }, haptic: { pattern: 'light', intensity: .8 } });
    added++;
  });
  const r = await callAsync('profileEdit', p, S.profile.revision ?? -1, t('deck.v17.present.presetNote'));
  if (!r?.ok) { toast(t('deck.v17.macro.failed', { error: r?.error || (r?.issues || []).map(i => i.message || i).slice(0, 3).join(', ') }), 'warn'); return null; }
  if (typeof r.revision === 'number') p.revision = r.revision;
  S.profile = p; buildDeck(); drawPresent();
  toast(t('deck.v17.present.presetDone', { count: added }));
  return p;
}
let presentEl = null;
function presentPress(id) {
  const k = PRESET.find(x => x.id === id); if (!k) return;
  keySound('tap'); call('haptic', 'tap');
  if (!S.link.canControl) { toast(t('deck.v17.present.testMode')); return; }
  const tile = presentTile(id);
  if (!tile) { toast(t('deck.v17.present.noButton')); return; }
  call('invoke', tile.tileId, 'tap', false);
}
function drawPresentTimer(now) {
  if (!presentEl) return;
  const el = presentEl.querySelector('.timer b'); if (!el) return;
  const p = CFG.present;
  const left = p.startedAt ? Math.max(0, p.sec - Math.round((now - p.startedAt) / 1000)) : p.left;
  const ring = presentEl.querySelector('.timer i');
  if (ring) ring.style.transform = `scaleX(${(p.sec ? clamp(left / p.sec, 0, 1) : 0).toFixed(3)})`;
  el.textContent = mmss(left);
  el.classList.toggle('run', !!p.startedAt);
  el.classList.toggle('done', left === 0 && !!p.startedAt);
}
function openPresent() {
  if (!S.profile) return;
  if (!presentEl) { presentEl = h('div', 'screen ppt hidden'); presentEl.id = 'present'; document.body.append(presentEl); }
  presentEl.classList.remove('hidden');
  presentEl.innerHTML = '';
  const head = h('div', 'pph');
  const back = h('button', 'ibtn', icon('back')); back.id = 'ppBack';
  back.onclick = () => { presentEl.classList.add('hidden'); call('setBackState', overlays > 0); };
  const make = h('button', 'btn sm ghost', esc(t('deck.v17.present.makeDeck')));
  make.id = 'ppMake';
  make.onclick = () => ensurePresentPreset().then(() => drawPresent());
  head.append(back, h('h2', null, esc(t('deck.v17.present.title'))), h('span', 'sp'), make);
  const grid = h('div', 'ppgrid');
  PRESET.forEach(k => {
    const btn = h('button', 'ppbtn');
    btn.dataset.key = k.id;
    btn.style.setProperty('--pa', k.accent);
    btn.innerHTML = `<span class="pi">${icon(k.icon)}</span><b>${esc(t(k.labelKey))}</b><span class="pk">${esc((k.keys || []).join(' '))}</span>`;
    btn.onclick = () => { btn.classList.add('hit'); setTimeout(() => btn.classList.remove('hit'), 220); presentPress(k.id); };
    grid.append(btn);
  });
  const side = h('div', 'ppside');
  const timer = h('div', 'timer');
  timer.innerHTML = `<div class="tlbl">${esc(t('deck.v17.present.timer'))}</div><b>00:00</b><i></i>`;
  const tro = h('div', 'row');
  const startB = h('button', 'btn sm primary', esc(CFG.present.startedAt ? t('deck.v17.present.timerPause') : t('deck.v17.present.timerStart'))); startB.id = 'ppStart';
  startB.onclick = () => {
    const p = CFG.present;
    if (p.startedAt) { p.left = Math.max(0, p.sec - Math.round((Date.now() - p.startedAt) / 1000)); p.startedAt = 0; }
    else { p.left = p.sec; p.startedAt = Date.now(); }
    saveCfg(); drawPresentTimer(Date.now());
    startB.textContent = p.startedAt ? t('deck.v17.present.timerPause') : t('deck.v17.present.timerStart');
  };
  const resetB = h('button', 'btn sm ghost', esc(t('deck.v17.present.timerReset'))); resetB.id = 'ppReset';
  resetB.onclick = () => { CFG.present.startedAt = 0; CFG.present.left = CFG.present.sec; saveCfg(); drawPresentTimer(Date.now()); startB.textContent = t('deck.v17.present.timerStart'); };
  const minSel = h('select', 'eds'); minSel.id = 'ppMin';
  [5, 10, 15, 20, 30, 45, 60].forEach(m => { const o = h('option', null, `${m} ${t('deck.v17.timer.minShort')}`); o.value = String(m * 60); if (CFG.present.sec === m * 60) o.selected = true; minSel.append(o); });
  minSel.onchange = () => { CFG.present.sec = Number(minSel.value); CFG.present.startedAt = 0; CFG.present.left = CFG.present.sec; saveCfg(); drawPresentTimer(Date.now()); };
  tro.append(startB, resetB, minSel);
  timer.append(tro);
  const notes = h('div', 'notes');
  const nta = h('textarea', 'qtext'); nta.id = 'ppNotes'; nta.placeholder = t('deck.v17.present.notesPh'); nta.value = CFG.present.notes || '';
  nta.oninput = () => { CFG.present.notes = nta.value.slice(0, 4000); saveCfg(); };
  notes.append(h('div', 'tlbl', esc(t('deck.v17.present.notes'))), nta);
  side.append(timer, notes);
  presentEl.append(head, grid, side, h('p', 'note small', esc(t('deck.v17.present.note'))));
  call('setBackState', true);
  drawPresentTimer(Date.now());
}
function drawPresent() { if (presentEl && !presentEl.classList.contains('hidden')) openPresent(); }

// ───────────────────────── settings rows, tools, small sheets ─────────────────────────
const TOOLS = [
  ['pad', 'mouse', 'deck.v18.pad.title', () => v18().openTrackpad()],
  ['game', 'chart', 'deck.v18.game.title', () => v18().openGaming()],
  ['mixer', 'volume', 'deck.v18.mixer.title', () => v18().openMixer()],
  ['clip', 'copy', 'deck.v18.clip.title', () => v18().openClipboard()],
  ['view', 'monitor', 'deck.v18.view.title', () => v18().openMiniView()],
  ['auto', 'activity', 'deck.v17.auto.title', () => openAutoProfile()],
  ['macro', 'record', 'deck.v17.macro.title', () => openMacroStudio('record')],
  ['combo', 'grid', 'deck.v17.combo.title', () => openMacroStudio('combo')],
  ['audio', 'music', 'deck.v17.audio.title', () => openAudioDeck()],
  ['timer', 'timer', 'deck.v17.timer.title', () => openTimers()],
  ['remote', 'open', 'deck.v17.remote.title', () => openRemote()],
  ['qr', 'qr', 'deck.v17.share.title', () => openShare()],
  ['stats', 'chart', 'deck.v17.stats.title', () => openStats()],
  ['present', 'monitor', 'deck.v17.present.title', () => openPresent()],
  ['sound', 'volume', 'deck.v17.sound.title', () => openSound()],
  ['oled', 'moon', 'deck.v17.oled.title', () => openOled()],
  ['gn', 'moon', 'deck.v18.gn.title', () => v18().openGoodnight()],
  ['wol', 'power', 'deck.v18.wol.title', () => v18().openWol()],
  ['plug', 'star', 'deck.v18.plug.title', () => v18().openPlugins()],
];

// v2.0.0 surfaces live in v18.js; the module gets the page's own helpers so both stay one UI.
let V18 = null;
function v18() {
  if (V18) return V18;
  V18 = createV18({ h, esc, clamp, call, callAsync, t, icon, sheet, dialog, toast, S, pages, goTo, goToId, resubscribe, fmt, CFG, saveCfg, autoMatch, openAutoProfile, lang });
  return V18;
}
function v17Settings(b, clos) {
  const fxRow = row(t('deck.v17.fx.title'), t('deck.v17.fx.hint'),
    seg([['high', t('deck.v17.fx.high')], ['balanced', t('deck.v17.fx.balanced')], ['zero', t('deck.v17.fx.zero')]], fxMode(), v => setFxMode(v)));
  const live = h('span', 'fxlive'); live.id = 'fxNow'; live.textContent = `${fxLabel()} · ${fpsText()}`;
  fxRow.querySelector('small')?.append(live);
  const wrap = h('div', 'toolwrap');
  wrap.append(h('div', 'edf-h', esc(t('deck.v17.tools'))));
  const grid = h('div', 'tools');
  TOOLS.forEach(([id, ic, key, fn]) => {
    const btn = h('button', 'tool'); btn.id = 'tool-' + id;
    btn.innerHTML = `${icon(ic)}<span>${esc(t(key))}</span>`;
    btn.onclick = () => { try { clos?.(); } catch { } fn(); };
    grid.append(btn);
  });
  wrap.append(grid);
  b.append(fxRow, wrap);
  const iv = setInterval(() => {
    if (!live.isConnected) { clearInterval(iv); return; }
    live.textContent = `${fxLabel()} · ${fpsText()}`;
  }, 900);
}
function openSound() {
  const b = h('div');
  const draw = () => {
    b.innerHTML = '';
    const vol = Object.assign(h('input', 'hstr'), { type: 'range', min: 0, max: 100, step: 5, value: Math.round((CFG.soundVol ?? .5) * 100), style: 'width:150px' });
    vol.oninput = () => setSoundVol(vol.value / 100);
    vol.onchange = () => keySound('tap');
    const test = h('button', 'btn sm', esc(t('deck.v17.sound.test')));
    test.onclick = () => keySound('tap');
    b.append(
      row(t('deck.v17.sound.pack'), t('deck.v17.sound.packHint'), seg([['off', t('deck.v17.sound.off')], ['blue', t('deck.v17.sound.blue')], ['synth', t('deck.v17.sound.synth')], ['retro', t('deck.v17.sound.retro')]], CFG.sound || 'off', v => { setSoundPack(v); })),
      row(t('deck.v17.sound.vol'), null, vol),
      test,
      h('p', 'note small', esc(t('deck.v17.sound.note'))));
  };
  draw();
  return sheet(t('deck.v17.sound.title'), b);
}
function openOled() {
  const b = h('div');
  const draw = () => {
    b.innerHTML = '';
    const state = h('span'); state.id = 'oledNow'; state.textContent = applyOled() ? t('deck.v17.oled.onNow') : t('deck.v17.oled.offNow');
    const a = Object.assign(h('input', 'edin'), { type: 'time', value: CFG.oledStart }); a.id = 'oledA';
    a.onchange = () => setOledAuto(CFG.oledAuto, a.value);
    const z = Object.assign(h('input', 'edin'), { type: 'time', value: CFG.oledEnd }); z.id = 'oledZ';
    z.onchange = () => setOledAuto(CFG.oledAuto, null, z.value);
    b.append(
      row(t('deck.v17.oled.enable'), t('deck.v17.oled.enableHint'), sw(!!CFG.oled, v => { setOled(v); if (v) setOledAuto(false); draw(); })),
      row(t('deck.v17.oled.auto'), state, sw(!!CFG.oledAuto, v => { setOledAuto(v); draw(); })),
      row(t('deck.v17.oled.window'), t('deck.v17.oled.windowHint'), (() => { const w = h('div', 'row', ''); w.style.gap = '6px'; w.append(a, z); return w; })()),
      h('p', 'note small', esc(t('deck.v17.oled.note'))));
  };
  draw();
  return sheet(t('deck.v17.oled.title'), b);
}

// ───────────────────────── boot / tick ─────────────────────────
function initV17() {
  applyV17Look();
  v18().init();
  if (CFG.audio.on) avStart(CFG.audio.source || 'demo');
  v17Timers();
  if (CFG.heat) v17HeatMap();
  paintAutoChip();
  autoPollAt = 0;
  setInterval(() => { if (CFG.oledAuto) applyOled(); }, 60000);
  setInterval(() => {
    v17Timers();
    if (presentEl && !presentEl.classList.contains('hidden')) drawPresentTimer(Date.now());
    if (CFG.auto.on && !document.hidden && !S.ambient) autoProfileTick(Date.now());
    paintAutoChip();
  }, 1000);
  try {
    if (new URLSearchParams(location.search).get('mode') === 'remote') openRemote();
  } catch { }
}
function v17AfterBuild() {
  v17Timers();
  v17AddMeters();
  v17HeatMap();
  v18().afterBuild();
  if (remoteEl && !remoteEl.classList.contains('hidden')) drawRemote();
  if (presentEl && !presentEl.classList.contains('hidden')) drawPresent();
  paintAutoChip();
}

// ───────────────────────── boot ─────────────────────────
// First run: no stored choice and no ?lang override → ask for the language before anything else.
// setLang() stores the choice and reloads, so the whole UI comes up in the picked language.
function firstRunLanguage() {
  const forced = (() => { try { return new URLSearchParams(location.search).get('lang'); } catch { return null; } })();
  if (langChoice() || forced) return false;
  const ov = h('div', 'scrim lang-onboard');
  ov.style.zIndex = '60'; // above the splash (z-index 50): the picker is the very first thing shown
  const box = h('div', 'dialog glass');
  box.innerHTML = `<h3>${t('deck.lang.title')}</h3><p>${t('deck.lang.body')}</p>`;
  const list = h('div');
  list.style.cssText = 'display:grid;gap:10px;margin-top:6px';
  for (const l of ['ko', 'en', 'ja', 'zh-CN']) {
    const b = h('button', 'btn' + (l === lang ? ' primary' : ''), langName(l));
    b.onclick = () => {
      try { localStorage.setItem('tray.deck.lang', l); } catch {}
      try { call('setPref', 'lang', l); } catch {}
      ov.remove();
      if (l === lang) { bootAfterLanguage(); return; }
      setLang(l);
    };
    list.append(b);
  }
  box.append(list); ov.append(box); document.body.append(ov);
  return true;
}

function boot() {
  if (firstRunLanguage()) return; // the reload after a pick starts the app normally
  bootAfterLanguage();
}

function bootAfterLanguage() {
  const init = call('ready');
  S.version = init?.version || '';
  S.bundle = init?.bundle || null;
  S.nativeVersion = S.version;
  if (init?.formFactor === 'phone') { PHONE = true; document.documentElement.classList.add('phone'); }
  if (init) {
    Object.assign(S.prefs, init.prefs || {});
    S.link = init.link || S.link; S.catalog = init.catalog || {}; S.appState = init.appState; S.media = init.media; S.device = init.device || {};
    S.profile = init.profile || null;
  }
  applyMotion();
  // 60 fps budget: the saved choice first, then real measurements decide between quality and eco.
  PERF.mode = S.prefs.perf || S.profile?.settings?.performance || 'auto';
  PERF.level = PERF.mode === 'eco' ? 'eco' : 'hi';
  applyPerf(); startPerfWatch();
  initV17();
  setTimeout(() => {
    $('#splash').classList.add('out'); setTimeout(() => $('#splash').remove(), 700);
    if (S.profile) buildDeck(); else onLink(null);
    maybePatchNotes();
    // The bundle the page was loaded from reports health only after the deck actually painted — that is what makes
    // the OTA switch permanent instead of the next start rolling it back.
    const bv = (() => { try { return new URLSearchParams(location.search).get('bundle') || ''; } catch { return ''; } })();
    if (bv) call('bundleHealthy', bv);
  }, document.documentElement.classList.contains('rm') ? 150 : 1500);
}
boot();
