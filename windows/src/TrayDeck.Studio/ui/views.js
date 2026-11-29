// Studio views (everything except the deck editor). Live data comes only from the Engine; nothing here is simulated.
import { S, doc, E, T, host, h, ic, svg, btn, card, cardH, row, field, text, num, select, toggle, color, seg, dim, toast, ask, info, modal, keepFocus,
  mk, newId, addTile, actionFor, assetUrl, refreshCache, bytes, fmtValue, statusText, hhmmss, ymdhm, stamp, countTo, sparkPath,
  t, tn, locale, fmtDateTime, langChoice, setLang } from './core.js';
import { updateCard, bundleCard } from './update.js';

const go = k => window.studioNavigate(k);
const head = (eyebrow, title, sub, ...right) => h('div', { class: 'page-head' }, h('div', null, h('div', { class: 'eyebrow' }, eyebrow), h('h1', null, title), sub ? h('p', null, sub) : null), right.length ? h('div', { class: 'row' }, ...right) : null);
const stagger = (...kids) => { const w = h('div', { class: 'stagger' }); kids.flat().forEach((k, i) => { if (!k) return; k.style?.setProperty('--i', i); w.append(k); }); return w; };
const P = () => doc.P;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sevClass = s => /err|crit|fail/i.test(s || '') ? 'error' : /warn/i.test(s || '') ? 'warn' : '';

// ════════════════════════ HOME ════════════════════════
function sparkCard(label, iconName, colorVar) {
  const val = h('div', { class: 'val' }, '—'), sp = svg(`<svg class="spark" viewBox="0 0 200 54" preserveAspectRatio="none"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path class="a"/><path class="l"/></svg>`);
  const sub = h('div', { class: 'dim tiny' }, '');
  const c = h('div', { class: 'card hover stat', style: { '--c': `var(${colorVar})`, color: `var(${colorVar})` } }, h('div', { class: 'lbl', style: { color: 'var(--dim)' } }, ic(iconName), label), h('div', { style: { color: 'var(--text)' } }, val), sp, sub);
  const hist = [];
  return {
    el: c,
    push(v, unit, st, note) {
      hist.push(st === 'OK' ? v : null); if (hist.length > 60) hist.shift();
      if (st === 'OK') { val.className = 'val'; const small = h('small', null, unit === '%' ? '%' : unit); val.textContent = ''; const n = h('span'); val.append(n, small); countTo(n, v, x => unit === '%' ? x.toFixed(1) : fmtValue(x, '').trim()); }
      else { val.className = 'val na'; val.textContent = st ? statusText(st) : t('studio.home.noSensor'); }
      const { l, a } = sparkPath(hist, 200, 54, 0, unit === '%' ? 100 : null);
      sp.querySelector('.l').setAttribute('d', l); sp.querySelector('.a').setAttribute('d', a);
      sub.textContent = note || '';
    },
  };
}
async function HomeView(root, scope) {
  const st0 = await E('status.get');
  const ids = { cpu: 'cpu.usage.total', mem: 'mem.load', gpu: (S.sensors.find(s => /^gpu\..*\.load$/.test(s.id))?.id) || 'gpu.nv.0.load' };
  const cpu = sparkCard(t('studio.home.cpuUsage'), 'chip', '--accent'), mem = sparkCard(t('studio.home.memory'), 'database', '--accent2'), gpu = sparkCard(t('studio.home.gpuUsage'), 'monitor', '--accent3');
  const tabletsVal = h('div', { class: 'val' }, '0'), tabletsSub = h('div', { class: 'dim tiny' });
  const tablets = h('div', { class: 'card hover stat' }, h('div', { class: 'lbl' }, ic('tablet'), t('studio.home.connectedTablets')), tabletsVal, h('div', { style: { height: '54px', display: 'flex', alignItems: 'flex-end' } }, btn(t('studio.home.connectADevice'), () => go('connect'), { cls: 'sm primary', icon: 'qr' })), tabletsSub);
  const engineKv = h('dl', { class: 'kv' }), devList = h('div', { class: 'list' }), provs = h('div', { class: 'pills' }), tl = h('div', { class: 'timeline' });
  const heroInfo = h('div', { class: 'dim', style: { marginTop: '4px' } });
  const hour = new Date().getHours();
  const hero = h('div', { class: 'card hero-main' }, h('div', { class: 'eyebrow' }, 'TRAY CONTROL DECK'),
    h('h1', null, hour < 6 ? t('studio.home.upLateGoodToSeeYou') : hour < 12 ? t('studio.home.goodMorning') : hour < 18 ? t('studio.home.goodAfternoon') : t('studio.home.goodEvening')),
    h('div', { class: 'dim' }, t('studio.home.yourPCAndTabletTalkDirectlyOver')), heroInfo,
    h('div', { class: 'hero-tiles' }, ['play', 'volume', 'chip', 'gamepad', 'globe', 'record', 'moon', 'zap'].map((n, i) => h('b', { style: { '--i': i } }, ic(n)))),
    h('div', { class: 'row', style: { marginTop: '20px' } }, btn(t('studio.shared.editDeck'), () => go('editor'), { cls: 'primary', icon: 'grid' }), btn(t('studio.shared.buttonLibrary'), () => go('library'), { icon: 'layers' })));
  root.append(head('OVERVIEW', t('studio.shared.homeConnection'), null),
    stagger(h('div', { class: 'hero' }, hero, h('div', { class: 'card' }, h('h3', null, ic('activity'), t('studio.home.engine')), engineKv)),
      h('div', { class: 'grid g4' }, cpu.el, mem.el, gpu.el, tablets),
      h('div', { class: 'grid g2', style: { marginTop: '14px' } },
        h('div', { class: 'card' }, h('h3', null, ic('tablet'), t('studio.home.tabletSessions')), devList),
        h('div', { class: 'card' }, h('h3', null, ic('chip'), t('studio.home.sensorProviderStatus')), h('p', { class: 'sub' }, t('studio.home.valuesThatAreNotSupportedAreShown')), provs)),
      h('div', { class: 'card', style: { marginTop: '14px' } }, h('h3', null, ic('list'), t('studio.home.recentActivityEvents')), tl)));

  scope.timer(async () => {
    const st = await E('status.get');
    engineKv.innerHTML = '';
    const kv = (k, v) => engineKv.append(h('dt', null, k), h('dd', null, v));
    kv(t('studio.home.version'), t('studio.home.vProtocolV', { version: st.version, protocol: st.protocol })); kv(t('studio.home.host'), t('studio.home.port', { host: st.hostName, port: st.port })); kv(t('studio.home.lanAddress'), (st.addresses || []).join(', ') || '—');
    kv(t('studio.home.remoteControl'), st.remotePaused ? t('studio.home.paused') : t('studio.home.active')); kv(t('studio.shared.automation'), st.automationPaused ? t('studio.home.paused') : t('studio.home.active'));
    kv(t('studio.home.activeProfile'), `${st.activeName} · r${st.revision}`); kv(t('studio.home.currentPage'), `${st.currentPage ?? '—'}${st.manualPinned ? ' ' + t('studio.home.manualPinned') : ''}`);
    if (st.serverError) engineKv.append(h('dt', null, '⚠'), h('dd', { style: { color: 'var(--bad)' } }, st.serverError));
    heroInfo.textContent = t('studio.home.appliedRConnected', { name: st.activeName, revision: st.revision, count: (st.sessions || []).length });
    const ses = st.sessions || [];
    countTo(tabletsVal, ses.length);
    tabletsSub.textContent = ses.length ? ses.map(s => s.name).join(', ') : t('studio.home.noTabletsConnected');
    devList.innerHTML = '';
    if (!ses.length) devList.append(h('div', { class: 'empty' }, ic('tablet'), t('studio.home.noTabletIsConnectedOpenTheTablet')));
    ses.forEach((s, i) => devList.append(h('div', { class: 'devcard', style: { '--i': i } }, h('span', { class: 'dv on' }), h('div', { class: 'tx', style: { flex: 1 } },
      h('strong', null, `${s.name}`), h('div', { class: 'dim small' }, t('studio.home.rttMsP95RPage', { address: s.address, rtt: num1(s.rttMedian), p95: num1(s.rttP95), revision: s.ackRevision, page: s.page ?? '—' })),
      h('div', { class: 'dim small' }, s.deviceState?.charging
        ? t('studio.home.batteryCharging', { battery: s.deviceState?.battery ?? '—' })
        : t('studio.home.battery', { battery: s.deviceState?.battery ?? '—' }))))));
  }, 2000);
  scope.timer(async () => {
    const snap = await E('sensors.snapshot', { ids: [ids.cpu, ids.mem, ids.gpu] });
    const by = Object.fromEntries((snap?.sensors || []).map(s => [s.id, s]));
    const put = (card, id) => { const s = by[id]; card.push(s?.v, '%', s?.status, s?.status && s.status !== 'OK' ? s.reason || id : id); };
    put(cpu, ids.cpu); put(mem, ids.mem); put(gpu, ids.gpu);
  }, 1500);
  scope.timer(async () => {
    const health = await E('sensors.health');
    provs.innerHTML = '';
    for (const p of health || []) provs.append(h('span', { class: 'pill', title: p.message || '' }, ic(p.ok ? 'ok' : 'fail'), t('studio.home.text', { provider: p.provider, count: p.sensorCount })));
    const audit = await E('audit.recent', { n: 14 });
    tl.innerHTML = '';
    (audit || []).forEach((a, i) => tl.append(h('div', { class: 'tl', style: { '--i': i } }, h('time', null, hhmmss(a.ts)), h('i', { class: sevClass(a.severity) }), h('span', null, h('b', null, a.category), `${a.code} ${a.details ?? ''}`))));
    if (!audit?.length) tl.append(dim(t('studio.home.noEventsRecordedYet')));
  }, 5000);
}
const num1 = v => v == null ? '—' : Number(v).toFixed(1);

// ════════════════════════ LIBRARY ════════════════════════
const PRESETS = [
  [t('studio.library.browser'), 'url.open', { url: 'https://www.google.com/' }, 'globe'], [t('studio.library.fileExplorer'), 'app.launch', { path: 'explorer.exe' }, 'folder'],
  [t('studio.library.windowsSettings'), 'url.open', { url: 'ms-settings:' }, 'settings'], [t('studio.library.taskManager'), 'app.launch', { path: 'taskmgr.exe' }, 'activity'],
  [t('studio.library.terminal'), 'app.launch', { path: 'wt.exe', fallback: 'cmd.exe' }, 'terminal'], ['YouTube', 'url.open', { url: 'https://www.youtube.com/' }, 'youtube'],
  ['Spotify', 'url.open', { url: 'spotify:', fallbackUrl: 'https://open.spotify.com/' }, 'music'], [t('studio.library.calculator'), 'app.launch', { path: 'calc.exe' }, 'app'],
  [t('studio.library.screenshot'), 'system.screenshot', {}, 'camera'], [t('studio.library.mute'), 'audio.master.mute', { mode: 'toggle' }, 'mute'], [t('studio.library.playPause'), 'media.toggle', {}, 'play'],
  [t('studio.library.lockPC'), 'pc.lock', {}, 'lock'], ['Game Bar', 'keyboard.hotkey', { keys: ['WIN', 'G'] }, 'gamepad'], [t('studio.library.obsRecording'), 'obs.record', { mode: 'toggle' }, 'record'],
];
function addButton(name, type, args, iconRef, imageHash) {
  addTile({ kind: 'action', label: name, iconRef, style: { imageHash, imageMode: 'icon' } }, actionFor(type, name, args));
}
async function LibraryView(root, scope) {
  let apps = (await E('apps.list')) || [];
  await refreshCache().catch(() => { });
  const picked = new Set();
  const list = h('div', { class: 'list scrollbox', style: { '--h': '520px', padding: '8px' } });
  const search = text('', () => { }, { placeholder: t('studio.library.searchAppName') }); search.addEventListener('input', () => fill());
  const count = h('span', { class: 'dim small' });
  const fill = () => {
    list.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    const shown = apps.filter(a => !q || a.name.toLowerCase().includes(q));
    count.textContent = t('studio.library.shownSelected', { shown: shown.length, picked: picked.size });
    if (!shown.length) list.append(h('div', { class: 'empty' }, ic('search'), apps.length ? t('studio.library.noResults') : t('studio.library.pressSearchAppsToFindTheApps')));
    for (const a of shown.slice(0, 500)) {
      const key = a.launchTarget;
      const li = h('div', { class: 'li' + (picked.has(key) ? ' sel' : '') + (a.installed ? '' : ' off') }, h('span', { class: 'check' }),
        h('span', { class: 'ic' }, a.iconHash ? h('img', { src: assetUrl(a.iconHash), alt: '', loading: 'lazy' }) : ic('app')),
        h('span', { class: 'tx' }, h('strong', null, a.name), h('small', null, `${a.launchType} · ${a.launchTarget}${a.installed ? '' : ' · ' + t('studio.media.notInstalled')}`)));
      li.onclick = () => { picked.has(key) ? picked.delete(key) : picked.add(key); li.classList.toggle('sel'); count.textContent = t('studio.library.shownSelected', { shown: shown.length, picked: picked.size }); };
      list.append(li);
    }
  };
  const presetGrid = h('div', { class: 'grid gauto', style: { '--min': '150px' } }, PRESETS.map(([name, type, args, iconName], i) =>
    h('button', { class: 'card hover', style: { padding: '16px', textAlign: 'left', '--i': i }, onclick: () => { addButton(name, type, structuredClone(args), 'builtin:' + iconName, null); toast(t('studio.library.addedTheButtonPressApplyToTablet', { name: name }), 'ok'); } },
      h('div', { class: 'li', style: { padding: 0, background: 'none', pointerEvents: 'none' } }, h('span', { class: 'ic' }, ic(iconName)), h('span', { class: 'tx' }, h('strong', null, name), h('small', null, type))))));
  root.append(head('LIBRARY', t('studio.shared.buttonLibrary'), t('studio.library.addedToAFreeCellOnThe')),
    stagger(cardH(t('studio.library.basicButtons'), 'star', t('studio.library.oneClickToAdd'), presetGrid),
      cardH(t('studio.library.installedApps'), 'app', t('studio.library.foundFromStartMenuShortcutsAndRegistered'),
        h('div', { class: 'row', style: { marginBottom: '10px' } },
          btn(t('studio.library.searchAppsRefresh'), async () => { apps = (await E('apps.scan', null, 120000)) || []; await refreshCache().catch(() => { }); fill(); toast(t('studio.library.appsFound', { count: apps.length }), 'ok'); }, { cls: 'primary', icon: 'search' }),
          h('div', { class: 'search', style: { width: '280px' } }, ic('search'), search),
          btn(t('studio.library.createButtonsFromSelectedApps'), () => {
            const sel = apps.filter(a => picked.has(a.launchTarget));
            if (!sel.length) return info(t('studio.library.createButtons'), t('studio.library.selectAtLeastOneApp'), { icon: 'warn' });
            for (const a of sel) addButton(a.name, 'app.launch', a.launchType === 'aumid' ? { aumid: a.launchTarget } : { path: a.launchTarget }, a.iconHash ? null : 'builtin:app', a.iconHash || null);
            picked.clear(); fill();
            toast(t('studio.library.createdButtonsPressApplyToTabletTo', { count: sel.length }), 'ok');
          }, { icon: 'plus' }), count), list)));
  fill();
}

// ════════════════════════ SENSORS ════════════════════════
async function SensorsView(root, scope) {
  const cat = await E('sensors.catalog');
  const all = (cat?.sensors || []).map(s => ({ id: s.id, name: s.name, group: s.group, unit: s.unit, status: s.status, reason: s.reason }));
  let recorded = new Set((await E('sensors.recorded.get')) || []);
  let selId = null;
  const cells = new Map();
  const tbody = h('tbody');
  const search = text('', () => { }, { placeholder: t('studio.sensors.idOrName') }); search.addEventListener('input', () => fill());
  const chartTitle = dim(t('studio.sensors.selectASensorToSeeTheLast'));
  const chart = h('div');
  const helper = dim('');
  const fill = () => {
    tbody.innerHTML = ''; cells.clear();
    const q = search.value.trim().toLowerCase();
    const groups = {};
    for (const c of all) if (!q || c.id.toLowerCase().includes(q) || (c.name || '').toLowerCase().includes(q)) (groups[c.group] ||= []).push(c);
    for (const g of Object.keys(groups).sort()) {
      tbody.append(h('tr', { class: 'grp' }, h('td', { colspan: 3 }, g)));
      for (const c of groups[g].sort((a, b) => a.id.localeCompare(b.id)).slice(0, 400)) {
        const v = h('td', { class: 'v na' }, '…'); cells.set(c.id, v);
        const tr = h('tr', { class: 'r' + (c.id === selId ? ' on' : '') }, v, h('td', null, recorded.has(c.id) ? h('span', { class: 'rec', title: t('studio.sensors.recording') }) : null, c.name), h('td', { class: 'dim tiny mono' }, c.id + (c.reason ? ' · ' + c.reason : '')));
        tr.onclick = () => { selId = c.id; tbody.querySelectorAll('tr.on').forEach(x => x.classList.remove('on')); tr.classList.add('on'); drawHistory(); };
        tbody.append(tr);
      }
    }
  };
  const need = () => { if (!selId) { info(t('studio.ambient.sensors'), t('studio.sensors.selectASensor'), { icon: 'warn' }); return false; } return true; };
  root.append(head('TELEMETRY', t('studio.ambient.sensors'), t('studio.sensors.onlyValuesReadFromRealHardwareAre', { count: all.length })),
    stagger(h('div', { class: 'card' },
      h('div', { class: 'row', style: { marginBottom: '12px' } }, h('div', { class: 'search', style: { width: '260px' } }, ic('search'), search),
        btn(t('studio.sensors.createSensorTile'), () => {
          if (!need()) return; const c = all.find(x => x.id === selId);
          addTile({ kind: 'sensor', label: c.name.slice(0, 24), iconRef: 'builtin:chip', sensor: mk.sensor({ sensorIds: [c.id], display: c.unit === '%' ? 'gauge' : 'line', min: c.unit === '%' ? 0 : null, max: c.unit === '%' ? 100 : null, decimals: ['°C', 'W'].includes(c.unit) ? 0 : 1 }) });
          toast(t('studio.sensors.addedASensorTileToTheCurrent'), 'ok');
        }, { cls: 'primary', icon: 'plus' }),
        btn(t('studio.sensors.turnRecordingOnOff'), async () => { if (!need()) return; recorded.has(selId) ? recorded.delete(selId) : recorded.add(selId); await E('sensors.recorded.set', { ids: [...recorded] }); fill(); }, { icon: 'record' }),
        btn(t('studio.sensors.exportCSV24Hours'), async () => {
          if (!need()) return; const path = await host('dialog.save', { fileName: `${selId}_${stamp()}.csv`, filter: 'CSV|*.csv' }); if (!path) return;
          const n = await E('sensors.exportCsv', { sensorId: selId, path }); toast(t('studio.sensors.savedRowsGapsBetweenRecordsAreMarked', { count: n }), 'ok');
        }, { icon: 'download' })),
      h('div', { class: 'scrollbox', style: { '--h': '470px' } }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, t('studio.macros.value')), h('th', null, t('studio.shared.name')), h('th', null, 'ID'))), tbody))),
      cardH(t('studio.sensors.history'), 'activity', null, chartTitle, chart),
      cardH(t('studio.sensors.elevatedSensorHelperOptional'), 'shield', t('studio.sensors.cpuPackageTemperatureAndPowerBoardFan'),
        helper, row(btn(t('studio.sensors.installStartHelperUAC'), () => helperOp(false), { cls: 'primary', icon: 'shield' }), btn(t('studio.sensors.removeHelper'), () => helperOp(true), { cls: 'danger', icon: 'trash' })))));
  async function helperOp(remove) {
    const r = await T('helper.install', { remove }, 60000);
    info(t('studio.sensors.sensorHelper'), r === true ? t('studio.sensors.doneTheSensorListRefreshesInA') : t('studio.sensors.cancelledOrFailedForExampleADeclined'), { icon: r === true ? 'check' : 'warn' });
    refreshHelper();
  }
  async function refreshHelper() { const hs = await E('helper.status').catch(() => null); helper.textContent = hs ? t('studio.sensors.installedRunning', { installed: hs.installed ? t('common.yes') : t('common.no'), running: hs.running ? t('common.yes') : t('common.no') }) : ''; }
  async function drawHistory() {
    chart.innerHTML = '';
    const raw = (await E('sensors.history', { sensorId: selId })) || [];
    const pts = raw.map(p => ({ ts: p[0], v: p[1] }));
    chartTitle.textContent = pts.length === 0 ? t('studio.sensors.noHistoryYetUseTurnRecordingOn', { sensor: selId }) : t('studio.sensors.samplesInTheLastHourGapsAre', { sensor: selId, count: pts.length });
    if (pts.length < 2) return;
    const vals = pts.filter(p => p.v != null).map(p => p.v); if (!vals.length) return;
    const W = 1000, H = 200, t0 = pts[0].ts, t1 = pts[pts.length - 1].ts, lo = Math.min(0, ...vals), hi0 = Math.max(...vals), hi = hi0 <= lo ? lo + 1 : hi0 * 1.05;
    let d = '', area = '', segPts = [], prev = 0;
    const flush = () => { if (segPts.length > 1) { d += 'M' + segPts.join('L'); area += `M${segPts[0].split(',')[0]},${H}L${segPts.join('L')}L${segPts[segPts.length - 1].split(',')[0]},${H}Z`; } segPts = []; };
    for (const { ts, v } of pts) { if (v == null || ts - prev > 3000) flush(); prev = ts; if (v == null) continue; segPts.push(`${((ts - t0) / Math.max(1, t1 - t0) * W).toFixed(1)},${(H - (v - lo) / (hi - lo) * (H - 10) - 5).toFixed(1)}`); }
    flush();
    const unit = all.find(x => x.id === selId)?.unit || '';
    const el = svg(`<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".45"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
      ${[0.25, 0.5, 0.75].map(k => `<line class="gl" x1="0" x2="${W}" y1="${H * k}" y2="${H * k}"/>`).join('')}<path class="ar" d="${area}"/><path class="ln draw" d="${d}"/></svg>`);
    chart.append(el, h('div', { class: 'row between dim tiny mono' }, h('span', null, new Date(t0).toLocaleTimeString(locale(), { hour12: false })), h('span', null, `max ${fmtValue(hi0, unit)} · min ${fmtValue(Math.min(...vals), unit)}`), h('span', null, new Date(t1).toLocaleTimeString(locale(), { hour12: false }))));
    const ln = el.querySelector('.ln'); ln.style.setProperty('--len', Math.ceil(ln.getTotalLength?.() || 3000));
  }
  fill(); refreshHelper();
  scope.timer(async () => {
    if (!cells.size) return;
    const snap = await E('sensors.snapshot', { ids: [...cells.keys()].slice(0, 600) });
    for (const s of snap?.sensors || []) {
      const cell = cells.get(s.id); if (!cell) continue;
      const unit = all.find(c => c.id === s.id)?.unit || '';
      const val = s.status === 'OK' ? fmtValue(s.v, unit) : statusText(s.status);
      if (cell.textContent !== val) { cell.textContent = val; cell.className = 'v' + (s.status === 'OK' ? ' flash' : ' na'); }
    }
  }, 1000);
}

// ════════════════════════ MEDIA ════════════════════════
async function MediaView(root, scope) {
  const grid = h('div', { class: 'grid gauto', style: { '--min': '250px' } });
  const fill = async () => {
    await refreshCache();
    grid.innerHTML = '';
    if (!S.assets.length) grid.append(h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, ic('image'), t('studio.media.noFilesImportedYetUseImportFiles')));
    S.assets.forEach((a, i) => {
      const isImg = a.mime.startsWith('image/'), isVid = a.mime.startsWith('video/'), isAud = a.mime.startsWith('audio/');
      const thumb = h('div', { class: 'thumb' }, h('span', { class: 'kind' }, isVid ? t('studio.media.video') : isAud ? t('studio.media.audio') : a.mime === 'image/gif' ? 'GIF' : a.mime === 'image/svg+xml' ? 'SVG' : t('studio.media.image')));
      if (isImg) thumb.prepend(h('img', { src: assetUrl(a.hash), alt: '', loading: 'lazy' }));
      else if (isVid) { const v = h('video', { src: assetUrl(a.hash) + '#t=0.5', muted: true, loop: true, preload: 'metadata', playsInline: true }); thumb.prepend(v); thumb.onmouseenter = () => v.play().catch(() => { }); thumb.onmouseleave = () => v.pause(); }
      else thumb.prepend(ic('music', 'big'));
      const base = a.name.replace(/\.[^.]+$/, '');
      const acts = h('div', { class: 'row', style: { marginTop: '10px' } });
      if (isVid) acts.append(
        btn(t('studio.media.tabletVideoTile'), () => { addTile({ kind: 'video', label: base, media: mk.media({ assetHash: a.hash, mode: 'tileLoop' }) }); toast(t('studio.media.addedAVideoTile'), 'ok'); }, { cls: 'xs', icon: 'tablet' }),
        btn(t('studio.media.playOnPCButton'), () => pcPlay(a), { cls: 'xs', icon: 'monitor' }));
      if (isImg) acts.append(btn(t('studio.media.imageButton'), () => { addTile({ kind: 'image', label: '', style: { imageHash: a.hash, imageMode: 'fill', showLabel: false } }); toast(t('studio.media.addedAnImageTile'), 'ok'); }, { cls: 'xs', icon: 'image' }));
      acts.append(btn('', async () => {
        const used = await E('assets.usage', { hash: a.hash });
        if (used?.length) return info(t('studio.media.cannotDelete'), t('studio.media.usedByProfile') + used.join(', ') + t('studio.media.removeItFromThatTileFirst'), { icon: 'warn' });
        if (!await ask(t('studio.media.deleteAsset'), t('studio.media.delete', { name: a.name }), { danger: true, ok: t('studio.shared.delete') })) return;
        const r = await E('assets.delete', { hash: a.hash }); if (!r?.ok) toast(r?.reason || t('studio.media.couldNotDelete'), 'err'); await fill();
      }, { cls: 'xs icon danger', icon: 'trash', tip: t('studio.shared.delete') }));
      grid.append(h('div', { class: 'card hover media-card', style: { '--i': i } }, thumb, h('div', { class: 'body' }, h('strong', null, a.name), h('div', { class: 'dim tiny mono' }, `${a.mime} · ${bytes(a.bytes)} · ${a.hash.slice(0, 10)}`), acts)));
    });
  };
  async function pcPlay(a) {
    const r = await host('dialog.open', { title: t('studio.media.chooseTheOriginalFileToPlayOn'), fileName: a.name, filter: t('studio.media.videosMp4MkvWebmMovAviAll') });
    if (!r?.length) return;
    addTile({ kind: 'action', label: a.name.replace(/\.[^.]+$/, ''), iconRef: 'builtin:video' }, mk.action({ type: 'media.open', name: t('studio.media.playingOnPC') + a.name, args: { path: r[0], player: 'default' } }));
    info(t('studio.media.playOnPCButton2'), t('studio.media.createdAPlayOnPCButtonIn'));
  }
  root.append(head('ASSETS', t('studio.shared.media'), t('studio.media.importsImagesPNGJPEGWebPSVGGIFs'),
    btn(t('studio.media.importFiles'), async () => {
      const files = await host('dialog.open', { multi: true, filter: t('studio.media.mediaPngJpgJpegWebpSvgGif') });
      if (!files?.length) return;
      const errors = []; let ok = 0;
      for (const f of files) { try { await E('assets.import', { path: f }, 300000); ok++; } catch (e) { errors.push(`${f.split(/[\\/]/).pop()}: ${e.message}`); } }
      if (ok) toast(t('studio.media.importedFiles', { count: ok }), 'ok');
      if (errors.length) info(t('studio.media.someFilesCouldNotBeImported'), errors.join('\n'), { danger: true, icon: 'warn' });
      await fill();
    }, { cls: 'primary', icon: 'upload' })), grid);
  await fill();
}

// ════════════════════════ MACROS ════════════════════════
const STEP_KINDS = [['action', t('studio.macros.runAction'), 'zap', '#5b8cff'], ['delay', t('studio.macros.delay'), 'clock', '#7a8bb0'], ['condition', t('studio.macros.condition'), 'code', '#b26bff'], ['loop', t('studio.macros.repeat'), 'refresh', '#3fd6e0'],
  ['waitProcess', t('studio.macros.waitForProcess'), 'activity', '#f5b23c'], ['waitMedia', t('studio.macros.waitForMediaState'), 'music', '#f5b23c'], ['page', t('studio.themes.pageTransition'), 'grid', '#37d58a'], ['log', t('studio.macros.writeLog'), 'list', '#7a8bb0'],
  ['confirm', t('studio.macros.askTheUser'), 'bell', '#ff8a5b'], ['group', t('studio.macros.group'), 'layers', '#3fd6e0'], ['macro', t('studio.macros.callMacro'), 'star', '#b26bff'], ['stop', t('studio.macros.stop'), 'x', '#ff5a64']];
const countSteps = l => (l || []).reduce((n, s) => n + 1 + countSteps(s.then) + countSteps(s.else) + countSteps(s.body), 0);
function parseVal(v) { const s = String(v).trim(); if (s === '') return null; const d = Number(s); if (Number.isFinite(d)) return d; if (s === 'true' || s === 'false') return s === 'true'; return s.replace(/^"|"$/g, ''); }
async function MacrosView(root, scope) {
  let macroId = null, path = [], stepIndex = -1;
  const listEl = h('div', { class: 'list' }), editor = h('div'), runbar = h('div');
  scope.on('macro.state', b => {
    runbar.innerHTML = '';
    const pct = b.total ? Math.round(b.completed / b.total * 100) : 0;
    runbar.append(h('div', { class: 'runbar' }, ic('zap'), h('strong', null, b.name), h('span', { class: 'dim small' }, `${b.state} (${b.completed}/${b.total})`), h('div', { class: 'bar' }, h('i', { style: { width: pct + '%' } }))));
  });
  root.append(head('AUTOMATION', t('studio.shared.macro'), t('studio.macros.runsActionDelayConditionRepeatProcessMedia')),
    runbar, h('div', { class: 'split2' }, h('div', { class: 'card' }, btn(t('studio.macros.newMacro'), () => { const id = newId('m'); doc.mutate(t('studio.macros.addMacro'), p => p.macros.push(mk.macro({ macroId: id, name: t('studio.macros.newMacro') }))); macroId = id; path = []; stepIndex = -1; }, { cls: 'primary', icon: 'plus' }), h('div', { style: { height: '12px' } }), listEl), h('div', { class: 'card' }, editor)));
  const M = () => P().macros.find(m => m.macroId === macroId);
  const listAt = (m, pth) => pth.reduce((l, seg) => { const s = l[seg.index]; return s[seg.key] ||= []; }, m.steps);
  const edit = (what, f) => { const id = macroId, pth = path.slice(); doc.mutate(what, p => { const m = p.macros.find(x => x.macroId === id); f(m, listAt(m, pth)); }); };
  const describe = s => {
    const p = P();
    switch (s.kind) {
      case 'action': return t('studio.macros.action') + (p.actions.find(a => a.actionId === s.actionId)?.name || s.actionId || t('studio.macros.notSelected')) + ` [${s.onFailure}]`;
      case 'delay': return t('studio.macros.delayMs2', { ms: s.delayMs });
      case 'condition': return t('studio.macros.conditionTrueFalse', { field: s.condition?.field ?? '', op: s.condition?.op ?? '', value: JSON.stringify(s.condition?.value ?? null), then: s.then?.length ?? 0, else: s.else?.length ?? 0 });
      case 'loop': return t('studio.macros.repeatSteps', { count: s.count, steps: s.body?.length ?? 0 });
      case 'waitProcess': return t('studio.macros.waitForProcessToBeUpTo', { process: s.processName ?? '', state: s.processState === 'exited' ? t('studio.macros.stateExited') : t('studio.macros.stateRunning'), seconds: Math.round((s.timeoutMs || 0) / 1000) });
      case 'waitMedia': return t('studio.macros.waitForMediaToBe', { state: s.mediaStatus ?? '' });
      case 'page': return t('studio.macros.page') + (p.pages.find(x => x.pageId === s.pageId)?.name || s.pageId || '');
      case 'log': return t('studio.macros.log') + (s.message ?? '');
      case 'confirm': return t('studio.macros.confirmWithTheUser') + (s.message ?? '');
      case 'group': return t('studio.macros.groupSteps', { steps: s.body?.length ?? 0 });
      case 'macro': return t('studio.macros.callMacro2') + (p.macros.find(m => m.macroId === s.macroId)?.name || s.macroId || '');
      default: return t('studio.macros.stop');
    }
  };
  const render = () => {
    listEl.innerHTML = '';
    if (!P().macros.length) listEl.append(h('div', { class: 'empty' }, ic('zap'), t('studio.macros.noMacrosYet')));
    P().macros.forEach(m => { const li = h('div', { class: 'li' + (m.macroId === macroId ? ' on' : '') }, h('span', { class: 'ic' }, ic('zap')), h('span', { class: 'tx' }, h('strong', null, m.name), h('small', null, t('studio.macros.stepsLimitS', { steps: countSteps(m.steps), seconds: m.timeoutSec })))); li.onclick = () => { macroId = m.macroId; path = []; stepIndex = -1; render(); }; listEl.append(li); });
    keepFocus(editor, renderEditor);
  };
  const renderEditor = () => {
    editor.innerHTML = '';
    const m = M(); if (!m) { editor.append(h('div', { class: 'empty' }, ic('zap'), t('studio.macros.selectAMacroOnTheLeftOr'))); return; }
    editor.append(field(t('studio.shared.name'), text(m.name, v => edit(t('studio.macros.macroName'), mm => mm.name = v))),
      field(t('studio.macros.overallLimitSeconds'), num(m.timeoutSec, v => edit(t('studio.macros.timeLimit'), mm => mm.timeoutSec = Math.round(clamp(v ?? 300, 1, 86400))))),
      field(t('studio.macros.longRunning'), toggle(t('studio.macros.allowOver5Minutes'), m.allowLongRunning, v => edit(t('studio.macros.long'), mm => mm.allowLongRunning = v))),
      row(btn(t('studio.macros.saveThenRunARealTest'), async () => {
        if (!await ask(t('studio.macros.testMacro'), t('studio.macros.thisRunsTheMacroOnThisPC', { name: m.name }), { ok: t('studio.macros.run'), icon: 'test' })) return;
        await doc.save();
        const r = await T('action.test', { action: mk.action({ actionId: 'studio-test', type: 'macro.run', args: { macroId: m.macroId }, riskClass: 'medium' }) }, 3600000);
        if (r) info(t('studio.macros.macroResult'), `${r.status} ${r.code ?? ''}\n${r.message ?? ''}\n${r.data ? JSON.stringify(r.data) : ''}`, { icon: r.status === 'SUCCESS' ? 'check' : 'warn' });
      }, { cls: 'primary', icon: 'test' }),
        btn(t('studio.macros.cancelWhileRunning'), () => T('macro.cancel', { macroId: m.macroId }), { icon: 'x' }),
        btn(t('studio.macros.createAButton'), () => { addTile({ kind: 'action', label: m.name, iconRef: 'builtin:star' }, mk.action({ type: 'macro.run', name: m.name, args: { macroId: m.macroId }, riskClass: 'medium' })); toast(t('studio.macros.addedAMacroButton'), 'ok'); }, { icon: 'plus' }),
        btn(t('studio.shared.delete'), async () => { if (await ask(t('studio.macros.deleteMacro'), t('studio.macros.deleteTheMacro', { name: m.name }), { danger: true, ok: t('studio.shared.delete') })) { const id = macroId; doc.mutate(t('studio.macros.deleteMacro'), p => p.macros = p.macros.filter(x => x.macroId !== id)); macroId = null; } }, { cls: 'danger', icon: 'trash' })));
    const crumbs = h('div', { class: 'crumbs', style: { margin: '16px 0 10px' } }, h('button', { onclick: () => { path = []; stepIndex = -1; renderEditor(); } }, t('studio.macros.steps')));
    path.forEach((s, i) => crumbs.append(ic('chevron'), h('button', { onclick: () => { path = path.slice(0, i + 1); stepIndex = -1; renderEditor(); } }, s.label)));
    editor.append(h('div', { class: 'sep' }), crumbs);
    const steps = listAt(m, path);
    const sl = h('div', { class: 'steps' });
    if (!steps.length) sl.append(h('div', { class: 'empty' }, t('studio.macros.noStepsYetAddOneBelow')));
    steps.forEach((s, i) => { const k = STEP_KINDS.find(x => x[0] === s.kind) || STEP_KINDS[0]; const el = h('div', { class: 'step' + (i === stepIndex ? ' on' : ''), style: { '--i': i } }, h('span', { class: 'n' }, i + 1), h('span', { class: 'k', style: { background: k[3] } }, ic(k[2])), h('span', { class: 'd' }, describe(s))); el.onclick = () => { stepIndex = i; renderEditor(); }; sl.append(el); });
    editor.append(sl, h('div', { class: 'row', style: { marginTop: '10px' } },
      select([['', t('studio.macros.addStep')], ...STEP_KINDS.map(k => [k[0], k[1]])], '', v => {
        if (!v) return;
        edit(t('studio.macros.addStep2'), (_, l) => l.push(mk.step({ kind: v, actionId: v === 'action' ? P().actions[0]?.actionId ?? null : null, delayMs: v === 'delay' ? 1000 : 0, then: v === 'condition' ? [] : undefined, else: v === 'condition' ? [] : undefined, body: v === 'loop' || v === 'group' ? [] : undefined, count: v === 'loop' ? 2 : 1 })));
        stepIndex = steps.length;
      }),
      btn('', () => moveStep(-1), { cls: 'sm icon', icon: 'up', tip: t('studio.macros.moveUp') }), btn('', () => moveStep(1), { cls: 'sm icon', icon: 'down', tip: t('studio.macros.moveDown') }),
      btn(t('studio.macros.deleteStep'), () => { const i = stepIndex; if (i >= 0) edit(t('studio.macros.deleteStep'), (_, l) => l.splice(i, 1)); stepIndex = -1; }, { cls: 'sm danger', icon: 'trash' })));
    if (stepIndex >= 0 && stepIndex < steps.length) stepEditor(steps[stepIndex], stepIndex);
  };
  const moveStep = d => { const i = stepIndex, j = i + d; edit(t('studio.macros.stepOrder'), (_, l) => { if (i >= 0 && j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; }); stepIndex = Math.max(0, j); };
  const enter = (label, index, key) => { edit(t('studio.macros.nestedSteps'), (_, l) => { l[index][key] ||= []; }); path = [...path, { index, key, label: `${index + 1}.${label}` }]; stepIndex = -1; renderEditor(); };
  const stepEditor = (s, index) => {
    const E2 = (w, f) => edit(w, (_, l) => f(l[index]));
    const box = h('div', { class: 'actbox', style: { marginTop: '14px' } }, h('div', { class: 'eyebrow', style: { marginBottom: '10px' } }, t('studio.macros.selectedStep')));
    const p = P();
    switch (s.kind) {
      case 'action':
        box.append(field(t('studio.macros.action2'), select(p.actions.map(a => [a.actionId, `${a.name || a.actionId} · ${a.type}`]), s.actionId ?? null, v => E2(t('studio.macros.stepAction'), x => x.actionId = v))),
          field(t('studio.macros.onFailure'), select([['STOP', t('studio.macros.stopSTOP')], ['CONTINUE', t('studio.macros.continueCONTINUE')], ['RETRY_SAFE', t('studio.macros.safeRetryIdempotentActionsOnly')]], s.onFailure, v => E2(t('studio.macros.failurePolicy'), x => x.onFailure = v))),
          field(t('studio.macros.retryCount'), num(s.retries, v => E2(t('studio.macros.retries'), x => x.retries = Math.round(clamp(v ?? 2, 0, 5))))),
          field(t('studio.macros.stepLimitMs'), num(s.timeoutMs, v => E2(t('studio.macros.stepLimit'), x => x.timeoutMs = Math.round(clamp(v ?? 30000, 100, 3600000))))));
        if (!p.actions.length) box.append(dim(t('studio.macros.createAButtonActionInEditDeck')));
        break;
      case 'delay': box.append(field(t('studio.macros.delayMs'), num(s.delayMs, v => E2(t('studio.macros.delay'), x => x.delayMs = Math.round(clamp(v ?? 1000, 0, 600000)))))); break;
      case 'condition':
        box.append(field(t('studio.macros.field'), text(s.condition?.field, v => E2(t('studio.macros.conditionField'), x => (x.condition ||= { op: 'eq' }).field = v))),
          dim(t('studio.macros.eGSensorCpuUsageTotalProcess')),
          field(t('studio.macros.operator'), select(['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'contains', 'exists'].map(o => [o, o]), s.condition?.op ?? 'eq', v => E2(t('studio.macros.operator'), x => (x.condition ||= { field: '' }).op = v))),
          field(t('studio.macros.value'), text(s.condition?.value == null ? '' : JSON.stringify(s.condition.value), v => E2(t('studio.macros.conditionValue'), x => (x.condition ||= { field: '', op: 'eq' }).value = parseVal(v)))),
          row(btn(t('studio.macros.stepsWhenTrue'), () => enter(t('studio.macros.true'), index, 'then'), { cls: 'sm' }), btn(t('studio.macros.stepsWhenFalse'), () => enter(t('studio.macros.false'), index, 'else'), { cls: 'sm' })));
        break;
      case 'loop': box.append(field(t('studio.macros.repeatCount'), num(s.count, v => E2(t('studio.macros.repeat'), x => x.count = Math.round(clamp(v ?? 1, 0, 100))))), btn(t('studio.macros.editRepeatedSteps'), () => enter(t('studio.macros.repeat'), index, 'body'), { cls: 'sm' })); break;
      case 'group': box.append(btn(t('studio.macros.editGroupedSteps'), () => enter(t('studio.macros.group'), index, 'body'), { cls: 'sm' })); break;
      case 'waitProcess':
        box.append(field(t('studio.macros.processName'), text(s.processName, v => E2(t('studio.macros.process'), x => x.processName = v))),
          field(t('studio.macros.waitForState'), select([['running', t('studio.macros.running')], ['exited', t('studio.macros.exited')]], s.processState ?? 'running', v => E2(t('studio.macros.state'), x => x.processState = v))),
          field(t('studio.macros.maxWaitMs'), num(s.timeoutMs, v => E2(t('studio.macros.wait'), x => x.timeoutMs = Math.round(clamp(v ?? 30000, 500, 3600000)))))); break;
      case 'waitMedia':
        box.append(field(t('studio.macros.mediaState'), select([['Playing', t('studio.macros.playing')], ['Paused', t('studio.home.paused')], ['Stopped', t('studio.automation.stopped')]], s.mediaStatus ?? 'Playing', v => E2(t('studio.shared.media'), x => x.mediaStatus = v))),
          field(t('studio.macros.maxWaitMs'), num(s.timeoutMs, v => E2(t('studio.macros.wait'), x => x.timeoutMs = Math.round(clamp(v ?? 30000, 500, 3600000)))))); break;
      case 'page': box.append(field(t('studio.shared.page'), select(doc.pagesSorted().map(x => [x.pageId, x.name]), s.pageId ?? null, v => E2(t('studio.shared.page'), x => x.pageId = v)))); break;
      case 'log': case 'confirm': box.append(field(t('studio.macros.message'), text(s.message, v => E2(t('studio.macros.message'), x => x.message = v)))); break;
      case 'macro': box.append(field(t('studio.shared.macro'), select(p.macros.filter(m => m.macroId !== macroId).map(m => [m.macroId, m.name]), s.macroId ?? null, v => E2(t('studio.shared.macro'), x => x.macroId = v)))); break;
      default: box.append(dim(t('studio.macros.stopsTheMacroAtThisStep')));
    }
    editor.append(box);
  };
  scope.onDoc(render);
  render();
}

// ════════════════════════ AUTOMATION ════════════════════════
const TRIGGERS = [['foreground.app.changed', t('studio.automation.foregroundAppChanged')], ['process.started', t('studio.automation.processStarted')], ['process.exited', t('studio.automation.processExited')], ['media.playback.changed', t('studio.automation.mediaPlaybackState')], ['sensor.threshold', t('studio.automation.sensorThreshold')],
  ['time.schedule', t('studio.automation.timeWeekday')], ['session.locked', t('studio.automation.pcLocked')], ['session.unlocked', t('studio.automation.pcUnlocked')], ['device.connected', t('studio.automation.tabletConnected')], ['device.disconnected', t('studio.automation.tabletDisconnected')], ['tablet.charging.changed', t('studio.automation.tabletChargingChanged')], ['script.exited', t('studio.automation.registeredScriptExited')]];
function parseCond(line) {
  const m = line.trim().match(/^(\S+)\s+(eq|ne|gt|ge|lt|le|contains|exists)\s*(.*)$/); if (!m) return null;
  return { field: m[1], op: m[2], value: parseVal(m[3]) };
}
async function AutomationView(root, scope) {
  await refreshCache().catch(() => { });
  const st = await E('status.get');
  let ruleId = null;
  const listEl = h('div', { class: 'list' }), editor = h('div'), log = h('div', { class: 'timeline' });
  root.append(head('AUTOMATION', t('studio.shared.automation'), t('studio.automation.aDeterministicRuleEngineDrivenByReal')),
    h('div', { class: 'card', style: { marginBottom: '14px' } }, h('div', { class: 'row', style: { gap: '28px' } },
      toggle(t('studio.automation.pauseAutomation'), st?.automationPaused === true, v => T('automation.setPaused', { paused: v })),
      toggle(t('studio.automation.pinThePageManuallyNoAutomaticSwitching'), st?.manualPinned === true, v => T('deck.setPinned', { pinned: v })))),
    h('div', { class: 'split2' }, h('div', { class: 'card' }, btn(t('studio.automation.newRule'), () => { const id = newId('r'); doc.mutate(t('studio.automation.addRule'), p => p.rules.push(mk.rule({ ruleId: id, name: t('studio.automation.newRule'), actions: [{ type: 'deck.page.select', pageId: p.homePageId }] }))); ruleId = id; }, { cls: 'primary', icon: 'plus' }), h('div', { style: { height: '12px' } }), listEl), h('div', { class: 'card' }, editor)),
    cardH(t('studio.automation.ruleLogDetectedDecidedResult'), 'list', null, log));
  const R = () => P().rules.find(r => r.ruleId === ruleId);
  const E2 = (w, f) => { const id = ruleId; doc.mutate(w, p => f(p.rules.find(r => r.ruleId === id))); };
  const render = () => {
    listEl.innerHTML = '';
    if (!P().rules.length) listEl.append(h('div', { class: 'empty' }, ic('refresh'), t('studio.automation.noRulesYet')));
    [...P().rules].sort((a, b) => b.priority - a.priority).forEach(r => {
      const sw = toggle('', r.enabled, v => { const id = r.ruleId; doc.mutate(t('studio.home.active'), p => { const x = p.rules.find(q => q.ruleId === id); x.enabled = v; if (v) x.needsReview = false; }); });
      sw.onclick = e => e.stopPropagation();
      const li = h('div', { class: 'li' + (r.ruleId === ruleId ? ' on' : '') + (r.enabled ? '' : ' off') }, h('span', { class: 'tx' }, h('strong', null, r.name), h('small', null, t('studio.automation.priority2', { trigger: TRIGGERS.find(tr => tr[0] === r.trigger.type)?.[1] || r.trigger.type, priority: r.priority, review: r.needsReview ? ' · ' + t('studio.automation.needsReview') : '' }))), sw);
      li.onclick = () => { ruleId = r.ruleId; render(); };
      listEl.append(li);
    });
    keepFocus(editor, renderEditor);
  };
  const renderEditor = () => {
    editor.innerHTML = '';
    const r = R(); if (!r) { editor.append(h('div', { class: 'empty' }, ic('refresh'), t('studio.automation.selectARuleOnTheLeftOr'))); return; }
    const tr = r.trigger;
    editor.append(field(t('studio.shared.name'), text(r.name, v => E2(t('studio.shared.name'), x => x.name = v))),
      h('div', { class: 'row', style: { gap: '22px', margin: '4px 0 12px' } },
        toggle(t('studio.automation.enabled'), r.enabled, v => E2(t('studio.home.active'), x => { x.enabled = v; if (v) x.needsReview = false; })),
        toggle(t('studio.automation.respectAManualPageChoice30Second'), r.respectManualOverride, v => E2(t('studio.automation.respectManual'), x => x.respectManualOverride = v)),
        toggle(t('studio.automation.allowHighRiskActionsShutdownScripts'), r.allowHighRisk, async (v, inp) => { if (v && !await ask(t('studio.automation.highRiskAutomation'), t('studio.automation.allowThisRuleToRunHighRisk'), { danger: true, ok: t('studio.automation.allow') })) { inp.checked = false; return; } E2(t('studio.automation.highRisk'), x => x.allowHighRisk = v); })),
      field(t('studio.automation.priority'), num(r.priority, v => E2(t('studio.automation.priority'), x => x.priority = Math.round(v ?? 50)))),
      field(t('studio.automation.debounceMs'), num(r.debounceMs, v => E2(t('studio.automation.debounce'), x => x.debounceMs = Math.round(clamp(v ?? 1500, 0, 60000))))),
      field(t('studio.automation.cooldownMs'), num(r.cooldownMs, v => E2(t('studio.automation.cooldown'), x => x.cooldownMs = Math.round(clamp(v ?? 10000, 0, 3600000))))),
      h('div', { class: 'sep' }), h('div', { class: 'eyebrow', style: { marginBottom: '10px' } }, t('studio.automation.trigger')),
      field(t('studio.automation.type'), select(TRIGGERS, tr.type, v => E2(t('studio.automation.trigger'), x => x.trigger = { type: v, durationSec: 0 }))));
    switch (tr.type) {
      case 'foreground.app.changed': case 'process.started': case 'process.exited':
        editor.append(field(t('studio.macros.processName'), text(tr.processName, v => E2(t('studio.macros.process'), x => x.trigger.processName = v || null))), dim(t('studio.automation.eGChromeCodeEldenringExtensionOptional'))); break;
      case 'media.playback.changed': editor.append(field(t('studio.macros.state'), select([['Playing', t('studio.automation.playbackStarted')], ['Paused', t('studio.home.paused')], ['Stopped', t('studio.automation.stopped')]], tr.mediaStatus ?? 'Playing', v => E2(t('studio.shared.media'), x => x.trigger.mediaStatus = v)))); break;
      case 'sensor.threshold':
        editor.append(field(t('studio.ambient.sensors'), select(S.sensors.map(s => [s.id, `${s.id} — ${s.name}`]), tr.sensorId ?? '', v => E2(t('studio.ambient.sensors'), x => x.trigger.sensorId = v))),
          field(t('studio.shared.condition'), select([['gt', t('studio.automation.above')], ['lt', t('studio.automation.below')]], tr.op ?? 'gt', v => E2(t('studio.automation.operator'), x => x.trigger.op = v))),
          field(t('studio.automation.threshold'), num(tr.threshold, v => E2(t('studio.automation.threshold2'), x => x.trigger.threshold = v))),
          field(t('studio.automation.durationSeconds'), num(tr.durationSec, v => E2(t('studio.automation.duration'), x => x.trigger.durationSec = Math.round(clamp(v ?? 0, 0, 3600)))))); break;
      case 'time.schedule':
        editor.append(field(t('studio.automation.timeHHMm'), text(tr.time, v => E2(t('studio.automation.time'), x => x.trigger.time = v))),
          field(t('studio.automation.weekdays'), h('div', { class: 'row' }, [t('studio.automation.sun'), t('studio.automation.mon'), t('studio.automation.tue'), t('studio.automation.wed'), t('studio.automation.thu'), t('studio.automation.fri'), t('studio.automation.sat')].map((d, i) => { const on = (tr.days || []).includes(i); return btn(d, () => E2(t('studio.automation.weekdays'), x => { const s = new Set(x.trigger.days || []); s.has(i) ? s.delete(i) : s.add(i); x.trigger.days = [...s].sort(); }), { cls: 'xs ' + (on ? 'primary' : '') }); }))),
          dim(t('studio.automation.timesThatPassedWhileThePCWas'))); break;
      case 'script.exited':
        editor.append(field(t('studio.automation.scriptAction'), select(P().actions.filter(a => a.type === 'script.run').map(a => [a.actionId, a.name || a.actionId]), tr.actionId ?? null, v => E2(t('studio.automation.script'), x => x.trigger.actionId = v))),
          field(t('studio.automation.exitCodeEmptyMeansAny'), num(tr.exitCode, v => E2(t('studio.automation.exitCode'), x => x.trigger.exitCode = v == null ? null : Math.round(v))))); break;
    }
    editor.append(h('div', { class: 'sep' }), h('div', { class: 'eyebrow', style: { marginBottom: '10px' } }, t('studio.automation.extraConditions')),
      field(t('studio.automation.combine'), seg([['AND', t('studio.automation.allAND')], ['OR', t('studio.automation.anyOR')]], r.conditionMode, v => E2(t('studio.automation.combine'), x => x.conditionMode = v))),
      field(t('studio.automation.conditionsOnePerLine'), text(r.conditions.map(c => `${c.field} ${c.op} ${c.value == null ? '' : JSON.stringify(c.value)}`.trim()).join('\n'), v => E2(t('studio.shared.condition'), x => x.conditions = v.split('\n').map(parseCond).filter(Boolean)), { multi: true }), 'top'),
      dim(t('studio.automation.formatFieldOperatorValueEGDevice')),
      h('div', { class: 'sep' }), h('div', { class: 'eyebrow', style: { marginBottom: '10px' } }, t('studio.automation.actionsToRun')));
    r.actions.forEach((a, idx) => {
      const rw = h('div', { class: 'row', style: { marginBottom: '8px', flexWrap: 'nowrap' } },
        select([['deck.page.select', t('studio.automation.switchTheTabletPage')], ['action.run', t('studio.automation.runAnAction')], ['macro.run', t('studio.automation.runAMacro')], ['notify', t('studio.automation.showANotification')]], a.type, v => E2(t('studio.automation.actionType'), x => x.actions[idx] = { type: v, pageId: v === 'deck.page.select' ? P().homePageId : null })));
      if (a.type === 'deck.page.select') rw.append(select(doc.pagesSorted().map(p => [p.pageId, p.name]), a.pageId ?? null, v => E2(t('studio.shared.page'), x => x.actions[idx].pageId = v)));
      if (a.type === 'action.run') rw.append(select(P().actions.map(x => [x.actionId, `${x.name || x.actionId} · ${x.type}`]), a.actionId ?? null, v => E2(t('studio.shared.action'), x => x.actions[idx].actionId = v)));
      if (a.type === 'macro.run') rw.append(select(P().macros.map(x => [x.macroId, x.name]), a.macroId ?? null, v => E2(t('studio.shared.macro'), x => x.actions[idx].macroId = v)));
      if (a.type === 'notify') rw.append(text(a.message, v => E2(t('studio.macros.message'), x => x.actions[idx].message = v)));
      rw.append(btn('', () => E2(t('studio.automation.deleteAction'), x => x.actions.splice(idx, 1)), { cls: 'sm icon danger', icon: 'x' }));
      editor.append(rw);
    });
    editor.append(row(btn(t('studio.automation.addAction'), () => E2(t('studio.automation.addAction'), x => x.actions.push({ type: 'notify', message: r.name })), { cls: 'sm', icon: 'plus' }),
      btn(t('studio.automation.testEventMatchOnly'), async () => {
        const res = await T('automation.testEvent', { type: tr.type, processName: tr.processName ?? null, mediaStatus: tr.mediaStatus ?? null });
        if (res) info(t('studio.automation.testEvent'), t('studio.automation.rulesInTheAppliedSetupThatMatch') + (res.map(x => x.name).join(', ') || t('studio.shared.none')) + t('studio.automation.draftChangesTakeEffectAfterApplyTo'));
      }, { cls: 'sm', icon: 'test' }),
      btn(t('studio.automation.deleteRule'), async () => { if (!await ask(t('studio.automation.deleteRule'), t('studio.automation.deleteTheRule', { name: r.name }), { danger: true, ok: t('studio.shared.delete') })) return; const id = ruleId; doc.mutate(t('studio.automation.deleteRule'), p => p.rules = p.rules.filter(x => x.ruleId !== id)); ruleId = null; }, { cls: 'sm danger', icon: 'trash' })));
  };
  scope.onDoc(render); render();
  scope.timer(async () => {
    const l = await E('automation.log');
    log.innerHTML = '';
    (l || []).slice(0, 40).forEach((x, i) => log.append(h('div', { class: 'tl', style: { '--i': i } }, h('time', null, hhmmss(x.utc)), h('i', { class: /reject|skip|block|fail/i.test(x.decision) ? 'warn' : '' }), h('span', null, h('b', null, x.ruleName), `${x.event} → ${x.decision} ${x.detail ?? ''}`))));
    if (!l?.length) log.append(dim(t('studio.automation.noEntriesYet')));
  }, 3000);
}

// ════════════════════════ THEMES ════════════════════════
function themePreview(th) {
  const k = th.tokens;
  const tiles = [['play', 0], ['volume', 0], ['chip', 1], ['moon', 0], ['gamepad', 0], ['globe', 0], ['record', 0]];
  return h('div', { class: 'tprev', style: { background: k.background, '--tr': Math.min(k.radius, 18) + 'px' } }, tiles.map(([n, wide], i) =>
    h('i', { class: wide ? 'wide' : '', style: { background: k.surface, color: i === 2 ? k.success : k.accent, boxShadow: k.glow || k.outline ? `0 0 0 1.5px ${k.accent}88${k.glow ? `, 0 0 14px -4px ${k.accent}` : ''}` : '0 6px 14px -8px rgba(0,0,0,.5)' } }, ic(n))));
}
async function ThemesView(root, scope) {
  const wrap = h('div');
  root.append(head('APPEARANCE', t('studio.ambient.theme'), t('studio.themes.eachPageCanUseItsOwnTheme')), wrap);
  const render = () => {
    wrap.innerHTML = '';
    const all = new Map(S.catalog.themes.map(th => [th.themeId, th])); for (const th of P().themes || []) all.set(th.themeId, th);
    const usedOn = id => P().pages.filter(p => p.themeId === id).length;
    const grid = h('div', { class: 'grid g2' });
    [...all.values()].forEach((th, i) => {
      const id = th.themeId, builtin = S.catalog.themeIds.includes(id);
      const k = th.tokens;
      const c = h('div', { class: 'card hover', style: { '--i': i } }, h('div', { class: 'row between' }, h('h3', null, ic('palette'), th.name), h('span', { class: 'chip' + (usedOn(id) ? ' accent' : '') }, usedOn(id) ? t('studio.themes.usedByPages', { count: usedOn(id) }) : builtin ? t('studio.themes.builtIn') : t('studio.themes.yourThemes'))),
        themePreview(th),
        h('div', { class: 'row between' }, h('div', { class: 'swatches' }, [k.background, k.surface, k.accent, k.text, k.success, k.warning, k.danger].map(cv => h('i', { style: { background: cv }, title: cv }))),
          h('span', { class: 'dim tiny' }, `radius ${k.radius} · ${th.motion.pageTransition} ${th.motion.durationMs}ms${k.glow ? ' · glow' : ''}${k.rgb ? ' · RGB' : ''}`)),
        h('div', { class: 'row', style: { marginTop: '12px' } },
          btn(t('studio.themes.applyToCurrentPage'), () => { const pid = doc.pageId; doc.mutate(t('studio.themes.applyTheme'), p => p.pages.find(x => x.pageId === pid).themeId = id); toast(t('studio.themes.applyTo', { page: doc.page?.name, theme: th.name }), 'ok'); }, { cls: 'sm primary' }),
          btn(t('studio.themes.allPages'), () => doc.mutate(t('studio.themes.themeForEverything'), p => p.pages.forEach(x => x.themeId = id)), { cls: 'sm' }),
          btn(t('studio.themes.duplicateAndEdit'), () => { const cpy = structuredClone(th); cpy.themeId = newId('th'); cpy.name = th.name + t('studio.themes.yours'); doc.mutate(t('studio.themes.duplicateTheme'), p => (p.themes ||= []).push(cpy)); }, { cls: 'sm', icon: 'dup' })));
      if (!builtin) {
        const E2 = (w, f) => doc.mutate(w, p => f(p.themes.find(x => x.themeId === id)));
        const ed = h('details', { class: 'adv', open: i === all.size - 1 && !builtin }, h('summary', null, t('studio.themes.editTheme')));
        ed.append(field(t('studio.shared.name'), text(th.name, v => E2(t('studio.themes.themeName'), x => x.name = v))));
        for (const [label, key] of [[t('studio.themes.background'), 'background'], [t('studio.themes.surface'), 'surface'], [t('studio.themes.surface2'), 'surfaceAlt'], [t('studio.themes.text'), 'text'], [t('studio.themes.mutedText'), 'textDim'], [t('studio.themes.accent'), 'accent'], [t('studio.themes.success'), 'success'], [t('studio.themes.warning'), 'warning'], [t('studio.themes.danger'), 'danger']])
          ed.append(field(label, color(k[key], v => E2(t('studio.themes.themeColors'), x => x.tokens[key] = v || '#000000'))));
        ed.append(field(t('studio.themes.cornerRadius'), num(k.radius, v => E2('radius', x => x.tokens.radius = Math.round(clamp(v ?? 18, 4, 32))))),
          field(t('studio.themes.spacing'), num(k.spacing, v => E2(t('studio.themes.spacing'), x => x.tokens.spacing = Math.round(clamp(v ?? 10, 4, 24))))),
          field(t('studio.themes.textScale'), num(k.fontScale, v => E2(t('studio.themes.text'), x => x.tokens.fontScale = clamp(v ?? 1, .7, 1.6)))),
          h('div', { class: 'row', style: { gap: '18px', margin: '6px 0 10px' } }, toggle(t('studio.themes.glow'), k.glow, v => E2(t('studio.themes.glow'), x => x.tokens.glow = v)), toggle('RGB', k.rgb, v => E2('RGB', x => x.tokens.rgb = v)), toggle(t('studio.themes.outline'), k.outline, v => E2(t('studio.themes.outline2'), x => x.tokens.outline = v)), toggle(t('studio.themes.lightTheme'), k.light, v => E2(t('studio.themes.light'), x => x.tokens.light = v))),
          field(t('studio.themes.pageTransition'), select([['slide', t('studio.ambient.slideshow')], ['fade', t('studio.themes.fade')], ['spring', t('studio.themes.spring')], ['parallax', t('studio.themes.parallax')], ['flip', t('studio.themes.3dFlip')]], th.motion.pageTransition, v => E2(t('studio.settings.switch'), x => x.motion.pageTransition = v))),
          field(t('studio.themes.transitionTimeMs'), num(th.motion.durationMs, v => E2(t('studio.shared.time'), x => x.motion.durationMs = Math.round(clamp(v ?? 220, 120, 400))))),
          field(t('studio.themes.pressScale'), num(th.motion.pressScale, v => E2(t('studio.themes.press'), x => x.motion.pressScale = clamp(v ?? .96, .9, 1)))),
          btn(t('studio.themes.deleteTheme'), () => { if (usedOn(id)) return info(t('studio.themes.deleteTheme'), t('studio.themes.somePagesStillUseIt'), { icon: 'warn' }); doc.mutate(t('studio.themes.deleteTheme'), p => p.themes = p.themes.filter(x => x.themeId !== id)); }, { cls: 'sm danger', icon: 'trash' }));
        c.append(ed);
      }
      grid.append(c);
    });
    grid.className = 'grid g2 stagger';
    wrap.append(grid);
  };
  scope.onDoc(() => keepFocus(root, render)); render();
}

// ════════════════════════ AMBIENT ════════════════════════
async function AmbientView(root, scope) {
  await refreshCache().catch(() => { });
  const left = h('div', { class: 'card' }), prev = h('div', { class: 'amb-prev' }), photos = h('div', { class: 'photos' });
  root.append(head('LIVING DECK', t('studio.ambient.ambientScreen'), t('studio.ambient.afterAPeriodWithoutInputTheTablet')),
    h('div', { class: 'grid', style: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', alignItems: 'start' } }, left,
      h('div', { class: 'col', style: { gap: '14px', position: 'sticky', top: '0' } }, h('div', { class: 'card' }, h('h3', null, ic('eye'), t('studio.ambient.preview')), h('p', { class: 'sub' }, t('studio.ambient.anApproximationOfHowTheTabletRenders')), prev), cardH(t('studio.ambient.photosSlideshow'), 'image', t('studio.ambient.theSelectedPhotosPlayInOrder'), photos))));
  const E2 = (w, f) => doc.mutate(w, p => f(p.ambient));
  const render = () => {
    const a = P().ambient;
    left.innerHTML = '';
    const themes = [...S.catalog.themes, ...(P().themes || [])].filter((th, i, arr) => arr.findIndex(x => x.themeId === th.themeId) === i);
    left.append(h('h3', null, ic('moon'), t('studio.ambient.settings')),
      field(t('studio.ambient.useTheAmbientScreen'), toggle('', a.enabled, v => E2(t('studio.ambient.ambientOn'), x => x.enabled = v))),
      field(t('studio.ambient.idleTime'), select([[60, t('studio.ambient.1Minute')], [180, t('studio.ambient.3Minutes')], [300, t('studio.ambient.5Minutes')], [600, t('studio.ambient.10Minutes')], [1800, t('studio.ambient.30Minutes')]], a.timeoutSec, v => E2(t('studio.ambient.idleTime'), x => x.timeoutSec = v))),
      field(t('studio.ambient.mode'), seg([['clock', t('studio.ambient.clock')], ['sensor', t('studio.ambient.sensors')], ['media', t('studio.shared.media')], ['slideshow', t('studio.ambient.photos')], ['video', t('studio.media.video')]], a.mode, v => E2(t('studio.ambient.mode'), x => x.mode = v))),
      field(t('studio.ambient.ambientVideo'), select([[null, t('studio.shared.none')], ...S.assets.filter(x => x.mime.startsWith('video/')).map(x => [x.hash, x.name])], a.videoHash ?? null, v => E2(t('studio.ambient.ambientVideo'), x => x.videoHash = v))),
      field(t('studio.ambient.clockStyle'), seg([['digital', t('studio.ambient.digital')], ['analog', t('studio.ambient.analog')]], a.clockStyle, v => E2(t('studio.ambient.clock'), x => x.clockStyle = v))),
      field(t('studio.ambient.sensorsUpTo4'), text(a.sensorIds.join(', '), v => E2(t('studio.ambient.sensors'), x => x.sensorIds = v.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4)))),
      dim(t('studio.ambient.eGCpuUsageTotalMemLoad'), 'tiny'),
      field(t('studio.ambient.slideIntervalSeconds'), num(a.slideSec, v => E2(t('studio.ambient.slideshow'), x => x.slideSec = Math.round(clamp(v ?? 10, 3, 600))))),
      field(t('studio.ambient.theme'), select(themes.map(th => [th.themeId, th.name]), a.themeId, v => E2(t('studio.ambient.theme'), x => x.themeId = v))),
      field(t('studio.ambient.brightness'), rangeIn(a.brightness, .02, 1, v => E2(t('studio.ambient.brightness'), x => x.brightness = v))),
      field(t('studio.ambient.nightStarts'), text(a.nightStart, v => E2(t('studio.ambient.nightStarts'), x => x.nightStart = v))),
      field(t('studio.ambient.nightEnds'), text(a.nightEnd, v => E2(t('studio.ambient.nightEnds'), x => x.nightEnd = v))),
      field(t('studio.ambient.nightBrightness'), rangeIn(a.nightBrightness, .02, 1, v => E2(t('studio.ambient.nightBrightness'), x => x.nightBrightness = v))),
      field(t('studio.ambient.lowBatteryBelow'), num(a.lowBatteryPercent, v => E2(t('studio.ambient.lowBattery'), x => x.lowBatteryPercent = Math.round(clamp(v ?? 20, 5, 80))))),
      field(t('studio.ambient.pixelShift'), toggle(t('studio.ambient.burnInProtection'), a.burnInShift, v => E2(t('studio.ambient.shift'), x => x.burnInShift = v))),
      field(t('studio.ambient.onWhileCharging'), toggle(t('studio.ambient.appliedTogetherWithTheTabletSetting'), a.keepOnWhileCharging, v => E2(t('studio.ambient.chargingKeepsItOn'), x => x.keepOnWhileCharging = v))));
    photos.innerHTML = '';
    const imgs = S.assets.filter(x => x.mime.startsWith('image/'));
    if (!imgs.length) photos.append(h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, t('studio.ambient.importPhotosInMediaFirst')));
    for (const im of imgs) {
      const on = a.photoHashes.includes(im.hash);
      photos.append(h('div', { class: 'photo' + (on ? ' on' : ''), onclick: () => E2(t('studio.ambient.photos'), x => { const i = x.photoHashes.indexOf(im.hash); i >= 0 ? x.photoHashes.splice(i, 1) : x.photoHashes.push(im.hash); }) }, h('img', { src: assetUrl(im.hash), alt: '', loading: 'lazy' }), h('span', { class: 'check' + (on ? ' on' : '') })));
    }
    drawPreview();
  };
  let sensorVals = {};
  const drawPreview = () => {
    const a = P().ambient, th = [...S.catalog.themes, ...(P().themes || [])].find(x => x.themeId === a.themeId) || S.catalog.themes[0], k = th.tokens;
    prev.innerHTML = ''; prev.style.background = k.background; prev.style.color = k.text;
    const now = new Date(), hh = String(now.getHours()).padStart(2, '0'), mm = String(now.getMinutes()).padStart(2, '0');
    const content = h('div', { class: a.burnInShift ? 'shift' : '' });
    if (a.mode === 'slideshow' && a.photoHashes.length) { prev.append(h('img', { src: assetUrl(a.photoHashes[Math.floor(now / 1000 / a.slideSec) % a.photoHashes.length]), style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } })); }
    else if (a.mode === 'video' && a.videoHash) prev.append(h('video', { src: assetUrl(a.videoHash), muted: true, autoplay: true, loop: true, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } }));
    else if (a.mode === 'sensor') content.append(h('div', { class: 'grid g2', style: { gap: '22px' } }, a.sensorIds.map(id => { const s = sensorVals[id]; const unit = S.sensors.find(x => x.id === id)?.unit || ''; return h('div', { style: { textAlign: 'center' } }, h('div', { style: { fontSize: '30px', fontWeight: 300, color: k.accent } }, s?.status === 'OK' ? fmtValue(s.v, unit) : s ? statusText(s.status) : '—'), h('div', { style: { fontSize: '11px', opacity: .6, letterSpacing: '.1em' } }, id)); })));
    else if (a.clockStyle === 'analog' || a.mode === 'clock' && a.clockStyle === 'analog') {
      const hr = (now.getHours() % 12 + now.getMinutes() / 60) * 30, mn = now.getMinutes() * 6, sc = now.getSeconds() * 6;
      content.append(svg(`<svg class="analog" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="${k.textDim}" stroke-opacity=".35" stroke-width="1.5"/>${Array.from({ length: 12 }, (_, i) => `<line x1="50" y1="7" x2="50" y2="${i % 3 ? 10 : 13}" stroke="${k.text}" stroke-width="${i % 3 ? 1 : 2}" transform="rotate(${i * 30} 50 50)"/>`).join('')}<line x1="50" y1="50" x2="50" y2="27" stroke="${k.text}" stroke-width="3" stroke-linecap="round" transform="rotate(${hr} 50 50)"/><line x1="50" y1="50" x2="50" y2="15" stroke="${k.text}" stroke-width="2" stroke-linecap="round" transform="rotate(${mn} 50 50)"/><line x1="50" y1="56" x2="50" y2="12" stroke="${k.accent}" stroke-width="1" transform="rotate(${sc} 50 50)"/><circle cx="50" cy="50" r="2.4" fill="${k.accent}"/></svg>`));
    } else content.append(h('div', { class: 'clk' }, `${hh}:${mm}`, h('small', null, now.toLocaleDateString(locale(), { month: 'long', day: 'numeric', weekday: 'long' }))));
    if (a.mode === 'media') content.append(h('div', { class: 'dim small', style: { textAlign: 'center', marginTop: '14px', color: k.textDim } }, t('studio.ambient.nowPlayingMusicVisualizerShownFromReal')));
    prev.append(content, h('div', { class: 'dimmer', style: { opacity: (1 - a.brightness) * .85 } }));
  };
  scope.onDoc(() => keepFocus(left, render)); render();
  scope.timer(async () => { const a = P().ambient; if (a.mode === 'sensor' && a.sensorIds.length) { const s = await E('sensors.snapshot', { ids: a.sensorIds }); sensorVals = Object.fromEntries((s?.sensors || []).map(x => [x.id, x])); } drawPreview(); }, 1000, false);
}
function rangeIn(v, lo, hi, commit) {
  const r = h('input', { type: 'range', min: lo, max: hi, step: .01, style: { flex: 1, accentColor: 'var(--accent)' } }); r.value = v;
  const out = h('span', { class: 'mono small', style: { width: '42px', textAlign: 'right' } }, Math.round(v * 100) + '%');
  r.addEventListener('input', () => out.textContent = Math.round(r.value * 100) + '%');
  r.addEventListener('change', () => commit(Number(r.value)));
  return h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, r, out);
}

// ════════════════════════ CONNECT ════════════════════════
async function ConnectView(root, scope) {
  const wol = (await E('wol.adapters')) || [];
  const curWol = await E('settings.get', { key: 'wol.adapterId' });
  let expires = 0, total = 120;
  const qr = h('div', { class: 'qrbox' }, h('div', { class: 'ph' }, ic('qr'), t('studio.connect.createAQRCode')));
  const cdNum = h('span', null, '—');
  const cd = h('div', { class: 'cd' }, svg(`<svg viewBox="0 0 88 88"><defs><linearGradient id="cdg"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent3)"/></linearGradient></defs><circle class="bgc" cx="44" cy="44" r="38"/><circle class="fg" cx="44" cy="44" r="38" stroke-dasharray="238.8" stroke-dashoffset="238.8"/></svg>`), cdNum);
  const manual = h('div', { class: 'col' });
  const devs = h('div', { class: 'col' }), net = h('dl', { class: 'kv' });
  const makeQr = async () => {
    const r = await E('pairing.start'); if (!r) return;
    qr.className = 'qrbox'; qr.innerHTML = '';
    qr.append(h('img', { src: await host('qr', { text: r.qr }), alt: t('studio.connect.pairingQR') }), h('div', { class: 'scan' }));
    expires = new Date(r.expiresAt).getTime(); total = Math.max(1, (expires - Date.now()) / 1000);
    manual.innerHTML = '';
    manual.append(h('div', { class: 'dim small' }, t('studio.connect.ifTheCameraIsUnavailableEnterThis')),
      h('dl', { class: 'kv', style: { marginTop: '6px' } }, h('dt', null, t('studio.connect.pcAddress')), h('dd', { class: 'mono' }, (r.addresses || []).join(t('studio.connect.or'))), h('dt', null, t('studio.connect.port')), h('dd', { class: 'mono' }, r.port), h('dt', null, t('studio.connect.securityFingerprint')), h('dd', { class: 'mono tiny' }, r.fingerprint)),
      h('div', { style: { marginTop: '8px' } }, h('div', { class: 'dim tiny' }, t('studio.connect.oneTimeCode')), h('span', { class: 'code' }, r.shortCode)));
  };
  root.append(head('PAIRING', t('studio.shared.connectDevices'), null),
    stagger(h('div', { class: 'card' }, h('h3', null, ic('qr'), t('studio.connect.connectANewTablet')), h('p', { class: 'sub' }, t('studio.connect.inTheTabletAppTapScanQR')),
      h('div', { class: 'qrwrap' }, qr, h('div', { class: 'col', style: { gap: '16px' } }, h('div', { class: 'row', style: { gap: '18px' } }, cd, btn(t('studio.connect.createQRCodeCreateANewOne'), makeQr, { cls: 'primary', icon: 'qr' })), manual))),
      h('div', { class: 'grid g2', style: { marginTop: '14px' } }, cardH(t('studio.connect.pairedDevices'), 'tablet', null, devs),
        h('div', { class: 'col', style: { gap: '14px' } }, cardH(t('studio.connect.networkDiagnostics'), 'wifi', null, net, h('div', { style: { height: '10px' } }), btn(t('studio.connect.checkFirewallAndNetworkProfile'), async () => {
          const r = await E('firewall.check', null, 30000);
          info(t('studio.connect.networkDiagnostics'), t('studio.connect.firewallRuleNNNNetworkProfile', { rule: r?.rule, profiles: r?.profiles }), { icon: 'shield' });
        }, { icon: 'shield' })),
          cardH(t('studio.connect.wakeOnLANTurnThePCOn'), 'power', t('studio.connect.chooseTheWiredNetworkCardTheTablet'),
            field(t('studio.connect.adapter'), select([['', t('studio.connect.autoConnectedWiredAdapter')], ...wol.map(n => [n.id, `${n.name} · ${n.mac} · ${n.type} · ${n.iPv4 ?? ''}`])], curWol ?? '', v => T('settings.set', { key: 'wol.adapterId', value: v || null }))))))));
  const refreshDevices = async () => {
    const list = (await E('devices.list')) || [];
    devs.innerHTML = '';
    if (!list.length) devs.append(h('div', { class: 'empty' }, ic('tablet'), t('studio.connect.noDevicesArePairedYet')));
    list.forEach((d, i) => {
      const revoked = d.revokedAt != null;
      devs.append(h('div', { class: 'devcard', style: { '--i': i } }, h('span', { class: 'dv' + (d.online ? ' on' : '') }),
        h('div', { style: { flex: 1, minWidth: 0 } }, h('strong', null, d.name, ' ', h('span', { class: 'chip ' + (d.online ? 'ok' : revoked ? 'danger' : '') }, d.online ? t('studio.connect.connected') : revoked ? t('studio.connect.revoked') : t('studio.connect.offline'))),
          h('div', { class: 'dim tiny' }, t('studio.connect.pairedLastSeen', { model: d.model ?? '', paired: String(d.pairedAt ?? '').slice(0, 10), seen: ymdhm(d.lastSeen), address: d.lastAddress ?? '' }))),
        revoked ? btn(t('studio.connect.removeFromList'), async () => { await T('devices.forget', { deviceId: d.deviceId }); refreshDevices(); }, { cls: 'sm' })
          : btn(t('studio.connect.disconnect'), async () => {
            if (!await ask(t('studio.connect.revokeDevice'), t('studio.connect.revokeTrustForTheCurrentConnectionEnds', { name: d.name }), { danger: true, ok: t('studio.connect.revokeTrust') })) return;
            await T('devices.revoke', { deviceId: d.deviceId }); refreshDevices();
          }, { cls: 'sm danger', icon: 'logout' })));
    });
    const nd = await E('network.diagnostics');
    net.innerHTML = '';
    net.append(h('dt', null, t('studio.connect.listeningPort')), h('dd', null, `TCP ${nd?.port} `, nd?.serverError ? h('span', { style: { color: 'var(--bad)' } }, '⚠ ' + nd.serverError) : h('span', { class: 'chip ok' }, t('studio.connect.ok'))),
      h('dt', null, t('studio.home.lanAddress')), h('dd', { class: 'mono' }, (nd?.addresses || []).join(', ')), h('dt', null, t('studio.connect.serviceDiscovery')), h('dd', null, String(nd?.mdns ?? '')), h('dt', null, t('studio.connect.activeConnection')), h('dd', null, String(nd?.sessions ?? 0)));
  };
  await refreshDevices();
  scope.timer(() => {
    if (!expires) return;
    const left = Math.max(0, (expires - Date.now()) / 1000);
    cdNum.textContent = left > 0 ? Math.ceil(left) : t('studio.connect.expired');
    cd.querySelector('.fg').style.strokeDashoffset = String(238.8 * (1 - left / total));
    qr.classList.toggle('expired', left <= 0);
  }, 1000);
  scope.timer(refreshDevices, 3000, false);
  scope.on('device.connected', refreshDevices); scope.on('device.disconnected', refreshDevices);
}

// ════════════════════════ DATA ════════════════════════
async function DataView(root, scope) {
  const usage = h('div'), list = h('div', { class: 'list' });
  const fill = async () => {
    const u = await E('storage.usage');
    const parts = [['DB', u?.db, 'var(--accent)'], [t('studio.data.assets'), u?.assets, 'var(--accent3)'], [t('studio.data.backups'), u?.backups, 'var(--accent2)'], [t('studio.data.logs'), u?.logs, 'var(--warn)']];
    const tot = parts.reduce((s, p) => s + (p[1] || 0), 0) || 1;
    usage.innerHTML = '';
    const bar = h('div', { class: 'bar', style: { height: '14px' } }, parts.map(p => h('i', { style: { width: '0%', background: p[2] } })));
    usage.append(h('div', { class: 'row between', style: { marginBottom: '10px' } }, h('div', { class: 'stat' }, h('div', { class: 'val' }, bytes(tot))), btn(t('studio.data.openFolder'), () => host('shell.reveal', { path: u?.dataRoot }), { cls: 'sm', icon: 'folder' })),
      bar, h('div', { class: 'legend' }, parts.map(p => h('span', { style: { '--c': p[2] } }, `${p[0]} ${bytes(p[1])}`)), h('span', { style: { '--c': 'var(--faint)' } }, t('studio.data.sensorHistoryRows', { rows: u?.telemetryRows ?? 0 }))),
      dim(t('studio.data.location') + (u?.dataRoot ?? ''), 'tiny mono'));
    requestAnimationFrame(() => [...bar.children].forEach((el, i) => el.style.width = ((parts[i][1] || 0) / tot * 100) + '%'));
    list.innerHTML = '';
    const backups = (await E('backup.list')) || [];
    if (!backups.length) list.append(h('div', { class: 'empty' }, ic('backup'), t('studio.data.noBackupsYet')));
    backups.forEach((b, i) => list.append(h('div', { class: 'li', style: { cursor: 'default', animation: 'rise .4s var(--out) both', animationDelay: i * 30 + 'ms' } }, h('span', { class: 'ic' }, ic('backup')),
      h('span', { class: 'tx' }, h('strong', null, `${ymdhm(b.createdAt)} · ${b.kind}`), h('small', null, `${bytes(b.bytes)}${b.ok ? '' : ' · ' + t('studio.data.fileMissing')}`)),
      h('span', { class: 'act' },
        btn(t('studio.data.verify'), async () => { const ok = await E('backup.verify', { backupId: b.backupId }); ok === true ? toast(t('studio.data.integrityVerifiedSHA256Matches'), 'ok') : toast(t('studio.data.damagedOrMissing'), 'err'); }, { cls: 'xs', icon: 'shield' }),
        btn(t('studio.data.restore'), async () => {
          const pv = await E('backup.preview', { backupId: b.backupId });
          if (!await ask(t('studio.data.restorePreview'), t('studio.data.restoreTheProfilesFromThisBackupN', { profiles: (pv?.profiles || []).map(p => '• ' + p).join('\n'), assets: pv?.assets }), { danger: true, ok: t('studio.data.restore2') })) return;
          const n = await T('backup.restore', { backupId: b.backupId }, 600000);
          if (n != null) { await doc.load(); info(t('studio.data.restored'), t('studio.data.restoredProfilesReviewThemThenPressApply', { count: n })); }
          await fill();
        }, { cls: 'xs', icon: 'refresh' }),
        btn('', async () => { if (await ask(t('studio.data.deleteBackup'), t('studio.data.deleteThisBackupFile'), { danger: true, ok: t('studio.shared.delete') })) { await E('backup.delete', { backupId: b.backupId }); await fill(); } }, { cls: 'xs icon danger', icon: 'trash' })))));
  };
  root.append(head('DATA', t('studio.data.dataBackup'), null),
    stagger(cardH(t('studio.data.storage'), 'database', null, usage),
      cardH(t('studio.data.backups'), 'backup', t('studio.data.takesAConsistentSQLiteSnapshotAndKeeps'),
        h('div', { style: { marginBottom: '12px' } }, btn(t('studio.data.backUpNow'), async () => { await E('backup.create', null, 600000); toast(t('studio.data.backupCreated'), 'ok'); await fill(); }, { cls: 'primary', icon: 'backup' })), list),
      cardH(t('studio.data.exportImportProfileTraydeck'), 'download', t('studio.data.scriptsPowerActionsAbsolutePathsAndAutomation'),
        row(btn(t('studio.data.exportTheCurrentProfile'), async () => {
          const path = await host('dialog.save', { fileName: `${P().name}_${stamp().slice(0, 8)}.traydeck`, filter: t('studio.data.trayProfileTraydeck') }); if (!path) return;
          await doc.save(); await E('profile.export', { path }, 600000); toast(t('studio.data.exportedCredentialsAndPrivateKeysExcluded'), 'ok');
        }, { icon: 'download' }),
          btn(t('studio.data.importAProfile'), async () => {
            const f = await host('dialog.open', { filter: t('studio.data.trayProfileTraydeck') }); if (!f?.length) return;
            const r = await T('profile.import', { path: f[0] }, 600000); if (!r) return;
            info(t('studio.data.importResult'), t('studio.data.importedAsANewProfileIdN', { id: r.profileId, disabled: (r.disabled || []).map(x => '• ' + x).join('\n') || t('studio.shared.none'), missing: (r.missingApps || []).join(', ') || t('studio.shared.none') }));
          }, { icon: 'upload' })))));
  await fill();
}

// ════════════════════════ LOGS ════════════════════════
async function LogsView(root, scope) {
  let mode = 'audit', category = '';
  const out = h('div', { class: 'logview' });
  const search = text('', () => { }, { placeholder: t('studio.shared.search') }); search.addEventListener('input', () => tick());
  const line = (cls, ...parts) => h('div', { class: cls }, ...parts);
  const tick = async () => {
    const q = search.value.trim();
    const atBottom = out.scrollTop < 4;
    let rows = [];
    if (mode === 'audit') rows = ((await E('audit.recent', { n: 400, category: category || null, search: q || null })) || []).map(x => line(sevClass(x.severity) === 'error' ? 'e' : sevClass(x.severity) === 'warn' ? 'w' : '', h('span', { class: 't' }, new Date(x.ts).toLocaleString(locale(), { hour12: false }) + '  '), `${String(x.severity).padEnd(5)} `, h('span', { class: 'c' }, `[${x.category}] `), `${x.code} ${x.details ?? ''}`));
    else if (mode === 'engine') rows = ((await E('logs.tail', { lines: 500 })) || []).filter(s => !q || s.toLowerCase().includes(q.toLowerCase())).reverse().map(s => line(/"(Error|Critical)"|\berror\b/i.test(s) ? 'e' : /"Warning"/.test(s) ? 'w' : '', s));
    else if (mode === 'ledger') rows = ((await E('ledger.recent', { n: 200 })) || []).map(x => line(/FAIL|REJECT/.test(x.state) ? 'e' : '', h('span', { class: 't' }, x.ts + '  '), `${String(x.state).padEnd(16)} ${x.requestId} ${x.resultJson ?? ''}`));
    else rows = ((await E('sensors.health')) || []).map(x => line(x.ok ? '' : 'w', `${String(x.provider).padEnd(12)} ok=${x.ok} sensors=${x.sensorCount} readMs=${x.lastReadMs} ${x.message ?? ''}`));
    out.replaceChildren(...rows);
    if (!rows.length) out.append(line('t', t('studio.logs.noEntries')));
    if (atBottom) out.scrollTop = 0;
  };
  root.append(head('DIAGNOSTICS', t('studio.shared.diagnosticsLogs'), t('studio.logs.tokensPrivateKeysAndTypedTextAre'),
    btn(t('studio.logs.exportDiagnostics'), async () => {
      const mask = await modal({ title: t('studio.logs.exportDiagnostics2'), msg: t('studio.logs.hideIPAddressesAndUserPathsRecommended'), icon: 'download', cancelValue: null, buttons: [{ label: t('studio.shared.cancel'), value: null, cls: 'ghost' }, { label: t('studio.logs.doNotHide'), value: false }, { label: t('studio.logs.hideRecommended'), value: true, cls: 'primary' }] });
      if (mask == null) return;
      const path = await host('dialog.save', { fileName: `TRAY_diagnostics_${stamp()}.zip`, filter: 'ZIP|*.zip' }); if (!path) return;
      await host('diag.export', { path, mask }); toast(t('studio.logs.savedTo') + path, 'ok');
    }, { icon: 'download' })),
    h('div', { class: 'card', style: { marginBottom: '14px' } }, h('div', { class: 'row', style: { gap: '12px' } },
      seg([['audit', t('studio.logs.eventsAudit')], ['engine', t('studio.logs.engineLog')], ['ledger', t('studio.logs.commandLedger')], ['sensors', t('studio.logs.sensorProviders')]], mode, v => { mode = v; tick(); }),
      h('div', { style: { width: '160px' } }, select([['', t('studio.logs.allCategories')], ['pairing', t('studio.logs.pairing')], ['sync', t('studio.logs.sync')], ['profile', t('studio.logs.profile')], ['alert', t('studio.themes.warning')], ['security', t('studio.logs.security')], ['network', t('studio.logs.network')], ['backup', t('studio.data.backups')]], '', v => { category = v; tick(); })),
      h('div', { class: 'search', style: { width: '220px' } }, ic('search'), search),
      toggle(t('studio.logs.verboseLogClearedAutomaticallyAfter1Hour'), false, v => T('logs.setVerbose', { enabled: v })))), out);
  scope.timer(tick, 3000);
}

// ════════════════════════ SETTINGS ════════════════════════
/** Weather (opt-in): Open-Meteo, free, no key. Only rounded coordinates are sent, every 15 min, while enabled. */
function weatherCard() {
  const box = h('div');
  (async () => {
    const [en, lat, lon, place] = await Promise.all(['weather.enabled', 'weather.lat', 'weather.lon', 'weather.place'].map(k => E('settings.get', { key: k })));
    const cur = h('div', { class: 'dim small', style: { margin: '6px 0 10px' } }, place ? t('studio.settings.currentLocation', { place: place, lat: (+lat).toFixed(2), lon: (+lon).toFixed(2) }) : t('studio.settings.noLocationSet'));
    const results = h('div', { class: 'list', style: { marginTop: '8px' } });
    const q = text('', () => { }, { placeholder: t('studio.settings.cityNameEGSeoulTokyo') });
    const search = async () => {
      if (!q.value.trim()) return;
      results.innerHTML = '';
      const r = await T('weather.geocode', { query: q.value.trim() }, 20000);
      if (!r?.length) { results.append(dim(r ? t('studio.settings.noResults') : t('studio.settings.checkThatThePCIsConnectedTo'))); return; }
      for (const x of r) results.append(h('div', { class: 'li', onclick: async () => {
        const label = [x.name, x.admin, x.country].filter(Boolean).join(', ');
        await T('settings.set', { key: 'weather.lat', value: x.lat }); await T('settings.set', { key: 'weather.lon', value: x.lon });
        await T('settings.set', { key: 'weather.place', value: x.name }); await T('settings.set', { key: 'weather.enabled', value: true });
        cur.textContent = t('studio.settings.currentLocation', { place: label, lat: x.lat.toFixed(2), lon: x.lon.toFixed(2) }); results.innerHTML = ''; toast(t('studio.settings.weatherLocationSetTo', { name: x.name }), 'ok');
      } }, h('span', { class: 'ic' }, ic('pin')), h('span', { class: 'tx' }, h('strong', null, x.name), h('small', null, [x.admin, x.country].filter(Boolean).join(', ') + ` · ${x.lat.toFixed(2)}, ${x.lon.toFixed(2)}`))));
    };
    q.addEventListener('keydown', e => { if (e.key === 'Enter') search(); });
    box.append(toggle(t('studio.settings.useWeatherThePCAsksOpenMeteo'), en === true, v => T('settings.set', { key: 'weather.enabled', value: v })), cur,
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('div', { class: 'search', style: { flex: 1 } }, ic('search'), q), btn(t('studio.shared.search'), search, { cls: 'primary', icon: 'search' })), results);
  })();
  return cardH(t('studio.settings.weather'), 'wxcloud', t('studio.settings.usedByWeatherTilesAndTheAmbient'), box);
}

async function SettingsView(root, scope) {
  const get = k => E('settings.get', { key: k });
  const set = (k, v) => T('settings.set', { key: k, value: v });
  const [auto, obs0, vis, port, grace, rawH, aggD, shot, themeAudio, throttle] = await Promise.all([E('autostart.get'), get('obs'), get('visualizer.enabled'), get('network.port'), get('automation.manualGraceSec'), get('history.rawHours'), get('history.aggDays'), get('screenshot.dir'), get('theme.audioOn'), get('theme.audioThrottleMs')]);
  const obs = obs0 && typeof obs0 === 'object' ? obs0 : { host: '127.0.0.1', port: 4455, password: null, enabled: false };
  const profBox = h('div', { class: 'list' });
  const fillProfiles = async () => {
    const profiles = (await E('profile.list')) || [];
    profBox.innerHTML = '';
    for (const p of profiles) profBox.append(h('div', { class: 'li' + (p.active ? ' on' : ''), style: { cursor: 'default' } }, h('span', { class: 'ic' }, ic(p.active ? 'check' : 'grid')), h('span', { class: 'tx' }, h('strong', null, p.name), h('small', null, `r${p.activeRevision}${p.active ? ' · ' + t('studio.settings.inUse') : ''}`)),
      p.active ? null : h('span', { class: 'act' },
        btn(t('studio.settings.switch'), async () => { await T('profile.switch', { profileId: p.profileId }); await doc.load(); toast(t('studio.settings.switchedTheTabletUpdatesImmediately'), 'ok'); fillProfiles(); }, { cls: 'xs primary' }),
        btn('', async () => { if (await ask(t('studio.settings.deleteProfile'), t('studio.settings.deleteTheProfile', { name: p.name }), { danger: true, ok: t('studio.shared.delete') })) { await T('profile.delete', { profileId: p.profileId }); fillProfiles(); } }, { cls: 'xs icon danger', icon: 'trash' }))));
  };
  const intIn = (cur, lo, hi, key, def) => text(String(cur ?? def), async v => { const n = parseInt(v, 10); if (Number.isFinite(n)) { await set(key, clamp(n, lo, hi)); toast(t('studio.settings.saved'), 'ok', 1500); } });
  const LANG_ITEMS = [['auto', t('studio.settings.langAuto')], ['ko', t('studio.settings.langKo')], ['en', t('studio.settings.langEn')], ['ja', t('studio.settings.langJa')], ['zh-CN', t('studio.settings.langZh')]];
  root.append(head('PREFERENCES', t('studio.ambient.settings'), null), stagger(
    cardH(t('studio.settings.language'), 'globe', t('studio.settings.languageHint'),
      field(t('studio.settings.language'), seg(LANG_ITEMS, langChoice(), v => { setLang(v); E('settings.set', { key: 'ui.lang', value: v === 'auto' ? null : v }).catch(() => { }); }))),
    h('div', { class: 'grid g2' },
      cardH(t('studio.settings.startup'), 'power', t('studio.settings.closingTheStudioWindowKeepsTheEngine'),
        toggle(t('studio.settings.startTheEngineAtWindowsSignIn'), auto === true, async (v, inp) => { const r = await E('autostart.set', { enabled: v }); if (r === v) toast(t('studio.settings.applied'), 'ok'); else { toast(t('studio.settings.couldNotApply'), 'err'); inp.checked = !v; } })),
      cardH(t('studio.logs.network'), 'wifi', t('studio.settings.remoteControlFromThePublicInternetAnd'),
        field(t('studio.settings.listeningPortTCP'), text(String(port ?? S.info.defaultPort), async v => { const n = parseInt(v, 10); if (n > 1024 && n < 65536) { await set('network.port', n); info(t('studio.settings.changePort'), t('studio.settings.takesEffectWhenTheEngineRestartsThe')); } else toast(t('studio.settings.enterAValueBetween1025And65535'), 'err'); })))),
    (() => {
      const st = h('div', { class: 'dim small' });
      const paint = () => E('integrations.status').then(s2 => {
        st.innerHTML = '';
        const o = s2?.obs || {}, d = s2?.discord || {}, m = s2?.media;
        st.append(h('div', null, t('studio.integrations.obsState', { state: o.connected ? (o.streaming ? t('studio.integrations.live') : t('studio.integrations.connected')) : t('studio.integrations.offline'), scene: o.scene || '—', mic: o.micMuted ? t('studio.integrations.muted') : t('studio.integrations.unmuted') })),
          h('div', null, t('studio.integrations.discordState', { state: d.connected ? (d.muted ? t('studio.integrations.muted') : t('studio.integrations.unmuted')) : t('studio.integrations.offline'), user: d.user || '—' })),
          h('div', null, m ? t('studio.integrations.nowPlaying', { title: m.title || '—', artist: m.artist || '—', status: m.status || '' }) : t('studio.integrations.noMedia')));
      }).catch(() => { });
      paint(); scope.timer(paint, 4000);
      return cardH(t('studio.settings.obsStudioIntegrationOptional'), 'record', t('studio.settings.inOBSToolsWebSocketServerSettingsEnable'),
        field(t('studio.settings.enable'), toggle('', obs.enabled === true, async v => { obs.enabled = v; await set('obs', { ...obs }); paint(); })),
        field(t('studio.home.host'), text(obs.host, async v => { obs.host = v; await set('obs', { ...obs }); })),
        field(t('studio.connect.port'), text(String(obs.port ?? 4455), async v => { obs.port = parseInt(v, 10) || 4455; await set('obs', { ...obs }); })),
        field(t('studio.shared.password'), text(obs.password == null ? '' : '********', async v => { if (v !== '********') { obs.password = v || null; await set('obs', { ...obs }); } }, { type: 'password' })),
        field(t('studio.integrations.obsMic'), text(obs.micInput ?? 'Mic/Aux', async v => { obs.micInput = v || 'Mic/Aux'; await set('obs', { ...obs }); })),
        field('', h('div', { class: 'row' }, btn(t('studio.integrations.testObs'), async () => { const r = await E('integrations.obs.test'); toast(r?.ok ? t('studio.integrations.obsOk') : t('studio.integrations.obsFail', { msg: r?.message || r?.code || '' }), r?.ok ? 'ok' : 'err', 6000); paint(); }, { cls: 'sm', icon: 'link' }))),
        st);
    })(),
    (() => {
      const ha = { url: '', token: '' };
      const box = h('div');
      const st = h('div', { class: 'dim small' });
      Promise.all([get('ha.url'), get('ha.token')]).then(([u, tk]) => {
        ha.url = u || ''; ha.token = tk || '';
        box.prepend(
          field(t('studio.integrations.haUrl'), text(ha.url, async v => { ha.url = v.trim(); await set('ha.url', ha.url || null); })),
          field(t('studio.integrations.haToken'), text(ha.token ? '********' : '', async v => { if (v !== '********') { ha.token = v.trim(); await set('ha.token', ha.token || null); } }, { type: 'password' })),
          field('', btn(t('studio.integrations.haTest'), async () => { const r = await E('integrations.ha.test', { baseUrl: ha.url }); st.textContent = r?.ok ? t('studio.integrations.haOk') : t('studio.integrations.haFail', { msg: r?.message || r?.code || '' }); }, { cls: 'sm', icon: 'link' })),
          st, dim(t('studio.integrations.haTokenHint')));
      }).catch(() => { });
      return cardH(t('studio.integrations.haTitle'), 'home', t('studio.integrations.haSub'), box);
    })(),
    (() => {
      const dg = { enabled: false, clientId: '' };
      const box = h('div');
      const paint = () => E('integrations.status').then(s2 => {
        box.innerHTML = '';
        const d = s2?.discord || {};
        box.append(h('div', { class: 'dim small' }, t('studio.integrations.discordDetail', { state: d.connected ? t('studio.integrations.connected') : t('studio.integrations.offline'), mute: d.muted ? t('studio.integrations.muted') : t('studio.integrations.unmuted'), deaf: d.deafened ? t('studio.integrations.deafened') : t('studio.integrations.notDeafened'), user: d.user || '—', error: d.error || '' })));
      }).catch(() => { });
      Promise.all([get('discord.enabled'), get('discord.clientId')]).then(([en, cid]) => {
        dg.enabled = en === true; dg.clientId = cid || '';
        box.prepend(
          field(t('studio.settings.enable'), toggle('', dg.enabled, async v => { dg.enabled = v; await set('discord.enabled', v); })),
          field(t('studio.integrations.clientId'), text(dg.clientId, async v => { dg.clientId = v.trim(); await set('discord.clientId', dg.clientId || null); })),
          dim(t('studio.integrations.clientIdHint')));
        paint();
      }).catch(() => { });
      scope.timer(paint, 5000);
      return cardH(t('studio.integrations.discordTitle'), 'mic', t('studio.integrations.discordSub'), box);
    })(),
    h('div', { class: 'grid g2' },
      cardH(t('studio.settings.musicVisualizer'), 'wave', t('studio.settings.analysedOnlyAfterYouAgreeAndOnly'),
        toggle(t('studio.settings.allowPCAudioAnalysisWASAPILoopback'), vis === true, v => T('visualizer.setConsent', { enabled: v })),
        field(t('studio.integrations.themeAudio'), toggle(t('studio.integrations.themeAudioHint'), themeAudio !== false, v => set('theme.audioOn', v))),
        field(t('studio.integrations.themeAudioThrottle'), text(String(throttle ?? 33), async v => { const n = parseInt(v, 10); if (n >= 16 && n <= 500) { await set('theme.audioThrottleMs', n && n !== 33 ? n : null); toast(t('studio.settings.saved'), 'ok', 1500); } }))),
      cardH(t('studio.settings.automationHistory'), 'activity', t('studio.settings.someSettingsTakeEffectAfterTheEngine'),
        field(t('studio.settings.graceAfterAManualChoiceSeconds'), intIn(grace, 0, 3600, 'automation.manualGraceSec', 30)),
        field(t('studio.settings.detailedSensorHistoryHours'), intIn(rawH, 1, 720, 'history.rawHours', 24)),
        field(t('studio.settings.keep1MinuteAggregatesDays'), intIn(aggD, 1, 3650, 'history.aggDays', 30)),
        field(t('studio.settings.screenshotFolder'), text(shot ?? '', v => set('screenshot.dir', v || null))))),
    weatherCard(),
    cardH(t('studio.logs.profile'), 'grid', null, profBox, h('div', { class: 'row', style: { marginTop: '12px' } },
      btn(t('studio.settings.newProfileDefaultTemplate'), async () => { await T('profile.create', { name: t('studio.settings.newProfile'), template: 'default' }); fillProfiles(); }, { icon: 'plus' }),
      btn(t('studio.settings.newEmptyProfile'), async () => { await T('profile.create', { name: t('studio.settings.emptyProfile'), template: 'empty' }); fillProfiles(); }, { icon: 'plus' }))),
    cardH(t('studio.update.cardTitle'), 'download', t('studio.update.cardSub'), updateCard()),
    cardH(t('deck.bundle.title'), 'activity', t('deck.bundle.body'), bundleCard()),
    cardH(t('studio.settings.about'), 'sparkle', null, h('dl', { class: 'kv' }, h('dt', null, 'Studio'), h('dd', null, `TRAY Control Deck Studio ${S.info.studioVersion} (HTML · WebView2)`), h('dt', null, t('studio.settings.protocol')), h('dd', null, 'v' + S.info.protocol),
      h('dt', null, t('studio.settings.integrity')), h('dd', null, t('studio.settings.thisMayBeAnUnsignedPersonalBuild')), h('dt', null, t('studio.settings.licenses')), h('dd', null, t('studio.settings.thirdPARTYNOTICESMdInTheInstall')),
      h('dt', null, t('studio.settings.classicUI')), h('dd', null, t('studio.settings.ifYouRunIntoProblemsAddClassic'))),
      btn(t('patchnotes.open'), () => window.showPatchNotesAgain?.(), { cls: 'sm', icon: 'sparkle' }))));
  await fillProfiles();
}

export const VIEWS = {
  home: { render: HomeView }, library: { render: LibraryView }, sensors: { render: SensorsView }, media: { render: MediaView }, macros: { render: MacrosView },
  automation: { render: AutomationView }, themes: { render: ThemesView }, ambient: { render: AmbientView }, connect: { render: ConnectView },
  data: { render: DataView }, logs: { render: LogsView }, settings: { render: SettingsView },
};
