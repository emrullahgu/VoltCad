// Çok işlevli tutamaçlar (polyline köşe/parça menüsü), Hızlı Özellikler (QPROPS) ve GROUP / UNGROUP.
// Saf mantık: src/gripedit.js, src/qprops.js, src/groups.js. Bu dosya kayıt yapar; DOM'a yalnız çalışma anında
// (getHost() hazır olunca) dokunur.
import { registry, registerCommand, registerAction, registerMenuItem, registerDxfFinalizer, registerLoadHook, registerSysvar, getHost } from '../ext-api.js';
import { previewEntity } from '../editor.js';
import { isEditablePoly, isArcSeg, insertVertex, removeVertex, segmentToArc, segmentToLine, stretchVertex, stretchSegment } from '../gripedit.js';
import { qpModel } from '../qprops.js';
import { groupsOf, createGroup, removeGroups, ungroupIds, renameGroup, setGroupSelectable, expandPicks, nextGroupName, liveIds, groupDxfObserver, groupDxfFinalizer, applyLoadedGroups } from '../groups.js';
import { ACI } from '../colors.js';
import { isMod } from '../platform.js';
import { t, tn, parseNum } from '../i18n.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
// DXF 2004: gözlemci diğer eklenti yazıcılarından ÖNCE çalışmalı (her zaman false döner, yalnız konum kaydeder)
registry.dxfWriters.unshift(groupDxfObserver);
registerDxfFinalizer(groupDxfFinalizer);
registerLoadHook((db, doc) => applyLoadedGroups(doc, db?.groups));

registerCommand(['GROUP', 'G', 'GRUP', 'GRUPLA'], 'group'); // G: AutoCAD kısa adı (main.js otomatik tamamlaması tam eşleşen eklenti komutunu korur)
registerAction('group', (ed, app) => groupCmd(ed, app), { needsSel: true });
registerCommand(['UNGROUP', 'UG', 'GRUPCOZ'], 'ungroup');
registerAction('ungroup', (ed, app) => ungroupCmd(ed, app));
registerCommand(['GROUPMANAGER', 'CLASSICGROUP', 'GRUPLAR'], 'groupmgr');
registerAction('groupmgr', (ed) => groupManager(ed));
registerCommand(['PICKSTYLE', 'GRUPSECIM'], 'pickstyle');
registerAction('pickstyle', () => togglePick());
registerCommand(['QPROPS', 'QP', 'QUICKPROPERTIES', 'HIZLIOZ'], 'qprops');
registerAction('qprops', () => toggleQp());

registerMenuItem({ label: t('Grup oluştur'), kbd: 'GROUP', run: () => getHost()?.editor.run('group') });
registerMenuItem({ label: t('Grubu çöz'), kbd: 'UNGROUP', run: () => getHost()?.editor.run('ungroup') });
registerMenuItem({ label: t('Grup yöneticisi'), kbd: 'GRUPLAR', run: () => getHost()?.editor.run('groupmgr') });
registerMenuItem({ label: t('Grup seçimi aç/kapa'), kbd: 'Ctrl+Shift+A', run: () => togglePick() });
registerMenuItem({ label: t('Hızlı özellikler aç/kapa'), kbd: 'QPROPS', run: () => toggleQp() });

// ---------------- Durum / tercihler ----------------
const PREF_KEY = 'voltcad.gripsqp';
const state = { qp: true, pick: true, loc: 0 }; // loc: QPLOCATION; AutoCAD PICKSTYLE=1 varsayılanı; QP varsayılan açık
function loadPrefs() { try { Object.assign(state, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch { /* yok say */ } }
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(state)); } catch { /* yok say */ } }

// Ü3.6: AutoCAD sistem değişkenleri (değer bu dosyanın tercihinde)
registerSysvar('QPMODE', { type: 'int', scope: 'registry', default: 1, values: [0, 1], desc: t('Hızlı Özellikler paneli (0 kapalı, 1 açık)'), get: () => (state.qp ? 1 : 0), set: (v) => { if (!!v !== state.qp) toggleQp(!!v); } });
registerSysvar('QPLOCATION', { type: 'int', scope: 'registry', default: 0, values: [0, 1], desc: t('Hızlı Özellikler panelinin yeri (0 imlecin yanında, 1 sabit)'), get: () => state.loc, set: (v) => { state.loc = v; savePrefs(); } });

let toggleBtns = {};
function syncToggles() {
  toggleBtns.qp?.classList.toggle('on', state.qp);
  toggleBtns.pick?.classList.toggle('on', state.pick);
}
function togglePick(v = !state.pick) {
  state.pick = v; savePrefs(); syncToggles();
  getHost()?.toast(t('Grup seçimi {v} (PICKSTYLE={v2})', { v: v ? t('açık') : t('kapalı'), v2: v ? 1 : 0 }));
}
function toggleQp(v = !state.qp) {
  state.qp = v; savePrefs(); syncToggles();
  qp.closedFor = null; qp.moved = false;
  qpRefresh(true);
  getHost()?.toast(t('Hızlı özellikler {v} (QPROPS)', { v: v ? t('açık') : t('kapalı') }));
}

// ---------------- Başlatma (tarayıcıda, host hazır olunca) ----------------
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.app || !document.getElementById('canvasWrap')) { if (++tries < 400) setTimeout(init, 25); return; }
  loadPrefs();
  injectStyle();
  const ed = H.editor;
  ed.pickExpand = (ids) => (state.pick ? expandPicks(ed.doc, ids) : null);
  gripMenuInit(H);
  qpInit(H);
  // üst çubuk açma/kapama düğmeleri (main.js toggles nesnesine dokunmadan; data-toggle değil data-xtoggle)
  const grp = document.getElementById('toggleGroup');
  if (grp) {
    const mk = (key, label, title, run) => {
      const b = H.h('button', { class: 'tbtn toggle', title, 'data-xtoggle': key, type: 'button', onclick: () => { run(); H.editor.canvas.focus(); } }, label);
      const toggles = grp.querySelectorAll('.toggle');
      const last = toggles[toggles.length - 1];
      if (last) last.after(b); else grp.append(b);
      return b;
    };
    toggleBtns.pick = mk('pick', t('GRUP'), t('Grup seçimi — üyeye tıklayınca tüm grup seçilir (PICKSTYLE, Ctrl+Shift+A)'), () => togglePick());
    toggleBtns.qp = mk('qp', t('H.ÖZ'), t('Hızlı özellikler paneli (QPROPS)'), () => toggleQp());
    toggleBtns.qp.after(toggleBtns.pick); // sıra: H.ÖZ, GRUP
    syncToggles();
  }
  // Ctrl+Shift+A: grup seçimi (main.js'deki Ctrl+A "tümünü seç"ten önce yakalanır)
  window.addEventListener('keydown', (e) => {
    if (!isMod(e) || !e.shiftKey || e.key.toLowerCase() !== 'a') return;
    if (document.getElementById('dlg')?.open) return;
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable) && !(a.id === 'cmdInput' && !a.value)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    togglePick();
  }, true);
  // seçim / araç / belge değişince panel ve menü güncellenir (main.js geri çağrıları sarılır)
  const prevSel = H.app.onSelection;
  H.app.onSelection = (...a) => { prevSel?.(...a); hideMenu(); qpSchedule(); };
  const prevTool = H.app.onTool;
  H.app.onTool = (...a) => { prevTool?.(...a); if (a[0]) hideMenu(); qpSchedule(); };
  H.modelDoc.on((k) => { if (k === 'change' || k === 'load') { qpSchedule(); if (k === 'load') hideMenu(); } });
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);

function injectStyle() {
  if (document.getElementById('vc-gripsqp-css')) return;
  const css = `
.vc-qp { position: absolute; z-index: 25; width: 280px; max-width: calc(100% - 16px); max-height: calc(100% - 16px); overflow: auto; background: var(--bg2); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: 0 8px 24px rgba(0,0,0,.45); font-size: 12px; }
.vc-qp-head { display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 10px; background: var(--bg3); border-bottom: 1px solid var(--line); cursor: move; user-select: none; touch-action: none; }
.vc-qp-title { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vc-qp-x { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 6px; border-radius: 4px; }
.vc-qp-x:hover { background: var(--bg); color: var(--fg); }
.vc-qp-grid { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 4px 8px; align-items: center; padding: 8px 10px; }
.vc-qp-grid > label { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vc-qp-grid input, .vc-qp-grid select, .vc-qp-grid textarea { padding: 3px 6px; font-size: 12px; }
.vc-qp-grid textarea { min-height: 38px; }
.vc-qp-grid input[type=checkbox] { width: auto; justify-self: start; }
.vc-qp-grid .ro { font-family: var(--font-mono); overflow-wrap: anywhere; }
.vc-gmenu { position: absolute; z-index: 26; display: flex; flex-direction: column; min-width: 160px; background: var(--bg2); border: 1px solid var(--line); border-radius: 6px; padding: 3px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
.vc-gmenu button { text-align: left; border: 0; background: none; padding: 5px 10px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
.vc-gmenu button:hover:not(:disabled) { background: var(--bg3); }
.vc-gmenu button:disabled { opacity: .45; cursor: default; }
.vc-gmenu .vc-gmenu-h { font-size: 11px; color: var(--muted); padding: 2px 10px 3px; }
.vc-grp-list { display: grid; grid-template-columns: minmax(110px, 1.2fr) minmax(0, 1fr) auto auto auto; gap: 6px 8px; align-items: center; max-height: 50vh; overflow: auto; margin: 8px 0; }
.vc-grp-list .hd { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .4px; }
.vc-grp-list input[type=checkbox] { width: auto; }
#canvasWrap > .toast { z-index: 27; } /* ileti (tıklanamaz) Hızlı Özellikler panelinin ve tutamaç menüsünün üstünde kalır */
@media (max-width: 600px) { .vc-qp { width: 240px; } .vc-grp-list { grid-template-columns: 1fr auto auto; } .vc-grp-list .opt { display: none; } }
`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'vc-gripsqp-css', textContent: css }));
}

// ---------------- Çok işlevli tutamaç menüsü ----------------
const gm = { el: null, timer: 0, hideTimer: 0 };

function gripMenuInit(H) {
  gm.el = H.h('div', { class: 'vc-gmenu hidden', role: 'menu' });
  H.$('#canvasWrap').append(gm.el);
  gm.el.addEventListener('pointerenter', () => clearTimeout(gm.hideTimer));
  gm.el.addEventListener('pointerleave', () => scheduleHide(250));
  gm.el.addEventListener('pointerdown', (e) => e.stopPropagation());
  H.editor.canvas.addEventListener('pointerdown', () => hideMenu(), true);
  H.editor.canvas.addEventListener('pointerleave', () => { clearTimeout(gm.timer); scheduleHide(400); });
  H.editor.onGripHover = (g, sx, sy) => {
    clearTimeout(gm.timer);
    if (!g || !menuItems(H, g)) { scheduleHide(350); return; }
    clearTimeout(gm.hideTimer);
    gm.timer = setTimeout(() => showMenu(H, g, sx, sy), 300);
  };
}
function scheduleHide(ms) { clearTimeout(gm.hideTimer); gm.hideTimer = setTimeout(hideMenu, ms); }
function hideMenu() { clearTimeout(gm.timer); clearTimeout(gm.hideTimer); gm.el?.classList.add('hidden'); }

/** Tutamağa göre menü (AutoCAD çok işlevli tutamaç): null = menü yok */
function menuItems(H, g) {
  const e = H.editor.doc.items.get(g.id)?.e;
  const m = /^([vm])(\d+)$/.exec(g.k || '');
  if (!m || !isEditablePoly(e)) return null;
  const i = +m[2];
  if (m[1] === 'v') {
    return { title: t('Köşe {n}', { n: i + 1 }), items: [
      { label: t('Esnet'), run: () => gripTool(H, g, 'stretch', i) },
      { label: t('Köşe ekle'), run: () => gripTool(H, g, 'addv', i) },
      { label: t('Köşe sil'), disabled: e.vertices.length <= 2, title: e.vertices.length <= 2 ? t('Polyline en az 2 köşeli olmalı') : '', run: () => gripNow(H, g, 'remv', i) },
    ] };
  }
  return { title: t('Parça {n}{arc}', { n: i + 1, arc: isArcSeg(e, i) ? t(' (yay)') : '' }), items: [
    { label: t('Esnet'), run: () => gripTool(H, g, 'stretchm', i) },
    { label: t('Köşe ekle'), run: () => gripTool(H, g, 'addm', i) },
    isArcSeg(e, i) ? { label: t('Doğruya dönüştür'), run: () => gripNow(H, g, 'toline', i) } : { label: t('Yaya dönüştür'), run: () => gripTool(H, g, 'toarc', i) },
  ] };
}

function showMenu(H, g, sx, sy) {
  const ed = H.editor;
  if (ed.tool || ed.drag || !ed.sel.has(g.id)) return;
  const menu = menuItems(H, g);
  if (!menu) return;
  const { h } = H;
  gm.el.replaceChildren(h('div', { class: 'vc-gmenu-h' }, menu.title), ...menu.items.map((it) => h('button', {
    type: 'button', role: 'menuitem', disabled: !!it.disabled, title: it.title || null,
    onclick: (ev) => { ev.stopPropagation(); hideMenu(); it.run(); ed.canvas.focus(); },
  }, it.label)));
  gm.el.classList.remove('hidden');
  const wrap = H.$('#canvasWrap'), cv = ed.canvas;
  let x = sx + cv.offsetLeft + 12, y = sy + cv.offsetTop + 12;
  const w = gm.el.offsetWidth, hh = gm.el.offsetHeight;
  if (x + w > wrap.clientWidth - 4) x = sx + cv.offsetLeft - w - 12;
  if (y + hh > wrap.clientHeight - 4) y = sy + cv.offsetTop - hh - 12;
  gm.el.style.left = Math.max(4, x) + 'px'; gm.el.style.top = Math.max(4, y) + 'px';
}

const OPS = {
  stretch: { label: t('Köşe esnet'), prompt: t('Köşenin yeni konumunu belirtin'), fn: (e, i, p) => stretchVertex(e, i, p) },
  stretchm: { label: t('Parça esnet'), prompt: t('Parçanın yeni konumunu belirtin (yay parçada: yayın geçeceği nokta)'), fn: (e, i, p) => stretchSegment(e, i, p) },
  addv: { label: t('Köşe ekle'), prompt: t('Yeni köşenin konumunu belirtin'), fn: (e, i, p) => insertVertex(e, i, p) >= 0 },
  addm: { label: t('Köşe ekle'), prompt: t('Yeni köşenin konumunu belirtin'), fn: (e, i, p) => insertVertex(e, i, p) >= 0 },
  toarc: { label: t('Yaya dönüştür'), prompt: t('Yayın geçeceği noktayı belirtin'), fn: (e, i, p) => segmentToArc(e, i, p) },
};

/** Nokta isteyen tutamaç işlemi: geçici araç (önizlemeli, OSNAP/ORTHO/POLAR ve koordinat girişi çalışır) */
function gripTool(H, g, op, i) {
  const ed = H.editor, doc = ed.doc, id = g.id, O = OPS[op];
  const it = doc.items.get(id);
  if (!it || !O) return;
  const e0 = structuredClone(it.e);
  const flip = e0.extrusionDirection?.z < -0.5 ? -1 : 1;
  const build = (p) => { const e = structuredClone(e0); return O.fn(e, i, [p[0] * flip, p[1]]) ? e : null; };
  ed.cancel(true);
  ed.tool = {
    name: 'gripop', prompt: `${O.label}: ${O.prompt} (Esc: iptal)`,
    base: () => [g.x, g.y],
    onPoint: (p) => {
      const e = build(p);
      const cur = doc.items.get(id);
      if (!e || !cur) { ed.app.message(t('Bu noktayla işlem yapılamaz (çakışık veya doğrusal nokta)'), true); return; }
      doc.commit(t('Tutamaç: {label}', { label: O.label }), [{ id, before: structuredClone(cur.e), after: e }]);
      ed.finishTool(t('{label} tamamlandı — geri almak için Ctrl+Z', { label: O.label }));
      ed.selectionChanged();
    },
    preview: (ctx, r, c) => { const e = build(c); if (e) previewEntity(ctx, r, ed, e); },
  };
  ed.app.prompt(ed.tool.prompt);
  ed.app.onTool?.('gripop');
  ed.r.request();
}

/** Anında uygulanan tutamaç işlemi (köşe sil / doğruya dönüştür) */
function gripNow(H, g, op, i) {
  const ed = H.editor, doc = ed.doc, it = doc.items.get(g.id);
  if (!it) return;
  const e = structuredClone(it.e);
  const ok = op === 'remv' ? removeVertex(e, i) : segmentToLine(e, i);
  if (!ok) { ed.app.message(op === 'remv' ? t('Köşe silinemez: polyline en az 2 köşeli kalmalı') : t('Parça dönüştürülemedi'), true); return; }
  const label = op === 'remv' ? t('Köşe sil') : t('Doğruya dönüştür');
  doc.commit(t('Tutamaç: {label}', { label }), [{ id: g.id, before: structuredClone(it.e), after: e }]);
  ed.selectionChanged();
  ed.app.message(t('{label} tamamlandı — geri almak için Ctrl+Z', { label }));
}

// ---------------- Hızlı Özellikler paneli ----------------
const qp = { el: null, key: '', closedFor: null, raf: 0, last: null, moved: false, placedFor: null };
const COLOR_OPTS = [[256, 'ByLayer'], [0, 'ByBlock'], [1, t('1 Kırmızı')], [2, t('2 Sarı')], [3, t('3 Yeşil')], [4, t('4 Camgöbeği')], [5, t('5 Mavi')], [6, t('6 Eflatun')], [7, t('7 Beyaz/Siyah')], [8, t('8 Gri')], [9, t('9 Açık gri')]];

function qpInit(H) {
  qp.el = H.h('div', { class: 'vc-qp hidden', role: 'dialog', 'aria-label': t('Hızlı özellikler') });
  H.$('#canvasWrap').append(qp.el);
  qp.el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); document.activeElement?.blur?.(); H.editor.canvas.focus(); }
  });
  qp.el.addEventListener('pointerdown', (e) => e.stopPropagation());
  qp.el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  H.editor.canvas.addEventListener('pointermove', () => { if (H.editor.cursorScreen) qp.last = [...H.editor.cursorScreen]; });
}

function qpSchedule() {
  if (qp.raf || typeof requestAnimationFrame === 'undefined') return;
  qp.raf = requestAnimationFrame(() => { qp.raf = 0; qpRefresh(); });
}
function qpHide() { qp.el?.classList.add('hidden'); }

function qpRefresh(force = false) {
  const H = getHost();
  if (!H || !qp.el) return;
  const ed = H.editor;
  const ids = [...ed.sel];
  const key = ids.join(',');
  if (!ids.length) qp.closedFor = null;
  if (!state.qp || !ids.length || ed.tool || ed.lispSelect || ed.pendingCommand || key === qp.closedFor) { qpHide(); return; }
  const doc = ed.doc;
  const ents = ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
  if (!ents.length) { qpHide(); return; }
  const wasHidden = qp.el.classList.contains('hidden');
  const newSel = key !== qp.key || wasHidden;
  const act = document.activeElement;
  const focusKey = qp.el.contains(act) ? act.dataset?.key : null;
  if (!newSel && focusKey && !force) return; // kullanıcı yazarken yeniden kurma
  qp.key = key;
  qpRender(H, ids, qpModel(ents));
  qp.el.classList.remove('hidden');
  if (!qp.moved && (key !== qp.placedFor || wasHidden || !qp.el.style.left)) { qpPlace(H, ids, key === qp.placedFor); qp.placedFor = key; }
  if (focusKey) qp.el.querySelector(`[data-key="${focusKey}"]`)?.focus();
}

/** Konum: imlece en yakın, seçimin ekran kutusunu (ve tutamaçlarını) örtmeyen yer; sığmazsa imlecin yanı */
function qpPlace(H, ids, keep = false) {
  if (state.loc === 1 && qp.el.style.left) return; // QPLOCATION 1: son yerinde kalır
  const wrap = H.$('#canvasWrap'), cv = H.editor.canvas, r = H.renderer, doc = H.editor.doc;
  const ox = cv.offsetLeft, oy = cv.offsetTop;
  const c0 = H.editor.cursorScreen || qp.last || [wrap.clientWidth - 300, 10];
  const c = [c0[0] + ox, c0[1] + oy];
  const W = wrap.clientWidth, HH = wrap.clientHeight, w = qp.el.offsetWidth, hh = qp.el.offsetHeight, m = 8, gap = 14;
  const fits = ([x, y]) => x >= m && y >= m && x + w <= W - m && y + hh <= HH - m;
  const clampY = (y) => Math.max(m, Math.min(y, HH - hh - m)), clampX = (x) => Math.max(m, Math.min(x, W - w - m));
  let b = null;
  for (const id of ids.slice(0, 5000)) { const x = doc.items.get(id)?.bbox; if (x) b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x]; }
  const cands = [];
  if (b) {
    const [sx0, sy1] = r.toScreen(b[0], b[1]), [sx1, sy0] = r.toScreen(b[2], b[3]);
    const left = sx0 + ox - gap, right = sx1 + ox + gap, top = sy0 + oy - gap, bottom = sy1 + oy + gap;
    cands.push([right, clampY(c[1] - 20)], [left - w, clampY(c[1] - 20)], [clampX(c[0] - w / 2), bottom], [clampX(c[0] - w / 2), top - hh]);
  }
  if (keep && b && qp.el.style.left) { // aynı seçim: yer, seçimi örtmüyorsa korunur
    const x = qp.el.offsetLeft, y = qp.el.offsetTop, [sx0, sy1] = r.toScreen(b[0], b[1]), [sx1, sy0] = r.toScreen(b[2], b[3]);
    const over = x < sx1 + ox + gap && x + w > sx0 + ox - gap && y < sy1 + oy + gap && y + hh > sy0 + oy - gap;
    if (!over && fits([x, y])) return;
  }
  const ok = cands.filter(fits).sort((p, q) => Math.hypot(p[0] + w / 2 - c[0], p[1] + hh / 2 - c[1]) - Math.hypot(q[0] + w / 2 - c[0], q[1] + hh / 2 - c[1]));
  let [x, y] = ok[0] || [c[0] + 28, c[1] + 20];
  if (!ok.length && x + w > W - m) x = c[0] - w - 28;
  qp.el.style.left = clampX(x) + 'px';
  qp.el.style.top = clampY(y) + 'px';
}

const R = (v, d = 6) => String(+(+v).toFixed(d));
function unitTxt(H, f, v) {
  const u = H.editor.unitName(), F = (x, d = 3) => H.fmt(x, d);
  if (f.unit === 'deg') return `${F(v, 4)}°`;
  if (f.unit === 'A') return `${F(v)} ${u ? u + '²' : ''}${u === 'mm' ? ` (${F(v / 1e6, 4)} m²)` : u === 'cm' ? ` (${F(v / 1e4, 4)} m²)` : ''}`;
  if (f.unit === 'L') return `${F(v)} ${u}${u === 'mm' ? ` (${F(v / 1000, 3)} m)` : u === 'cm' ? ` (${F(v / 100, 3)} m)` : ''}`;
  return typeof v === 'number' ? F(v) : String(v ?? '');
}
function labelTxt(H, f) {
  const u = H.editor.unitName();
  if (f.kind === 'ro') return f.label;
  if (f.unit === 'deg') return `${f.label} (°)`;
  if (f.unit === 'L' && u) return `${f.label} (${u})`;
  if (f.unit === 'A' && u) return `${f.label} (${u}²)`;
  return f.label;
}

function qpRender(H, ids, model) {
  const { h } = H, ed = H.editor, doc = ed.doc;
  const apply = (f, v) => {
    if (f.valid && !f.valid(v)) { H.toast(t('Geçersiz değer: {label}', { label: f.label }), true); qpRefresh(true); return; }
    const sel = ids.filter((id) => doc.items.has(id));
    doc.modifyIds(t('Hızlı özellik: {label}', { label: f.label }), sel, (e) => f.set(e, v));
    qpRefresh(true);
  };
  const ctl = (f) => {
    const vary = f.value === undefined;
    const common = { 'data-key': f.key, 'aria-label': f.label };
    switch (f.kind) {
      case 'layer': {
        const s = h('select', { ...common, onchange: (e) => e.target.value && apply(f, e.target.value) });
        if (vary) s.append(h('option', { value: '', selected: true }, t('*FARKLI*')));
        for (const n of [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))) s.append(h('option', { value: n, selected: n === f.value }, n));
        return s;
      }
      case 'color': {
        const opts = [...COLOR_OPTS];
        if (!vary && !opts.some(([v]) => v === f.value)) opts.push([f.value, `ACI ${f.value}`]);
        const s = h('select', { ...common, onchange: (e) => e.target.value !== '' && apply(f, +e.target.value) });
        if (vary) s.append(h('option', { value: '', selected: true }, t('*FARKLI*')));
        for (const [v, l] of opts) s.append(h('option', { value: String(v), selected: v === f.value }, l));
        s.style.borderLeft = `6px solid ${f.value >= 1 && f.value <= 255 ? ACI[f.value] : 'transparent'}`;
        return s;
      }
      case 'num': return h('input', { ...common, type: 'number', step: 'any', value: vary ? '' : R(f.value, f.unit === 'deg' ? 4 : 6), placeholder: vary ? t('*FARKLI*') : null,
        onchange: (e) => { const tl = String(e.target.value).trim(); if (tl !== '') apply(f, parseNum(tl)); } });
      case 'text': return h('input', { ...common, type: 'text', value: vary ? '' : f.value, placeholder: vary ? t('*FARKLI*') : null, onchange: (e) => apply(f, e.target.value) });
      case 'mtext': { const tl = h('textarea', { ...common, rows: 2, placeholder: vary ? t('*FARKLI*') : null, onchange: (e) => apply(f, e.target.value) }); tl.value = vary ? '' : f.value; return tl; }
      case 'bool': { const c = h('input', { ...common, type: 'checkbox', checked: f.value === true, onchange: (e) => apply(f, e.target.checked) }); c.indeterminate = vary; return c; }
      default: return h('div', { class: 'ro', 'data-key': f.key }, vary ? t('*FARKLI*') : unitTxt(H, f, f.value));
    }
  };
  const grid = h('div', { class: 'vc-qp-grid' });
  for (const f of model.fields) grid.append(h('label', { title: f.label }, labelTxt(H, f)), ctl(f));
  const idSet = new Set(ids);
  const groups = state.pick ? [...groupsOf(doc).values()].filter((g) => g.selectable && g.ids.some((id) => idSet.has(id))) : [];
  if (groups.length) grid.append(h('label', {}, t('Grup')), h('div', { class: 'ro' }, groups.map((g) => g.name).join(', ')));
  const head = h('div', { class: 'vc-qp-head', title: t('Sürükleyerek taşıyın') },
    h('span', { class: 'vc-qp-title', title: model.title }, model.title),
    h('button', { type: 'button', class: 'vc-qp-x', title: t('Bu seçim için kapat (QPROPS: tümden kapat)'), 'aria-label': t('Kapat'), onclick: () => { qp.closedFor = qp.key; qpHide(); H.editor.canvas.focus(); } }, '×'));
  dragBy(head, H);
  qp.el.replaceChildren(head, grid);
}

/** Panel başlığından sürükleme */
function dragBy(head, H) {
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    const wrap = H.$('#canvasWrap');
    const x0 = e.clientX, y0 = e.clientY, l0 = qp.el.offsetLeft, t0 = qp.el.offsetTop;
    const mv = (ev) => {
      qp.moved = true;
      qp.el.style.left = Math.max(0, Math.min(wrap.clientWidth - 40, l0 + ev.clientX - x0)) + 'px';
      qp.el.style.top = Math.max(0, Math.min(wrap.clientHeight - 24, t0 + ev.clientY - y0)) + 'px';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
}

// ---------------- GROUP / UNGROUP / grup yöneticisi ----------------
function modelOnly(ed, app) {
  const H = getHost();
  if (ed.doc !== H.modelDoc) { app.message(t('Gruplar yalnız model alanında kullanılır — Model sekmesine geçin'), true); return false; }
  return true;
}

function groupCmd(ed, app) {
  const H = getHost();
  if (!modelOnly(ed, app)) return;
  const doc = ed.doc, ids = [...ed.sel].filter((id) => doc.items.has(id));
  if (!ids.length) { app.message(t('Gruplanacak nesne seçin'), true); return; }
  const { h } = H;
  H.openDlg((f, resolve, close) => {
    const name = h('input', { type: 'text', value: nextGroupName(doc), maxlength: '255', autofocus: true });
    const desc = h('input', { type: 'text', value: '', placeholder: t('ör. Pano A linye 3 armatürleri') });
    const unnamed = h('input', { type: 'checkbox', style: 'width:auto', onchange: () => { name.disabled = unnamed.checked; } });
    const selectable = h('input', { type: 'checkbox', style: 'width:auto', checked: true });
    const err = h('p', { style: 'color:var(--danger);min-height:1.2em;margin:4px 0' });
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      try { const g = createGroup(doc, { name: name.value, desc: desc.value, unnamed: unnamed.checked, selectable: selectable.checked, ids }); resolve(g); close(); } catch (x) { err.textContent = x.message; }
    });
    f.append(h('h2', {}, t('Grup oluştur (GROUP)')),
      h('p', { class: 'muted' }, tn('{n} nesne adlandırılmış gruba alınacak. Grup belgeyle (.vcad) ve DXF 2004\'te (ACAD_GROUP) saklanır.', ids.length)),
      h('label', {}, t('Grup adı'), name), h('label', {}, t('Açıklama'), desc),
      h('label', { class: 'chk' }, unnamed, t('Adsız grup (*A1, *A2…)')),
      h('label', { class: 'chk' }, selectable, t('Seçilebilir — üyeye tıklayınca tüm grup seçilir')),
      err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit' }, t('Oluştur'))));
  }).then((g) => {
    if (!g) return;
    app.message(tn('"{name}" grubu oluşturuldu — {n} nesne{v}', g.ids.length, { name: g.name, v: state.pick ? '' : t(' (grup seçimi kapalı: PICKSTYLE / Ctrl+Shift+A)') }));
    qpRefresh(true);
  });
}

function ungroupCmd(ed, app) {
  if (!modelOnly(ed, app)) return;
  const doc = ed.doc;
  if (!groupsOf(doc).size) { app.message(t('Çizimde grup yok'), true); return; }
  if (ed.sel.size) {
    const n = ungroupIds(doc, [...ed.sel]);
    if (n) app.message(tn('{n} grup çözüldü — nesneler yerinde kaldı (Ctrl+Z: geri al)', n));
    else app.message(t('Seçili nesneler bir gruba ait değil'), true);
    qpRefresh(true);
    return;
  }
  groupManager(ed); // seçim yoksa listeden çözdür
}

function groupManager(ed) {
  const H = getHost(), app = H.app;
  if (!modelOnly(ed, app)) return;
  const doc = ed.doc, { h } = H;
  H.openDlg((f, resolve, close) => {
    const list = h('div', { class: 'vc-grp-list' });
    const render = () => {
      const G = [...groupsOf(doc).values()];
      list.replaceChildren(h('div', { class: 'hd' }, t('Ad')), h('div', { class: 'hd opt' }, t('Açıklama')), h('div', { class: 'hd' }, t('Üye')), h('div', { class: 'hd opt' }, t('Seçilebilir')), h('div', { class: 'hd' }, ''));
      if (!G.length) { list.append(h('div', { class: 'muted', style: 'grid-column:1/-1' }, t('Çizimde grup yok. Nesneleri seçip GROUP komutunu çalıştırın.'))); return; }
      for (const g of G) {
        const nm = h('input', { type: 'text', value: g.name, title: t('Yeniden adlandırmak için değiştirip Enter'), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
          onchange: (e) => { try { renameGroup(doc, g.name, e.target.value); } catch (x) { H.toast(x.message, true); } render(); } });
        const sel = h('input', { type: 'checkbox', checked: g.selectable, title: t('Seçilebilir'), onchange: (e) => { setGroupSelectable(doc, g.name, e.target.checked); render(); } });
        list.append(nm, h('div', { class: 'opt muted', title: g.desc }, g.desc || '—'), h('div', {}, String(liveIds(doc, g).length)), h('div', { class: 'opt' }, sel),
          h('div', { class: 'row' },
            h('button', { class: 'btn small', type: 'button', title: t('Grubun üyelerini seç'), onclick: () => {
              ed.sel.clear();
              for (const id of liveIds(doc, g)) { const it = doc.items.get(id); if (doc.isVisible(it) && !doc.isLocked(it)) ed.sel.add(id); }
              ed.selectionChanged(); resolve(null); close(); app.message(tn('"{name}": {size} nesne seçildi', ed.sel.size, { name: g.name, size: ed.sel.size }));
            } }, t('Seç')),
            h('button', { class: 'btn small danger', type: 'button', title: t('Grubu çöz (nesneler silinmez)'), onclick: () => { removeGroups(doc, [g.name], t('Grubu çöz: {name}', { name: g.name })); render(); } }, t('Çöz'))));
      }
    };
    render();
    f.addEventListener('submit', (ev) => ev.preventDefault());
    f.append(h('h2', {}, t('Gruplar')),
      h('p', { class: 'muted' }, t('Grup seçimi (PICKSTYLE) {v} — Ctrl+Shift+A ile değiştirilir. Çöz ve yeniden adlandırma Ctrl+Z ile geri alınabilir.', { v: state.pick ? t('açık') : t('kapalı') })),
      list,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  }).then(() => { qpRefresh(true); ed.canvas.focus(); });
}
