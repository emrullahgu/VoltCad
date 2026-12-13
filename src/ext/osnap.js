// Nesne yakalama eklentisi: PER, TAN, NEA, APPINT, EXT, PAR (sürekli ve tek seferlik), M2P/MTP ve FROM,
// OSNAP ayarları penceresi, Shift/Ctrl+sağ tık yakalama menüsü, AutoCAD benzeri işaretler ve tutamaç mod döngüsü
// (sıcak tutamaçta Boşluk/Enter: ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA).
// Saf geometri: src/snaps.js ve src/gripedit.js. Çekirdek kancalar (editor.js): snapFilter, snapExtra, snapOverride,
// drawSnapGlyph, inputHook, onGripClick. Bu dosya yüklenirken yalnız kayıt yapar; DOM'a çalışma anında dokunur.
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { previewEntity, previewPrims, linePath, drawLabel } from '../editor.js';
import { transformEntity } from '../document.js';
import * as S from '../snaps.js';
import { isSnapMenuClick } from '../platform.js';
import { GRIP_MODE_NAMES, nextGripMode, gripModeOf, gripModeMatrix, stretchGripEntity } from '../gripedit.js';
import { t, tn } from '../i18n.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
registerCommand(['OSNAP', 'OS', 'DSETTINGS', 'DS', 'SE', 'DDOSNAP', 'NESNEYAKALAMA', 'YAKALAMA'], 'osnapdlg');
registerAction('osnapdlg', () => openSettings());
registerCommand(['-OSNAP', '-OS', '-YAKALAMA'], 'osnapcmd');
registerAction('osnapcmd', (ed) => osnapCmd(ed));
registerMenuItem({ label: t('Nesne yakalama ayarları'), kbd: 'OSNAP', run: () => openSettings() });

// ---------------- Durum ----------------
const PREF_KEY = 'voltcad.osnap';
const MASK_ALL = 0x3fff & ~1024; // 1024: AutoCAD'de "hızlı" bayrağı — kullanılmaz
const st = {
  mask: S.DEFAULT_OSMODE,
  tool: null,      // durumun ait olduğu araç nesnesi (araç değişince sıfırlanır)
  ov: null,        // tek seferlik geçersiz kılma: 'per' | 'tan' | … | 'none'
  chain: null,     // {type: 'from'|'m2p', stage: 0|1, base?, p1?}
  deferred: null,  // ertelenmiş dik/teğet: {k, sh, pick, ref (araca verilen nokta dizisi — yerinde güncellenir)}
  extAcq: [],      // edinilmiş uzantı uçları (en çok 5)
  parAcq: [],      // edinilmiş paralel doğrultular (en çok 2)
  hov: [],         // görünür kesişim için son üzerinden geçilen şekiller (en çok 4)
  dwell: null,     // {key, t, done}
};
function loadPrefs() {
  try { const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); if (Number.isInteger(p.mask)) st.mask = p.mask & MASK_ALL; } catch { /* yok say */ }
}
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify({ mask: st.mask })); } catch { /* yok say */ } }

const shKey = (sh) => (sh.t === 'seg' ? `s${sh.a}|${sh.b}|${sh.inf}` : sh.t === 'arc' ? `a${sh.c}|${sh.r}|${sh.a0}|${sh.a1}` : `e${sh.c}|${sh.m}|${sh.ratio}|${sh.u0}`);
const shapeCache = new WeakMap(); // it.prims → şekiller | null (prims her yeniden çizimde yenilenir)

function setOv(ed, k) { st.ov = k; ed.snapOverride = k; }
function reset(ed) {
  setOv(ed, null);
  st.chain = null; st.deferred = null; st.extAcq = []; st.parAcq = []; st.hov = []; st.dwell = null;
}
function sync(ed) { if (ed.tool !== st.tool) { reset(ed); st.tool = ed.tool; } }
function activeKinds() { return st.ov ? new Set(st.ov === 'none' ? [] : [st.ov]) : S.maskKinds(st.mask); }

// ---------------- Başlatma ----------------
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.app || !H.editor || !document.getElementById('canvasWrap')) { if (++tries < 400) setTimeout(init, 25); return; }
  loadPrefs();
  injectStyle();
  const ed = H.editor;
  Object.defineProperty(ed, 'osmode', { configurable: true, get: () => st.mask, set: (v) => { st.mask = (Number(v) | 0) & MASK_ALL; savePrefs(); } });
  ed.snapFilter = (k) => (st.ov ? st.ov === k : !!(st.mask & (S.OSMODE_BITS[k] || 0)));
  ed.snapExtra = (x, y, tol, best, bd) => snapExtra(ed, x, y, tol, best, bd);
  ed.drawSnapGlyph = (ctx, r, s) => drawGlyph(ctx, r, s);
  ed.inputHook = (s) => inputHook(ed, s);
  ed.onGripClick = (g) => startGripMode(H, g);
  // durum çubuğu + ertelenmiş noktanın canlı çözümü
  const prevCur = H.app.onCursor;
  H.app.onCursor = (c, snap) => {
    prevCur?.(c, snap);
    if (snap && S.EXTRA_KINDS.includes(snap.k)) { const el = document.getElementById('stSnap'); if (el) el.textContent = S.SNAP_NAMES[snap.k] + (snap.deferred ? t(' (ertelenmiş)') : ''); }
    liveDeferred(ed);
  };
  const prevTool = H.app.onTool;
  H.app.onTool = (...a) => { prevTool?.(...a); sync(ed); hideMenu(); };
  // kaplama: edinilmiş noktalar, FROM / M2P işaretleri
  const prevOv = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prevOv?.(ctx, r); drawExtras(ctx, r, ed); };
  // Shift/Ctrl + sağ tık: yakalama menüsü (editor.js sağ tık = Enter'dan önce yakalanır)
  const wrap = document.getElementById('canvasWrap');
  wrap.addEventListener('pointerdown', (e) => {
    if (!isSnapMenuClick(e) || e.target !== ed.canvas) return; // macOS: Shift+sağ tık / Shift+Ctrl+tık
    if (!ed.tool?.onPoint) return;
    e.preventDefault(); e.stopPropagation();
    showMenu(H, e);
  }, true);
  document.addEventListener('pointerdown', (e) => { if (menu.el && !menu.el.contains(e.target)) hideMenu(); }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideMenu(); }, true);
  // OSNAP düğmesi: sağ tık → ayarlar
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest?.('[data-toggle="osnap"]')) return;
    e.preventDefault(); openSettings();
  });
  const b = document.querySelector('[data-toggle="osnap"]');
  if (b) b.title = t('Nesne yakalama (F3) — sağ tık: yakalama türleri (OSNAP)');
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);

// ---------------- Yakalama hesabı ----------------
function baseOf(ed) {
  if (ed.tool) return ed.tool.base?.() ?? null;
  return ed.drag?.kind === 'grip' ? ed.drag.grip.origin : null;
}

function nearShapes(ed, x, y, tol) {
  const doc = ed.doc, skip = ed.tool?.skipSnapIds, out = [], q = [x, y];
  for (const id of doc.query(x - tol, y - tol, x + tol, y + tol)) {
    const it = doc.items.get(id), b = it?.bbox;
    if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
    if (!doc.isVisible(it) || skip?.has(id)) continue;
    let shapes = shapeCache.get(it.prims);
    if (shapes === undefined) { shapes = S.entityShapes(it.e); if (it.prims) shapeCache.set(it.prims, shapes); }
    if (shapes === null) shapes = S.primSegsNear(it.prims, x, y, tol, [], 400);
    for (const sh of shapes) { const c = S.closestOn(sh, q); if (c.d <= tol) out.push({ sh, d: c.d, id }); }
    if (out.length > 300) break;
  }
  return out.sort((a, b) => a.d - b.d);
}

function snapExtra(ed, x, y, tol, best, bd) {
  sync(ed);
  const kinds = activeKinds();
  if (!S.EXTRA_KINDS.some((k) => kinds.has(k))) { st.dwell = null; return best; }
  const base = baseOf(ed);
  const near = nearShapes(ed, x, y, tol);
  if (kinds.has('ext') || (kinds.has('par') && base)) acquire(ed, near, x, y, tol, kinds.has('ext'), kinds.has('par') && !!base);
  if (kinds.has('app') && near.length) {
    const s = near[0].sh, k = shKey(s);
    st.hov = [s, ...st.hov.filter((h) => shKey(h) !== k)].slice(0, 4);
  }
  const cands = S.collectSnaps({
    x, y, tol, kinds, near, base, override: !!st.ov,
    deferred: st.deferred && !st.chain ? st.deferred : null, extAcq: st.extAcq, parAcq: st.parAcq, hov: st.hov,
  });
  return S.bestOf(cands, bd) || best;
}

/** Uç noktada bekleme → uzantı edinimi; doğru parçasında bekleme → paralel doğrultu (≈0,3 sn, AutoCAD gibi) */
function acquire(ed, near, x, y, tol, ext, par) {
  const q = [x, y];
  let key = null, make = null;
  if (ext) {
    for (const { sh } of near) {
      const ends = S.endpointsOf(sh);
      for (let i = 0; i < ends.length && !key; i++) {
        if (Math.hypot(ends[i][0] - x, ends[i][1] - y) > tol) continue;
        const a = S.extAcqOf(sh, i); // ışın/sonsuz doğru ve elipste null
        if (a) { key = `e${a.p}|${a.t}|${a.d || a.c}`; make = () => toggleExt(a); }
      }
      if (key) break;
    }
  }
  if (!key && par) {
    const n = near.find((v) => v.sh.t === 'seg' && v.d <= tol * 0.7 && S.endpointsOf(v.sh).every((p) => Math.hypot(p[0] - x, p[1] - y) > tol));
    const d = n && S.dirOf(n.sh);
    if (d) { key = `p${shKey(n.sh)}`; make = () => { st.parAcq = [{ d, at: [...q] }, ...st.parAcq.filter((a) => Math.abs(a.d[0] * d[1] - a.d[1] * d[0]) > 1e-9)].slice(0, 2); }; }
  }
  if (!key) { st.dwell = null; return; }
  const now = performance.now();
  if (st.dwell?.key !== key) {
    st.dwell = { key, t: now, done: false };
    setTimeout(() => { // imleç durursa da edinilsin
      if (st.dwell?.key === key && !st.dwell.done && ed.cursorScreen && (ed.tool || ed.drag?.kind === 'grip')) {
        ed.updateCursor(...ed.cursorScreen); ed.app.onCursor?.(ed.cursor, ed.snap); ed.r.requestOverlay();
      }
    }, 330);
    return;
  }
  if (!st.dwell.done && now - st.dwell.t > 300) { st.dwell.done = true; make(); }
}
function toggleExt(a) {
  const same = (b) => Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) < 1e-9 && b.t === a.t;
  if (st.extAcq.some(same)) st.extAcq = st.extAcq.filter((b) => !same(b)); // yeniden bekleme: edinimi kaldırır (AutoCAD)
  else st.extAcq = [...st.extAcq, a].slice(-5);
}

function liveDeferred(ed) {
  const d = st.deferred;
  if (!d || st.tool !== ed.tool || st.chain) return;
  const p = ed.snap?.pair || S.resolveDeferred(d, ed.cursor);
  d.ref[0] = p[0]; d.ref[1] = p[1];
}

// ---------------- Araç noktası sarmalayıcısı (geçersiz kılma, FROM, M2P, ertelenmiş) ----------------
function hookTool(ed, tt) {
  if (!tt?.onPoint || tt.__osnap) return;
  const op = tt.onPoint, ob = tt.base;
  tt.__osnap = true;
  tt.onPoint = function (p, e) { return onToolPoint(ed, tt, op, p, e); };
  tt.base = function () { if (st.tool === tt && st.chain?.type === 'from' && st.chain.stage === 1) return st.chain.base; return ob ? ob.call(tt) : undefined; };
}

function onToolPoint(ed, tt, op, p, e) {
  if (st.tool !== tt || !p) return op.call(tt, p, e);
  const picked = p[0] === ed.cursor[0] && p[1] === ed.cursor[1];
  const snap = picked && ed.snap && ed.snap.x === p[0] && ed.snap.y === p[1] ? ed.snap : null;
  let newDeferred = false;
  if (st.ov) {
    const ov = st.ov;
    setOv(ed, null);
    if (picked && ov !== 'none' && snap?.k !== ov) {
      ed.app.message(t('{v} noktası bulunamadı — geçersiz nokta', { v: S.SNAP_NAMES[ov] }), true);
      ed.app.prompt(st.chain ? chainPrompt(tt) : tt.prompt);
      return undefined;
    }
    if (snap?.deferred && !st.chain) { st.deferred = { k: snap.k, sh: snap.def, pick: [p[0], p[1]], ref: p }; newDeferred = true; }
  }
  if (st.chain) {
    const c = st.chain;
    if (c.type === 'from') {
      if (c.stage === 0) { c.base = [p[0], p[1]]; c.stage = 1; ed.app.prompt(chainPrompt(tt)); ed.r.request(); return undefined; }
      st.chain = null;
    } else {
      if (c.stage === 0) { c.p1 = [p[0], p[1]]; c.stage = 1; ed.app.prompt(chainPrompt(tt)); ed.r.request(); return undefined; }
      st.chain = null;
      const m = S.midBetween(c.p1, p);
      p = [m[0], m[1]];
    }
  }
  if (st.deferred && !newDeferred) {
    const d = st.deferred;
    st.deferred = null;
    const a = snap?.pair || S.resolveDeferred(d, p);
    d.ref[0] = a[0]; d.ref[1] = a[1];
  }
  ed.app.prompt(tt.prompt);
  const r = op.call(tt, p, e);
  if (newDeferred && st.tool === ed.tool) ed.app.message(t('Ertelenmiş {v} — sonraki noktayla çözülecek', { v: S.SNAP_NAMES[st.deferred.k].toLowerCase() }));
  return r;
}

function chainPrompt(tt) {
  const c = st.chain;
  if (!c) return tt.prompt;
  if (c.type === 'from') return c.stage === 0 ? t('FROM — Baz noktası ({prompt})', { prompt: tt.prompt }) : t('FROM — <Öteleme>: @dx,dy veya @uzunluk<açı yazın ya da nokta seçin');
  return c.stage === 0 ? t('M2P — Orta noktanın ilk noktası ({prompt})', { prompt: tt.prompt }) : t('M2P — Orta noktanın ikinci noktası');
}

function startOverride(ed, o) {
  sync(ed);
  const tt = ed.tool;
  if (!tt?.onPoint) return false;
  hookTool(ed, tt);
  if (o.chain) { st.chain = { type: o.chain, stage: 0 }; setOv(ed, null); ed.app.prompt(chainPrompt(tt)); }
  else {
    setOv(ed, o.none ? 'none' : o.kind);
    ed.app.prompt(`[${o.none ? t('NONE — yakalama yok') : `${S.SNAP_ABBR[o.kind]} — ${S.SNAP_NAMES[o.kind]}`}] ${st.chain ? chainPrompt(tt) : tt.prompt}`);
  }
  if (ed.cursorScreen) { ed.updateCursor(...ed.cursorScreen); ed.app.onCursor?.(ed.cursor, ed.snap); }
  ed.r.requestOverlay();
  return true;
}

function inputHook(ed, s) {
  if (!ed.tool?.onPoint) return false;
  const o = S.parseOverride(s);
  if (!o) return false;
  return startOverride(ed, o);
}

// ---------------- Çizim ----------------
const GREEN = '#00e676';
function drawGlyph(ctx, r, s) {
  const [x, y] = r.toScreen(s.x, s.y);
  ctx.save();
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,230,118,.75)'; ctx.setLineDash([3, 4]);
  if (s.k === 'ext') {
    for (const f of [s.from, s.from2]) {
      if (!f) continue;
      const [fx, fy] = r.toScreen(f[0], f[1]);
      ctx.beginPath();
      if (s.arc && f === s.from) {
        const [cx, cy] = r.toScreen(s.arc.c[0], s.arc.c[1]), R = s.arc.r * r.view.s;
        const a1 = Math.atan2(f[1] - s.arc.c[1], f[0] - s.arc.c[0]), a2 = Math.atan2(s.y - s.arc.c[1], s.x - s.arc.c[0]);
        let dA = a2 - a1; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA <= -Math.PI) dA += 2 * Math.PI;
        ctx.arc(cx, cy, R, -a1, -a2, dA > 0);
      } else { ctx.moveTo(fx, fy); ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }
  if (s.k === 'par' && s.from) {
    const [bx, by] = r.toScreen(s.from[0], s.from[1]);
    const ex = x + (x - bx) * 0.15, ey = y + (y - by) * 0.15;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ex, ey); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = GREEN; ctx.lineWidth = 2; ctx.beginPath(); S.glyphPath(ctx, s.k, x, y, 6); ctx.stroke();
  if (s.deferred) { ctx.fillStyle = GREEN; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillText('…', x + 8, y - 4); }
  // ipucu (AutoCAD yakalama ipucu) — sol altta: uzunluk etiketi (sağ alt) ve DYN kutusuyla (sağ üst) çakışmaz
  const txt = (S.SNAP_NAMES[s.k] || s.k) + (s.deferred ? t(' (ertelenmiş)') : '');
  ctx.font = '11px system-ui, sans-serif';
  const w = ctx.measureText(txt).width + 8, tx = Math.max(2, x - w - 10);
  ctx.fillStyle = 'rgba(20,24,30,.82)'; ctx.fillRect(tx, y + 10, w, 16);
  ctx.fillStyle = '#c8f7dc'; ctx.fillText(txt, tx + 4, y + 22);
  ctx.restore();
  return true;
}

function drawExtras(ctx, r, ed) {
  if (!ed.tool || st.tool !== ed.tool) return;
  ctx.save();
  ctx.strokeStyle = GREEN; ctx.fillStyle = GREEN; ctx.lineWidth = 1.5; ctx.font = '11px system-ui, sans-serif';
  for (const a of st.extAcq) { // edinilmiş uzantı: küçük artı
    const [x, y] = r.toScreen(a.p[0], a.p[1]);
    ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
  }
  for (const a of st.parAcq) { const [x, y] = r.toScreen(a.at[0], a.at[1]); ctx.beginPath(); S.glyphPath(ctx, 'par', x, y, 4); ctx.stroke(); }
  const c = st.chain;
  if (c?.type === 'from' && c.stage === 1) {
    const [x, y] = r.toScreen(c.base[0], c.base[1]);
    ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 5, y - 5); ctx.stroke();
    ctx.fillText('FROM', x + 7, y - 7);
    if (ed.cursorScreen) { ctx.setLineDash([3, 4]); linePath(ctx, r, [c.base, ed.cursor]); ctx.setLineDash([]); }
  }
  if (c?.type === 'm2p' && c.stage === 1) {
    const [x, y] = r.toScreen(c.p1[0], c.p1[1]);
    ctx.beginPath(); ctx.rect(x - 4, y - 4, 8, 8); ctx.stroke();
    if (ed.cursorScreen) {
      const m = S.midBetween(c.p1, ed.cursor), [mx, my] = r.toScreen(m[0], m[1]);
      ctx.setLineDash([3, 4]); linePath(ctx, r, [c.p1, ed.cursor]); ctx.setLineDash([]);
      ctx.beginPath(); S.glyphPath(ctx, 'mid', mx, my, 5); ctx.stroke();
      ctx.fillText('M2P', mx + 8, my - 6);
    }
  }
  if (st.deferred) { const [x, y] = r.toScreen(st.deferred.ref[0], st.deferred.ref[1]); ctx.beginPath(); S.glyphPath(ctx, st.deferred.k, x, y, 5); ctx.stroke(); ctx.fillText('…', x + 7, y - 6); }
  ctx.restore();
}

// ---------------- Stil ----------------
function injectStyle() {
  if (document.getElementById('vc-osnap-css')) return;
  const css = `
.vc-osm { position: absolute; z-index: 28; display: flex; flex-direction: column; min-width: 210px; max-height: calc(100% - 8px); overflow: auto; background: var(--bg2); border: 1px solid var(--line); border-radius: 6px; padding: 3px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
.vc-osm button { display: flex; align-items: center; gap: 8px; text-align: left; border: 0; background: none; padding: 4px 10px 4px 6px; border-radius: 4px; cursor: pointer; white-space: nowrap; color: inherit; font: inherit; }
.vc-osm button:hover { background: var(--bg3); }
.vc-osm button kbd { margin-left: auto; color: var(--muted); font-size: 11px; font-family: var(--font-mono); }
.vc-osm hr { border: 0; border-top: 1px solid var(--line); margin: 3px 4px; }
.vc-osm canvas, .vc-osn-grid canvas { width: 18px; height: 18px; flex: none; }
.vc-osn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; margin: 10px 0; }
.vc-osn-grid label, .vc-osn-on { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.vc-osn-grid input, .vc-osn-on input { width: auto; }
.vc-osn-grid code { margin-left: auto; color: var(--muted); font-size: 11px; }
@media (max-width: 600px) { .vc-osn-grid { grid-template-columns: 1fr; } }
`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'vc-osnap-css', textContent: css }));
}

function glyphCanvas(k) {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = 18 * dpr; c.height = 18 * dpr;
  const ctx = c.getContext('2d');
  if (ctx) { ctx.scale(dpr, dpr); ctx.strokeStyle = '#1fbf6a'; ctx.lineWidth = 1.6; ctx.beginPath(); S.glyphPath(ctx, k, 9, 9, 5.5); ctx.stroke(); }
  return c;
}

// ---------------- Shift+sağ tık menüsü ----------------
const menu = { el: null };
const MENU_ITEMS = [
  ['from', t('Bazdan'), 'FROM'], ['m2p', t('İki nokta ortası'), 'M2P'], '-',
  ['end'], ['mid'], ['int'], ['app'], ['ext'], '-', ['center'], ['quad'], ['tan'], '-', ['per'], ['par'], ['node'], ['ins'], ['nea'], '-',
  ['none', t('Yok'), 'NONE'], '-', ['settings', t('Nesne yakalama ayarları…'), 'OSNAP'],
];
function showMenu(H, ev) {
  const ed = H.editor, { h } = H;
  if (!menu.el) { menu.el = h('div', { class: 'vc-osm hidden', role: 'menu' }); document.getElementById('canvasWrap').append(menu.el); menu.el.addEventListener('contextmenu', (e) => e.preventDefault()); }
  const run = (id) => {
    hideMenu();
    if (id === 'settings') openSettings();
    else if (id === 'from' || id === 'm2p') startOverride(ed, { chain: id });
    else if (id === 'none') startOverride(ed, { none: true });
    else startOverride(ed, { kind: id });
    ed.canvas.focus();
  };
  menu.el.replaceChildren(...MENU_ITEMS.map((it) => {
    if (it === '-') return h('hr', {});
    const [id, label, abbr] = it;
    const icon = S.OSMODE_BITS[id] ? glyphCanvas(id) : h('span', { style: 'width:18px;display:inline-block' });
    return h('button', { type: 'button', role: 'menuitem', onclick: (e) => { e.stopPropagation(); run(id); } }, icon, label || S.SNAP_NAMES[id], h('kbd', {}, abbr || S.SNAP_ABBR[id]));
  }));
  menu.el.classList.remove('hidden');
  const wrap = document.getElementById('canvasWrap'), wr = wrap.getBoundingClientRect();
  let x = ev.clientX - wr.left + 4, y = ev.clientY - wr.top + 4;
  const w = menu.el.offsetWidth, hh = menu.el.offsetHeight;
  if (x + w > wrap.clientWidth - 4) x = Math.max(4, x - w - 8);
  if (y + hh > wrap.clientHeight - 4) y = Math.max(4, wrap.clientHeight - hh - 4);
  menu.el.style.left = x + 'px'; menu.el.style.top = y + 'px';
}
function hideMenu() { menu.el?.classList.add('hidden'); }

// ---------------- OSNAP ayarları ----------------
function setOsnapOn(H, v) {
  const ed = H.editor;
  if (!!ed.osnap === !!v) return;
  const btn = document.querySelector('[data-toggle="osnap"]');
  if (btn) btn.click(); // main.js: aç/kapa + düğme durumu + tercih kaydı
  else ed.osnap = !!v;
}

function openSettings() {
  const H = getHost();
  if (!H) return;
  const ed = H.editor, { h } = H;
  H.openDlg((f, resolve, close) => {
    const on = h('input', { type: 'checkbox', checked: !!ed.osnap });
    const boxes = {};
    const grid = h('div', { class: 'vc-osn-grid' }, ...S.SNAP_KINDS.map((k) => {
      const cb = h('input', { type: 'checkbox', checked: !!(st.mask & S.OSMODE_BITS[k]) });
      boxes[k] = cb;
      return h('label', { title: S.SNAP_ABBR[k] }, cb, glyphCanvas(k), h('span', {}, S.SNAP_NAMES[k]), h('code', {}, S.SNAP_ABBR[k]));
    }));
    const setAll = (fn) => { for (const k of S.SNAP_KINDS) boxes[k].checked = fn(k); };
    const ok = () => {
      let m = 0;
      for (const k of S.SNAP_KINDS) if (boxes[k].checked) m |= S.OSMODE_BITS[k];
      ed.osmode = m;
      setOsnapOn(H, on.checked);
      resolve(m); close();
      H.toast(t('Nesne yakalama {v} — OSMODE {m}', { v: ed.osnap ? t('açık') : t('kapalı'), m }));
    };
    f.append(
      h('h2', {}, t('Nesne yakalama (OSNAP)')),
      h('label', { class: 'vc-osn-on' }, on, t('Nesne yakalama açık (F3)')),
      grid,
      h('p', { class: 'muted' }, t('Tek seferlik: nokta istenirken PER, TAN, NEA, APP, EXT, PAR, END, MID, CEN, INT… ya da M2P, FROM yazın veya Shift+sağ tık menüsünü kullanın. Uzantı ve paralel için uç noktada / çizgi üzerinde kısa süre bekleyin.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(() => true) }, t('Tümünü seç')),
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(() => false) }, t('Tümünü temizle')),
        h('button', { class: 'btn', type: 'button', onclick: () => setAll((k) => !!(S.DEFAULT_OSMODE & S.OSMODE_BITS[k])) }, t('Varsayılan')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))),
    );
  });
}

/** -OSNAP: komut satırından tür listesi (END,MID,PER / NONE) */
async function osnapCmd(ed) {
  const H = getHost();
  let s;
  try { s = await ed.ask('string', t('-OSNAP — Yakalama türleri (ör. END,MID,INT,PER) veya NONE <{v}>', { v: [...S.maskKinds(st.mask)].map((k) => S.SNAP_ABBR[k]).join(',') || 'NONE' })); } catch { return; }
  if (s == null || !String(s).trim()) return;
  const m = S.parseModeList(s);
  if (m == null) { ed.app.message(t('Tanınmayan yakalama türü: {s}', { s }), true); return; }
  if (m === 0) { setOsnapOn(H, false); ed.app.message(t('Nesne yakalama kapatıldı')); return; }
  ed.osmode = m;
  setOsnapOn(H, true);
  ed.app.message(t('Sürekli yakalama: {v} (OSMODE {m})', { v: [...S.maskKinds(m)].map((k) => S.SNAP_ABBR[k]).join(', '), m }));
}

// ---------------- Tutamaç mod döngüsü ----------------
const GRIP_ASK = { stretch: t('Esnetme noktası'), move: t('Taşıma noktası'), rotate: t('Dönme açısı (derece yazın veya nokta seçin)'), scale: t('Ölçek çarpanı (yazın veya nokta seçin)'), mirror: t('Ayna ekseninin ikinci noktası') };
const GRIP_LABEL = { stretch: t('esnet'), move: t('taşı'), rotate: t('döndür'), scale: t('ölçekle'), mirror: t('aynala') };

function startGripMode(H, g) {
  const ed = H.editor, doc = ed.doc;
  if (ed.tool || !ed.sel.has(g.id) || !doc.items.has(g.id)) return;
  const ids = [...ed.sel].filter((id) => { const it = doc.items.get(id); return it && !doc.isLocked(it); });
  if (!ids.length) return;
  const gs = { mode: 'stretch', base: [g.x, g.y], copy: false, copies: 0, pickBase: false };
  const moveSkip = new Set(ids);
  const target = (p) => [g.x + p[0] - gs.base[0], g.y + p[1] - gs.base[1]];
  const stretched = (p) => {
    const it = doc.items.get(g.id);
    if (!it) return null;
    const e = structuredClone(it.e), q = target(p);
    if (g.k === 'move') { transformEntity(e, [1, 0, 0, 1, q[0] - g.x, q[1] - g.y]); return e; }
    return stretchGripEntity(e, g.k, q) ? e : null;
  };
  const upd = () => ed.setPrompt(t('** {v}{v2} ** {v3} [Baz nokta (B) / Kopya (C) / Çıkış (X)] — Boşluk/Enter: sonraki mod', { v: GRIP_MODE_NAMES[gs.mode], v2: gs.copy ? t(' (çoklu kopya)') : '', v3: gs.pickBase ? t('Baz noktası') : GRIP_ASK[gs.mode] }));
  const exit = (msg) => { ed.finishTool(msg); ed.selectionChanged(); };
  const apply = (p, opts) => {
    if (gs.mode === 'stretch') {
      if (!p) return;
      if (gs.copy) {
        const e = stretched(p);
        if (!e) { ed.app.message(t('Bu noktayla esnetilemez'), true); return; }
        delete e.handle;
        doc.addEntities(t('Tutamaç: esnet (kopya)'), [e]); gs.copies++;
        ed.app.message(t('{copies}. kopya oluşturuldu — Enter: bitir', { copies: gs.copies })); ed.r.request();
        return;
      }
      ed.applyGrip(g, target(p));
      exit(t('Tutamaç: esnetildi — geri almak için Ctrl+Z'));
      return;
    }
    const M = gripModeMatrix(gs.mode, gs.base, p || gs.base, opts || {});
    if (!M) { ed.app.message(t('Geçersiz nokta/değer (sıfır çarpan veya çakışık ayna ekseni)'), true); return; }
    const label = t('Tutamaç: {v}', { v: GRIP_LABEL[gs.mode] });
    if (gs.copy) {
      doc.transformIds(`${label} (kopya)`, ids, M, true); gs.copies++;
      ed.app.message(t('{copies}. kopya oluşturuldu — Enter: bitir', { copies: gs.copies })); ed.r.request();
      return;
    }
    doc.transformIds(label, ids, M, false);
    exit(tn('{n} nesne: {v} — geri almak için Ctrl+Z', ids.length, { v: GRIP_LABEL[gs.mode] }));
  };
  const tt = {
    name: 'gripmode', prompt: '', pts: [],
    base: () => (gs.pickBase ? null : gs.base),
    get skipSnapIds() { return gs.mode === 'move' && !gs.copy ? moveSkip : null; },
    onPoint(p) {
      if (gs.pickBase) { gs.base = [p[0], p[1]]; gs.pickBase = false; upd(); return; }
      apply(p, null);
    },
    onValue(s) {
      const v = String(s).trim().toLocaleUpperCase('tr-TR');
      if (v === 'B' || v === 'BAZ' || v === 'BASE') { gs.pickBase = true; upd(); return true; }
      if (v === 'C' || v === 'K' || v === 'COPY' || v === 'KOPYA') { gs.copy = !gs.copy; upd(); return true; }
      if (v === 'X' || v === 'EXIT' || v === 'ÇIKIŞ' || v === 'CIKIS') { exit(gs.copies ? t('{copies} kopya oluşturuldu', { copies: gs.copies }) : ''); return true; }
      const m = gripModeOf(v);
      if (m) { gs.mode = m; upd(); return true; }
      if (!gs.pickBase && (gs.mode === 'rotate' || gs.mode === 'scale') && /^-?(\d+([.,]\d*)?|[.,]\d+)$/.test(v)) {
        const n = +v.replace(',', '.');
        if (!Number.isFinite(n)) return false;
        apply(null, gs.mode === 'rotate' ? { angle: (n * Math.PI) / 180 } : { factor: n });
        return true;
      }
      return false;
    },
    finish() { // Boşluk / Enter / sağ tık
      if (gs.copy && gs.copies) { exit(t('{copies} kopya oluşturuldu', { copies: gs.copies })); return; }
      gs.mode = nextGripMode(gs.mode); upd();
    },
    preview(ctx, r, c) {
      ctx.save();
      ctx.fillStyle = '#2f7cf6'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
      for (const q of ed.allGrips()) { const [x, y] = r.toScreen(q.x, q.y); ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4.5, y - 4.5, 9, 9); }
      const [hx, hy] = r.toScreen(g.x, g.y);
      ctx.fillStyle = '#e5484d'; ctx.fillRect(hx - 5, hy - 5, 10, 10); ctx.strokeRect(hx - 5.5, hy - 5.5, 11, 11); // sıcak tutamaç
      ctx.restore();
      if (gs.pickBase) return;
      ctx.save(); ctx.setLineDash([4, 3]); linePath(ctx, r, [gs.base, c]); ctx.restore();
      if (gs.mode === 'stretch') { const e = stretched(c); if (e) previewEntity(ctx, r, ed, e); return; }
      const M = gripModeMatrix(gs.mode, gs.base, c);
      if (!M) return;
      previewPrims(ctx, r, ed, ids, M);
      const dx = c[0] - gs.base[0], dy = c[1] - gs.base[1];
      if (gs.mode === 'rotate') drawLabel(ctx, r, c, `${H.fmt(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, 2)}°`);
      else if (gs.mode === 'scale') drawLabel(ctx, r, c, `×${H.fmt(Math.hypot(dx, dy), 4)}`);
      else if (gs.mode === 'move') drawLabel(ctx, r, c, `${H.fmt(Math.hypot(dx, dy))} ${ed.unitName()}`);
    },
  };
  ed.cancel(true);
  ed.tool = tt;
  upd();
  ed.app.onTool?.('gripmode');
  ed.r.request();
}
