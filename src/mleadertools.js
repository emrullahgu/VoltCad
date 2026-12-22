// MLEADERALIGN (hizala / dağıt / aralık / paralel) ve MLEADERCOLLECT (topla) — saf mantık, DOM yok.
// Komutlar: src/ext/mleadertools.js · veri modeli: src/mleader.js · belge: docs/features/dimstyle.md (MLEADER araçları)
// Testler: tests/mleadertools.test.js
//
// Hizalama içerik noktasına göre yapılır (contentPoint: yazıda sol üst köşe, blokta ekleme noktası); ok uçları yerinde kalır,
// iniş noktası ve içerik birlikte taşınır (moveMLeaderGrip 'mlt'). Paralel kipinde ilk kılavuzun son parçası başvuru
// MLEADER'ının son parçasına paralel yapılır (uzunluk korunur).
// Toplama: yazı içerikli MLEADER'lar tek yazıda birleşir (düşey: satır satır, yatay: boşlukla, sarmalı: genişlikle);
// blok içerikli MLEADER'lar (devre balonu vb.) yan yana / alt alta / sarmalı dizilmiş blok eklemelerinden oluşan
// "VC_MLCOLLECT_n" bloğunu içerik olarak taşıyan tek MLEADER olur (AutoCAD MLEADERCOLLECT gibi). İlk seçilenin kılavuzu
// kalır; keepLeaders ile bütün kılavuzlar toplanan MLEADER'a taşınır.
import { contentPoint, moveMLeaderGrip, isNativeML, layoutMLeader, balloonBlockDef, BALLOON_BLOCK, textExtent } from './mleader.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const P3 = (x, y) => ({ x, y, z: 0 });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const unit = (v) => { const L = Math.hypot(v[0], v[1]); return L > 1e-12 ? [v[0] / L, v[1] / L] : null; };

/** Kipler: hizala, dağıt, aralık, paralel */
export const ALIGN_MODES = Object.freeze(['align', 'distribute', 'spacing', 'parallel']);

/**
 * Hedef içerik noktaları (sıra ents ile aynı; null: değişmez).
 * @param {object[]} ents MLEADER varlıkları
 * @param {{mode?:string, ref?:number[], angle?:number, p1?:number[], p2?:number[], spacing?:number, refIndex?:number}} o
 *   align: ref noktasından angle yönündeki doğruya dik izdüşüm · distribute: p1–p2 arasında eşit aralık (izdüşüm sırasıyla)
 *   spacing: başvuru MLEADER'ından (refIndex) başlayarak angle yönünde spacing aralıkla
 */
export function alignTargets(ents, o = {}) {
  const pts = ents.map((e) => contentPoint(e));
  const mode = o.mode || 'align';
  if (mode === 'distribute') {
    const p1 = o.p1, p2 = o.p2;
    if (!p1 || !p2) return pts.map(() => null);
    const d = [p2[0] - p1[0], p2[1] - p1[1]];
    const order = pts.map((c, i) => ({ i, t: c ? dot([c[0] - p1[0], c[1] - p1[1]], d) : 0 })).filter((x) => pts[x.i]).sort((a, b) => a.t - b.t);
    const out = pts.map(() => null), n = order.length;
    order.forEach((x, k) => { const f = n > 1 ? k / (n - 1) : 0; out[x.i] = [p1[0] + d[0] * f, p1[1] + d[1] * f]; });
    return out;
  }
  const u = [Math.cos(o.angle || 0), Math.sin(o.angle || 0)];
  const ref = o.ref || (o.refIndex != null ? pts[o.refIndex] : null) || pts.find(Boolean);
  if (!ref) return pts.map(() => null);
  if (mode === 'spacing') {
    const sp = Math.abs(+o.spacing || 0);
    const order = pts.map((c, i) => ({ i, t: c ? dot([c[0] - ref[0], c[1] - ref[1]], u) : 0 })).filter((x) => pts[x.i]).sort((a, b) => a.t - b.t);
    const r = Math.max(0, order.findIndex((x) => x.i === o.refIndex));
    const out = pts.map(() => null);
    order.forEach((x, k) => { const s = (k - r) * sp; out[x.i] = [ref[0] + u[0] * s, ref[1] + u[1] * s]; });
    return out;
  }
  return pts.map((c) => { if (!c) return null; const s = dot([c[0] - ref[0], c[1] - ref[1]], u); return [ref[0] + u[0] * s, ref[1] + u[1] * s]; });
}

/** İlk kılavuzun son parçası: [son köşe, iniş noktası] */
export function lastSegment(e) {
  const sec = e?.leaderSections?.[0], ln = sec?.leaderLines?.[0], v = ln?.vertices?.at(-1), L = sec?.lastLeaderLinePoint;
  return v && L ? [[v.x, v.y], [L.x, L.y]] : null;
}

/**
 * MLEADER'ları hizalar; ents değiştirilir. Döner: değişen dizinler.
 * @param {object[]} ents yerel MLEADER kopyaları
 * @param {object} o alignTargets seçenekleri; mode 'parallel' için refIndex (başvuru MLEADER'ı) gerekir
 */
export function alignMLeaders(ents, o = {}, blocks = null) {
  const changed = [];
  if (o.mode === 'parallel') {
    const rs = lastSegment(ents[o.refIndex ?? 0]);
    const d = rs && unit([rs[1][0] - rs[0][0], rs[1][1] - rs[0][1]]);
    if (!d) return changed;
    ents.forEach((e, i) => {
      if (i === (o.refIndex ?? 0) || !isNativeML(e)) return;
      const s = lastSegment(e);
      if (!s) return;
      const L = Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);
      if (L < 1e-12) return;
      if (moveMLeaderGrip(e, 'mll:0', [s[0][0] + d[0] * L, s[0][1] + d[1] * L], blocks)) changed.push(i);
    });
    return changed;
  }
  const tg = alignTargets(ents, o);
  ents.forEach((e, i) => {
    const p = tg[i], c = contentPoint(e);
    if (!p || !c || !isNativeML(e) || Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-9) return;
    if (moveMLeaderGrip(e, 'mlt', p, blocks)) changed.push(i);
  });
  return changed;
}

// ================================================================ toplama
/** Kipler: düşey, yatay, sarmalı */
export const COLLECT_MODES = Object.freeze(['vertical', 'horizontal', 'wrap']);
export const COLLECT_PREFIX = 'VC_MLCOLLECT_';

/** Blok tanımının yaklaşık sınırları (birim ölçek) → {w, h, cx, cy} */
export function blockExtent(def) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } };
  for (const e of def?.entities || []) {
    if (e.type === 'CIRCLE' || e.type === 'ARC') { add(e.center.x - e.radius, e.center.y - e.radius); add(e.center.x + e.radius, e.center.y + e.radius); }
    else if (e.type === 'LINE') { add(e.startPoint.x, e.startPoint.y); add(e.endPoint.x, e.endPoint.y); }
    else if (e.vertices) for (const v of e.vertices) add(v.x, v.y);
    else if (e.insertionPoint) add(e.insertionPoint.x, e.insertionPoint.y);
  }
  const b = def?.basePoint || { x: 0, y: 0 };
  if (!Number.isFinite(x0)) return { w: 2, h: 2, cx: 0, cy: 0 };
  return { w: Math.max(1e-9, x1 - x0), h: Math.max(1e-9, y1 - y0), cx: (x0 + x1) / 2 - b.x, cy: (y0 + y1) / 2 - b.y };
}

/**
 * Boyutları verilen öğeleri dizer → merkez konumları (ilk öğe 0,0; dir: yatay ilerleme yönü ±1)
 * @param {{w:number, h:number}[]} sizes
 * @param {{mode?:string, wrap?:number, dir?:number, gap?:number}} o wrap: sarmalı kipte satır genişliği (≤ 0 → 3 öğe)
 */
export function collectLayout(sizes, { mode = 'horizontal', wrap = 0, dir = 1, gap = 0 } = {}) {
  const out = [];
  if (!sizes.length) return out;
  if (mode === 'vertical') {
    let y = 0;
    sizes.forEach((s, i) => { if (i) y -= sizes[i - 1].h / 2 + gap + s.h / 2; out.push([0, y]); });
    return out;
  }
  const rowW = mode === 'wrap' ? (wrap > 0 ? wrap : sizes.slice(0, 3).reduce((a, s) => a + s.w + gap, 0) - gap) : Infinity;
  let x = 0, y = 0, used = 0, rowH = 0, first = true;
  sizes.forEach((s, i) => {
    if (first) { out.push([0, 0]); used = s.w; rowH = s.h; x = 0; first = false; return; }
    const prev = sizes[i - 1];
    if (used + gap + s.w > rowW + 1e-9) {
      y -= rowH / 2 + gap + s.h / 2; x = 0; used = s.w; rowH = s.h; // yeni satır ilk öğenin altından başlar
      out.push([0, y]);
      return;
    }
    x += dir * (prev.w / 2 + gap + s.w / 2); used += gap + s.w; rowH = Math.max(rowH, s.h);
    out.push([x, y]);
  });
  return out;
}

/** Bloklu MLEADER öğesinin dünya boyutu ve içerik ölçeği */
function blockItem(e, blocks) {
  const ml = e._ml, ins = ml.ins;
  const R = +ins?.xScale > 0 ? +ins.xScale : +ml.bs > 0 ? +ml.bs : 1;
  const def = blocks?.get?.(ml.block) || (ml.block === BALLOON_BLOCK ? balloonBlockDef() : null);
  const ex = blockExtent(def);
  return { e, R, w: ex.w * R, h: ex.h * R, block: ml.block || BALLOON_BLOCK, ins };
}

/**
 * MLEADERCOLLECT. ents: seçim sırasıyla yerel MLEADER'lar (en az 2, hepsi yazı ya da hepsi blok içerikli).
 * @param {{mode?:string, wrap?:number, keepLeaders?:boolean, blocks?:Map, blockName?:string}} o
 * @returns {{entity:object, blockDef?:object} | {error:'count'|'native'|'mixed'}}
 *   entity: toplanmış MLEADER (ilk öğenin kopyası; kimliği çağıran korur) · blockDef: eklenecek içerik bloğu (blok kipinde)
 */
export function collectMLeaders(ents, o = {}) {
  if (!ents || ents.length < 2) return { error: 'count' };
  if (!ents.every(isNativeML)) return { error: 'native' };
  const kind = ents[0]._ml.kind;
  if (!ents.every((e) => e._ml.kind === kind)) return { error: 'mixed' };
  const mode = COLLECT_MODES.includes(o.mode) ? o.mode : 'horizontal';
  const base = clone(ents[0]);
  if (o.keepLeaders) {
    const sec = base.leaderSections[0];
    for (const e of ents.slice(1)) for (const s of e.leaderSections || []) for (const ln of s.leaderLines || []) sec.leaderLines.push(clone(ln));
  }
  if (kind !== 'block') {
    const parts = ents.map((e) => String(e.textContent || '').trim()).filter(Boolean);
    base.textContent = parts.join(mode === 'vertical' ? '\\P' : ' ');
    if (mode === 'wrap') {
      const h = +base.textHeight || 2.5;
      base.textWidth = o.wrap > 0 ? o.wrap : Math.max(...ents.map((e) => textExtent(e.textContent, h).w)) * 1.05;
    } else base.textWidth = 0;
    layoutMLeader(base, o.blocks);
    return { entity: base };
  }
  const items = ents.map((e) => blockItem(e, o.blocks));
  const R0 = items[0].R;
  const dir = (base.leaderSections?.[0]?.doglegVector?.x ?? 1) < 0 ? -1 : 1;
  const pos = collectLayout(items, { mode, wrap: o.wrap, dir });
  const entities = items.map((it, i) => {
    const L = [pos[i][0] / R0, pos[i][1] / R0];
    const src = it.ins?.insertionPoint || P3(0, 0);
    const attribs = (it.ins?.attribs || []).map((a) => {
      const q = (p) => (p ? P3(L[0] + (p.x - src.x) / R0, L[1] + (p.y - src.y) / R0) : p);
      return { ...clone(a), layer: '0', colorIndex: 0, startPoint: q(a.startPoint), endPoint: q(a.endPoint), textHeight: (+a.textHeight || 1) / R0 };
    });
    return { type: 'INSERT', layer: '0', colorIndex: 0, name: it.block, insertionPoint: P3(L[0], L[1]), xScale: it.R / R0, yScale: it.R / R0, zScale: it.R / R0, rotation: 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 }, attribs };
  });
  const name = o.blockName || `${COLLECT_PREFIX}1`;
  const blockDef = { name, basePoint: P3(0, 0), _vc: 'annot', entities };
  base._ml = { v: 1, style: base._ml.style, kind: 'block', block: name, attrs: {}, bs: R0, collected: items.map((it) => ({ block: it.block, attrs: clone(it.e._ml.attrs || {}), bs: it.R })) };
  const blocks = new Map(o.blocks || []);
  blocks.set(name, blockDef);
  layoutMLeader(base, blocks);
  return { entity: base, blockDef };
}
/** Belgede kullanılmayan toplama bloğu adı */
export function nextCollectName(blocks) {
  let k = 1;
  while (blocks?.has?.(`${COLLECT_PREFIX}${k}`)) k++;
  return `${COLLECT_PREFIX}${k}`;
}
