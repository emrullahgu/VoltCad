// Hızlı Özellikler (QPROPS) — seçime göre alan modeli (DOM'suz).
// qpModel(ents) → {title, fields:[{key, label, kind, value, unit?, set?(e, v), valid?(v)}]}
//   kind: 'layer' | 'color' | 'num' | 'text' | 'mtext' | 'bool' | 'ro'
//   value: tüm seçimde ortaksa değer, farklıysa undefined ("*Farklı*")
//   unit: 'L' (uzunluk), 'A' (alan), 'deg' (açı, °) — biçimlendirme arayüzde
//   set(e, v): varlığı yerinde değiştirir (doc.modifyIds içinde çağrılır → geri alınabilir)
import { entityAreaInfo } from './measuregeom.js';
import { tameAngle } from './angle.js'; // Ü7
import { polyLength, polyArea, isClosed } from './gripedit.js';
import { cleanMText, mul, rotate, translate, scale, apply } from './geometry.js';
import { transformEntity } from './document.js';
import { t, tn } from './i18n.js';

const R2D = 180 / Math.PI;
const TAU = Math.PI * 2;

export const TYPE_TR = {
  LINE: t('Çizgi'), ARC: t('Yay'), CIRCLE: t('Daire'), LWPOLYLINE: t('Polyline'), POLYLINE2D: t('Polyline'), POLYLINE3D: t('3B polyline'),
  TEXT: t('Yazı'), MTEXT: t('Çok satırlı yazı'), INSERT: t('Blok'), HATCH: t('Tarama'), DIMENSION: t('Ölçü'), ELLIPSE: t('Elips'), SPLINE: t('Spline'), POINT: t('Nokta'),
};

const POLY = new Set(['LWPOLYLINE', 'POLYLINE2D']);
export const arcSweep = (e) => { let s = tameAngle(e.endAngle - e.startAngle); while (s <= 0) s += TAU; while (s > TAU) s -= TAU; return s; };
const lineDz = (e) => (e.endPoint.z || 0) - (e.startPoint.z || 0);
const lineLen = (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y, lineDz(e));
const lineAng = (e) => ((Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x) * R2D) % 360 + 360) % 360;

/** Çizilen köşeler: spline uydurmalı POLYLINE2D'nin çerçeve kontrol noktaları (köşe bayrağı 16) sayılmaz —
 *  geometry.js çizimi ve DXF yazıcısıyla aynı kural */
export const drawnPoly = (e) => (e.vertices?.some((v) => v.flag & 16) ? { ...e, vertices: e.vertices.filter((v) => !(v.flag & 16)) } : e);

/** Doğrusal uzunluk (LINE, ARC, 2B polyline); diğerleri null */
export function entLength(e) {
  if (e.type === 'LINE') return lineLen(e);
  if (e.type === 'ARC') return e.radius * arcSweep(e);
  if (POLY.has(e.type) && e.vertices?.length >= 2) return polyLength(drawnPoly(e));
  return null;
}
/** Kapalı alan (CIRCLE, kapalı 2B polyline); diğerleri null */
export function entArea(e) {
  if (e.type === 'CIRCLE') return Math.PI * e.radius ** 2;
  if (POLY.has(e.type) && isClosed(e) && e.vertices?.length >= 2) return Math.abs(polyArea(drawnPoly(e)));
  if (e.type === 'HATCH' || e.type === 'REGION') { try { return entityAreaInfo(e)?.area ?? null; } catch { return null; } }
  return null;
}

/** Ortak değer: hepsi eşitse (göreli 1e-9) değer, değilse undefined */
function same(ents, f) {
  const v0 = f(ents[0]);
  for (const e of ents) {
    const v = f(e);
    if (typeof v0 === 'number' && typeof v === 'number') { if (Math.abs(v - v0) > 1e-9 * Math.max(1, Math.abs(v0))) return undefined; }
    else if (v !== v0) return undefined;
  }
  return v0;
}
const pos = (v) => Number.isFinite(v) && v > 0;
const fin = (v) => Number.isFinite(v);
const sum = (ents, f) => ents.reduce((s, e) => s + (f(e) || 0), 0);

/** Çizgi uzunluğunu başlangıç noktası sabit, doğrultu korunarak ayarla (sıfır boyda +X yönü) */
export function setLineLength(e, L) {
  const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y, dz = lineDz(e), l = Math.hypot(dx, dy, dz);
  const ux = l > 1e-12 ? dx / l : 1, uy = l > 1e-12 ? dy / l : 0;
  e.endPoint.x = e.startPoint.x + ux * L; e.endPoint.y = e.startPoint.y + uy * L;
  if (dz) e.endPoint.z = (e.startPoint.z || 0) + dz / l * L;
}
/** Çizgi açısını (°) başlangıç noktası etrafında, boy korunarak ayarla */
export function setLineAngle(e, deg) {
  const l = Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), a = deg / R2D; // plandaki açı: Z farkı korunur
  e.endPoint.x = e.startPoint.x + l * Math.cos(a); e.endPoint.y = e.startPoint.y + l * Math.sin(a);
}
/** Blok referansına ekleme noktası çevresinde (WCS) doğrusal dönüşüm: öznitelikler (ATTRIB) de birlikte döner/ölçeklenir.
 *  Dizi aralıkları (MINSERT) ayrı özelliktir, korunur. */
function aboutInsert(e, m) {
  const px = e.insertionPoint.x * (e.extrusionDirection?.z < -0.5 ? -1 : 1), py = e.insertionPoint.y;
  const cs = e.columnSpacing, rs = e.rowSpacing;
  transformEntity(e, mul(translate(px, py), mul(m, translate(-px, -py))));
  if (cs === undefined) delete e.columnSpacing; else e.columnSpacing = cs;
  if (rs === undefined) delete e.rowSpacing; else e.rowSpacing = rs;
}
/** Blok açısı (°): ekleme noktası çevresinde döndürür (öznitelikler dahil) */
export function setInsertRotation(e, deg) {
  const r = deg / R2D, d = r - (e.rotation || 0);
  if (e.attribs?.length && Math.abs(d) > 1e-15) aboutInsert(e, rotate(e.extrusionDirection?.z < -0.5 ? -d : d));
  e.rotation = r;
}
/** Blok ölçeği: |X| = |Y| = |Z| = s (aynalama işaretleri korunur); öznitelikler aynı oranla ölçeklenir */
export function setInsertScale(e, s) {
  const sg = (v) => (v == null || v === 0 ? 1 : Math.sign(v));
  const k = s / (Math.abs(e.xScale ?? 1) || 1);
  if (e.attribs?.length && Number.isFinite(k) && k > 0 && Math.abs(k - 1) > 1e-15) aboutInsert(e, scale(k, k));
  e.xScale = sg(e.xScale) * s; e.yScale = sg(e.yScale) * s; e.zScale = sg(e.zScale) * s;
}
/**
 * Blok ölçeğinin tek ekseni (axis: 'xScale' | 'yScale' | 'zScale') → v; öznitelikler ekleme noktası çevresinde blok eksenlerinde
 * birlikte ölçeklenir (AutoCAD). Eşit olmayan ölçekte yazı yüksekliği Y, genişlik faktörü X/Y oranıyla değişir; işaret değişince
 * konum aynalanır, yazı okunur kalır (transformEntity / MIRRTEXT 0 ile aynı). Z ölçeği 2B öznitelikleri etkilemez.
 */
export function setInsertAxisScale(e, axis, v) {
  const k = v / (e[axis] || 1);
  e[axis] = v;
  if (axis === 'zScale' || !e.attribs?.length || !Number.isFinite(k) || k === 0 || Math.abs(k - 1) <= 1e-15) return;
  const ip = e.insertionPoint, r = e.rotation || 0, flip = (x) => x.extrusionDirection?.z < -0.5;
  const about = (x, m) => mul(translate(x, ip.y), mul(m, translate(-x, -ip.y)));
  const local = mul(rotate(r), mul(axis === 'xScale' ? scale(k, 1) : scale(1, k), rotate(-r)));
  for (const a of e.attribs) {
    const x = a.text && typeof a.text === 'object' ? a.text : a;
    // blok OCS'si ile özniteliğin OCS'si farklı yöndeyse dönüşüm x'te aynalanarak uygulanır
    const m = flip(x) === flip(e) ? about(ip.x, local) : about(-ip.x, [local[0], -local[1], -local[2], local[3], 0, 0]);
    scaleAttText(a, x, m);
  }
}
/** Öznitelik yazısına genel doğrusal dönüşüm: konumlar, açı, yükseklik ve genişlik faktörü (kayma bileşeni atılır) */
function scaleAttText(a, x, m) {
  const tp = (p) => { if (p) [p.x, p.y] = apply(m, p.x, p.y); };
  const end = x.endPoint && (x.endPoint.x !== 0 || x.endPoint.y !== 0);
  tp(x.startPoint);
  if (end) tp(x.endPoint);
  if (x !== a) tp(a.alignmentPoint);
  const r = x.rotation || 0, ux = m[0] * Math.cos(r) + m[2] * Math.sin(r), uy = m[1] * Math.cos(r) + m[3] * Math.sin(r);
  const w = Math.hypot(ux, uy), det = m[0] * m[3] - m[1] * m[2], h = Math.abs(det) / w;
  let to = Math.atan2(uy, ux);
  if (det < 0 && Math.cos(to - r) < 0) to += Math.PI; // aynada okunur yön
  const d = Math.atan2(Math.sin(to - r), Math.cos(to - r));
  if (Math.abs(d) > 1e-12) x.rotation = r + d;
  x.textHeight = (x.textHeight || 2.5) * h;
  if (Math.abs(w / h - 1) > 1e-12) x.xScale = (x.xScale > 0 ? x.xScale : 1) * (w / h);
}
const mtextPlain = (t) => !/\\[^P]|[{}]/.test(String(t || '').replace(/\\P/g, ''));

export function qpModel(ents) {
  ents = (ents || []).filter(Boolean);
  if (!ents.length) return { title: '', fields: [] };
  const types = {};
  for (const e of ents) types[e.type] = (types[e.type] || 0) + 1;
  const T = Object.keys(types);
  const one = T.length === 1 ? T[0] : null;
  const title = ents.length === 1 ? `${TYPE_TR[one] || one}` : one ? `${ents.length} × ${TYPE_TR[one] || one}` : tn('{n} nesne ({types})', ents.length, { types: T.map((ty) => `${types[ty]} ${TYPE_TR[ty] || ty}`).join(', ') });
  const F = [];
  F.push({ key: 'layer', label: t('Katman'), kind: 'layer', value: same(ents, (e) => e.layer || '0'), set: (e, v) => { e.layer = v; } });
  F.push({ key: 'color', label: t('Renk'), kind: 'color', value: same(ents, (e) => (e.colorIndex >= 0 && e.colorIndex <= 256 ? e.colorIndex : 256)),
    set: (e, v) => { e.colorIndex = v; delete e.color; }, valid: (v) => Number.isInteger(v) && v >= 0 && v <= 256 });
  const multi = ents.length > 1;
  switch (one) {
    case 'LINE':
      F.push({ key: 'len', label: t('Uzunluk'), kind: 'num', unit: 'L', value: same(ents, lineLen), set: setLineLength, valid: pos });
      F.push({ key: 'ang', label: t('Açı'), kind: 'num', unit: 'deg', dir: true, value: same(ents, lineAng), set: setLineAngle, valid: fin });
      if (multi) F.push({ key: 'tlen', label: t('Toplam uzunluk'), kind: 'ro', unit: 'L', value: sum(ents, lineLen) });
      break;
    case 'ARC':
      F.push({ key: 'r', label: t('Yarıçap'), kind: 'num', unit: 'L', value: same(ents, (e) => e.radius), set: (e, v) => { e.radius = v; }, valid: pos });
      F.push({ key: 'alen', label: multi ? t('Toplam yay boyu') : t('Yay boyu'), kind: 'ro', unit: 'L', value: sum(ents, entLength) });
      if (!multi) F.push({ key: 'sweep', label: t('Kapsam açısı'), kind: 'ro', unit: 'deg', value: arcSweep(ents[0]) * R2D });
      break;
    case 'CIRCLE':
      F.push({ key: 'r', label: t('Yarıçap'), kind: 'num', unit: 'L', value: same(ents, (e) => e.radius), set: (e, v) => { e.radius = v; }, valid: pos });
      F.push({ key: 'd', label: t('Çap'), kind: 'num', unit: 'L', value: same(ents, (e) => 2 * e.radius), set: (e, v) => { e.radius = v / 2; }, valid: pos });
      F.push({ key: 'c', label: t('Çevre'), kind: 'num', unit: 'L', value: same(ents, (e) => TAU * e.radius), set: (e, v) => { e.radius = v / TAU; }, valid: pos });
      F.push({ key: 'a', label: t('Alan'), kind: 'num', unit: 'A', value: same(ents, (e) => Math.PI * e.radius ** 2), set: (e, v) => { e.radius = Math.sqrt(v / Math.PI); }, valid: pos });
      if (multi) F.push({ key: 'ta', label: t('Toplam alan'), kind: 'ro', unit: 'A', value: sum(ents, entArea) });
      break;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      F.push({ key: 'plen', label: multi ? t('Toplam uzunluk') : t('Uzunluk'), kind: 'ro', unit: 'L', value: sum(ents, entLength) });
      const closedAll = ents.every(isClosed);
      if (closedAll) F.push({ key: 'parea', label: multi ? t('Toplam alan') : t('Alan'), kind: 'ro', unit: 'A', value: sum(ents, entArea) });
      F.push({ key: 'closed', label: t('Kapalı'), kind: 'bool', value: same(ents, isClosed), set: (e, v) => { e.flag = v ? (e.flag | 1) : (e.flag & ~1); } });
      if (one === 'LWPOLYLINE') F.push({ key: 'w', label: t('Genişlik'), kind: 'num', unit: 'L', value: same(ents, (e) => e.constantWidth || 0), set: (e, v) => { e.constantWidth = v; }, valid: (v) => fin(v) && v >= 0 });
      if (!multi) F.push({ key: 'nv', label: t('Köşe sayısı'), kind: 'ro', value: drawnPoly(ents[0]).vertices.length });
      break;
    }
    case 'TEXT':
      F.push({ key: 'text', label: t('Metin'), kind: 'text', value: same(ents, (e) => e.text ?? ''), set: (e, v) => { e.text = v; } });
      F.push({ key: 'h', label: t('Yükseklik'), kind: 'num', unit: 'L', value: same(ents, (e) => e.textHeight), set: (e, v) => { e.textHeight = v; }, valid: pos });
      F.push({ key: 'rot', label: t('Açı'), kind: 'num', unit: 'deg', dir: true, value: same(ents, (e) => (e.rotation || 0) * R2D), set: (e, v) => { e.rotation = v / R2D; }, valid: fin });
      break;
    case 'MTEXT': {
      const plain = ents.every((e) => mtextPlain(e.text));
      if (plain) F.push({ key: 'text', label: t('Metin'), kind: 'mtext', value: same(ents, (e) => String(e.text ?? '').replace(/\\P/g, '\n')), set: (e, v) => { e.text = String(v).replace(/\r?\n/g, '\\P'); } });
      else if (!multi) F.push({ key: 'text', label: t('Metin'), kind: 'ro', value: cleanMText(ents[0].text) });
      F.push({ key: 'h', label: t('Yükseklik'), kind: 'num', unit: 'L', value: same(ents, (e) => e.textHeight), set: (e, v) => { e.textHeight = v; }, valid: pos });
      break;
    }
    case 'INSERT':
      F.push({ key: 'name', label: t('Blok'), kind: 'ro', value: same(ents, (e) => e.name) });
      F.push({ key: 'rot', label: t('Açı'), kind: 'num', unit: 'deg', dir: true, value: same(ents, (e) => (e.rotation || 0) * R2D), set: setInsertRotation, valid: fin });
      F.push({ key: 'sc', label: t('Ölçek'), kind: 'num', value: same(ents, (e) => { const x = Math.abs(e.xScale ?? 1), y = Math.abs(e.yScale ?? 1); return Math.abs(x - y) < 1e-12 * Math.max(1, x) ? x : NaN; }), set: setInsertScale, valid: pos });
      break;
    default: {
      // karma seçim: kablo/hat metrajı için doğrusal nesnelerin toplam boyu
      const lin = ents.filter((e) => entLength(e) != null);
      if (lin.length) F.push({ key: 'tlen', label: t('Toplam uzunluk ({n})', { n: lin.length }), kind: 'ro', unit: 'L', value: sum(lin, entLength) });
      // sınır nesnesi de seçiliyse tarama toplanmaz (aynı alan iki kez sayılmasın)
      const ar0 = ents.filter((e) => entArea(e) != null), nh = ar0.filter((e) => e.type !== 'HATCH'), ar = nh.length ? nh : ar0;
      if (ar.length) F.push({ key: 'ta', label: t('Toplam alan ({n})', { n: ar.length }), kind: 'ro', unit: 'A', value: sum(ar, entArea) });
    }
  }
  for (const f of F) if (typeof f.value === 'number' && !Number.isFinite(f.value)) f.value = undefined;
  return { title, fields: F, types };
}
