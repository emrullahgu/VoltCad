// IFC içe aktarma (Dalga 3, ifcin): kat kesiti → 2B altlık nesneleri (kilitli IFC-* katmanlarında kapalı LWPOLYLINE +
// mahal adı / alanı yazıları). Saf mantık (DOM yok). Belge: docs/features/ifcin.md §3
//
// Dönüşüm: çizim = IFC (metre) · k + (ox, oy); k = 1000 / unitMm (çizim birimi başına mm). Duvar boşlukları (IfcOpeningElement
// kesitleri) ana elemanın kesitinden 2B boolean fark ile çıkarılır (src/region.js subtractAll, CavalierContours yöntemi);
// fark başarısız olursa kesit olduğu gibi bırakılır ve uyarı sayılır.
import { CATEGORIES } from './model.js';
import { subtractAll } from '../region.js';
import { t, tOut, decimalSep, getOutLang } from '../i18n.js';

export const SPACE_LAYER = CATEGORIES.space.layer;
/** Altlık katmanları: ad → renk (kategori tablosundan) */
export function underlayLayers() {
  const out = new Map();
  for (const c of Object.values(CATEGORIES)) if (c.layer) out.set(c.layer, c.color);
  return out;
}
export const isUnderlayLayer = (name) => /^IFC-/.test(String(name || ''));

const toLoop = (flat, k, ox, oy) => { const o = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push({ x: flat[i] * k + ox, y: flat[i + 1] * k + oy, b: 0 }); return o; };
const area = (L) => { let s = 0; for (let i = 0, n = L.length; i < n; i++) { const p = L[i], q = L[(i + 1) % n]; s += (p.x - L[0].x) * (q.y - L[0].y) - (q.x - L[0].x) * (p.y - L[0].y); } return s / 2; };

/** Türkçe sayı biçimi (yazılar için) */
/** Sabit ondalıklı sayı: ondalık ayırıcı arayüz dilinden (code verilirse o dilden; çizime yazılanda çıktı dili) */
export const fmtTr = (v, d = 2, code) => (Number.isFinite(+v) ? (+v).toFixed(d).replace('.', decimalSep(code)) : '—');

/**
 * Kat kesiti ve mahallerden altlık nesneleri.
 * @param {object} cut src/ifc/model.js storeyCut çıktısı (mutlak metre)
 * @param {{model: string, storey: string, k: number, ox?: number, oy?: number, spaces?: object[], labels?: boolean,
 *          textHeight?: number, subtract?: boolean}} o textHeight metre cinsinden (varsayılan 0,25 m)
 * @returns {{ents: object[], counts: object, warnings: string[]}}
 */
export function underlayEntities(cut, { model, storey, k = 1000, ox = 0, oy = 0, spaces = [], labels = true, textHeight = 0.25, subtract = true } = {}) {
  const ents = [];
  const counts = {};
  const warnings = [];
  let failed = 0;
  const tag = (g, t) => ({ m: String(model || ''), s: String(storey || ''), g: String(g || ''), t: String(t || '') });
  const poly = (loop, layer, ifc, closed = true) => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, elevation: 0, vertices: loop.map((p) => ({ x: p.x, y: p.y, bulge: 0 })), _ifc: ifc });
  for (const it of cut?.items || []) {
    const cat = CATEGORIES[it.cat] || CATEGORIES.other;
    const layer = cat.layer || CATEGORIES.other.layer;
    const ifc = tag(it.gid, it.type);
    const closed = it.rings.filter((r) => r.closed).map((r) => toLoop(r.pts, k, ox, oy)).filter((L) => L.length >= 3 && Math.abs(area(L)) > 0);
    const open = it.rings.filter((r) => !r.closed).map((r) => toLoop(r.pts, k, ox, oy)).filter((L) => L.length >= 2);
    let loops = closed;
    if (subtract && it.voids?.length && closed.length) {
      try {
        const info = { check: true }, res = subtractAll([closed], it.voids.map((v) => [toLoop(v, k, ox, oy)]), info);
        if (info.bad) failed++;
        else loops = res.map((L) => L.map((p) => ({ x: p.x, y: p.y, b: 0 })));
      } catch { failed++; }
    }
    for (const L of loops) ents.push(poly(L, layer, ifc, true));
    for (const L of open) ents.push(poly(L, layer, ifc, false));
    counts[it.cat] = (counts[it.cat] || 0) + 1;
  }
  if (failed) warnings.push(t('{n} elemanda boşluk farkı alınamadı (kesit boşluksuz bırakıldı)', { n: failed }));
  // mahaller
  const th = textHeight * k;
  let nSp = 0;
  for (const sp of spaces) {
    if (!sp.ring || sp.ring.length < 6) continue;
    const ifc = tag(sp.gid, 'IFCSPACE');
    const L = toLoop(sp.ring, k, ox, oy);
    ents.push(poly(L, SPACE_LAYER, ifc, true));
    nSp++;
    if (!labels) continue;
    const [cx, cy] = labelPoint(L);
    const nm = [sp.name, sp.longName].filter(Boolean).join(' ') || tOut('Mahal');
    const T = (text, y, h) => ({ type: 'TEXT', layer: SPACE_LAYER, colorIndex: 256, text, startPoint: { x: cx, y, z: 0 }, endPoint: { x: cx, y, z: 0 }, textHeight: h, rotation: 0, xScale: 1, halign: 1, valign: 2, styleName: 'Standard', _ifc: ifc });
    ents.push(T(nm, cy + 0.6 * th, th));
    ents.push(T(`${fmtTr(sp.area, 2, getOutLang())} m²`, cy - 0.9 * th, 0.8 * th));
  }
  if (nSp) counts.space = nSp;
  return { ents, counts, warnings };
}

/** Yazı noktası: ağırlık merkezi halkanın içindeyse o, değilse yatay tarama çizgisindeki en geniş iç aralığın ortası */
export function labelPoint(L) {
  let A = 0, cx = 0, cy = 0;
  for (let i = 0, n = L.length; i < n; i++) {
    const p = L[i], q = L[(i + 1) % n];
    const c = p.x * q.y - q.x * p.y;
    A += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  if (Math.abs(A) > 1e-12) { cx /= 3 * A; cy /= 3 * A; } else { cx = L[0].x; cy = L[0].y; }
  if (inside(L, cx, cy)) return [cx, cy];
  // tarama: cy'deki kesişimler
  const xs = [];
  for (let i = 0, n = L.length; i < n; i++) {
    const p = L[i], q = L[(i + 1) % n];
    if ((p.y > cy) !== (q.y > cy)) xs.push(p.x + ((cy - p.y) * (q.x - p.x)) / (q.y - p.y));
  }
  xs.sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best[1] - best[0]) best = [xs[i], xs[i + 1]];
  return best ? [(best[0] + best[1]) / 2, cy] : [cx, cy];
}
function inside(L, x, y) {
  let c = false;
  for (let i = 0, n = L.length, j = n - 1; i < n; j = i++) {
    const a = L[i], b = L[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** _ifc etiketi ↔ DXF XDATA dizgisi ("model|kat|GlobalId|tür") */
export function encodeIfcTag(t) {
  if (!t || typeof t !== 'object') return '';
  const clean = (s) => String(s ?? '').replace(/[|\r\n]/g, ' ').slice(0, 64);
  return [t.m, t.s, t.g, t.t].map(clean).join('|');
}
export function decodeIfcTag(s) {
  const p = String(s || '').split('|');
  if (p.length < 4) return null;
  return { m: p[0], s: p[1], g: p[2], t: p[3] };
}
