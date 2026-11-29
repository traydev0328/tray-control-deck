// In-app update (v1.5.0): banner + modal + settings card.
// The page cannot reach the network (CSP connect-src 'none'), so the engine fetches the manifest
// (GET https://tray-control-deck.pages.dev/api/version), downloads the file and checks its SHA-256.
// This module only shows what the engine reports back — nothing here invents a version or a hash.
import { E, S, h, ic, btn, field, toggle, seg, toast, modal, info, ask, bytes, onEngine, t, tn } from './core.js';

const DISMISS_KEY = 'tray.studio.updateDismissed';
let last = null;          // UpdateCheckResult from the engine
let progress = null;      // { percent, fileName }
let dismissed = (() => { try { return localStorage.getItem(DISMISS_KEY) || ''; } catch { return ''; } })();

const target = () => last?.target || null;
const other = () => last?.otherEdition || null;
const edLabel = e => (e && (e.edition === 'en' || /_EN\./.test(e.fileName) || /_EN$/.test((e.fileName || '').replace(/\.[a-z]+$/i, ''))))
  ? t('studio.update.editionEn') : t('studio.update.editionKo');

/** Which edition this Studio build should offer by default (Korean unless the UI language is English). */
function preferredEdition() { return (S.info?.lang || document.documentElement.lang) === 'en' ? 'en' : 'ko'; }

export async function checkForUpdate(force = false) {
  try {
    last = await E('update.check', { force });
    paintBanner();
    return last;
  } catch (e) { console.warn('update.check', e); return null; }
}

function bannerEl() { return document.getElementById('updateBanner'); }

export function paintBanner() {
  const el = bannerEl();
  if (!el) return;
  const show = !!(last?.ok && last?.available) && dismissed !== (last?.latest || '');
  el.classList.toggle('hidden', !show);
  el.innerHTML = '';
  if (!show) return;
  el.append(
    h('span', { class: 'ub-ic' }, ic('download')),
    h('div', { class: 'ub-tx' },
      h('strong', null, t('studio.update.availableTitle', { version: last.latest ?? '' })),
      h('small', null, t('studio.update.availableBody', { current: last.current ?? '', latest: last.latest ?? '' }))),
    h('div', { class: 'ub-act' },
      btn(t('studio.update.whatsNew'), () => openReleaseNotes(), { cls: 'sm ghost' }),
      btn(t('studio.update.updateNow'), () => openUpdateDialog(), { cls: 'sm primary', icon: 'download' }),
      btn('', () => { dismissed = last?.latest || ''; try { localStorage.setItem(DISMISS_KEY, dismissed); } catch { } paintBanner(); }, { cls: 'sm icon ghost', icon: 'x', tip: t('studio.update.later') })),
  );
}

async function openReleaseNotes() {
  const url = last?.releaseNotesUrl || last?.releaseUrl;
  if (!url) return;
  await E('update.openPage', { url }).catch(() => null);
}

export function onProgress(p) {
  progress = p;
  const bar = document.querySelector('#updateDlg .uprog i');
  const txt = document.querySelector('#updateDlg .uprog span');
  if (bar) bar.style.width = (p.percent || 0) + '%';
  if (txt) txt.textContent = t('studio.update.downloading', { percent: p.percent ?? 0, name: p.fileName ?? '' });
}

/** Banner wiring: engine events + one quiet check shortly after the Studio connects. */
export function initUpdate() {
  paintBanner();
  onEngine('update.available', b => { last = b; paintBanner(); });
  onEngine('update.progress', b => onProgress(b));
  setTimeout(() => checkForUpdate(false), 2500);
}

/** The update dialog: edition choice, size, SHA-256, download → verify → install. */
export async function openUpdateDialog(edition = preferredEdition()) {
  if (!last) last = await checkForUpdate(true);
  if (!last?.ok) {
    await info(t('studio.update.checkFailed'), (typeof last?.error === 'string' ? last.error : t('studio.update.offline')), { icon: 'warn', danger: true });
    return;
  }
  const pick = { edition };
  const pickT = e => e ? (e.id === last.target?.id ? target() : e) : null;
  const shown = () => (pick.edition === 'en' ? (target()?.edition === 'en' ? target() : other()) || target() : (target()?.edition === 'en' ? other() : null) || target());
  const box = h('div', { id: 'updateDlg' });
  const infoBox = h('div', { class: 'uinfo' });
  const fill = () => {
    infoBox.innerHTML = '';
    const g = shown();
    infoBox.append(
      h('dl', { class: 'kv' },
        h('dt', null, t('studio.update.installed')), h('dd', null, last.current || ''),
        h('dt', null, t('studio.update.latest')), h('dd', null, last.latest || ''),
        g ? h('dt', null, t('studio.update.file')) : null, g ? h('dd', null, g.fileName || '') : null,
        g ? h('dt', null, t('studio.update.size')) : null, g ? h('dd', null, g.size ? bytes(g.size) : '—') : null,
        g ? h('dt', null, 'SHA-256') : null, g ? h('dd', { class: 'mono tiny', style: { wordBreak: 'break-all' } }, g.sha256 || '—') : null),
      h('div', { class: 'dim small', style: { marginTop: '8px' } }, t('studio.update.verifyHint')),
      h('div', { class: 'uprog' }, h('i'), h('span', null, '')));
  };
  box.append(
    h('p', { class: 'sub' }, t('studio.update.body')),
    field(t('studio.update.edition'), seg([['ko', t('studio.update.editionKo')], ['en', t('studio.update.editionEn')]], pick.edition, v => { pick.edition = v; fill(); })),
    infoBox);
  fill();
  const res = await modal({
    title: t('studio.update.dialogTitle', { version: last.latest ?? '' }), body: box, icon: 'download', wide: true, cancelValue: 'cancel',
    buttons: [
      { label: t('studio.update.releasePage'), value: 'page', cls: 'ghost' },
      { label: t('studio.update.downloadAndInstall'), value: 'go', cls: 'primary' },
    ],
  });
  if (res === 'page') { await openReleaseNotes(); return; }
  if (res !== 'go') return;
  await runDownload(pick.edition);
}

async function runDownload(edition) {
  const file = edition === 'en' ? (target()?.edition === 'en' ? target() : other()) : (target()?.edition === 'en' ? other() : target());
  if (!file) { toast(t('studio.update.noFile'), 'err'); return; }
  const id = 'd-' + Date.now();
  const bar = h('i'), label = h('span', null, t('studio.update.starting'));
  const body = h('div', { class: 'uprog' }, bar, label);
  toast(t('studio.update.downloading', { percent: 0, name: file.fileName }), 'info', 6000);
  // Progress comes from the engine's update.progress events; the promise settles when the file is verified.
  const watcher = onEngine('update.progress', b => { bar.style.width = (b.percent || 0) + '%'; label.textContent = t('studio.update.downloading', { percent: b.percent ?? 0, name: b.fileName ?? file.fileName }); });
  let r = null;
  try { r = await E('update.download', { edition, id }, 600000); }
  catch (e) { watcher(); toast(e.message || String(e), 'err', 7000); return; }
  watcher();
  if (!r?.ok) { toast(t('studio.update.failed', { error: r?.error || '' }), 'err', 8000); return; }
  bar.style.width = '100%';
  const companions = Array.isArray(r.files) ? r.files.filter(f => f.platform !== 'Windows') : [];
  const ok = await modal({
    title: t('studio.update.verifiedTitle'), icon: 'check',
    msg: t('studio.update.verifiedBody', { name: r.fileName || file.fileName, sha: (r.sha256 || '').slice(0, 16) })
      + (companions.length ? '\n' + t('studio.update.companionCached', { count: companions.length }) : (Array.isArray(r.files) ? '\n' + t('studio.update.companionNone') : '')),
    body: h('div', { class: 'dim small mono', style: { wordBreak: 'break-all' } }, r.path || ''),
    cancelValue: false, buttons: [{ label: t('studio.update.installNow'), value: true, cls: 'primary' }],
  });
  if (!ok) { toast(t('studio.update.savedTo', { path: r.path || '' }), 'info', 8000); return; }
  const ins = await E('update.install', { path: r.path }, 120000).catch(e => ({ ok: false, error: e.message }));
  if (ins?.ok) toast(t('studio.update.installerStarted'), 'ok', 8000);
  else toast(t('studio.update.failed', { error: ins?.error || '' }), 'err', 8000);
}

/** Settings card: manual check, auto-check, current/last state. */
export function updateCard() {
  const box = h('div');
  const cacheBox = h('div', { class: 'cachebox' });
  const paint = () => {
    box.innerHTML = '';
    box.append(
      h('dl', { class: 'kv' },
        h('dt', null, t('studio.update.installed')), h('dd', null, last?.current || (S.status?.version ?? '—')),
        h('dt', null, t('studio.update.latest')), h('dd', null, last?.latest || '—'),
        h('dt', null, t('studio.update.checked')), h('dd', null, last?.checkedAt ? new Date(last.checkedAt).toLocaleString() : '—'),
        last?.error ? h('dt', null, '⚠') : null, last?.error ? h('dd', { style: { color: 'var(--bad)' } }, String(last.error)) : null),
      cacheBox,
      h('div', { class: 'row', style: { marginTop: '10px', gap: '8px' } },
        btn(t('studio.update.checkNow'), async () => { const r = await checkForUpdate(true); paint(); toast(r?.available ? t('studio.update.availableShort', { version: r.latest }) : t('studio.update.upToDate'), r?.available ? 'info' : 'ok'); }, { icon: 'refresh' }),
        last?.available ? btn(t('studio.update.updateNow'), () => openUpdateDialog(), { cls: 'primary', icon: 'download' }) : null,
        btn(t('studio.update.releasePage'), () => openReleaseNotes(), { cls: 'ghost' })));
  };
  const paintCache = async () => {
    cacheBox.innerHTML = '';
    let list = [];
    try { list = (await E('update.cache')) || []; } catch { }
    cacheBox.append(h('div', { class: 'dim small', style: { marginTop: '12px' } }, t('studio.update.cacheTitle')));
    if (!list.length) { cacheBox.append(h('div', { class: 'dim small' }, t('studio.update.cacheEmpty'))); return; }
    for (const p of list) cacheBox.append(h('div', { class: 'mono tiny', style: { marginTop: '4px' } },
      `${p.platform === 'Windows' ? 'PC' : 'Android'} · ${p.edition} · ${p.version} · ${p.fileName} · ${bytes(p.size)}${p.exists ? '' : ' ⚠'}`));
  };
  paint(); paintCache();
  const tgl = h('div');
  E('settings.get', { key: 'update.autoCheck' }).then(v => {
    tgl.append(toggle(t('studio.update.autoCheck'), v !== false, async x => { await E('settings.set', { key: 'update.autoCheck', value: x }); }));
  }).catch(() => { });
  setTimeout(paint, 1200);
  return h('div', null, tgl, box);
}


/**
 * v1.6.0 OTA web bundle card: the PC-side half of the hot-update centre. It shows which bundle the engine serves,
 * offers check / apply / roll back, and opens the same patch-notes overlay the tablet shows. The engine does the
 * download + SHA-256 verification + atomic switch (BundleManager); this card never touches files itself.
 */
export function bundleCard() {
  const box = h('div');
  const paint = async () => {
    box.innerHTML = '';
    let state = null, offer = null;
    try { state = await E('bundle.status'); } catch { }
    try { offer = await E('bundle.check', { force: false }); } catch { }
    const active = state?.activeVersion || t('deck.bundle.builtin');
    box.append(h('dl', { class: 'kv' },
      h('dt', null, t('deck.bundle.installed', { version: active })),
      h('dt', null, t('deck.bundle.native', { version: state?.nativeVersion ?? S.status?.version ?? '—' })),
      h('dt', null, t('deck.update.latest')), h('dd', null, offer?.version || '—'),
      state?.previousVersion ? h('dt', null, t('deck.bundle.step.activate')) : null,
      state?.previousVersion ? h('dd', null, state.previousVersion) : null,
      offer?.requiresNativeUpdate ? h('dt', null, '⚠') : null,
      offer?.requiresNativeUpdate ? h('dd', { style: { color: 'var(--warn)' } }, t('deck.bundle.needsAppBody', { version: offer.minNativeVersion || '' })) : null,
      state?.healthy === false ? h('dt', null, '⚠') : null,
      state?.healthy === false ? h('dd', { style: { color: 'var(--warn)' } }, t('deck.bundle.note.2')) : null));
    const row = h('div', { class: 'row', style: { marginTop: '10px', gap: '8px' } });
    row.append(btn(t('deck.bundle.check'), async () => {
      const r = await E('bundle.check', { force: true }).catch(e => ({ ok: false, error: e.message }));
      toast(r?.ok ? (r.available ? t('deck.bundle.available', { version: r.version }) : t('deck.bundle.upToDate')) : t('deck.bundle.failed', { error: r?.error || '' }), r?.ok ? 'ok' : 'err');
      paint();
    }, { icon: 'refresh' }));
    row.append(btn(t('deck.bundle.apply'), async () => {
      if (!await ask(t('deck.bundle.title'), t('deck.bundle.body'), { icon: 'download' })) return;
      toast(t('deck.bundle.step.download'), 'info', 4000);
      const r = await E('bundle.apply', null, 300000).catch(e => ({ ok: false, error: e.message }));
      if (r?.ok) {
        toast(t('deck.bundle.ready', { version: r.version || '' }), 'ok', 9000);
        window.showPatchNotesAgain?.();
        paint();
      } else toast(t('deck.bundle.failed', { error: r?.error || '' }), 'err', 9000);
    }, { cls: 'primary', icon: 'download' }));
    if (state?.previousVersion) {
      row.append(btn(t('deck.backup.restore'), async () => {
        if (!await ask(t('deck.bundle.title'), t('deck.bundle.readyBody'), { icon: 'warn' })) return;
        const r = await E('bundle.rollback', { reason: 'studio' }).catch(e => ({ ok: false, error: e.message }));
        toast(r?.ok ? t('deck.bundle.upToDate') : t('deck.bundle.failed', { error: r?.error || '' }), r?.ok ? 'ok' : 'err');
        paint();
      }, { cls: 'ghost', icon: 'back' }));
    }
    box.append(row);
    if (state?.installed?.length) {
      box.append(h('div', { class: 'dim small', style: { marginTop: '10px' } }, '—'));
      for (const b of state.installed) box.append(h('div', { class: 'mono tiny', style: { marginTop: '2px' } }, `v${b.version} · ${bytes(b.bytes || 0)}${b.active ? ' ●' : ''}`));
    }
  };
  paint();
  return h('div', null, box);
}
