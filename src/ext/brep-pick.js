// B-rep topoloji seçimi (brep-pick, Dalga 4C): 3B görünümde katının yüzünü, kenarını ya da köşesini seçme; teğet zinciri.
// Komut: BREPSEC / BREPPICK / TOPOSEC (aç/kapat). Saf mantık: src/brep/topomap.js, src/brep/pick.js.
// Belge: docs/features/brep-pick.md
//
// Kaynak: B-rep'li katıda OCCT modülü yerel önbellekte kuruluysa kesin topoloji (indirme SORULMAZ; modül OCCT komutuyla
// kurulur). Değilse ya da katı B-rep'siz ise görüntü ağından yaklaşık topoloji. Veri makineden çıkmaz.
//
// Sonraki birimler için (brep-modeling-ops: FILLET3B, PAH3B …):
//   import { requestBrepPick, getBrepPickSelection, onBrepPickChange } from './brep-pick.js';
//   const sel = await requestBrepPick({ filter: 'edge', count: 0 });  // count 0: kullanıcı "Tamam" diyene kadar
//   // sel: [{ id, kind, index, info, source }]  (id: çizim nesnesi kimliği; index: OCCT getSubShapes konumu)
import * as THREE from 'three';
import { registerCommand, registerAction, registerMenuItem, registerView3DAddon, getHost } from '../ext-api.js';
import { t, tn, numLocale } from '../i18n.js';
import { hasBrep, loadShape } from '../brep/entity.js';
import { getBrepRuntime } from '../brep/runtime.js';
import { solidWorldMesh, isSolid } from '../kernel3d/api.js';
import { topomapFromMesh, extractTopology, remapSelection, faceSoup, topoStats } from '../brep/topomap.js';
import { pickTopo, tangentChain, smoothFaceChain, describe, createSelection, PICK_PX } from '../brep/pick.js';
import { keepsPoint } from '../section3d.js';

const HOVER = 0x34c3ff, SELECT = 0xff8a00;
const f = (v, d = 3) => (Number.isFinite(+v) ? (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }) : '?');
const typeName = (k) => ({
  plane: t('düzlem'), cylinder: t('silindir'), cone: t('koni'), sphere: t('küre'), torus: t('tor'), bspline: 'B-spline', bezier: 'Bézier',
  offset: t('ötelenmiş yüzey'), revolution: t('dönel yüzey'), extrusion: t('süpürülmüş yüzey'), mesh: t('ağ yüzeyi'),
  line: t('doğru'), circle: t('çember / yay'), ellipse: t('elips'), hyperbola: t('hiperbol'), parabola: t('parabol'), polyline: t('çoklu çizgi'),
}[k] || k || '?');

/** Seçilen öğenin kısa metni (arayüz dili) */
export function describeText(d) {
  if (!d) return '';
  if (d.kind === 'face') {
    const n = d.normal ? t(', normal ({x}; {y}; {z})', { x: f(d.normal[0]), y: f(d.normal[1]), z: f(d.normal[2]) }) : '';
    return t('Yüz {i} — {type}, alan {a}{n}', { i: d.index, type: typeName(d.type), a: f(d.area), n });
  }
  if (d.kind === 'edge') {
    const s = d.smooth === true ? t(', komşu yüzler teğet') : d.smooth === false ? t(', keskin') : '';
    return t('Kenar {i} — {type}, uzunluk {l}{s}', { i: d.index, type: typeName(d.type), l: f(d.length), s });
  }
  const p = d.point || [NaN, NaN, NaN];
  return t('Köşe {i} — {x}; {y}; {z}', { i: d.index, x: f(p[0]), y: f(p[1]), z: f(p[2]) });
}

// ---------------------------------------------------------------- topoloji kaynakları
const occtCache = new Map(); // anahtar (brep + dönüşüm) → harita (son 32)
const cacheKey = (e) => `${e.brepInfo?.mk}|${e.brep.length}|${e.brep.slice(-24)}|${JSON.stringify(e._xf || null)}`;
const layerOn = (doc, e) => { const L = doc.layers?.get?.(e.layer || '0'); return !(L && (L.off || L.frozen)); };

/**
 * Çizimin model uzayındaki görünür katıları için topoloji haritaları. Bloklardaki katılar bu sürümde seçilmez.
 * @param {object} doc
 * @param {{runtime?: object, useOcct?: boolean}} [o] useOcct: B-rep'li katıda kesin topoloji dene (modül yerel önbellekteyse)
 * @returns {Promise<{key: string, map: object}[]>} key = nesne kimliği
 */
export async function topoItemsFor(doc, { runtime = null, useOcct = true } = {}) {
  const out = [];
  let rt = null, rtOk = false;
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (!e || !isSolid(e) || e.isVisible === false || !layerOn(doc, e)) continue;
    let map = null;
    if (useOcct && hasBrep(e)) {
      if (!rt) { rt = runtime || getBrepRuntime(); rtOk = rt.state === 'ready' || (await rt.tryEnsure({ interactive: false })).ok; }
      if (rtOk) {
        const k = cacheKey(e);
        map = occtCache.get(k) || null;
        if (!map) {
          try {
            map = await rt.withScope(async (s) => extractTopology(s, await loadShape(s, e)));
            occtCache.set(k, map);
            if (occtCache.size > 32) occtCache.delete(occtCache.keys().next().value);
          } catch (err) { console.warn('B-rep topolojisi', err); map = null; }
        }
      }
    }
    if (!map) { try { map = topomapFromMesh(solidWorldMesh(e)); } catch (err) { console.warn('Ağ topolojisi', err); continue; } }
    out.push({ key: String(id), map });
  }
  return out;
}

// ---------------------------------------------------------------- durum
const st = {
  active: false, wanted: false, viewer: null, items: [], filter: 'auto', chain: false, hover: null, down: null, raf: 0,
  sel: createSelection(), overlay: null, ui: null, building: null, request: null, listeners: new Set(), note: '',
};
/** Durum özeti (sınamalar / betikler) */
export const brepPickState = () => ({ active: st.active, filter: st.filter, chain: st.chain, count: st.sel.size, items: st.items.length });

const mapOf = (key) => st.items.find((x) => x.key === key)?.map || null;
/** Geçerli seçim: [{id, kind, index, info, source}] */
export function getBrepPickSelection() {
  return st.sel.list().map((it) => { const m = mapOf(it.key); return { id: it.key, kind: it.kind, index: it.index, info: m ? describe(m, it.kind, it.index) : null, source: m?.source || null }; });
}
/** Seçim değişince fn(seçim) — dönen işlev aboneliği kaldırır */
export function onBrepPickChange(fn) { st.listeners.add(fn); return () => st.listeners.delete(fn); }
function changed() {
  const list = getBrepPickSelection();
  for (const fn of st.listeners) { try { fn(list); } catch (err) { console.warn(err); } }
  const R = st.request;
  if (R && R.count > 0 && list.length >= R.count) finishRequest(true);
}

// ---------------------------------------------------------------- görünüm / çizim
const viewOf = (v) => {
  const r = v.canvas.getBoundingClientRect();
  v.camera.updateMatrixWorld();
  const M = new THREE.Matrix4().multiplyMatrices(v.camera.projectionMatrix, v.camera.matrixWorldInverse).elements;
  return { M, W: r.width, H: r.height, left: r.left, top: r.top };
};
const keepFn = (v) => {
  if (!v.clip?.on) return null;
  const size = v.box && !v.box.isEmpty() ? v.box.getSize(new THREE.Vector3()).length() : 1;
  const pl = v.sectionPlane;
  return (p) => keepsPoint(pl, p, size * 1e-6);
};

function clearOverlay() {
  const g = st.overlay;
  if (!g) return;
  for (const o of g.children) { o.geometry?.dispose(); o.material?.dispose(); }
  g.clear();
}
/** Bir öğeyi (seçili ya da üzerinde) vurgula */
function drawItem(it, color) {
  const m = mapOf(it.key);
  if (!m) return;
  const g = st.overlay;
  if (it.kind === 'face') {
    const soup = faceSoup(m, it.index);
    if (!soup.length) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(soup, 3));
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(geo, mat); mesh.renderOrder = 990; g.add(mesh);
  } else if (it.kind === 'edge') {
    const e = m.edges[it.index];
    if (!e || e.pts.length < 6) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(e.pts, 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, depthTest: true })); line.renderOrder = 991; g.add(line);
    // kalın görünüm için uçlara ve ortaya nokta (WebGL çizgi kalınlığı 1 px ile sınırlı)
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(e.pts, 3));
    const pts = new THREE.Points(pg, new THREE.PointsMaterial({ color, size: 4, sizeAttenuation: false })); pts.renderOrder = 991; g.add(pts);
  } else {
    const p = m.verts[it.index]?.p;
    if (!p) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    const pt = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 10, sizeAttenuation: false, depthTest: false })); pt.renderOrder = 992; g.add(pt);
  }
}
function redraw() {
  if (!st.overlay || !st.viewer) return;
  clearOverlay();
  for (const it of st.sel.list()) drawItem(it, SELECT);
  if (st.hover && !st.sel.has(st.hover)) drawItem(st.hover, HOVER);
  st.viewer.gl.render(st.viewer.scene, st.viewer.camera); // addon afterRender döngüsüne girmeden tek çizim
  updateInfo();
}

// ---------------------------------------------------------------- panel
function buildUi(v) {
  const D = v.container.ownerDocument;
  const el = (tag, attrs = {}, ...kids) => {
    const e = D.createElement(tag);
    for (const [k, val] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), val);
      else if (k === 'style') e.style.cssText = val;
      else if (val !== false && val != null) e.setAttribute(k, val === true ? '' : val);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  };
  const filterSel = el('select', { title: t('Seçilecek topoloji öğesi'), style: 'width:auto;font-size:12px;padding:2px 4px', onchange: () => { st.filter = filterSel.value; st.hover = null; redraw(); } },
    el('option', { value: 'auto' }, t('Otomatik')), el('option', { value: 'face' }, t('Yüz')), el('option', { value: 'edge' }, t('Kenar')), el('option', { value: 'vertex' }, t('Köşe')));
  const chainChk = el('input', { type: 'checkbox', style: 'width:auto;margin:0', onchange: () => { st.chain = chainChk.checked; } });
  const info = el('div', { style: 'font:12px var(--font-mono,monospace);white-space:pre-wrap;max-width:360px;max-height:140px;overflow:auto' });
  const okBtn = el('button', { class: 'btn small primary', style: 'display:none', onclick: () => finishRequest(true) }, t('Tamam'));
  const panel = el('div', { class: 'brep-pick-panel', style: 'position:absolute;top:8px;left:8px;z-index:4;background:var(--panel,#1f242b);color:var(--fg,#e6e9ee);border:1px solid var(--border,#3a414b);border-radius:6px;padding:6px 8px;display:flex;flex-direction:column;gap:4px;font-size:12px' },
    el('div', { style: 'display:flex;gap:6px;align-items:center' },
      el('b', {}, t('B-rep seçimi')), filterSel,
      el('label', { style: 'display:flex;gap:4px;align-items:center', title: t('Kenarda teğet devam eden kenarları, yüzde teğet komşu yüzleri de seç') }, chainChk, t('Teğet zinciri')),
      el('button', { class: 'btn small', title: t('Seçimi temizle (Esc)'), onclick: () => { st.sel.clear(); changed(); redraw(); } }, t('Temizle')),
      okBtn,
      el('button', { class: 'btn small', title: t('B-rep seçimini kapat (BREPSEC)'), onclick: () => deactivate() }, '×')),
    info);
  v.container.append(panel);
  return { panel, info, filterSel, chainChk, okBtn };
}
function updateInfo() {
  const u = st.ui;
  if (!u) return;
  u.filterSel.value = st.filter; u.chainChk.checked = st.chain;
  u.okBtn.style.display = st.request && !(st.request.count > 0) ? '' : 'none';
  const lines = [];
  const src = st.items.map((x) => x.map.source);
  const exact = src.filter((s) => s === 'occt').length, approx = src.length - exact;
  lines.push(st.building ? t('Topoloji hazırlanıyor…') : !src.length ? t('Görünür katı yok') : tn('{n} katı', '{n} katı', src.length) + ' — ' + t('kesin: {a}, yaklaşık (ağ): {b}', { a: exact, b: approx }));
  if (st.note) lines.push(st.note);
  const sel = getBrepPickSelection();
  if (sel.length) {
    lines.push(tn('{n} öğe seçili', '{n} öğe seçili', sel.length));
    for (const s of sel.slice(0, 6)) lines.push('• ' + describeText(s.info));
    if (sel.length > 6) lines.push('…');
  } else if (st.hover) {
    const m = mapOf(st.hover.key);
    if (m) lines.push(describeText(describe(m, st.hover.kind, st.hover.index)));
  } else lines.push(t('Tıkla: seç · Shift/Ctrl+tıkla: ekle/çıkar · Esc: temizle'));
  u.info.textContent = lines.join('\n');
}

// ---------------------------------------------------------------- olaylar
function pickAt(ev) {
  const v = st.viewer;
  const view = viewOf(v);
  return pickTopo(st.items, view, ev.clientX - view.left, ev.clientY - view.top, { filter: st.filter, tolPx: PICK_PX, keep: keepFn(v) });
}
const onMove = (ev) => {
  if (!st.active || st.raf) return;
  st.raf = requestAnimationFrame(() => {
    st.raf = 0;
    const h = pickAt(ev);
    const same = (a, b) => (!a && !b) || (a && b && a.key === b.key && a.kind === b.kind && a.index === b.index);
    if (!same(h, st.hover)) { st.hover = h; redraw(); }
  });
};
const onDown = (ev) => { st.down = ev.button === 0 ? [ev.clientX, ev.clientY] : null; };
const onUp = (ev) => {
  if (!st.active || !st.down || ev.button !== 0) return;
  const moved = Math.hypot(ev.clientX - st.down[0], ev.clientY - st.down[1]);
  st.down = null;
  if (moved >= 5) return; // sürükleme: yörünge
  const h = pickAt(ev);
  const add = ev.shiftKey || ev.ctrlKey || ev.metaKey;
  if (!h) { if (!add) { st.sel.clear(); changed(); redraw(); } return; }
  let group = [h];
  const m = mapOf(h.key);
  if (st.chain && m) {
    if (h.kind === 'edge') group = tangentChain(m, h.index).map((i) => ({ key: h.key, kind: 'edge', index: i }));
    else if (h.kind === 'face') group = smoothFaceChain(m, h.index).map((i) => ({ key: h.key, kind: 'face', index: i }));
  }
  if (!add) st.sel.replace(group);
  else if (st.sel.has(h)) for (const g of group) st.sel.remove(g);
  else for (const g of group) st.sel.add(g);
  changed(); redraw();
};
const onKey = (ev) => {
  if (!st.active || ev.key !== 'Escape') return;
  if (st.request) { finishRequest(false); return; }
  if (st.sel.size) { st.sel.clear(); changed(); redraw(); } else deactivate();
};

// ---------------------------------------------------------------- yaşam döngüsü
async function rebuild() {
  const v = st.viewer;
  if (!v) return;
  const old = st.items;
  const doc = v.doc || getHost()?.modelDoc || getHost()?.doc;
  const p = (st.building = topoItemsFor(doc).catch((err) => { console.warn(err); return []; }));
  updateInfo();
  const items = await p;
  if (st.building !== p) return;
  st.building = null;
  // seçimi yeni haritalara taşı (yeniden üçgenleme / düzenleme sonrası); bulunamayan düşer
  const kept = [];
  let lost = 0;
  for (const it of st.sel.list()) {
    const a = old.find((x) => x.key === it.key)?.map, b = items.find((x) => x.key === it.key)?.map;
    if (!a || !b) { lost++; continue; }
    const r = remapSelection([it], a, b, { tol: b.source === 'mesh' ? 1e-4 : 1e-6 });
    kept.push(...r.items); lost += r.lost;
  }
  st.items = items;
  st.sel.replace(kept);
  st.hover = null;
  const hasB = doc?.order?.some?.((id) => hasBrep(doc.items.get(id)?.e));
  st.note = hasB && items.some((x) => x.map.source === 'mesh' && hasBrep(doc.items.get(x.key)?.e))
    ? t('Kesin topoloji için B-rep modülünü kurun (OCCT komutu); şimdilik görüntü ağı kullanılıyor.') : '';
  if (lost) getHost()?.toast?.(tn('B-rep seçimi: {n} öğe artık bulunamadı, seçimden çıkarıldı', 'B-rep seçimi: {n} öğe artık bulunamadı, seçimden çıkarıldı', lost));
  if (kept.length !== old.length || lost) changed();
  redraw();
}

function activate(v) {
  if (!v) return false;
  if (st.active && st.viewer === v) return true;
  if (st.active) deactivate({ keepWanted: true });
  st.viewer = v; st.active = true; st.wanted = true;
  try { v.tools?.setMeasure?.(false); } catch { /* yok say */ }
  st.overlay = new THREE.Group(); st.overlay.renderOrder = 990; v.scene.add(st.overlay);
  st.ui = buildUi(v);
  v.canvas.addEventListener('pointermove', onMove);
  v.canvas.addEventListener('pointerdown', onDown);
  v.canvas.addEventListener('pointerup', onUp);
  v.container.ownerDocument.addEventListener('keydown', onKey);
  v.canvas.style.cursor = 'pointer';
  rebuild();
  return true;
}
function deactivate({ keepWanted = false } = {}) {
  const v = st.viewer;
  if (st.request) finishRequest(false);
  if (v) {
    v.canvas.removeEventListener('pointermove', onMove);
    v.canvas.removeEventListener('pointerdown', onDown);
    v.canvas.removeEventListener('pointerup', onUp);
    v.container.ownerDocument.removeEventListener('keydown', onKey);
    v.canvas.style.cursor = '';
    clearOverlay(); if (st.overlay) v.scene.remove(st.overlay);
    st.ui?.panel.remove();
    try { v.render(); } catch { /* kapanmış */ }
  }
  if (st.raf) { try { cancelAnimationFrame(st.raf); } catch { /* yok say */ } st.raf = 0; }
  Object.assign(st, { active: false, viewer: null, overlay: null, ui: null, items: [], hover: null, building: null });
  if (!keepWanted) st.wanted = false;
  st.sel.clear();
  changed();
}

function finishRequest(ok) {
  const R = st.request;
  if (!R) return;
  st.request = null;
  if (ok) R.resolve(getBrepPickSelection()); else R.reject(Object.assign(new Error(t('B-rep seçimi iptal edildi')), { code: 'CANCELLED' }));
  updateInfo();
}

/**
 * Komutlardan topoloji seçimi iste (3B görünüm açık olmalı).
 * @param {{filter?: 'auto'|'face'|'edge'|'vertex', count?: number, chain?: boolean}} [o] count 0: "Tamam"a kadar
 * @returns {Promise<{id, kind, index, info, source}[]>}  Esc → CANCELLED hatası
 */
export function requestBrepPick({ filter = 'auto', count = 1, chain = false } = {}) {
  const v = st.viewer || currentViewer;
  if (!v) return Promise.reject(Object.assign(new Error(t('Önce 3B görünümü açın (3B komutu)')), { code: 'NO_VIEW' }));
  if (st.request) finishRequest(false);
  activate(v);
  st.filter = filter; st.chain = !!chain;
  st.sel.clear();
  return new Promise((resolve, reject) => { st.request = { resolve, reject, count: Math.max(0, count | 0) }; redraw(); });
}

// ---------------------------------------------------------------- kayıtlar
let currentViewer = null;
registerView3DAddon((viewer) => {
  currentViewer = viewer;
  return {
    onBuild() { if (st.wanted && !st.active) activate(viewer); else if (st.active && st.viewer === viewer) rebuild(); },
    afterRender() {
      // görüntüleyicinin her çiziminden sonra (kamera değişti) vurgu sahnenin parçası olarak zaten çizilir; bilgi tazelenir
      if (st.active && st.viewer === viewer) updateInfo();
    },
    onSection() { if (st.active && st.viewer === viewer) { st.hover = null; } },
    dispose() { if (st.viewer === viewer) deactivate({ keepWanted: true }); if (currentViewer === viewer) currentViewer = null; },
  };
});

function toggle() {
  const H = getHost();
  if (st.active) { deactivate(); H?.toast?.(t('B-rep seçimi kapandı')); return { ok: true, active: false }; }
  const v = currentViewer;
  if (!v) { st.wanted = true; H?.toast?.(t('B-rep seçimi: 3B görünüm açılınca etkinleşir (3B komutu)')); return { ok: true, active: false, pending: true }; }
  activate(v);
  H?.toast?.(t('B-rep seçimi açık: yüz, kenar ya da köşeye tıklayın'));
  return { ok: true, active: true };
}
registerCommand(['BREPSEC', 'BREPPICK', 'TOPOSEC'], 'brepPick');
registerAction('brepPick', () => toggle());
registerMenuItem({ label: t('B-rep yüz / kenar / köşe seçimi (3B)'), kbd: 'BREPSEC', run: () => toggle() });

const api = { getSelection: getBrepPickSelection, onChange: onBrepPickChange, request: requestBrepPick, state: brepPickState, stats: () => st.items.map((x) => ({ id: x.key, ...topoStats(x.map) })) };
if (typeof window !== 'undefined') { window.voltcad = window.voltcad || {}; window.voltcad.brepPick = api; }
