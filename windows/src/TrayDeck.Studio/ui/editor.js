// Deck editor: page list (drag to reorder), tablet canvas (drag/resize/marquee/arrow keys, collision ghost),
// properties panel (tile / action / sensor / control / media / page). Every edit goes through doc.mutate (undoable).
import { createFx, applyTheme } from './fx/themefx.js';
import { S, doc, E, T, h, ic, btn, field, text, num, select, toggle, color, dim, toast, ask, info, modal, popover, keepFocus, mk, newId, freeCell, assetUrl, refreshCache, host, actionLabel, t as tr } from './core.js';

export const ICONS = ['globe', 'folder', 'activity', 'settings', 'terminal', 'volume', 'mute', 'mic', 'play', 'next', 'prev', 'copy', 'paste', 'chip', 'rewind', 'clock',
  'youtube', 'music', 'code', 'hammer', 'check', 'gamepad', 'record', 'video', 'camera', 'lock', 'moon', 'refresh', 'power', 'x', 'zap', 'monitor', 'sun', 'sun-dim', 'home', 'open', 'keyboard', 'mouse', 'star', 'app'];
const KINDS = [['action', tr('studio.editor.button'), 'app'], ['sensor', tr('studio.ambient.sensors'), 'chip'], ['slider', tr('studio.editor.slider'), 'sliders'], ['dial', tr('studio.editor.dial'), 'dial'], ['joystick', tr('studio.editor.joystick'), 'joystick'], ['touchpad', tr('studio.editor.touchpad'), 'touchpad'],
  ['video', tr('studio.media.video'), 'video'], ['image', tr('studio.editor.imageGIF'), 'image'], ['clock', tr('studio.ambient.clock'), 'clock'], ['nowPlaying', tr('studio.editor.nowPlaying'), 'nowplaying'], ['visualizer', tr('studio.settings.musicVisualizer'), 'wave'], ['label', tr('studio.themestudio.label'), 'type'],
  ['timer', tr('studio.editor.timerPomodoro'), 'timer'], ['note', tr('studio.editor.note'), 'note'], ['weather', tr('studio.settings.weather'), 'wxcloud'], ['calendar', tr('studio.editor.calendar'), 'calendar'], ['slideshow', tr('studio.editor.photoSlideshow'), 'image']];
const KIND_ICON = Object.fromEntries(KINDS.map(k => [k[0], k[2]]));
const RATIOS = [[[2000, 1200], tr('studio.editor.galaxyTabS6LiteLandscape20001200')], [[2560, 1600], tr('studio.editor.25601600Landscape')], [[1920, 1200], tr('studio.editor.19201200Landscape')], [[1280, 800], tr('studio.editor.1280800Landscape')], [[1200, 2000], tr('studio.editor.s6LitePortrait12002000')]];

const ed = { sel: new Set(), primary: null, ratio: [2000, 1200], swap: true, clip: null, styleClip: null, seen: new Set(), lastPage: null, fx: false, fxCtl: null, fxKey: '', grid: true };
const P = () => doc.P;
const page = () => doc.page;
const themeOf = pg => (P().themes || []).find(t => t.themeId === pg.themeId) || S.catalog.themes.find(t => t.themeId === pg.themeId) || S.catalog.themes[0];
const isBuiltinTheme = id => S.catalog.themeIds.includes(id);
const assets = (prefix) => S.assets.filter(a => a.mime.startsWith(prefix));

export async function EditorView(root, scope) {
  await refreshCache().catch(() => { });
  const pagesCol = h('aside', { class: 'ed-pages' });
  const toolbar = h('div', { class: 'toolbar' });
  const screen = h('div', { class: 'screen' });
  const device = h('div', { class: 'device' }, screen);
  const stage = h('div', { class: 'stage' }, device);
  const props = h('aside', { class: 'ed-props' });
  root.append(h('div', { class: 'editor' }, pagesCol, h('div', { class: 'ed-center' }, toolbar, stage,
    h('div', { class: 'stage-hint' }, tr('studio.editor.stageHint'))), props));

  let geo = null;
  let raf = 0;
  const renderAll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!scope.alive) return; renderPages(); renderStage(); keepFocus(props, renderProps); }); };
  scope.onDoc(renderAll);
  const ro = new ResizeObserver(() => renderStage()); ro.observe(stage); scope.add(() => ro.disconnect());
  window.editorShowIssues = () => { ed.sel.clear(); ed.primary = null; renderStage(); renderProps(); props.querySelector('.issues')?.scrollIntoView({ behavior: 'smooth' }); };

  // ───────── toolbar ─────────
  const addBtn = btn(tr('studio.editor.addTile2'), () => openAdd(addBtn), { cls: 'sm primary', icon: 'plus' });
  toolbar.append(
    select(RATIOS.map(([v, l]) => [v.join('x'), l]), ed.ratio.join('x'), v => { ed.ratio = v.split('x').map(Number); renderStage(); }),
    h('span', { class: 'tsep' }), addBtn,
    btn('', copy, { cls: 'sm icon', icon: 'copy', tip: tr('studio.editor.copyCtrlC') }), btn('', paste, { cls: 'sm icon', icon: 'paste', tip: tr('studio.editor.pasteCtrlV') }),
    btn('', () => { copy(); paste(); }, { cls: 'sm icon', icon: 'dup', tip: tr('studio.editor.duplicateCtrlD') }), btn('', deleteSel, { cls: 'sm icon danger', icon: 'trash', tip: tr('studio.editor.deleteDelete') }),
    h('span', { class: 'tsep' }), btn('', copyStyle, { cls: 'sm icon', icon: 'palette', tip: tr('studio.editor.copyStyleCtrlShiftC') }), btn('', pasteStyle, { cls: 'sm icon', icon: 'sparkle', tip: tr('studio.editor.pasteStyleEverySelectedTileCtrlShift') }),
    h('span', { class: 'tsep' }), (() => { const b = btn(tr('studio.editor.list'), () => tileList(b), { cls: 'sm', icon: 'list', tip: tr('studio.editor.thisPageSTilesSearch') }); return b; })(),
    (() => { const b = btn(tr('studio.sensors.history'), () => historyPanel(b), { cls: 'sm', icon: 'backup', tip: tr('studio.editor.editHistoryJumpBackToAnyPoint') }); return b; })(),
    btn(tr('studio.editor.phonePreview'), phonePreview, { cls: 'sm', icon: 'tablet', tip: tr('studio.editor.howThisPageReFlowsInThe') }),
    toggle(tr('studio.editor.effects'), ed.fx, v => { ed.fx = v; ed.fxKey = ''; renderStage(); }), toggle(tr('studio.editor.grid'), ed.grid, v => { ed.grid = v; renderStage(); }),
    h('span', { class: 'tsep' }), btn(tr('studio.editor.runTest'), testSelected, { cls: 'sm', icon: 'test', tip: tr('studio.editor.reallyRunTheSelectedButtonSTap') }),
    h('span', { class: 'tsep' }), toggle(tr('studio.editor.swapWhenOccupied'), ed.swap, v => ed.swap = v));
  scope.add(() => { ed.fxCtl?.destroy(); ed.fxCtl = null; ed.fxKey = ''; });

  function openAdd(anchor, at) {
    const close = popover(anchor, h('div', { class: 'pop-grid' }, KINDS.map(([k, l, i]) => h('button', { class: 'pop-item', onclick: () => { close(); addKind(k, at); } }, ic(i), l))));
  }

  // ───────── keyboard ─────────
  const onKey = e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('.scrim')) return;
    const k = e.key;
    if (k === 'Delete') { deleteSel(); e.preventDefault(); }
    else if (e.ctrlKey && e.shiftKey && k.toLowerCase() === 'c') { copyStyle(); e.preventDefault(); }
    else if (e.ctrlKey && e.shiftKey && k.toLowerCase() === 'v') { pasteStyle(); e.preventDefault(); }
    else if (e.ctrlKey && k.toLowerCase() === 'c') { copy(); e.preventDefault(); }
    else if (e.ctrlKey && k.toLowerCase() === 'v') { paste(); e.preventDefault(); }
    else if (e.ctrlKey && k.toLowerCase() === 'd') { copy(); paste(); e.preventDefault(); }
    else if (e.ctrlKey && k.toLowerCase() === 'a') { ed.sel = new Set(page()?.tiles.map(t => t.tileId)); ed.primary = [...ed.sel][0] || null; renderStage(); renderProps(); e.preventDefault(); }
    else if (k === 'Escape') { ed.sel.clear(); ed.primary = null; renderStage(); renderProps(); }
    else if (k.startsWith('Arrow') && ed.primary) {
      const t = sel(); if (!t) return;
      const [dr, dc] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
      moveTile(t.tileId, t.row + dr, t.col + dc); e.preventDefault();
    }
  };
  document.addEventListener('keydown', onKey); scope.add(() => document.removeEventListener('keydown', onKey));

  // ───────── pages ─────────
  function renderPages() {
    if (!P()) return;
    const sorted = doc.pagesSorted();
    pagesCol.innerHTML = '';
    pagesCol.append(h('header', null, h('h3', null, 'PAGES'),
      h('div', { class: 'row' }, btn(tr('studio.editor.add'), addPage, { cls: 'xs primary', icon: 'plus' }), btn(tr('studio.themestudio.duplicate'), dupPage, { cls: 'xs', icon: 'dup' }), btn('', delPage, { cls: 'xs icon danger', icon: 'trash', tip: tr('studio.editor.deletePage') })),
      h('div', { class: 'row', style: { marginTop: '6px' } }, btn('', () => movePage(-1), { cls: 'xs icon', icon: 'up', tip: tr('studio.editor.forward') }), btn('', () => movePage(1), { cls: 'xs icon', icon: 'down', tip: tr('studio.editor.back') }), btn(tr('studio.editor.setAsHome'), setHome, { cls: 'xs', icon: 'home' }))));
    const list = h('div', { class: 'ed-plist' });
    sorted.forEach((pg, i) => {
      const th = themeOf(pg).tokens;
      const mini = h('div', { class: 'mini', style: { background: pg.background?.color || th.background, gridTemplateColumns: `repeat(${pg.grid.columns},1fr)`, gridTemplateRows: `repeat(${pg.grid.rows},1fr)` } });
      for (const t of pg.tiles) mini.append(h('i', { style: { gridRow: `${t.row + 1} / span ${t.rowSpan}`, gridColumn: `${t.col + 1} / span ${t.colSpan}`, background: t.style?.background || th.surface, boxShadow: `inset 0 -2px 0 ${t.style?.accent || th.accent}` } }));
      const c = h('div', { class: 'pcard' + (pg.pageId === doc.pageId ? ' on' : ''), style: { '--i': i }, draggable: true }, mini,
        h('strong', null, pg.pageId === P().homePageId ? ic('home') : null, pg.name), h('small', null, tr('studio.editor.pageSummary', { cols: pg.grid.columns, rows: pg.grid.rows, tiles: pg.tiles.length, theme: themeOf(pg).name })));
      c.onclick = () => { if (doc.pageId === pg.pageId) return; doc.pageId = pg.pageId; ed.sel.clear(); ed.primary = null; renderPages(); renderStage(); renderProps(); };
      c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-page', pg.pageId); c.classList.add('drag'); });
      c.addEventListener('dragend', () => c.classList.remove('drag'));
      c.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-page')) { e.preventDefault(); c.classList.add('over'); } });
      c.addEventListener('dragleave', () => c.classList.remove('over'));
      c.addEventListener('drop', e => {
        e.preventDefault(); c.classList.remove('over');
        const from = e.dataTransfer.getData('text/x-page'); if (!from || from === pg.pageId) return;
        doc.mutate(tr('studio.editor.reorderPages'), p => { const l = [...p.pages].sort((a, b) => a.order - b.order); const a = l.findIndex(x => x.pageId === from); const [m] = l.splice(a, 1); l.splice(l.findIndex(x => x.pageId === pg.pageId) + (a <= l.findIndex(x => x.pageId === pg.pageId) ? 1 : 0), 0, m); l.forEach((x, k) => x.order = k); });
      });
      list.append(c);
    });
    pagesCol.append(list);
  }
  function addPage() {
    const id = newId('pg');
    doc.mutate(tr('studio.editor.addPage'), p => p.pages.push(mk.page({ pageId: id, name: 'PAGE ' + (p.pages.length + 1), order: p.pages.length ? Math.max(...p.pages.map(x => x.order)) + 1 : 0, themeId: page()?.themeId || 'classic' })));
    doc.pageId = id; renderAll();
  }
  function dupPage() {
    const src = page(); if (!src) return; const id = newId('pg');
    doc.mutate(tr('studio.editor.duplicatePage'), p => {
      const c = structuredClone(src); c.pageId = id; c.name = src.name + tr('studio.editor.copy'); c.order = src.order + 1;
      for (const pg of p.pages) if (pg.order > src.order) pg.order++;
      for (const t of c.tiles) t.tileId = newId('t'); // tile ids are unique profile-wide
      p.pages.push(c);
    });
    doc.pageId = id; renderAll();
  }
  async function delPage() {
    const pg = page(); if (!pg) return;
    if (P().pages.length <= 1) return info(tr('studio.editor.deletePage'), tr('studio.editor.theLastPageCannotBeDeleted'), { icon: 'warn' });
    const refs = P().actions.filter(a => a.type === 'deck.page' && a.args?.pageId === pg.pageId).length + P().rules.filter(r => r.actions.some(a => a.pageId === pg.pageId)).length;
    if (!await ask(tr('studio.editor.deletePage'), tr('studio.editor.deleteThePageNNTilesOnIt', { page: pg.name, tiles: pg.tiles.length, refs: refs }), { danger: true, ok: tr('studio.shared.delete') })) return;
    doc.mutate(tr('studio.editor.deletePage'), p => {
      p.pages = p.pages.filter(x => x.pageId !== pg.pageId);
      if (p.homePageId === pg.pageId) p.homePageId = [...p.pages].sort((a, b) => a.order - b.order)[0].pageId;
      for (const a of p.actions) if (a.type === 'deck.page' && a.args?.pageId === pg.pageId) a.args.pageId = 'home';
      for (const r of p.rules) r.actions = r.actions.filter(a => a.pageId !== pg.pageId);
      [...p.pages].sort((a, b) => a.order - b.order).forEach((x, i) => x.order = i);
    });
    doc.pageId = doc.pagesSorted()[0].pageId; renderAll();
  }
  function movePage(d) {
    const id = page()?.pageId; if (!id) return;
    doc.mutate(tr('studio.editor.reorderPages'), p => { const l = [...p.pages].sort((a, b) => a.order - b.order); const i = l.findIndex(x => x.pageId === id), j = i + d; if (j < 0 || j >= l.length) return;[l[i], l[j]] = [l[j], l[i]]; l.forEach((x, k) => x.order = k); });
  }
  function setHome() { const pg = page(); if (pg) doc.mutate(tr('studio.editor.setAsHomePage'), p => p.homePageId = pg.pageId); }

  // ───────── tiles: add/copy/paste/delete/test ─────────
  const sel = () => page()?.tiles.find(t => t.tileId === ed.primary) || null;
  function addKind(kind, at) {
    const pg = page(); if (!pg) return;
    const label = { timer: tr('studio.editor.timer'), note: tr('studio.editor.note'), weather: tr('studio.settings.weather'), calendar: '', slideshow: tr('studio.ambient.photos'), action: tr('studio.editor.newButton'), sensor: 'CPU', slider: tr('studio.editor.volume'), dial: tr('studio.editor.dial'), joystick: tr('studio.editor.arrowKeys'), touchpad: tr('studio.editor.touchpad'), video: tr('studio.media.video'), image: tr('studio.media.image'), clock: tr('studio.ambient.clock'), nowPlaying: tr('studio.editor.nowPlaying'), visualizer: tr('studio.editor.pcAudio') }[kind] || tr('studio.themestudio.label');
    const t = mk.tile({ kind, label });
    if (['slider', 'dial', 'joystick', 'touchpad'].includes(kind)) t.control = mk.control({ target: kind === 'joystick' ? 'arrows' : kind === 'touchpad' ? 'mouse' : 'audio.master', vertical: kind === 'slider' });
    if (kind === 'slider' || kind === 'dial') t.stateKey = 'audio.master.volume';
    if (kind === 'sensor') t.sensor = mk.sensor({ sensorIds: ['cpu.usage.total'], display: 'gauge', min: 0, max: 100 });
    if (kind === 'video') { const v = assets('video/')[0]; if (!v) return info(tr('studio.editor.videoTile'), tr('studio.editor.importAVideoInMediaFirst'), { icon: 'video' }); t.media = mk.media({ assetHash: v.hash }); }
    if (kind === 'timer') t.widget = { timerMode: 'pomodoro', durationSec: 300, workMin: 25, breakMin: 5, longBreakMin: 15, rounds: 4 };
    if (kind === 'note') t.widget = { text: tr('studio.editor.noteToDo'), align: 'left' };
    if (kind === 'weather') t.widget = { weatherStyle: 'detail' };
    if (kind === 'calendar') t.widget = { firstDay: 0 };
    if (kind === 'slideshow') { const ims = assets('image/').slice(0, 12); if (!ims.length) return info(tr('studio.editor.photoSlideshow'), tr('studio.editor.importPhotosInMediaFirst'), { icon: 'image' }); t.widget = { assetHashes: ims.map(x => x.hash), intervalSec: 8, fit: 'cover', transition: 'kenburns' }; }
    if (kind === 'image') { const im = assets('image/')[0]; if (im) t.style = mk.style({ imageHash: im.hash, imageMode: 'fill', showLabel: false }); }
    const act = kind === 'action' ? mk.action({ type: 'url.open', name: tr('studio.editor.newAction'), args: { url: 'https://www.google.com/' } }) : null;
    const pid = pg.pageId;
    if (at && !pg.tiles.some(o => at.r >= o.row && at.r < o.row + o.rowSpan && at.c >= o.col && at.c < o.col + o.colSpan)) {
      doc.mutate(tr('studio.editor.addTile') + label, p => { const x = p.pages.find(q => q.pageId === pid); Object.assign(t, { row: at.r, col: at.c }); if (act) { p.actions.push(act); t.bindings.tap = { actionId: act.actionId }; } x.tiles.push(t); });
    } else {
      doc.mutate(tr('studio.editor.addTile') + label, p => {
        let x = p.pages.find(q => q.pageId === pid); let cell = freeCell(x);
        if (!cell) { x = mk.page({ name: 'PAGE ' + (p.pages.length + 1), order: Math.max(...p.pages.map(q => q.order)) + 1, themeId: x.themeId }); p.pages.push(x); doc.pageId = x.pageId; cell = { r: 0, c: 0 }; }
        Object.assign(t, { row: cell.r, col: cell.c }); if (act) { p.actions.push(act); t.bindings.tap = { actionId: act.actionId }; } x.tiles.push(t);
      });
    }
    ed.sel = new Set([t.tileId]); ed.primary = t.tileId;
  }
  function deleteSel() {
    const pg = page(); if (!pg || !ed.sel.size) return;
    const ids = [...ed.sel], pid = pg.pageId;
    doc.mutate(tr('studio.editor.deletedTiles', { count: ids.length }), p => { const x = p.pages.find(q => q.pageId === pid); x.tiles = x.tiles.filter(t => !ids.includes(t.tileId)); });
    ed.sel.clear(); ed.primary = null;
  }
  function copy() { const tiles = page()?.tiles.filter(t => ed.sel.has(t.tileId)); if (tiles?.length) { ed.clip = JSON.stringify(tiles); toast(tr('studio.editor.copiedTiles', { count: tiles.length }), 'info', 1600); } }
  function paste() {
    if (!ed.clip || !page()) return;
    const tiles = JSON.parse(ed.clip), pid = page().pageId, added = [];
    doc.mutate(tr('studio.editor.paste'), p => {
      const pg = p.pages.find(x => x.pageId === pid);
      for (const t of tiles) {
        const cell = freeCell(pg); if (!cell) break; // never overwrite or delete existing tiles automatically
        Object.assign(t, { tileId: newId('t'), row: cell.r, col: cell.c, rowSpan: 1, colSpan: 1 }); pg.tiles.push(t); added.push(t.tileId);
      }
    });
    if (added.length < tiles.length) info(tr('studio.editor.paste'), tr('studio.editor.onlyPartOfItWasPastedBecause'), { icon: 'warn' });
    ed.sel = new Set(added); ed.primary = added[0] || null;
  }
  async function testSelected() {
    const t = sel(); const b = t?.bindings?.tap;
    if (!b) return info(tr('studio.editor.runTest'), tr('studio.editor.selectATileThatHasATap'), { icon: 'warn' });
    const a = P().actions.find(x => x.actionId === b.actionId); if (!a) return;
    if (!await ask(tr('studio.editor.runTest'), tr('studio.editor.runConfirm', { name: a.name || a.type, type: a.type }), { danger: a.riskClass === 'high', ok: tr('studio.macros.run'), icon: 'test' })) return;
    await doc.save();
    const r = await T('action.test', { action: a }, 600000);
    if (r) info(tr('studio.editor.runTestResult'), tr('studio.editor.resultNN', { status: r.status, code: r.code ?? '', message: r.message ?? '' }), { icon: r.status === 'SUCCESS' ? 'check' : 'warn', danger: r.status !== 'SUCCESS' });
  }

  // ───────── stage ─────────
  function metrics() {
    const pg = page(); const [rw, rh] = ed.ratio; const a = rw / rh;
    const aw = stage.clientWidth - 40, ah = stage.clientHeight - 34;
    let sw = Math.min(aw, ah * a), sh = sw / a; sw = Math.max(200, sw); sh = Math.max(120, sh);
    const k = sw / (rw / 2), gap = 10 * k;
    return { sw, sh, k, gap, cw: (sw - gap * (pg.grid.columns + 1)) / pg.grid.columns, ch: (sh - gap * (pg.grid.rows + 1)) / pg.grid.rows };
  }
  const posOf = (g, r, c, rs = 1, cs = 1) => ({ left: g.gap + c * (g.cw + g.gap), top: g.gap + r * (g.ch + g.gap), width: cs * g.cw + (cs - 1) * g.gap, height: rs * g.ch + (rs - 1) * g.gap });
  const place = (el, p) => { el.style.left = p.left + 'px'; el.style.top = p.top + 'px'; el.style.width = p.width + 'px'; el.style.height = p.height + 'px'; };
  const cellAt = (g, x, y) => { const pg = page(); return { r: Math.max(0, Math.min(pg.grid.rows - 1, Math.floor((y - g.gap / 2) / (g.ch + g.gap)))), c: Math.max(0, Math.min(pg.grid.columns - 1, Math.floor((x - g.gap / 2) / (g.cw + g.gap)))) }; };
  const overlaps = (t, r, c, rs, cs) => page().tiles.filter(o => o.tileId !== t.tileId && r < o.row + o.rowSpan && o.row < r + rs && c < o.col + o.colSpan && o.col < c + cs);

  function renderStage() {
    const pg = page(); if (!pg || !stage.clientWidth) return;
    if (ed.lastPage !== pg.pageId) { ed.seen.clear(); ed.lastPage = pg.pageId; }
    const g = geo = metrics();
    device.style.width = g.sw + 28 + 'px'; device.style.height = g.sh + 28 + 'px';
    const thFull = themeOf(pg), th = thFull.tokens;
    screen.innerHTML = '';
    applyTheme(screen, thFull); // same CSS the tablet uses: surfaces, shapes, glow/RGB, idle motion
    screen.style.background = pg.background?.color || th.background;
    screen.style.color = th.text;
    screen.classList.toggle('nogrid', !ed.grid);
    if (ed.fx) { // live animated background (same runtime as the tablet), reused across re-renders
      const key = pg.pageId + JSON.stringify(thFull.fx || {}) + thFull.themeId + g.sw;
      if (ed.fxKey !== key) { ed.fxCtl?.destroy(); ed.fxCtl = createFx(screen, thFull, { quality: 'balanced', maxFps: 40, assetUrl, isVideo: h => (S.assets.find(a => a.hash === h)?.mime || '').startsWith('video/') }); ed.fxKey = key; ed.fxCtl.start(); }
      else screen.prepend(ed.fxCtl.layer);
    } else if (ed.fxCtl) { ed.fxCtl.destroy(); ed.fxCtl = null; ed.fxKey = ''; }
    const bh = pg.background?.assetHash, ba = bh && S.assets.find(a => a.hash === bh);
    if (ba) screen.append(ba.mime.startsWith('video/') ? h('video', { class: 'bgimg', src: assetUrl(bh), muted: true, autoplay: true, loop: true, playsInline: true }) : h('img', { class: 'bgimg', src: assetUrl(bh), alt: '' }), h('div', { class: 'bgdim', style: { background: `rgba(0,0,0,${pg.background.dim ?? .35})` } }));
    const cells = h('div', { class: 'cells' });
    for (let r = 0; r < pg.grid.rows; r++) for (let c = 0; c < pg.grid.columns; c++) {
      const cell = h('div', { class: 'cell' }, h('span', { class: 'plus' }, ic('plus'))); place(cell, posOf(g, r, c));
      cell.dataset.r = r; cell.dataset.c = c; cells.append(cell);
    }
    const tiles = h('div', { class: 'tiles' });
    pg.tiles.forEach((t, i) => tiles.append(tileEl(t, th, g, i)));
    screen.append(cells, tiles);
    for (const t of pg.tiles) ed.seen.add(t.tileId);
    screen.onpointerdown = e => { if (e.target.closest('.etile')) return; marquee(e, g); };
  }

  function subOf(t) {
    switch (t.kind) {
      case 'action': { const b = t.bindings?.tap, a = b && P().actions.find(x => x.actionId === b.actionId); return a ? { s: a.type + (a.enabled ? '' : tr('studio.editor.inactive')) } : { s: tr('studio.editor.noAction'), bad: true }; }
      case 'sensor': return { s: (t.sensor?.sensorIds || []).join(', ') + ' · ' + (t.sensor?.display || '') };
      case 'slider': case 'dial': case 'joystick': case 'touchpad': return { s: t.control?.target || '' };
      case 'video': return { s: tr('studio.editor.video') + (t.media?.mode || '') };
      case 'timer': return { s: { countdown: tr('studio.editor.countdown'), stopwatch: tr('studio.editor.stopwatch'), pomodoro: tr('studio.editor.pomodoro') }[t.widget?.timerMode || 'countdown'] };
      case 'note': return { s: (t.widget?.text || '').split('\n')[0].replace(/^#\s*/, '').slice(0, 30) || tr('studio.editor.note') };
      case 'slideshow': return { s: tr('studio.editor.photosS', { photos: t.widget?.assetHashes?.length || 0, seconds: t.widget?.intervalSec || 8 }), bad: !(t.widget?.assetHashes?.length) };
      case 'weather': return { s: tr('studio.editor.weatherSetTheLocationInSettings') };
      default: return { s: t.kind };
    }
  }
  function tileEl(t, th, g, i) {
    const st = t.style || {};
    const accent = st.accent || th.accent, bg = st.background || th.surface;
    const selected = ed.sel.has(t.tileId);
    const el = h('div', { class: 'etile tdt' + (selected ? ' sel' : '') + (ed.seen.has(t.tileId) ? '' : ' new') + (st.labelPos === 'top' ? ' lp-top' : st.labelPos === 'bottom' ? ' lp-bottom' : ''), title: `${t.label} (${t.kind}) r${t.row} c${t.col} ${t.rowSpan}×${t.colSpan}`,
      style: { '--i': i, '--ta': accent, '--is': st.iconScale ?? 1, color: st.foreground || th.text, fontWeight: st.fontWeight || 700 } });
    if (st.background2) el.style.setProperty('--tbg', `linear-gradient(${st.gradientAngle ?? 135}deg, ${st.background || th.surface}, ${st.background2})`);
    else if (st.background) el.style.setProperty('--tbg', st.background);
    if (st.borderColor) { el.style.borderColor = st.borderColor; el.style.borderStyle = 'solid'; }
    if ((st.borderWidth ?? -1) >= 0) el.style.borderWidth = st.borderWidth * g.k + 'px';
    if ((st.radius ?? -1) >= 0) el.style.borderRadius = st.radius * g.k + 'px';
    if (st.idle) el.dataset.idle = st.idle;
    if (st.badge) el.append(h('span', { class: 'tbadge' }, st.badge));
    place(el, posOf(g, t.row, t.col, t.rowSpan, t.colSpan));
    if (st.imageHash && st.imageMode !== 'icon') el.append(h('img', { class: 'tbg', src: assetUrl(st.imageHash), alt: '', style: { objectFit: st.imageMode === 'fit' ? 'contain' : 'cover', opacity: st.imageOpacity ?? 1 } }));
    if (t.kind === 'video' && t.media?.assetHash) el.append(h('video', { class: 'tbg', src: assetUrl(t.media.assetHash), muted: true, autoplay: t.media.mode === 'tileLoop', loop: true, playsInline: true, style: { objectFit: 'cover' } }));
    const icoBox = h('span', { class: 'ti', style: { color: accent } });
    if (st.imageHash && st.imageMode === 'icon') icoBox.append(h('img', { src: assetUrl(st.imageHash), alt: '', style: { opacity: st.imageOpacity ?? 1 } }));
    else if (!(st.imageHash && st.imageMode !== 'icon')) icoBox.innerHTML = window.trayIcon(t.iconRef || ('builtin:' + (KIND_ICON[t.kind] || 'app')));
    if (icoBox.childNodes.length) el.append(icoBox);
    if (st.showLabel !== false && t.label) el.append(h('span', { class: 'tl2', style: { fontSize: `clamp(9px, ${13 * (st.fontScale || 1)}cqmin, 22px)` } }, t.label));
    const sub = subOf(t); el.append(h('span', { class: 'ts' + (sub.bad ? ' bad' : '') }, sub.s));
    const handle = h('span', { class: 'rh', title: tr('studio.editor.resize') }); el.append(handle);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (e.target === handle) return resize(e, t, el, g);
      if (e.ctrlKey) { ed.sel.has(t.tileId) ? ed.sel.delete(t.tileId) : ed.sel.add(t.tileId); }
      else if (!ed.sel.has(t.tileId)) ed.sel = new Set([t.tileId]);
      ed.primary = t.tileId;
      document.querySelectorAll('.etile').forEach(x => x.classList.toggle('sel', false));
      renderSelectionMarks();
      keepFocus(props, renderProps);
      drag(e, t, el, g);
    });
    el.dataset.id = t.tileId;
    return el;
  }
  function renderSelectionMarks() { screen.querySelectorAll('.etile').forEach(x => x.classList.toggle('sel', ed.sel.has(x.dataset.id))); }

  function ghostEl(g, t, r, c, rs, cs, kind) {
    let gh = screen.querySelector('.ghost'); if (!gh) { gh = h('div', { class: 'ghost' }); screen.append(gh); }
    gh.className = 'ghost ' + kind; place(gh, posOf(g, r, c, rs, cs)); return gh;
  }
  function drag(e, t, el, g) {
    const sx = e.clientX, sy = e.clientY, ox = parseFloat(el.style.left), oy = parseFloat(el.style.top);
    let moved = false, target = null;
    el.setPointerCapture(e.pointerId);
    const mv = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true; el.classList.add('dragging');
      el.style.left = ox + dx + 'px'; el.style.top = oy + dy + 'px';
      const { r, c } = cellAt(g, ox + dx + g.cw / 2, oy + dy + g.ch / 2);
      const pg = page(), fits = r + t.rowSpan <= pg.grid.rows && c + t.colSpan <= pg.grid.columns;
      const hits = fits ? overlaps(t, r, c, t.rowSpan, t.colSpan) : [];
      ghostEl(g, t, r, c, t.rowSpan, t.colSpan, !fits ? 'no' : hits.length === 0 ? 'ok' : ed.swap && hits.length === 1 ? 'swap' : 'no');
      target = { r, c };
    };
    const up = () => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      screen.querySelector('.ghost')?.remove(); el.classList.remove('dragging');
      if (!moved || !target || (target.r === t.row && target.c === t.col)) { place(el, posOf(g, t.row, t.col, t.rowSpan, t.colSpan)); return; }
      if (!moveTile(t.tileId, target.r, target.c)) place(el, posOf(g, t.row, t.col, t.rowSpan, t.colSpan));
    };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  /** Move with collision rules: free → move; one hit + swap on → swap; otherwise rejected (nothing is deleted or overwritten). */
  function moveTile(tileId, r, c) {
    const pg = page(), t = pg.tiles.find(x => x.tileId === tileId);
    if (r < 0 || c < 0 || r + t.rowSpan > pg.grid.rows || c + t.colSpan > pg.grid.columns) return false;
    const hits = overlaps(t, r, c, t.rowSpan, t.colSpan);
    if (hits.length > 1 || (hits.length === 1 && !ed.swap)) { toast(hits.length > 1 ? tr('studio.editor.cannotMoveOverSeveralOtherTiles') : tr('studio.editor.thatCellIsTakenSwappingIsOff'), 'err', 2200); return false; }
    const pid = pg.pageId;
    doc.mutate(hits.length === 1 ? tr('studio.editor.swapTiles') : tr('studio.editor.moveTile'), p => {
      const x = p.pages.find(q => q.pageId === pid), a = x.tiles.find(q => q.tileId === tileId);
      if (hits.length === 1) { const o = x.tiles.find(q => q.tileId === hits[0].tileId); o.row = a.row; o.col = a.col; if (o.row + o.rowSpan > x.grid.rows || o.col + o.colSpan > x.grid.columns) { o.rowSpan = 1; o.colSpan = 1; } }
      a.row = r; a.col = c;
    });
    return true;
  }
  function resize(e, t, el, g) {
    const sx = e.clientX, sy = e.clientY, ow = parseFloat(el.style.width), oh = parseFloat(el.style.height);
    const pg = page(); let cs = t.colSpan, rs = t.rowSpan;
    el.classList.add('resizing'); el.setPointerCapture(e.pointerId);
    const mv = ev => {
      const w = Math.max(g.cw * .6, ow + ev.clientX - sx), hh = Math.max(g.ch * .6, oh + ev.clientY - sy);
      el.style.width = w + 'px'; el.style.height = hh + 'px';
      cs = Math.max(1, Math.min(pg.grid.columns - t.col, Math.round((w + g.gap) / (g.cw + g.gap))));
      rs = Math.max(1, Math.min(pg.grid.rows - t.row, Math.round((hh + g.gap) / (g.ch + g.gap))));
      ghostEl(g, t, t.row, t.col, rs, cs, overlaps(t, t.row, t.col, rs, cs).length ? 'no' : 'ok');
    };
    const up = () => {
      el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.classList.remove('resizing'); screen.querySelector('.ghost')?.remove();
      if (overlaps(t, t.row, t.col, rs, cs).length) { toast(tr('studio.editor.cannotResizeOverAnotherTileFreeThe'), 'err'); place(el, posOf(g, t.row, t.col, t.rowSpan, t.colSpan)); return; }
      if (cs === t.colSpan && rs === t.rowSpan) { place(el, posOf(g, t.row, t.col, t.rowSpan, t.colSpan)); return; }
      const id = t.tileId, pid = pg.pageId;
      doc.mutate(tr('studio.editor.resizeTile'), p => { const x = p.pages.find(q => q.pageId === pid).tiles.find(q => q.tileId === id); x.colSpan = cs; x.rowSpan = rs; });
    };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  function marquee(e, g) {
    const r0 = screen.getBoundingClientRect(), sx = e.clientX - r0.left, sy = e.clientY - r0.top;
    let box = null, moved = false;
    screen.setPointerCapture(e.pointerId);
    const mv = ev => {
      const x = ev.clientX - r0.left, y = ev.clientY - r0.top;
      if (!moved && Math.hypot(x - sx, y - sy) < 5) return;
      moved = true; if (!box) { box = h('div', { class: 'marquee' }); screen.append(box); }
      const L = Math.min(x, sx), T = Math.min(y, sy), W = Math.abs(x - sx), H = Math.abs(y - sy);
      Object.assign(box.style, { left: L + 'px', top: T + 'px', width: W + 'px', height: H + 'px' });
      const base = ev.ctrlKey ? new Set(ed.sel) : new Set();
      for (const t of page().tiles) { const p = posOf(g, t.row, t.col, t.rowSpan, t.colSpan); if (p.left < L + W && p.left + p.width > L && p.top < T + H && p.top + p.height > T) base.add(t.tileId); }
      ed.sel = base; renderSelectionMarks();
    };
    const up = ev => {
      screen.removeEventListener('pointermove', mv); screen.removeEventListener('pointerup', up);
      box?.remove();
      if (moved) { ed.primary = [...ed.sel][0] || null; keepFocus(props, renderProps); return; }
      const cell = ev.target.closest?.('.cell');
      ed.sel.clear(); ed.primary = null; renderSelectionMarks(); keepFocus(props, renderProps);
      if (cell) openAdd(cell, { r: +cell.dataset.r, c: +cell.dataset.c });
    };
    screen.addEventListener('pointermove', mv); screen.addEventListener('pointerup', up);
  }

  // ───────── properties ─────────
  const editTile = (what, f) => { const id = ed.primary, pid = page()?.pageId; if (!id || !pid) return; doc.mutate(what, p => f(p.pages.find(x => x.pageId === pid).tiles.find(x => x.tileId === id))); };
  const editAction = (actionId, what, f) => doc.mutate(what, p => { const a = p.actions.find(x => x.actionId === actionId); if (a) f(a); });
  const sec = (title, iconName, i, ...kids) => h('div', { class: 'psec', style: { '--i': i } }, h('h4', null, iconName ? ic(iconName) : null, title), ...kids);

  function renderProps() {
    props.innerHTML = '';
    if (!P()) return;
    const t = sel();
    if (!t) { pageProps(); return; }
    props.append(h('div', { class: 'eyebrow' }, KINDS.find(k => k[0] === t.kind)?.[1] || t.kind), h('h2', null, t.label || tr('studio.editor.noName')),
      dim(tr('studio.editor.tileInfo', { row: t.row + 1, col: t.col + 1, w: t.colSpan, h: t.rowSpan, id: t.tileId, sel: ed.sel.size > 1 ? tr('studio.editor.tileInfoSel', { count: ed.sel.size }) : '' })));
    for (const i of doc.issues.filter(i => i.path.includes(t.tileId))) props.append(h('div', { class: 'warnline' }, ic('warn'), i.message));
    const st = t.style || (t.style = mk.style());
    const iconGrid = h('div', { class: 'iconpick' }, h('button', { class: !t.iconRef ? 'on' : '', title: tr('studio.shared.none'), onclick: () => editTile(tr('studio.themestudio.icons'), x => x.iconRef = null) }, ic('x')),
      ICONS.map(n => h('button', { class: t.iconRef === 'builtin:' + n ? 'on' : '', title: n, onclick: () => editTile(tr('studio.themestudio.icons'), x => x.iconRef = 'builtin:' + n) }, ic(n))));
    props.append(sec(tr('studio.themestudio.default'), 'type', 0,
      field(tr('studio.themestudio.label'), text(t.label, v => editTile(tr('studio.themestudio.label'), x => x.label = v.slice(0, 80)))),
      field(tr('studio.editor.accessibilityDescription'), text(t.a11yLabel, v => editTile(tr('studio.editor.accessibilityLabel'), x => x.a11yLabel = v || null))),
      field(tr('studio.themestudio.icons'), iconGrid, 'top'),
      field(tr('studio.editor.stateBinding'), select([[null, tr('studio.shared.none')], ['audio.master.mute', tr('studio.editor.masterMuted')], ['audio.mic.mute', tr('studio.editor.microphoneMuted')], ['audio.master.volume', tr('studio.editor.masterVolumeValue')], ['media.position', tr('studio.editor.playbackPosition')]], t.stateKey ?? null, v => editTile(tr('studio.editor.stateBinding'), x => x.stateKey = v)))));
    if (t.kind === 'action') actionProps(t);
    if (t.kind === 'sensor') sensorProps(t);
    if (['slider', 'dial', 'joystick', 'touchpad'].includes(t.kind)) controlProps(t);
    if (t.kind === 'video') mediaProps(t);
    if (['timer', 'note', 'weather', 'calendar', 'slideshow'].includes(t.kind)) widgetProps(t);
    const images = [[null, tr('studio.shared.none')], ...assets('image/').map(a => [a.hash, `${a.name} (${a.mime.slice(6)})`])];
    const multi = ed.sel.size > 1 ? tr('studio.editor.appliesToSelected', { count: ed.sel.size }) : '';
    props.append(sec(tr('studio.themestudio.shape') + multi, 'palette', 3,
      field(tr('studio.editor.accentColour'), color(st.accent, v => editStyle(tr('studio.themes.accent'), x => x.style.accent = v))),
      field(tr('studio.editor.backgroundColour'), color(st.background, v => editStyle(tr('studio.themes.background'), x => x.style.background = v))),
      field(tr('studio.editor.backgroundColour2'), color(st.background2, v => editStyle(tr('studio.themestudio.gradient'), x => x.style.background2 = v))),
      st.background2 ? rangeF(tr('studio.editor.gradientAngle'), st.gradientAngle ?? 135, 0, 360, 5, v => editStyle(tr('studio.editor.gradientAngle'), x => x.style.gradientAngle = v), v => v + '°') : null,
      field(tr('studio.editor.textColour2'), color(st.foreground, v => editStyle(tr('studio.editor.textColour'), x => x.style.foreground = v))),
      field(tr('studio.editor.imageGIF'), select(images, st.imageHash ?? null, v => editStyle(tr('studio.media.image'), x => x.style.imageHash = v))),
      field(tr('studio.editor.imageMode'), select([['icon', tr('studio.editor.iconSize')], ['fill', tr('studio.editor.fill')], ['fit', tr('studio.editor.fit2')]], st.imageMode, v => editStyle(tr('studio.editor.imageMode'), x => x.style.imageMode = v))),
      rangeF(tr('studio.editor.imageOpacity'), st.imageOpacity ?? 1, .05, 1, .05, v => editStyle(tr('studio.editor.opacity'), x => x.style.imageOpacity = v), v => Math.round(v * 100) + '%'),
      field(tr('studio.editor.showLabel'), toggle('', st.showLabel !== false, v => editStyle(tr('studio.editor.showLabel'), x => x.style.showLabel = v))),
      field(tr('studio.editor.tapDebounceMs'), num(t.debounceMs, v => editStyle(tr('studio.automation.debounce'), x => x.debounceMs = Math.round(clamp(v ?? 250, 0, 5000)))))));
    props.append(sec(tr('studio.editor.advancedStyle') + multi, 'sliders', 4,
      rangeF(tr('studio.editor.iconSize'), st.iconScale ?? 1, .3, 2, .05, v => editStyle(tr('studio.editor.iconSize'), x => x.style.iconScale = v), v => Math.round(v * 100) + '%'),
      rangeF(tr('studio.themestudio.textSize'), st.fontScale ?? 1, .6, 2.5, .05, v => editStyle(tr('studio.themestudio.textSize'), x => x.style.fontScale = v), v => Math.round(v * 100) + '%'),
      rangeF(tr('studio.editor.fontWeight'), st.fontWeight ?? 700, 300, 900, 100, v => editStyle(tr('studio.editor.fontWeight'), x => x.style.fontWeight = v)),
      field(tr('studio.editor.labelPosition'), select([['center', tr('studio.editor.middleBelowTheIcon')], ['top', tr('studio.editor.topAboveTheIcon')], ['bottom', tr('studio.editor.bottom')]], st.labelPos || 'center', v => editStyle(tr('studio.editor.labelPosition'), x => x.style.labelPos = v))),
      field(tr('studio.editor.badge'), text(st.badge, v => editStyle(tr('studio.editor.badge'), x => x.style.badge = v.trim().slice(0, 8) || null), { placeholder: tr('studio.editor.eGNEWF138Characters') })),
      field(tr('studio.editor.borderColour'), color(st.borderColor, v => editStyle(tr('studio.editor.borderColour'), x => x.style.borderColor = v))),
      rangeF(tr('studio.editor.borderWidth'), st.borderWidth ?? -1, -1, 12, .5, v => editStyle(tr('studio.editor.borderWidth'), x => x.style.borderWidth = v), v => v < 0 ? tr('studio.ambient.theme') : v + 'px'),
      rangeF(tr('studio.themestudio.corner'), st.radius ?? -1, -1, 64, 1, v => editStyle(tr('studio.themestudio.corner'), x => x.style.radius = v), v => v < 0 ? tr('studio.ambient.theme') : v + 'px'),
      field(tr('studio.themestudio.touchEffect'), select([[null, tr('studio.editor.themeDefault')], ...['scale', 'ripple', 'burst', 'shockwave', 'glitch', 'web', 'spark', 'pixel'].map(v => [v, { scale: tr('studio.themestudio.pressOnly'), ripple: tr('studio.themestudio.ripples'), burst: tr('studio.themestudio.burst'), shockwave: tr('studio.themestudio.shockwave'), glitch: tr('studio.themestudio.glitch'), web: tr('studio.themestudio.web'), spark: tr('studio.themestudio.sparks'), pixel: tr('studio.themestudio.pixels') }[v]])], st.press ?? null, v => editStyle(tr('studio.themestudio.touchEffect'), x => x.style.press = v))),
      field(tr('studio.themestudio.idleMotion'), select([[null, tr('studio.editor.themeDefault')], ...['none', 'float', 'breathe', 'shimmer', 'scan', 'pulse'].map(v => [v, { none: tr('studio.themestudio.none'), float: tr('studio.themestudio.float'), breathe: tr('studio.themestudio.breathe'), shimmer: tr('studio.themestudio.twinkle'), scan: tr('studio.themestudio.scan'), pulse: tr('studio.themestudio.pulse') }[v]])], st.idle ?? null, v => editStyle(tr('studio.themestudio.idleMotion'), x => x.style.idle = v))),
      field(tr('studio.editor.effectsLegacy'), select([['default', tr('studio.editor.themeDefault')], ['none', tr('studio.themestudio.none')], ['glow', tr('studio.themes.glow')], ['rgb', 'RGB'], ['pulse', tr('studio.editor.pulse')]], st.animation || 'default', v => editStyle(tr('studio.editor.animations'), x => x.style.animation = v))),
      h('div', { class: 'row', style: { marginTop: '6px' } }, btn(tr('studio.editor.copyStyle'), copyStyle, { cls: 'xs', icon: 'palette' }), btn(tr('studio.editor.paste'), pasteStyle, { cls: 'xs', icon: 'sparkle' }), btn(tr('studio.editor.resetStyle'), () => editStyle(tr('studio.editor.resetStyle'), x => { const keep = { imageHash: x.style.imageHash, imageMode: x.style.imageMode, showLabel: x.style.showLabel }; x.style = { imageOpacity: 1, fontScale: 1, animation: 'default', ...keep }; }), { cls: 'xs danger' }))));
    if (t.kind === 'action' || t.stateKey) {
      const a = st.states?.ACTIVE || {};
      const es = (what, f) => editStyle(what, x => { x.style.states ||= {}; x.style.states.ACTIVE ||= {}; f(x.style.states.ACTIVE); if (!Object.values(x.style.states.ACTIVE).some(v => v != null && v !== '')) { delete x.style.states.ACTIVE; if (!Object.keys(x.style.states).length) x.style.states = null; } });
      props.append(sec(tr('studio.editor.activeStateStyle'), 'zap', 5,
        dim(t.stateKey ? tr('studio.editor.activeStateHint', { key: t.stateKey }) : tr('studio.editor.stateBindingFirst')),
        field(tr('studio.editor.activeAccent'), color(a.accent, v => es(tr('studio.editor.activeAccent'), o => o.accent = v))),
        field(tr('studio.editor.activeBackground'), color(a.background, v => es(tr('studio.editor.activeBackground'), o => o.background = v))),
        field(tr('studio.editor.activeLabel'), text(a.label, v => es(tr('studio.editor.activeLabel'), o => o.label = v.slice(0, 80) || null), { placeholder: tr('studio.editor.emptyKeepsTheCurrentOne') })),
        field(tr('studio.editor.activeIcon'), select([[null, tr('studio.editor.keep')], ...ICONS.map(n => ['builtin:' + n, n])], a.iconRef ?? null, v => es(tr('studio.editor.activeIcon'), o => o.iconRef = v)))));
    }
  }

  // ───────── bulk editing / style clipboard / panels ─────────
  /** Style edits apply to every selected tile on the page (multi-select bulk edit). */
  function editStyle(what, f) {
    const pid = page()?.pageId; if (!pid) return;
    const ids = ed.sel.size > 1 && ed.sel.has(ed.primary) ? [...ed.sel] : [ed.primary];
    doc.mutate(ids.length > 1 ? tr('studio.editor.tiles', { what: what, count: ids.length }) : what, p => { for (const t of p.pages.find(x => x.pageId === pid).tiles.filter(x => ids.includes(x.tileId))) { t.style ||= mk.style(); f(t); } });
  }
  function rangeF(label, val, min, max, step, onDone, fmt = v => v) {
    const out = h('span', { class: 'mono small', style: { width: '52px', textAlign: 'right', color: 'var(--dim)' } }, fmt(val));
    const r = h('input', { type: 'range', min, max, step, style: { flex: 1, accentColor: 'var(--accent)' } }); r.value = val;
    r.addEventListener('input', () => out.textContent = fmt(+r.value));
    r.addEventListener('change', () => onDone(+r.value));
    return field(label, h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, r, out));
  }
  function copyStyle() { const t = sel(); if (!t) return toast(tr('studio.editor.selectATileWhoseStyleYouWant'), 'info', 1800); ed.styleClip = structuredClone(t.style || {}); toast(tr('studio.editor.styleCopiedSelectOtherTilesAndPaste'), 'info', 2000); }
  function pasteStyle() {
    if (!ed.styleClip) return toast(tr('studio.editor.copyAStyleFirstCtrlShiftC'), 'info', 1800);
    const pid = page()?.pageId, ids = [...ed.sel]; if (!ids.length) return;
    doc.mutate(tr('studio.editor.pasteStyleTiles', { count: ids.length }), p => { for (const t of p.pages.find(x => x.pageId === pid).tiles.filter(x => ids.includes(x.tileId))) t.style = structuredClone(ed.styleClip); });
  }
  function tileList(anchor) {
    const pg = page(); if (!pg) return;
    const q = h('input', { class: 'inp', placeholder: tr('studio.editor.searchTilesLabelTypeAction') });
    const list = h('div', { class: 'list', style: { maxHeight: '360px', overflow: 'auto', marginTop: '6px' } });
    const fill = () => {
      list.innerHTML = ''; const s = q.value.trim().toLowerCase();
      for (const t of [...pg.tiles].sort((a, b) => a.row - b.row || a.col - b.col)) {
        const sub = subOf(t).s; if (s && !`${t.label} ${t.kind} ${sub}`.toLowerCase().includes(s)) continue;
        list.append(h('div', { class: 'li' + (ed.sel.has(t.tileId) ? ' on' : ''), onclick: e => { if (e.ctrlKey) ed.sel.add(t.tileId); else ed.sel = new Set([t.tileId]); ed.primary = t.tileId; renderSelectionMarks(); keepFocus(props, renderProps); fill(); } },
          h('span', { class: 'ic' }, ic((t.iconRef || '').replace('builtin:', '') || KIND_ICON[t.kind] || 'app')), h('span', { class: 'tx' }, h('strong', null, t.label || tr('studio.editor.noName')), h('small', null, tr('studio.editor.kindSummary', { kind: KINDS.find(k => k[0] === t.kind)?.[1] || t.kind, row: t.row + 1, col: t.col + 1, sub })))));
      }
      if (!list.children.length) list.append(dim(tr('studio.editor.noMatchingTiles')));
    };
    q.addEventListener('input', fill); fill();
    popover(anchor, h('div', { style: { width: '360px', padding: '6px' } }, q, list)); setTimeout(() => q.focus(), 30);
  }
  function historyPanel(anchor) {
    const labels = [...doc.undoLabels].reverse();
    const close = popover(anchor, h('div', { style: { width: '320px', padding: '6px', maxHeight: '420px', overflow: 'auto' } },
      h('div', { class: 'dim small', style: { padding: '4px 6px 8px' } }, labels.length ? tr('studio.editor.pressAnEntryToGoBackTo') : tr('studio.editor.noEditHistoryYet')),
      labels.map((l, i) => h('div', { class: 'li', onclick: () => { close(); doc.undoSteps(i + 1); } }, h('span', { class: 'ic' }, ic('undo')), h('span', { class: 'tx' }, h('strong', null, l || tr('studio.themestudio.edit')), h('small', null, i === 0 ? tr('studio.editor.mostRecent') : tr('studio.editor.stepsBack', { steps: i + 1 })))))));
  }
  function phonePreview() {
    const pg = page(); if (!pg) return;
    const th = themeOf(pg), wrap = h('div', { class: 'phone-prev' }), scr = h('div', { class: 'phone-scr' }); applyTheme(scr, th);
    scr.style.background = pg.background?.color || th.tokens.background;
    const g = h('div', { class: 'phone-grid' });
    const WIDE = new Set(['sensor', 'nowPlaying', 'visualizer', 'video', 'touchpad', 'joystick', 'clock']);
    for (const t of [...pg.tiles].sort((a, b) => a.row - b.row || a.col - b.col)) {
      const wide = WIDE.has(t.kind) || t.colSpan > 1, rs = t.kind === 'slider' && !t.control?.vertical ? 1 : Math.min(2, Math.max(t.rowSpan, t.kind === 'slider' || t.kind === 'touchpad' ? 2 : 1));
      const st = t.style || {};
      const el = h('div', { class: 'tdt', style: { gridColumn: `span ${wide ? 3 : 1}`, gridRow: `span ${rs}`, '--ta': st.accent || th.tokens.accent, color: st.foreground || th.tokens.text } },
        h('span', { class: 'tdi' }, ic((t.iconRef || '').replace('builtin:', '') || KIND_ICON[t.kind] || 'app')), st.showLabel !== false && t.label ? h('span', { class: 'tdl' }, t.label) : null);
      if (st.background) el.style.setProperty('--tbg', st.background);
      g.append(el);
    }
    scr.append(g); wrap.append(h('div', { class: 'phone-frame' }, scr));
    modal({ title: tr('studio.editor.phonePreview2', { page: pg.name }), icon: 'tablet', body: h('div', null, dim(tr('studio.editor.thePhoneAppPortraitReFlowsThe')), wrap), buttons: [{ label: tr('studio.editor.close'), value: true, cls: 'primary' }], wide: true });
  }

  function actionProps(t) {
    const s = sec(tr('studio.editor.actionsTapLongPressDoubleTap'), 'zap', 1);
    for (const [gname, label] of [['tap', tr('studio.editor.tap')], ['longPress', tr('studio.editor.longPress')], ['doubleTap', tr('studio.editor.doubleTap')],
      ['swipeUp', tr('deck.edit.swipeUp')], ['swipeDown', tr('deck.edit.swipeDown')], ['swipeLeft', tr('deck.edit.swipeLeft')], ['swipeRight', tr('deck.edit.swipeRight')]]) {
      const cur = t.bindings?.[gname]?.actionId ?? null;
      const items = [[null, tr('studio.shared.none')], ...P().actions.map(a => [a.actionId, `${a.name || a.actionId} · ${a.type}${a.enabled ? '' : ' ' + tr('studio.editor.inactive')}`]), ['__new__', tr('studio.editor.createANewAction')]];
      s.append(field(label, select(items, cur, v => {
        if (v === '__new__') {
          const na = mk.action({ type: 'url.open', name: `${t.label} ${label}`, args: { url: 'https://' } }), tid = t.tileId;
          doc.mutate(tr('studio.editor.createAction'), p => { p.actions.push(na); p.pages.flatMap(x => x.tiles).find(x => x.tileId === tid).bindings[gname] = { actionId: na.actionId }; });
        } else editTile(tr('studio.editor.bindAnAction'), x => { if (v == null) delete x.bindings[gname]; else x.bindings[gname] = { actionId: v }; });
      })));
    }
    props.append(s);
    // v1.6.0 per-button behaviour: haptics and the PIN/biometric gate (both live on the tile, not on the action).
    const be = sec(tr('deck.edit.haptic') + ' · ' + tr('deck.edit.lock'), 'shield', 1);
    const patterns = ['none', 'light', 'short', 'double', 'heavy', 'tick', 'success', 'warning'];
    const hapName = k => tr({ none: 'deck.haptic.none', light: 'deck.haptic.light', short: 'deck.haptic.short', double: 'deck.haptic.double', heavy: 'deck.haptic.heavy', tick: 'deck.haptic.tick', success: 'deck.haptic.success', warning: 'deck.haptic.warning' }[k]);
    be.append(field(tr('deck.edit.haptic'), select([[null, tr('studio.shared.none')], ...patterns.map(k => [k, hapName(k)])], t.haptic?.pattern ?? null,
      v => editTile(tr('deck.edit.haptic'), x => { x.haptic = v == null ? null : { pattern: v, intensity: x.haptic?.intensity ?? 0.8 }; }))));
    if (t.haptic) be.append(field(tr('deck.edit.hapticStrength'), num(Math.round((t.haptic.intensity ?? 0.8) * 100), v => editTile(tr('deck.edit.hapticStrength'), x => { x.haptic = { pattern: x.haptic?.pattern ?? 'light', intensity: clamp((v ?? 80) / 100, 0, 1) }; }), { min: 0, max: 100, step: 5 })));
    be.append(field(tr('deck.edit.lock'), toggle(tr('deck.edit.lock'), !!t.lock, on => editTile(tr('deck.edit.lock'), x => {
      x.lock = on ? { mode: 'both', pinHash: x.lock?.pinHash ?? '', lockoutSec: x.lock?.lockoutSec ?? 60, hint: x.lock?.hint ?? null } : null;
    }))));
    if (t.lock) be.append(field(tr('deck.edit.lockMode'), select([['pin', tr('deck.lock.modePin')], ['biometric', tr('deck.lock.modeBio')], ['both', tr('deck.lock.modeBoth')]], t.lock.mode ?? 'both',
      v => editTile(tr('deck.edit.lockMode'), x => { x.lock = { ...(x.lock ?? { pinHash: '', lockoutSec: 60 }), mode: v }; }))));
    if (t.lock) be.append(dim(tr('deck.edit.pinRule') + ' · ' + tr('deck.bundle.note.4')));
    props.append(be);
    for (const [gname, title] of [['tap', tr('studio.editor.tapAction')], ['longPress', tr('studio.editor.longPressAction')], ['doubleTap', tr('studio.editor.doubleTapAction')]]) {
      const a = P().actions.find(x => x.actionId === t.bindings?.[gname]?.actionId);
      if (a) props.append(sec(title, 'settings', 2, actionEditor(a)));
    }
  }

  /** Action editor: typed fields for common types + raw JSON args for everything (schema-validated on apply). */
  function actionEditor(a) {
    const id = a.actionId, infoT = S.catalog.actions.find(x => x.type === a.type);
    const box = h('div', { class: 'actbox' });
    const sArg = k => a.args?.[k] == null ? '' : String(a.args[k]);
    const setArg = (k, v) => editAction(id, tr('studio.editor.arguments2') + k, x => { x.args ||= {}; if (v == null) delete x.args[k]; else x.args[k] = v; });
    const pathF = (k, folder) => {
      const tb = text(sArg(k), v => setArg(k, v));
      return h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, tb, btn('', async () => { const r = await host('dialog.open', folder ? { folder: true } : {}); if (r?.length) setArg(k, r[0]); }, { cls: 'sm icon', icon: 'folder', tip: tr('studio.editor.browse') }));
    };
    const lines = (k) => text(((a.args?.[k]) || []).join('\n'), v => setArg(k, v.split('\n').map(s => s.replace(/\r$/, '')).filter(s => s.length)), { multi: true });
    box.append(field(tr('studio.editor.actionName'), text(a.name, v => editAction(id, tr('studio.editor.actionName'), x => x.name = v))));
    const cats = S.catalog.actions.map(c => [c.type, actionLabel(c)]);
    box.append(field(tr('studio.automation.type'), select(cats, a.type, v => editAction(id, tr('studio.editor.actionType'), x => { x.type = v; const ci = S.catalog.actions.find(c => c.type === v); x.riskClass = ci.risk; x.confirm = ci.risk === 'high'; x.args = {}; }))));
    if (infoT) box.append(h('div', { class: 'row small dim', style: { margin: '-2px 0 10px' } }, h('span', { class: 'risk ' + infoT.risk }, tr('studio.editor.risk') + infoT.risk), infoT.idempotent ? tr('studio.editor.safeToRetry') : tr('studio.editor.carefulWithRelaunch'), infoT.argsHint ? tr('studio.editor.arguments') + infoT.argsHint : ''));
    switch (a.type) {
      case 'app.launch': box.append(field(tr('studio.editor.executable'), pathF('path')), field(tr('studio.editor.argumentsOnePerLine'), lines('args'), 'top'), field(tr('studio.editor.workingDirectory'), pathF('workingDir', true))); break;
      case 'url.open': box.append(field('URL', text(sArg('url'), v => setArg('url', v))), dim(tr('studio.editor.onlyHttpHttpsAndAllowedAppURIs'))); break;
      case 'file.open': box.append(field(tr('studio.editor.file'), pathF('path'))); break;
      case 'folder.open': box.append(field(tr('studio.editor.folder'), pathF('path', true))); break;
      case 'keyboard.hotkey':
        box.append(field(tr('studio.editor.keyCombination'), text((a.args?.keys || []).join('+'), v => setArg('keys', v.split('+').map(s => s.trim().toUpperCase()).filter(Boolean)))), dim(tr('studio.editor.eGCTRLSHIFTESCWING'))); break;
      case 'keyboard.text': box.append(field(tr('studio.editor.textToType'), text(sArg('text'), v => setArg('text', v), { multi: true }), 'top'), dim(tr('studio.editor.theBodyIsNeverWrittenToThe'))); break;
      case 'script.run':
        box.append(field(tr('studio.editor.executable'), pathF('exe')), field(tr('studio.editor.argvOnePerLine'), lines('argv'), 'top'), field(tr('studio.editor.workingDirectory'), pathF('workingDir', true)),
          field(tr('studio.editor.timeLimitSeconds'), num(a.args?.timeoutSec ?? 300, v => setArg('timeoutSec', v ?? 300))), dim(tr('studio.editor.runsAsAnExecutablePlusAnArgument'))); break;
      case 'media.open':
        box.append(field(tr('studio.editor.fileOrURL'), pathF('path')), field(tr('studio.editor.player'), select([['default', tr('studio.editor.defaultProgram')], ['vlc', tr('studio.editor.vlcFullScreenSpeedMonitor')]], sArg('player') || 'default', v => setArg('player', v))),
          field(tr('studio.editor.fullScreenVLC'), toggle('', a.args?.fullscreen === true, v => setArg('fullscreen', v))), field(tr('studio.editor.monitorNumberVLC'), text(sArg('monitor'), v => setArg('monitor', v || null)))); break;
      case 'obs.scene': box.append(field(tr('studio.editor.obsSceneName'), text(sArg('scene'), v => setArg('scene', v))), dim(tr('studio.editor.obsHint'))); break;
      case 'obs.scene.step': box.append(field(tr('studio.editor.obsStep'), num(a.args?.step ?? 1, v => setArg('step', v ?? 1))), dim(tr('studio.editor.obsStepHint'))); break;
      case 'obs.mute': case 'discord.voice.mute': case 'discord.voice.deafen': case 'audio.master.mute': case 'audio.mic.mute':
        box.append(field(tr('studio.editor.mode'), select([['toggle', tr('studio.editor.toggle')], ['on', tr('studio.integrations.muted')], ['off', tr('studio.integrations.unmuted')]], sArg('mode') || 'toggle', v => setArg('mode', v)))); break;
      case 'obs.record': case 'obs.stream':
        box.append(field(tr('studio.editor.mode'), select([['toggle', tr('studio.editor.toggle')], ['start', tr('studio.editor.start')], ['stop', tr('studio.editor.stop')]], sArg('mode') || 'toggle', v => setArg('mode', v)))); break;
      case 'net.http':
        box.append(
          field(tr('studio.editor.method'), select([['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE']], (sArg('method') || 'GET').toUpperCase(), v => setArg('method', v))),
          field('URL', text(sArg('url'), v => setArg('url', v))),
          field(tr('studio.editor.headersJson'), text(JSON.stringify(a.args?.headers || {}, null, 2), v => { try { const o = v.trim() ? JSON.parse(v) : {}; if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0; setArg('headers', Object.keys(o).length ? o : null); } catch { toast(tr('studio.editor.thisIsNotAValidJSONObject'), 'err'); } }, { multi: true })),
          field(tr('studio.editor.bodyJsonOrText'), text(typeof a.args?.body === 'string' ? a.args.body : (a.args?.json ? JSON.stringify(a.args.json, null, 2) : ''), v => setArg('body', v || null), { multi: true })),
          field(tr('studio.editor.expectStatus'), num(a.args?.expectStatus, v => setArg('expectStatus', v ?? null))),
          field(tr('studio.editor.timeLimitSeconds'), num(a.args?.timeoutSec ?? 10, v => setArg('timeoutSec', v ?? 10))),
          dim(tr('studio.editor.netHttpHint')));
        break;
      case 'net.ws':
        box.append(field('URL', text(sArg('url'), v => setArg('url', v))), field(tr('studio.editor.message'), text(sArg('message'), v => setArg('message', v), { multi: true })),
          field(tr('studio.editor.waitForReplySeconds'), num(a.args?.waitSec ?? 2, v => setArg('waitSec', v ?? 2))), dim(tr('studio.editor.netWsHint'))); break;
      case 'net.osc':
        box.append(field(tr('studio.home.host'), text(sArg('host') || '127.0.0.1', v => setArg('host', v))), field(tr('studio.connect.port'), num(a.args?.port ?? 9000, v => setArg('port', v ?? 9000))),
          field(tr('studio.editor.oscAddress'), text(sArg('address') || '/tray', v => setArg('address', v))),
          field(tr('studio.editor.oscArgs'), text((a.args?.args || []).join('\n'), v => setArg('args', v.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const n = Number(x); return Number.isFinite(n) && x !== '' ? n : x; })), { multi: true }), 'top'), dim(tr('studio.editor.netOscHint'))); break;
      case 'net.udp':
        box.append(field(tr('studio.home.host'), text(sArg('host') || '127.0.0.1', v => setArg('host', v))), field(tr('studio.connect.port'), num(a.args?.port ?? 9000, v => setArg('port', v ?? 9000))),
          field(tr('studio.editor.udpText'), text(sArg('text'), v => setArg('text', v || null), { multi: true })), field(tr('studio.editor.udpHex'), text(sArg('hex'), v => setArg('hex', v || null))), dim(tr('studio.editor.netUdpHint'))); break;
      case 'smarthome.ha':
        box.append(field(tr('studio.integrations.haUrl'), text(sArg('baseUrl') || 'http://homeassistant.local:8123', v => setArg('baseUrl', v))),
          field(tr('studio.integrations.haDomain'), text(sArg('domain') || 'light', v => setArg('domain', v))),
          field(tr('studio.integrations.haService'), text(sArg('service') || 'toggle', v => setArg('service', v))),
          field(tr('studio.integrations.haEntity'), text(sArg('entityId'), v => setArg('entityId', v || null))),
          field(tr('studio.editor.dataJson'), text(a.args?.data ? JSON.stringify(a.args.data, null, 2) : '', v => { try { setArg('data', v.trim() ? JSON.parse(v) : null); } catch { toast(tr('studio.editor.thisIsNotAValidJSONObject'), 'err'); } }, { multi: true })),
          dim(tr('studio.integrations.haTokenHint'))); break;
      case 'discord.mute': case 'discord.deafen':
        box.append(field(tr('studio.editor.keyCombination'), text((a.args?.keys || []).join('+'), v => setArg('keys', v.split('+').map(s => s.trim().toUpperCase()).filter(Boolean))), dim(tr('studio.editor.discordHotkeyHint')))); break;
      case 'audio.app.set': case 'audio.app.mute':
        box.append(field(tr('studio.macros.processName'), text(sArg('process'), v => setArg('process', v)))); if (a.type === 'audio.app.set') box.append(field(tr('studio.editor.volume2'), num(a.args?.value, v => setArg('value', v)))); break;
      case 'audio.master.set': box.append(field(tr('studio.editor.volume2'), num(a.args?.value, v => setArg('value', v)))); break;
      case 'audio.master.step': box.append(field(tr('studio.editor.step'), num(a.args?.delta, v => setArg('delta', v)))); break;
      case 'display.brightness': box.append(field(tr('studio.editor.monitor'), text(sArg('monitor') || 'all', v => setArg('monitor', v))), field(tr('studio.editor.valueOrEmpty'), num(a.args?.value, v => setArg('value', v))), field(tr('studio.editor.adjustBy'), num(a.args?.delta, v => setArg('delta', v)))); break;
      case 'deck.page': box.append(field(tr('studio.editor.pageToOpen'), select([['home', tr('studio.editor.home')], ['prev', tr('studio.editor.previousPage')], ['next', tr('studio.editor.nextPage')], ...doc.pagesSorted().map(x => [x.pageId, x.name])], sArg('pageId') || 'home', v => setArg('pageId', v)))); break;
      case 'macro.run': case 'macro.cancel': box.append(field(tr('studio.shared.macro'), select(P().macros.map(m => [m.macroId, m.name]), sArg('macroId'), v => setArg('macroId', v)))); break;
      case 'pc.shutdown': case 'pc.restart': box.append(field(tr('studio.editor.countdownSeconds'), num(a.args?.countdownSec ?? 10, v => editAction(id, tr('studio.editor.countdown'), x => { const s = clamp(v ?? 10, 5, 3600); x.args.countdownSec = s; x.countdownSec = Math.round(s); })))); break;
      case 'pc.schedule': box.append(field(tr('studio.automation.timeHHMm'), text(sArg('at'), v => setArg('at', v))), field(tr('studio.automation.type'), select([['shutdown', tr('studio.macros.exited')], ['restart', tr('studio.editor.restart')]], sArg('kind') || 'shutdown', v => setArg('kind', v)))); break;
    }
    const json = text(JSON.stringify(a.args || {}, null, 2), v => {
      try { const o = JSON.parse(v); if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0; editAction(id, tr('studio.editor.argumentsJSON'), x => x.args = o); }
      catch { json.classList.add('bad'); toast(tr('studio.editor.thisIsNotAValidJSONObject'), 'err'); }
    }, { multi: true });
    box.append(h('details', { class: 'adv' }, h('summary', null, tr('studio.editor.advancedArgumentsJSON')), json));
    box.append(h('div', { class: 'row', style: { marginTop: '10px', gap: '18px' } }, toggle(tr('studio.home.active'), a.enabled, v => editAction(id, tr('studio.home.active'), x => x.enabled = v)), toggle(tr('studio.editor.confirmBeforeRunning'), a.confirm, v => editAction(id, tr('studio.editor.ok'), x => x.confirm = v))));
    return box;
  }

  function sensorProps(t) {
    const s = t.sensor || (t.sensor = mk.sensor());
    const opts = S.sensors.map(x => [x.id, `${x.id} — ${x.name} [${x.unit}] ${x.status === 'OK' ? '' : x.status}`]);
    props.append(sec(tr('studio.ambient.sensors'), 'chip', 1,
      opts.length ? null : dim(tr('studio.editor.couldNotLoadTheSensorCatalogue')),
      field(tr('studio.editor.sensor1'), select(opts, s.sensorIds[0] ?? '', v => editTile(tr('studio.ambient.sensors'), x => { x.sensor.sensorIds = [v, ...x.sensor.sensorIds.slice(1)]; }))),
      field(tr('studio.editor.sensor2Optional'), select([['', tr('studio.shared.none')], ...opts], s.sensorIds[1] ?? '', v => editTile(tr('studio.editor.sensor2'), x => { const l = x.sensor.sensorIds.slice(0, 1); if (v) l.push(v); x.sensor.sensorIds = l; }))),
      field(tr('studio.editor.displayType'), select([['number', tr('studio.editor.number')], ['line', tr('studio.editor.lineGraph')], ['area', tr('studio.editor.areaGraph')], ['gauge', tr('studio.editor.ringGauge')], ['semigauge', tr('studio.editor.halfGauge')], ['bar', tr('studio.editor.horizontalBar')], ['vbar', tr('studio.editor.verticalBar')], ['netdual', tr('studio.editor.rxTXPair')], ['fps', 'FPS + 1% LOW'], ['topProcesses', tr('studio.editor.topProcesses')]], s.display, v => editTile(tr('studio.editor.displayType'), x => x.sensor.display = v))),
      field(tr('studio.editor.minimum'), num(s.min, v => editTile(tr('studio.editor.minimum'), x => x.sensor.min = v))),
      field(tr('studio.editor.maximum'), num(s.max, v => editTile(tr('studio.editor.maximum'), x => x.sensor.max = v))),
      field(tr('studio.editor.warningThreshold'), num(s.warn, v => editTile(tr('studio.themes.warning'), x => x.sensor.warn = v))),
      field(tr('studio.editor.decimalPlaces'), num(s.decimals, v => editTile(tr('studio.editor.decimals'), x => x.sensor.decimals = Math.round(clamp(v ?? 0, 0, 4))))),
      field(tr('studio.editor.graphWindowSeconds'), num(s.windowSec, v => editTile(tr('studio.editor.window'), x => x.sensor.windowSec = Math.round(clamp(v ?? 60, 10, 900))))),
      field(tr('studio.editor.overrideUnit'), text(s.unit, v => editTile(tr('studio.editor.unit'), x => x.sensor.unit = v || null)))));
  }

  function controlProps(t) {
    const c = t.control || (t.control = mk.control());
    const targets = t.kind === 'joystick' ? [['arrows', tr('studio.editor.arrowKeysPressAndHold')], ['mouse', tr('studio.editor.mouseMove')]] : t.kind === 'touchpad' ? [['mouse', tr('studio.editor.mouseMoveTapTwoFingerScroll')]]
      : [['audio.master', tr('studio.editor.masterVolume')], ['audio.app', tr('studio.editor.perAppVolume')], ['display.brightness', tr('studio.editor.monitorBrightness')], ['media.seek', tr('studio.editor.playbackPosition')]];
    const s = sec(tr('studio.editor.controls'), 'sliders', 1, field(tr('studio.editor.target'), select(targets, c.target, v => editTile(tr('studio.editor.target'), x => x.control.target = v))));
    if (c.target === 'audio.app' || c.target === 'display.brightness') s.append(field(c.target === 'audio.app' ? tr('studio.macros.processName') : tr('studio.editor.monitorNumberAll'), text(c.targetArg, v => editTile(tr('studio.editor.targetArgument'), x => x.control.targetArg = v))));
    if (t.kind === 'slider' || t.kind === 'dial') {
      s.append(field(tr('studio.editor.minimum'), num(c.min, v => editTile(tr('studio.editor.minimum'), x => x.control.min = v ?? 0))), field(tr('studio.editor.maximum'), num(c.max, v => editTile(tr('studio.editor.maximum'), x => x.control.max = v ?? 100))), field(tr('studio.macros.steps'), num(c.step, v => editTile(tr('studio.macros.steps'), x => x.control.step = Math.max(0, v ?? 1)))));
      if (t.kind === 'slider') s.append(field(tr('studio.editor.vertical'), toggle('', c.vertical, v => editTile(tr('studio.editor.direction'), x => x.control.vertical = v))));
    } else {
      s.append(field(tr('studio.editor.sensitivity'), num(c.sensitivity, v => editTile(tr('studio.editor.sensitivity'), x => x.control.sensitivity = clamp(v ?? 1, .1, 10)))));
      if (t.kind === 'joystick') s.append(field(tr('studio.editor.deadZone009'), num(c.deadZone, v => editTile(tr('studio.editor.deadZone'), x => x.control.deadZone = clamp(v ?? .15, 0, .9)))));
    }
    props.append(s);
  }

  /** Widget tiles run on the tablet and keep working while the PC is offline. */
  function widgetProps(t) {
    const w = t.widget || (t.widget = {});
    const ew = (what, f) => editTile(what, x => { x.widget ||= {}; f(x.widget); });
    const s = sec(tr('studio.editor.widget'), KIND_ICON[t.kind], 1);
    if (t.kind === 'timer') {
      s.append(field(tr('studio.editor.type'), select([['pomodoro', tr('studio.editor.pomodoroAlternatingFocusAndBreaks')], ['countdown', tr('studio.editor.countdown')], ['stopwatch', tr('studio.editor.stopwatch')]], w.timerMode || 'countdown', v => ew(tr('studio.editor.timerType'), x => x.timerMode = v))));
      if ((w.timerMode || 'countdown') === 'countdown') s.append(field(tr('studio.editor.timeSeconds'), num(w.durationSec ?? 300, v => ew(tr('studio.editor.timerLength'), x => x.durationSec = Math.round(clamp(v ?? 300, 1, 86400))))));
      if (w.timerMode === 'pomodoro') s.append(
        field(tr('studio.editor.focusMin'), num(w.workMin ?? 25, v => ew(tr('studio.editor.focus'), x => x.workMin = Math.round(clamp(v ?? 25, 1, 240))))),
        field(tr('studio.editor.breakMin'), num(w.breakMin ?? 5, v => ew(tr('studio.editor.break'), x => x.breakMin = Math.round(clamp(v ?? 5, 1, 120))))),
        field(tr('studio.editor.longBreakMin'), num(w.longBreakMin ?? 15, v => ew(tr('studio.editor.longBreak'), x => x.longBreakMin = Math.round(clamp(v ?? 15, 1, 180))))),
        field(tr('studio.editor.round'), num(w.rounds ?? 4, v => ew(tr('studio.editor.round'), x => x.rounds = Math.round(clamp(v ?? 4, 1, 12))))));
      if (w.timerMode !== 'stopwatch') s.append(field(tr('studio.editor.pcActionWhenItEnds'), select([[null, tr('studio.editor.noneTabletVibrationAndNotificationOnly')], ...P().actions.map(a => [a.actionId, `${a.name || a.actionId} · ${a.type}`])], w.onFinishActionId ?? null, v => ew(tr('studio.editor.onFinish'), x => x.onFinishActionId = v))),
        dim(tr('studio.editor.runsOnlyWhileThePCIsConnected')));
    }
    if (t.kind === 'note') s.append(field(tr('studio.editor.content'), text(w.text ?? '', v => ew(tr('studio.editor.note'), x => x.text = v.slice(0, 4000)), { multi: true }), 'top'),
      dim(tr('studio.editor.headingListToDoXDoneBold')),
      field(tr('studio.editor.alignment'), select([['left', tr('studio.editor.left')], ['center', tr('studio.editor.center')]], w.align || 'left', v => ew(tr('studio.editor.alignment'), x => x.align = v))));
    if (t.kind === 'weather') s.append(field(tr('studio.editor.display'), select([['detail', tr('studio.editor.detailed')], ['compact', tr('studio.editor.compact')]], w.weatherStyle || 'detail', v => ew(tr('studio.editor.weatherDisplay'), x => x.weatherStyle = v))),
      dim(tr('studio.editor.theLocationAndTheOnOffSwitch')),
      btn(tr('studio.editor.openWeatherSettings'), () => window.studioNavigate('settings'), { cls: 'sm', icon: 'settings' }));
    if (t.kind === 'calendar') s.append(field(tr('studio.editor.weekStarts'), select([[0, tr('studio.editor.sunday')], [1, tr('studio.editor.monday')]], w.firstDay ?? 0, v => ew(tr('studio.editor.weekStarts'), x => x.firstDay = v))));
    if (t.kind === 'slideshow') {
      const sel = new Set(w.assetHashes || []);
      const grid = h('div', { class: 'photos', style: { gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: '10px' } });
      for (const im of assets('image/')) grid.append(h('div', { class: 'photo' + (sel.has(im.hash) ? ' on' : ''), onclick: () => ew(tr('studio.editor.choosePhotos'), x => { const l = x.assetHashes ||= []; const i = l.indexOf(im.hash); i >= 0 ? l.splice(i, 1) : l.push(im.hash); }) },
        h('img', { src: assetUrl(im.hash), alt: '', loading: 'lazy' }), h('span', { class: 'check' + (sel.has(im.hash) ? ' on' : '') })));
      s.append(dim(tr('studio.editor.selectedTapAPhotoToAddOr', { count: sel.size })), grid,
        field(tr('studio.editor.intervalSeconds'), num(w.intervalSec ?? 8, v => ew(tr('studio.themes.spacing'), x => x.intervalSec = Math.round(clamp(v ?? 8, 2, 3600))))),
        field(tr('studio.settings.switch'), select([['kenburns', tr('studio.editor.kenBurnsSlowZoom')], ['fade', tr('studio.themes.fade')], ['slide', tr('studio.ambient.slideshow')]], w.transition || 'kenburns', v => ew(tr('studio.settings.switch'), x => x.transition = v))),
        field(tr('studio.editor.fit'), select([['cover', tr('studio.editor.fill')], ['contain', tr('studio.editor.showAll')]], w.fit || 'cover', v => ew(tr('studio.editor.fit'), x => x.fit = v))));
    }
    props.append(s);
  }

  function mediaProps(t) {
    const m = t.media || (t.media = mk.media());
    props.append(sec(tr('studio.editor.tabletVideoPlayback'), 'video', 1,
      field(tr('studio.editor.videoFile'), select(assets('video/').map(a => [a.hash, a.name]), m.assetHash ?? null, v => editTile(tr('studio.media.video'), x => x.media.assetHash = v))),
      field(tr('studio.editor.posterImage'), select([[null, tr('studio.shared.none')], ...assets('image/').map(a => [a.hash, a.name])], m.posterHash ?? null, v => editTile(tr('studio.editor.poster'), x => x.media.posterHash = v))),
      field(tr('studio.editor.playback'), select([['tileLoop', tr('studio.editor.loopInsideTheTile')], ['tapPlay', tr('studio.editor.playOnceOnTap')], ['player', tr('studio.editor.fullScreenPlayerOnTap')]], m.mode, v => editTile(tr('studio.editor.playback'), x => x.media.mode = v))),
      field(tr('studio.library.mute'), toggle('', m.muted, v => editTile(tr('studio.library.mute'), x => x.media.muted = v))),
      field(tr('studio.macros.repeat'), toggle('', m.loop, v => editTile(tr('studio.macros.repeat'), x => x.media.loop = v))),
      dim(tr('studio.editor.videosAreHashVerifiedAndSentFrom'))));
  }

  function pageProps() {
    const pg = page(); if (!pg) return;
    const id = pg.pageId, p = P();
    const editPage = (w, f) => doc.mutate(w, pp => f(pp.pages.find(x => x.pageId === id)));
    const themes = [...S.catalog.themes, ...(p.themes || []).filter(t => !isBuiltinTheme(t.themeId))].map(t => [t.themeId, t.name]);
    const range = n => Array.from({ length: n }, (_, i) => [i + 1, String(i + 1)]);
    const bg = pg.background || {};
    props.append(h('div', { class: 'eyebrow' }, 'PAGE'), h('h2', null, pg.name), dim(tr('studio.editor.clickATileToSeeItsProperties')),
      sec(tr('studio.shared.page'), 'grid', 0,
        field(tr('studio.shared.name'), text(pg.name, v => editPage(tr('studio.editor.pageName'), x => x.name = v))),
        field(tr('studio.editor.columnsHorizontal'), select(range(12), pg.grid.columns, v => changeGrid(v, pg.grid.rows))),
        field(tr('studio.editor.rowsVertical'), select(range(12), pg.grid.rows, v => changeGrid(pg.grid.columns, v))),
        field(tr('studio.ambient.theme'), select(themes, pg.themeId, v => editPage(tr('studio.editor.pageTheme'), x => x.themeId = v)))),
      sec(tr('studio.themes.background'), 'image', 1,
        field(tr('studio.editor.backgroundColour'), color(bg.color, v => editPage(tr('studio.editor.backgroundColour'), x => { x.background ||= { kind: 'color', dim: .35 }; x.background.color = v; if (!x.background.assetHash) x.background.kind = 'color'; }))),
        field(tr('studio.editor.imageGIFVideo'), select([[null, tr('studio.shared.none')], ...S.assets.filter(a => a.mime.startsWith('image/') || a.mime.startsWith('video/')).map(a => [a.hash, a.name])], bg.assetHash ?? null, v => editPage(tr('studio.themestudio.backgroundAsset'), x => {
          x.background ||= { kind: 'color', dim: .35 }; x.background.assetHash = v;
          const mime = S.assets.find(a => a.hash === v)?.mime || '';
          x.background.kind = v == null ? 'color' : mime.startsWith('video/') ? 'video' : mime === 'image/gif' ? 'gif' : 'image';
        }))),
        field(tr('studio.editor.dim009'), num(bg.dim ?? .35, v => editPage(tr('studio.editor.dimBackground'), x => { x.background ||= { kind: 'color', dim: .35 }; x.background.dim = clamp(v ?? .35, 0, .9); })))),
      sec(tr('studio.editor.profileWide'), 'settings', 2,
        field(tr('studio.editor.profileName'), text(p.name, v => doc.mutate(tr('studio.editor.profileName'), q => q.name = v))),
        field(tr('studio.editor.pageWrap'), toggle(tr('studio.editor.lastFirstPage'), p.loopPages, v => doc.mutate(tr('studio.editor.wrapAround'), q => q.loopPages = v))),
        field(tr('studio.editor.longPressMs'), num(p.settings.longPressMs, v => doc.mutate(tr('studio.editor.longPress'), q => q.settings.longPressMs = Math.round(clamp(v ?? 500, 250, 2000))))),
        field(tr('studio.editor.doubleTapMs'), num(p.settings.doubleTapMs, v => doc.mutate(tr('studio.editor.doubleTap'), q => q.settings.doubleTapMs = Math.round(clamp(v ?? 280, 150, 600))))),
        field(tr('studio.editor.animations'), select([['none', tr('studio.themestudio.none')], ['light', tr('studio.editor.light')], ['standard', tr('studio.editor.standard')], ['advanced', tr('studio.editor.high')]], p.settings.animationLevel, v => doc.mutate(tr('studio.editor.animations'), q => q.settings.animationLevel = v))),
        field(tr('studio.editor.statusBar'), toggle('', p.settings.showStatusBar, v => doc.mutate(tr('studio.editor.statusBar'), q => q.settings.showStatusBar = v))),
        field(tr('studio.editor.showRTT'), toggle('', p.settings.showRtt, v => doc.mutate(tr('studio.editor.showRTT'), q => q.settings.showRtt = v))),
        field(tr('studio.editor.haptics'), toggle('', p.settings.haptics, v => doc.mutate(tr('studio.editor.haptics'), q => q.settings.haptics = v)))));
    if (doc.issues.length) props.append(h('div', { class: 'psec issues' }, h('h4', null, ic('warn'), tr('studio.editor.validation', { count: doc.issues.length })),
      doc.issues.slice(0, 40).map(i => h('div', { class: i.severity === 'error' ? 'warnline' : 'dim tiny', style: { marginBottom: '4px' } }, i.severity === 'error' ? ic('warn') : null, `${i.path}: ${i.message}`))));
  }

  async function changeGrid(cols, rows) {
    const pg = page();
    const outside = pg.tiles.filter(t => t.row + t.rowSpan > rows || t.col + t.colSpan > cols);
    if (outside.length && !await ask(tr('studio.editor.changeGrid'), tr('studio.editor.shrinkingTheGridLeavesTilesOutsideIt', { count: outside.length }), { ok: tr('studio.macroflow.continue') })) { renderProps(); return; }
    const id = pg.pageId;
    doc.mutate(tr('studio.editor.changeGrid'), p => {
      const x = p.pages.find(q => q.pageId === id); x.grid = { columns: cols, rows };
      const moved = x.tiles.filter(t => t.row + t.rowSpan > rows || t.col + t.colSpan > cols);
      x.tiles = x.tiles.filter(t => !moved.includes(t));
      let overflow = null;
      for (const t of moved) {
        const cell = freeCell(x);
        if (cell) { Object.assign(t, { row: cell.r, col: cell.c, rowSpan: 1, colSpan: 1 }); x.tiles.push(t); continue; }
        if (!overflow) { overflow = mk.page({ name: x.name + tr('studio.editor.overflow'), order: x.order + 1, grid: { columns: cols, rows }, themeId: x.themeId }); for (const q of p.pages) if (q.order > x.order) q.order++; p.pages.push(overflow); }
        const c2 = freeCell(overflow) || { r: 0, c: 0 }; Object.assign(t, { row: c2.r, col: c2.c, rowSpan: 1, colSpan: 1 }); overflow.tiles.push(t);
      }
    });
  }

  renderPages(); renderStage(); renderProps();
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
