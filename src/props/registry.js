// Ü3.6 — Nesne özellikleri kaydı: Özellikler paleti, QSELECT ve eklentiler aynı tanımları kullanır. DOM yok.
// Ayrıntı: docs/features/ozellikler.md
//
// Alan tanımı:
//   { key, cat, label, kind, unit?, get(e, c), set?(e, v, c), valid?(v, e, c) → bool, opts?(c, e) → [[değer, etiket]], single?, q? }
//     cat   'general' | 'v3d' | 'text' | 'pattern' | 'dim' | 'geometry' | 'attr' | 'custom' | 'misc'
//     kind  'num' | 'int' | 'text' | 'mtext' | 'enum' | 'bool' | 'layer' | 'color' | 'ltype' | 'lw' | 'transp' | 'tstyle' | 'nav'
//     unit  'L' (uzunluk) · 'A' (alan) · 'deg' (dir: true → yön açısı, ANGBASE/ANGDIR uygulanır)
//     set yoksa alan salt okunurdur (AutoCAD'de gri: çizgi boyu/açısı, polyline alanı, yay boyu …)
//     get NaN dönerse değer o nesnede yoktur (ör. dolu taramada ölçek)
//     single: yalnız tek nesne seçiliyken; q: false → QSELECT listesinde yok
// Bağlam c: { doc, toU(p), toW(u), ua (UCS X açısı, rad), vi (geçerli köşe dizini) } — konum ve açılar etkin UCS'ye göredir.
//
// Başka birimler kendi türleri için alan ekler (ölçü, tablo, çoklu kılavuz, görünüm penceresi …):
//   registerEntityProps('ACAD_TABLE', [alan, …] | (e, c) => [alan, …])  → kaydı silen işlev
//   aynı key'li alan yerleşik tanımın yerine geçer.
import { isTiltedOcs, ocsMatrix, ocsInverse, ocsApply, planeCopy } from '../ocs.js';
import { t, tc } from '../i18n.js';
import { BUILTIN_PATTERNS, findPattern, patternToDefLines, userDefLines, hatchOriginOf } from '../hatchpat.js';
import { LIBRARY_PATTERNS } from '../hatchlib.js';
import { transformEntity, normalizeOcs } from '../document.js';
import { effectiveBlockName, dynamicBlockKind } from '../dxf/effname.js';
import { translate, cleanMText } from '../geometry.js';
import { entityAreaInfo } from '../measuregeom.js';
import { dimValue } from '../smartdim.js';
import { setBlockState } from '../block/attribs.js';
import { TYPE_TR, arcSweep, drawnPoly, entLength, setInsertRotation, setInsertAxisScale } from '../qprops.js';
import { THICKNESS_TYPES } from '../matchprop.js';
import { stateText } from '../symtext.js';
import { colorValue, colorOk, setColor, lwIndex, LW_OPTIONS, transValue, transOk, setTrans } from './common.js';

const R2D = 180 / Math.PI, TAU = Math.PI * 2;
const fin = (v) => Number.isFinite(v);
const pos = (v) => Number.isFinite(v) && v > 0;
const nonNeg = (v) => Number.isFinite(v) && v >= 0;
const deg360 = (a) => { const d = (((a * R2D) % 360) + 360) % 360; return 360 - d < 1e-9 ? 0 : d; };

export const CATEGORIES = [
  ['general', t('Genel')], ['v3d', t('3B görselleştirme')], ['text', t('Yazı')], ['pattern', t('Desen')], ['dim', t('Çizgiler, oklar ve metin')],
  ['geometry', t('Geometri')], ['attr', t('Öznitelikler')], ['custom', t('Özel')], ['misc', tc('özellik', 'Diğer')],
];
/** Tür adları (qprops.js TYPE_TR'ye ek) */
const MORE_TYPES = {
  RAY: t('Işın'), XLINE: t('Yapı çizgisi'), SOLID: t('2B katı'), TRACE: tc('özellik', 'İz'), '3DFACE': t('3B yüz'), LEADER: t('Kılavuz'), MULTILEADER: t('Çoklu kılavuz'), MLEADER: t('Çoklu kılavuz'),
  ACAD_TABLE: t('Tablo'), IMAGE: t('Resim'), PDFUNDERLAY: t('PDF altlığı'), WIPEOUT: t('Maske'), ATTDEF: t('Öznitelik tanımı'), MLINE: t('Çoklu çizgi'), REGION: tc('geometri', 'Bölge'), '3DSOLID': t('3B katı'), VSOLID: t('3B katı'),
  VIEWPORT: t('Görünüm penceresi'), TOLERANCE: t('Tolerans'), OLE2FRAME: 'OLE', OLEFRAME: 'OLE',
};
export const typeLabel = (ty) => TYPE_TR[ty] || MORE_TYPES[ty] || ty;

const REG = new Map(); // TÜR → [alan dizisi | işlev]
export function registerEntityProps(type, defs) {
  const k = String(type).toUpperCase();
  if (!REG.has(k)) REG.set(k, []);
  REG.get(k).push(defs);
  return () => { const a = REG.get(k), i = a.indexOf(defs); if (i >= 0) a.splice(i, 1); };
}

const IDENT = Object.freeze({ toU: (p) => [p[0], p[1]], toW: (u) => [u[0], u[1]], ua: 0, vi: 0 });
/** Bağlamı tamamlar (UCS yoksa dünya) */
export const ctxOf = (c = {}) => ({ ...IDENT, ...c });
/** Düzenleyiciden bağlam (etkin belge + UCS) */
export function editorCtx(ed, vi = 0) {
  const c = { doc: ed.doc, vi };
  if (ed.ucs && ed.toU && ed.toW) { c.toU = (p) => ed.toU(p); c.toW = (u) => ed.toW(u); c.ua = +ed.ucs.a || 0; }
  return ctxOf(c);
}

// ------------------------------------------------------------------ genel alanlar
const GENERAL = [
  { key: 'color', cat: 'general', label: t('Renk'), kind: 'color', get: colorValue, set: setColor, valid: colorOk },
  { key: 'layer', cat: 'general', label: t('Katman'), kind: 'layer', get: (e) => e.layer || '0', set: (e, v) => { e.layer = v; }, valid: (v, e, c) => !!v && (!c.doc || c.doc.layers.has(v)) },
  { key: 'ltype', cat: 'general', label: t('Çizgi tipi'), kind: 'ltype', get: (e) => (e.lineType || 'BYLAYER').toUpperCase(), set: (e, v) => { e.lineType = v; } },
  { key: 'ltscale', cat: 'general', label: t('Çizgi tipi ölçeği'), kind: 'num', get: (e) => e.lineTypeScale || 1, set: (e, v) => { e.lineTypeScale = v; }, valid: pos },
  { key: 'plotstyle', cat: 'general', label: t('Çizim stili'), kind: 'text', get: (e) => e.plotStyleName || 'ByColor', q: false },
  { key: 'lweight', cat: 'general', label: t('Çizgi kalınlığı'), kind: 'lw', get: lwIndex, set: (e, v) => { e.lineweight = v; }, opts: LW_OPTIONS },
  { key: 'transp', cat: 'general', label: t('Saydamlık'), kind: 'transp', get: transValue, set: setTrans, valid: transOk },
];
const THICKNESS = { key: 'thickness', cat: 'general', label: tc('özellik', 'Kalınlık'), kind: 'num', unit: 'L', get: (e) => e.thickness || 0, set: (e, v) => { e.thickness = v; }, valid: fin };
const MATERIAL = { key: 'material', cat: 'v3d', label: t('Malzeme'), kind: 'text', get: (e) => e.materialName || 'ByLayer', q: false };

// ------------------------------------------------------------------ nokta alanları
const NORMALIZED = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D']); // aynalı OCS'si dünya karşılığına çevrilebilenler
const OCS_X = new Set(['TEXT', 'INSERT', 'ATTDEF', 'SOLID', 'TRACE']);     // aynalıyken yalnız X işaret değiştirir
const flipped = (e) => e.extrusionDirection?.z < -0.5;
const fx = (e) => (flipped(e) && OCS_X.has(e.type) ? -1 : 1);
const normCache = new WeakMap();
/** Aynalı (OCS z = −1) daire/yay/polyline'ın dünya karşılığı; ötekiler aynen */
export function wcsOf(e) {
  if (!flipped(e) || !NORMALIZED.has(e.type)) return e;
  let n = normCache.get(e);
  if (!n) { n = structuredClone(e); normalizeOcs(n); normCache.set(e, n); }
  return n;
}
/**
 * X/Y/Z alan üçlüsü (UCS'de). at(e, c) → nokta nesnesi; put(e, w, d, c): dünya noktası w ve kayma d (yoksa noktaya doğrudan yazılır).
 */
function pt(key, label, at, { put = null, ro = false, z = true, ...rest } = {}) {
  const u2 = (e, c) => { const T = isTiltedOcs(e), p = at(T ? planeCopy(e) : wcsOf(e), c); return p ? c.toU(T ? ocsApply(ocsMatrix(e), [p.x, p.y]) : [p.x * fx(e), p.y]) : [NaN, NaN]; };
  const edit = (i) => (e, v, c) => {
    if (NORMALIZED.has(e.type)) normalizeOcs(e);
    const p = at(e, c);
    if (!p) return;
    if (isTiltedOcs(e)) { // eğik düzlem: dünya noktası düzlemdeki karşılığına indirilir (kenardan görünüyorsa değişmez)
      const M = ocsMatrix(e), V = ocsInverse(M), o = ocsApply(M, [p.x, p.y]), u = [...c.toU(o)];
      u[i] = v;
      const w = c.toW(u);
      if (put) put(e, w, [w[0] - o[0], w[1] - o[1]], c); else if (V) [p.x, p.y] = ocsApply(V, w);
      return;
    }
    const f = fx(e), x = p.x * f, u = [...c.toU([x, p.y])];
    u[i] = v;
    const w = c.toW(u);
    if (put) put(e, w, [w[0] - x, w[1] - p.y], c); else { p.x = w[0] * f; p.y = w[1]; }
  };
  const base = { cat: 'geometry', kind: 'num', unit: 'L', ...rest };
  const out = [0, 1].map((i) => ({ key: key + 'XY'[i], label: `${label} ${'XY'[i]}`, ...base, get: (e, c) => u2(e, c)[i], ...(ro ? {} : { set: edit(i), valid: fin }) }));
  if (z) {
    out.push({ key: key + 'Z', label: `${label} Z`, ...base, get: (e, c) => { const p = at(wcsOf(e), c); return p ? p.z || 0 : NaN; },
      ...(ro ? {} : { valid: fin, set: (e, v, c) => { if (NORMALIZED.has(e.type)) normalizeOcs(e); const p = at(e, c); if (p) p.z = v; } }) });
  }
  return out;
}
/** Nesneyi taşıyarak düzenlenen konum (INSERT, TEXT, MTEXT: bağlı noktalar ve öznitelikler birlikte) */
// d dünya kaymasıdır; aynalı / eğik düzlemi transformEntity kendisi çözer
const moves = { put: (e, w, d) => transformEntity(e, translate(d[0], d[1])) };
const vec = (key, label, at) => ['x', 'y', 'z'].map((k) => ({ key: key + k.toUpperCase(), cat: 'geometry', label: `${label} ${k.toUpperCase()}`, kind: 'num', q: false, get: (e) => { const v = at(e); return v ? v[k] ?? 0 : k === 'z' ? 1 : 0; } }));
const normal = vec('n', tc('vektör', 'Normal'), (e) => e.extrusionDirection);

const areaCache = new WeakMap();
export function areaOf(e, c) {
  if (areaCache.has(e)) return areaCache.get(e);
  let r = null;
  try { r = entityAreaInfo(e.type === 'POLYLINE2D' ? drawnPoly(e) : e, c?.doc?.blocks)?.area ?? null; } catch { /* alan hesaplanamadı */ }
  areaCache.set(e, r);
  return r;
}
const areaF = { key: 'area', cat: 'geometry', label: t('Alan'), kind: 'num', unit: 'A', get: (e, c) => areaOf(e, c) ?? NaN };

// ------------------------------------------------------------------ eğriler
const LINE = [
  ...pt('start', tc('özellik', 'Başlangıç'), (e) => e.startPoint), ...pt('end', tc('özellik', 'Bitiş'), (e) => e.endPoint),
  ...['X', 'Y', 'Z'].map((k, i) => ({ key: 'd' + k, cat: 'geometry', label: `Delta ${k}`, kind: 'num', unit: 'L',
    get: (e, c) => (i === 2 ? (e.endPoint.z || 0) - (e.startPoint.z || 0) : c.toU([e.endPoint.x, e.endPoint.y])[i] - c.toU([e.startPoint.x, e.startPoint.y])[i]) })),
  { key: 'length', cat: 'geometry', label: t('Uzunluk'), kind: 'num', unit: 'L', get: (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y, (e.endPoint.z || 0) - (e.startPoint.z || 0)) },
  { key: 'angle', cat: 'geometry', label: t('Açı'), kind: 'num', unit: 'deg', dir: true, get: (e, c) => deg360(Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x) - c.ua) },
];

const radius = { key: 'radius', cat: 'geometry', label: t('Yarıçap'), kind: 'num', unit: 'L', get: (e) => e.radius, set: (e, v) => { e.radius = v; }, valid: pos };
const CIRCLE = [
  ...pt('center', t('Merkez'), (e) => e.center), radius,
  { key: 'diameter', cat: 'geometry', label: t('Çap'), kind: 'num', unit: 'L', get: (e) => 2 * e.radius, set: (e, v) => { e.radius = v / 2; }, valid: pos },
  { key: 'circum', cat: 'geometry', label: t('Çevre'), kind: 'num', unit: 'L', get: (e) => TAU * e.radius, set: (e, v) => { e.radius = v / TAU; }, valid: pos },
  { ...areaF, set: (e, v) => { e.radius = Math.sqrt(v / Math.PI); }, valid: pos }, // AutoCAD: dairede alan düzenlenebilir
  ...normal,
];
const arcPt = (k) => (e) => ({ x: e.center.x + e.radius * Math.cos(e[k]), y: e.center.y + e.radius * Math.sin(e[k]), z: e.center.z || 0 });
const arcAng = (k, label) => ({ key: k, cat: 'geometry', label, kind: 'num', unit: 'deg', dir: true, get: (e, c) => deg360(wcsOf(e)[k] - c.ua), set: (e, v, c) => { normalizeOcs(e); e[k] = v / R2D + c.ua; }, valid: fin });
const ARC = [
  ...pt('start', tc('özellik', 'Başlangıç'), arcPt('startAngle'), { ro: true }), ...pt('center', t('Merkez'), (e) => e.center), ...pt('end', tc('özellik', 'Bitiş'), arcPt('endAngle'), { ro: true }),
  radius, arcAng('startAngle', t('Başlangıç açısı')), arcAng('endAngle', t('Bitiş açısı')),
  { key: 'totalAngle', cat: 'geometry', label: t('Toplam açı'), kind: 'num', unit: 'deg', get: (e) => arcSweep(e) * R2D },
  { key: 'arcLength', cat: 'geometry', label: t('Yay boyu'), kind: 'num', unit: 'L', get: (e) => e.radius * arcSweep(e) }, areaF, ...normal,
];

const pverts = (e) => (e.vertices || []).filter((v) => !(v.flag & 16)); // spline çerçevesi noktaları köşe sayılmaz
const pick = (list, c) => list[Math.min(Math.max(0, c.vi | 0), list.length - 1)];
const vtx = (e, c) => pick(pverts(e), c);
const nav = (label, count) => ({ key: 'vertex', cat: 'geometry', label, kind: 'nav', single: true, q: false, count, get: (e, c) => Math.min((c.vi | 0) + 1, count(e)) });
const segW = (k, label) => ({ key: k, cat: 'geometry', label, kind: 'num', unit: 'L', single: true, q: false, get: (e, c) => e.constantWidth || vtx(e, c)?.[k] || 0 });
/** Genel genişlik; parça genişlikleri farklıysa NaN */
export function globalWidth(e) {
  if (e.constantWidth) return e.constantWidth;
  let w = null;
  for (const v of pverts(e)) for (const x of [v.startWidth || 0, v.endWidth || 0]) { if (w == null) w = x; else if (Math.abs(x - w) > 1e-12) return NaN; }
  return w || e.startWidth || 0;
}
export function setGlobalWidth(e, v) {
  e.constantWidth = v;
  for (const p of [e, ...(e.vertices || [])]) { if (p.startWidth) p.startWidth = v; if (p.endWidth) p.endWidth = v; }
}
const closed = { key: 'closed', cat: 'misc', label: t('Kapalı'), kind: 'bool', get: (e) => (e.flag & 1) === 1, set: (e, v) => { e.flag = v ? (e.flag | 1) : (e.flag & ~1); } };
const ltgen = { key: 'ltgen', cat: 'misc', label: t('Çizgi tipi üretimi'), kind: 'bool', get: (e) => (e.flag & 128) === 128, set: (e, v) => { e.flag = v ? (e.flag | 128) : (e.flag & ~128); } };
const elev = (e) => (typeof e.elevation === 'object' ? e.elevation?.z : e.elevation) || 0;
const POLY = [
  nav(t('Köşe'), (e) => pverts(e).length), ...pt('vertex', t('Köşe'), vtx, { z: false, single: true, q: false }),
  segW('startWidth', t('Başlangıç parça genişliği')), segW('endWidth', t('Bitiş parça genişliği')),
  { key: 'width', cat: 'geometry', label: t('Genel genişlik'), kind: 'num', unit: 'L', get: globalWidth, set: setGlobalWidth, valid: nonNeg },
  { key: 'elevation', cat: 'geometry', label: t('Yükselti'), kind: 'num', unit: 'L', get: (e) => elev(wcsOf(e)), valid: fin,
    set: (e, v) => { normalizeOcs(e); if (e.elevation && typeof e.elevation === 'object') e.elevation.z = v; else e.elevation = v; } },
  areaF, { key: 'length', cat: 'geometry', label: t('Uzunluk'), kind: 'num', unit: 'L', get: (e) => entLength(e) ?? NaN }, closed, ltgen,
];
function len3(e) {
  const v = pverts(e);
  let L = 0;
  for (let i = 1; i < v.length + (e.flag & 1 ? 1 : 0); i++) { const a = v[i - 1], b = v[i % v.length]; L += Math.hypot(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0)); }
  return L;
}
const POLY3D = [
  nav(t('Köşe'), (e) => pverts(e).length), ...pt('vertex', t('Köşe'), vtx, { single: true, q: false }),
  { key: 'length', cat: 'geometry', label: t('Uzunluk'), kind: 'num', unit: 'L', get: len3 }, closed,
];

const major = (e) => Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y, e.majorAxisEndPoint.z || 0);
/** Elips parametresi ↔ gerçek açı (AutoCAD paleti gerçek açıyı gösterir); tur sayısı korunur */
const parToAng = (p, r) => { const a = Math.atan2(r * Math.sin(p), Math.cos(p)); return a + TAU * Math.round((p - a) / TAU); };
const angToPar = (a, r) => { const p = Math.atan2(Math.sin(a) / r, Math.cos(a)); return p + TAU * Math.round((a - p) / TAU); };
const ellAng = (k, label, def) => ({ key: k, cat: 'geometry', label, kind: 'num', unit: 'deg', get: (e) => parToAng(e[k] ?? def, e.axisRatio) * R2D, set: (e, v) => { e[k] = angToPar(v / R2D, e.axisRatio); }, valid: fin });
const ellPt = (k, def) => (e) => {
  const m = e.majorAxisEndPoint, p = e[k] ?? def, r = e.axisRatio * (flipped(e) ? -1 : 1), c = Math.cos(p), s = Math.sin(p);
  return { x: e.center.x + m.x * c - m.y * r * s, y: e.center.y + m.y * c + m.x * r * s, z: e.center.z || 0 };
};
const ELLIPSE = [
  ...pt('start', tc('özellik', 'Başlangıç'), ellPt('startAngle', 0), { ro: true }), ...pt('center', t('Merkez'), (e) => e.center), ...pt('end', tc('özellik', 'Bitiş'), ellPt('endAngle', TAU), { ro: true }),
  // büyük yarıçap değişince küçük yarıçap korunur (oran değişir); oran 1'i geçemez
  { key: 'majorR', cat: 'geometry', label: t('Büyük yarıçap'), kind: 'num', unit: 'L', get: major, valid: (v, e) => pos(v) && v >= major(e) * e.axisRatio * (1 - 1e-12),
    set: (e, v) => { const M = major(e), k = v / M, m = e.majorAxisEndPoint; e.axisRatio = Math.min(1, e.axisRatio / k); m.x *= k; m.y *= k; if (m.z) m.z *= k; } },
  { key: 'minorR', cat: 'geometry', label: t('Küçük yarıçap'), kind: 'num', unit: 'L', get: (e) => major(e) * e.axisRatio, set: (e, v) => { e.axisRatio = Math.min(1, v / major(e)); }, valid: (v, e) => pos(v) && v <= major(e) * (1 + 1e-12) },
  { key: 'ratio', cat: 'geometry', label: t('Yarıçap oranı'), kind: 'num', get: (e) => e.axisRatio, set: (e, v) => { e.axisRatio = v; }, valid: (v) => pos(v) && v <= 1 },
  ellAng('startAngle', t('Başlangıç açısı'), 0), ellAng('endAngle', t('Bitiş açısı'), TAU),
  ...vec('majorV', t('Büyük eksen vektörü'), (e) => { const M = major(e) || 1, m = e.majorAxisEndPoint; return { x: m.x / M, y: m.y / M, z: (m.z || 0) / M }; }), areaF, ...normal,
];

const spPts = (e) => (e.controlPoints?.length ? e.controlPoints : e.fitPoints) || [];
const SPLINE = [
  nav(t('Nokta'), (e) => spPts(e).length),
  // kontrol noktası düzenlenince uydurma noktaları geçersiz kalır ve atılır (AutoCAD)
  ...pt('point', t('Nokta'), (e, c) => pick(spPts(e), c), { z: false, single: true, q: false,
    put: (e, w, d, c) => { const p = pick(spPts(e), c); p.x = w[0]; p.y = w[1]; if (e.controlPoints?.length && e.fitPoints?.length) { e.fitPoints = []; e.numberOfFitPoints = 0; } } }),
  { key: 'nctrl', cat: 'misc', label: t('Kontrol noktası sayısı'), kind: 'int', get: (e) => e.controlPoints?.length || 0 },
  { key: 'nfit', cat: 'misc', label: t('Uydurma noktası sayısı'), kind: 'int', get: (e) => e.fitPoints?.length || 0 },
  { key: 'degree', cat: 'misc', label: t('Derece'), kind: 'int', get: (e) => e.degree || 3 },
  { key: 'closed', cat: 'misc', label: t('Kapalı'), kind: 'bool', get: (e) => (e.flag & 1) === 1 }, areaF,
];
const POINT = pt('pos', tc('özellik', 'Konum'), (e) => e.position);
const RAY = [...pt('base', t('Taban noktası'), (e) => e.firstPoint || e.basePoint || e.position), ...vec('dir', t('Yön vektörü'), (e) => e.unitDirection || e.direction)];
const corners = (e) => ['corner1', 'corner2', 'corner3', 'corner4'].map((k) => e[k]).filter(Boolean);
const SOLID2 = [nav(t('Köşe'), (e) => corners(e).length), ...pt('vertex', t('Köşe'), (e, c) => pick(corners(e), c), { single: true, q: false })];

// ------------------------------------------------------------------ yazı
const JUST = [['0,0', tc('hizalama', 'Sol')], ['1,0', t('Merkez')], ['2,0', tc('hizalama', 'Sağ')], ['3,0', t('Hizalı')], ['4,0', tc('özellik', 'Orta')], ['5,0', tc('özellik', 'Sığdır')],
  ['0,3', t('Üst sol')], ['1,3', t('Üst orta')], ['2,3', t('Üst sağ')], ['0,2', t('Orta sol')], ['1,2', t('Orta merkez')], ['2,2', t('Orta sağ')], ['0,1', t('Alt sol')], ['1,1', t('Alt orta')], ['2,1', t('Alt sağ')]];
const justKey = (e) => `${e.halign || 0},${e.valign || 0}`;
/** Yazının çizildiği nokta: hizalı yazıda hizalama noktası, sola dayalıda başlangıç noktası */
const textAnchor = (e) => ((e.halign || e.valign) && e.endPoint && (e.endPoint.x !== 0 || e.endPoint.y !== 0) ? e.endPoint : e.startPoint);
const TSTYLE = { key: 'tstyle', cat: 'text', label: t('Stil'), kind: 'tstyle', get: (e) => String(e.styleName || 'Standard').toUpperCase(), set: (e, v) => { e.styleName = v; } };
/** Yazı konumu alanları; hold(e): yazı alanlarını taşıyan nesne (öznitelik tanımında e.text olabilir) */
export const textPos = (hold) => pt('pos', tc('özellik', 'Konum'), (e) => textAnchor(hold(e)), moves);
const TEXT = [
  { key: 'contents', cat: 'text', label: t('İçerik'), kind: 'text', get: (e) => e.text ?? '', set: (e, v) => { e.text = v; } }, TSTYLE,
  { key: 'justify', cat: 'text', label: tc('özellik', 'Hizalama'), kind: 'enum', get: justKey, opts: (c, e) => JUST.filter(([k]) => !/^[35],/.test(k) || (e && justKey(e) === k)),
    // hizalama noktası yerinde kalır, yazı kayar (AutoCAD paleti)
    // aynı hizalama yeniden yazılırsa dokunulmaz: Hizalı / Sığdır iki noktayla tanımlıdır, tek noktaya indirmek yazıyı bozar
    set: (e, v) => { if (v === justKey(e)) return; const [ha, va] = v.split(',').map(Number), p = { ...textAnchor(e) }; e.halign = ha; e.valign = va; e.startPoint = p; e.endPoint = ha || va ? { ...p } : { x: 0, y: 0 }; } },
  { key: 'height', cat: 'text', label: t('Yükseklik'), kind: 'num', unit: 'L', get: (e) => e.textHeight, set: (e, v) => { e.textHeight = v; }, valid: pos },
  { key: 'rotation', cat: 'text', label: t('Dönme açısı'), kind: 'num', unit: 'deg', dir: true, get: (e, c) => deg360((e.rotation || 0) - c.ua), set: (e, v, c) => { e.rotation = v / R2D + c.ua; }, valid: fin },
  { key: 'widthFactor', cat: 'text', label: t('Genişlik faktörü'), kind: 'num', get: (e) => e.xScale || 1, set: (e, v) => { e.xScale = v; }, valid: pos },
  { key: 'oblique', cat: 'text', label: t('Eğiklik'), kind: 'num', unit: 'deg', get: (e) => (e.obliqueAngle || 0) * R2D, set: (e, v) => { e.obliqueAngle = v / R2D; }, valid: (v) => fin(v) && Math.abs(v) <= 85 },
  ...textPos((e) => e),
  { key: 'upside', cat: 'misc', label: t('Baş aşağı'), kind: 'bool', q: false, get: (e) => (e.generationFlag & 4) === 4 },
  { key: 'backward', cat: 'misc', label: t('Ters yazı'), kind: 'bool', q: false, get: (e) => (e.generationFlag & 2) === 2 },
];
const MJUST = [t('Üst sol'), t('Üst orta'), t('Üst sağ'), t('Orta sol'), t('Orta merkez'), t('Orta sağ'), t('Alt sol'), t('Alt orta'), t('Alt sağ')].map((l, i) => [i + 1, l]);
const hasDir = (e) => !!(e.direction && (e.direction.x || e.direction.y));
const MTEXT = [
  // biçim kodları (\f…; {…}) AutoCAD'deki gibi görünür: düzenleme biçimi bozmaz. qget: QSELECT düz metinle karşılaştırır
  { key: 'contents', cat: 'text', label: t('İçerik'), kind: 'mtext', get: (e) => String(e.text ?? '').replace(/\\P/g, '\n'), qget: (e) => cleanMText(e.text), set: (e, v) => { e.text = String(v).replace(/\r?\n/g, '\\P'); } }, TSTYLE,
  { key: 'justify', cat: 'text', label: tc('özellik', 'Hizalama'), kind: 'enum', get: (e) => e.attachmentPoint || 1, opts: () => MJUST, set: (e, v) => { e.attachmentPoint = v; } },
  { key: 'height', cat: 'text', label: t('Yükseklik'), kind: 'num', unit: 'L', get: (e) => e.textHeight, set: (e, v) => { e.textHeight = v; }, valid: pos },
  { key: 'rotation', cat: 'text', label: t('Dönme açısı'), kind: 'num', unit: 'deg', dir: true, valid: fin, get: (e, c) => deg360((hasDir(e) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0) - c.ua),
    set: (e, v, c) => { const a = v / R2D + c.ua; e.rotation = a; if (hasDir(e)) { e.direction.x = Math.cos(a); e.direction.y = Math.sin(a); } } },
  { key: 'lineSpacing', cat: 'text', label: t('Satır aralığı çarpanı'), kind: 'num', get: (e) => e.lineSpacing || 1, set: (e, v) => { e.lineSpacing = v; }, valid: (v) => v >= 0.25 && v <= 4 },
  { key: 'defWidth', cat: 'text', label: t('Tanımlı genişlik'), kind: 'num', unit: 'L', get: (e) => e.rectWidth || 0, set: (e, v) => { e.rectWidth = v; }, valid: nonNeg },
  ...pt('pos', tc('özellik', 'Konum'), (e) => e.insertionPoint, moves),
];

// ------------------------------------------------------------------ blok
const scaleF = (k, L) => ({ key: k, cat: 'geometry', label: t('Ölçek {k}', { k: L }), kind: 'num', get: (e) => e[k] ?? 1, set: (e, v) => setInsertAxisScale(e, k, v), valid: (v) => fin(v) && v !== 0 });
const attText = (a) => (a && typeof a.text === 'object' && a.text ? a.text : a || {});
/** Nesneye bağlı alanlar: görünürlük durumu (dinamik blok) ve öznitelikler */
function insertProps(e, c) {
  if (!e) return [];
  const out = [];
  const dyn = dynamicBlockKind(c?.doc, e.name); // Ü2.10a: AutoCAD dinamik bloğu (parametreler korunur, düzenlenmez)
  if (dyn) out.push({ key: 'dynblk', cat: 'misc', label: t('Dinamik blok'), kind: 'text', single: true, q: false, get: (x) => (dyn === 'instance' ? t('Evet ({name})', { name: x.name }) : t('Evet')) });
  const states = c?.doc?.blocks?.get(e.name)?._vis?.states;
  if (states?.length) out.push({ key: 'vis', cat: 'custom', label: t('Görünürlük'), kind: 'enum', single: true, q: false, get: (x) => x._state || states[0].name, set: (x, v) => { setBlockState(c.doc.blocks.get(e.name), x, v); }, opts: () => states.map((s) => [s.name, stateText(e.name, s.name)]) });
  (e.attribs || []).forEach((a, i) => out.push({ key: 'att' + i, cat: 'attr', label: a.tag || t('ÖZN{n}', { n: i + 1 }), kind: 'text', single: true, q: false, get: (x) => attText(x.attribs?.[i]).text || '', set: (x, v) => { attText(x.attribs[i]).text = v; } }));
  return out;
}
const INSERT = [
  ...pt('pos', tc('özellik', 'Konum'), (e) => e.insertionPoint, moves), scaleF('xScale', 'X'), scaleF('yScale', 'Y'), scaleF('zScale', 'Z'),
  { key: 'name', cat: 'misc', label: t('Ad'), kind: 'text', get: (e, c) => effectiveBlockName(c?.doc, e.name) || '' }, // Ü2.10a: dinamik blok örneğinde kaynak ad
  { key: 'rotation', cat: 'misc', label: t('Dönme açısı'), kind: 'num', unit: 'deg', dir: true, get: (e, c) => deg360((e.rotation || 0) - c.ua), set: (e, v, c) => setInsertRotation(e, v + c.ua * R2D), valid: fin },
  { key: 'cols', cat: 'misc', label: t('Sütun sayısı'), kind: 'int', get: (e) => e.columnCount || 1 }, { key: 'rows', cat: 'misc', label: t('Satır sayısı'), kind: 'int', get: (e) => e.rowCount || 1 },
  insertProps,
];

// ------------------------------------------------------------------ tarama
const isGrad = (e) => e.gradientFlag > 0;
const hKind = (e) => (isGrad(e) ? 'grad' : e.solidFill === 1 ? 'solid' : e.patternType === 0 ? 'user' : e.patternType === 2 ? 'custom' : 'pre');
const patterned = (e) => ['pre', 'custom'].includes(hKind(e));
/** Tanım çizgilerini desen orijini çevresinde döndürür (da, rad) ve ölçekler (k) */
export function turnDefLines(e, da, k) {
  const o = hatchOriginOf(e, [LIBRARY_PATTERNS]), ox = o?.x || 0, oy = o?.y || 0, ca = Math.cos(da) * k, sa = Math.sin(da) * k;
  const rot = (x, y) => ({ x: x * ca - y * sa, y: x * sa + y * ca });
  for (const L of e.definitionLines || []) {
    const b = rot((L.base?.x || 0) - ox, (L.base?.y || 0) - oy);
    L.base = { x: b.x + ox, y: b.y + oy };
    L.offset = rot(L.offset?.x || 0, L.offset?.y || 0);
    L.angle = (L.angle || 0) + da;
    if (L.dashLengths) L.dashLengths = L.dashLengths.map((v) => v * k);
  }
}
export function setHatchAngle(e, a) {
  if (isGrad(e)) { e.gradientRotation = a; return; }
  turnDefLines(e, a - (e.patternAngle || 0), 1); e.patternAngle = a;
}
export function setHatchScale(e, s) { turnDefLines(e, 0, s / (e.patternScale > 0 ? e.patternScale : 1)); e.patternScale = s; }
const GRAD_KEYS = ['gradientFlag', 'gradientName', 'gradientRotation', 'gradientDefinition', 'colorTint', 'gradientColorFlag', 'numberOfColors', 'gradientColors'];
export function setHatchPattern(e, name) {
  const p = findPattern(String(name).toUpperCase(), LIBRARY_PATTERNS);
  if (!p) return;
  const keep = patterned(e) && e.patternScale > 0, origin = hatchOriginOf(e, [LIBRARY_PATTERNS]); // kullanıcı tanımlı aralık ölçek değildir
  for (const k of [...GRAD_KEYS, 'patternDouble']) delete e[k];
  if (!keep) e.patternScale = 1;
  const solid = p.name === 'SOLID';
  Object.assign(e, { patternName: p.name, solidFill: solid ? 1 : 0, patternType: 1, definitionLines: solid ? [] : patternToDefLines(p, { scale: e.patternScale, angle: e.patternAngle || 0, origin }) });
  if (origin) e._hatchOrigin = origin; // başka programdan gelen orijin korunur
  e.numberOfDefinitionLines = e.definitionLines.length;
}
const hatchName = (e) => String((isGrad(e) ? e.gradientName : e.patternName) || '').toUpperCase();
const HATCH = [
  { key: 'htype', cat: 'pattern', label: t('Tür'), kind: 'enum', get: hKind, opts: () => [['pre', t('Öntanımlı')], ['user', t('Kullanıcı tanımlı')], ['custom', t('Özel')], ['solid', t('Dolu')], ['grad', t('Gradyan')]] },
  { key: 'pname', cat: 'pattern', label: t('Desen adı'), kind: 'enum', get: hatchName, set: setHatchPattern, valid: (v) => !!findPattern(String(v).toUpperCase(), LIBRARY_PATTERNS),
    opts: (c, e) => { const cur = e && hatchName(e), o = [...new Set([...BUILTIN_PATTERNS.keys(), ...LIBRARY_PATTERNS.keys()])].map((n) => [n, n]); if (cur && !o.some(([k]) => k === cur)) o.unshift([cur, cur]); return o; } },
  { key: 'pangle', cat: 'pattern', label: t('Açı'), kind: 'num', unit: 'deg', dir: true, get: (e, c) => (hKind(e) === 'solid' ? NaN : deg360((isGrad(e) ? e.gradientRotation || 0 : e.patternAngle || 0) - c.ua)), set: (e, v, c) => setHatchAngle(e, v / R2D + c.ua), valid: (v, e) => fin(v) && hKind(e) !== 'solid' },
  { key: 'pscale', cat: 'pattern', label: t('Ölçek'), kind: 'num', get: (e) => (patterned(e) ? e.patternScale || 1 : NaN), set: setHatchScale, valid: (v, e) => pos(v) && patterned(e) },
  { key: 'pspacing', cat: 'pattern', label: t('Aralık'), kind: 'num', unit: 'L', get: (e) => (hKind(e) === 'user' ? e.patternScale || 1 : NaN), set: setHatchScale, valid: (v, e) => pos(v) && hKind(e) === 'user' },
  { key: 'pdouble', cat: 'pattern', label: t('Çift'), kind: 'bool', get: (e) => (hKind(e) === 'user' ? !!e.patternDouble : NaN), valid: (v, e) => hKind(e) === 'user',
    set: (e, v) => { e.patternDouble = !!v; e.definitionLines = userDefLines({ spacing: e.patternScale, angle: e.patternAngle || 0, origin: hatchOriginOf(e), double: !!v }); e.numberOfDefinitionLines = e.definitionLines.length; } },
  { key: 'assoc', cat: 'pattern', label: t('İlişkili'), kind: 'bool', get: (e) => !!(e._hassoc || e.associativity === 1) },
  { key: 'island', cat: 'pattern', label: t('Ada algılama stili'), kind: 'enum', get: (e) => e.hatchStyle || 0, opts: () => [[0, t('Normal')], [1, tc('özellik', 'Dış')], [2, t('Yok say')]], set: (e, v) => { e.hatchStyle = v; } },
  { key: 'elevation', cat: 'geometry', label: t('Yükselti'), kind: 'num', unit: 'L', get: (e) => e.elevationPoint?.z || 0 }, areaF,
];

// ------------------------------------------------------------------ ölçü ve resim
// VoltCAD yerel ölçüsü düzenlenir; dosyadan gelen blok tabanlı ölçüde değerler bloktadır (NaN). Ölçü birimi
// registerEntityProps('DIMENSION', …) ile genişletir / değiştirir.
const dimOvr = (e, k, v) => { e._dovr = { ...(e._dovr || {}), [k]: v }; }; // yalnız bu ölçüde: stil yeniden uygulanınca kalır
const dimNum = (key, label, k, o = {}, dv = '') => ({ key, cat: 'dim', label, kind: 'num', unit: 'L', get: (e) => (e._native ? e[k] ?? 0 : NaN), set: (e, v) => { e[k] = v; if (dv) dimOvr(e, dv, v); }, valid: (v, e) => !!e._native && pos(v), ...o });
const DIMENSION = [
  { key: 'dimstyle', cat: 'misc', label: t('Ölçü stili'), kind: 'text', get: (e) => e.styleName || 'Standard' },
  dimNum('dimasz', t('Ok boyu'), '_dimAsz'), dimNum('dimtxt', t('Yazı yüksekliği'), '_dimTxt'),
  dimNum('dimdec', t('Duyarlık'), '_prec', { kind: 'int', unit: undefined, valid: (v, e) => !!e._native && Number.isInteger(v) && v >= 0 && v <= 8 }, 'DIMDEC'),
  dimNum('dimlfac', t('Uzunluk ölçeği'), '_lfac', { unit: undefined }, 'DIMLFAC'),
  { key: 'dimpost', cat: 'dim', label: t('Son ek'), kind: 'text', get: (e) => (e._native ? e._suffix || '' : NaN), set: (e, v) => { e._suffix = v; const x = String(e._dv?.DIMPOST || ''), post = x.includes('<>') ? x.slice(0, x.indexOf('<>') + 2) + v : v ? '<>' + v : ''; if (x) e._dv = { ...e._dv, DIMPOST: post }; dimOvr(e, 'DIMPOST', post); }, valid: (v, e) => !!e._native },
  { key: 'dimmeas', cat: 'dim', label: t('Ölçülen'), kind: 'num', get: (e) => { const v = e._native || fin(e.measurement) ? dimValue(e) : NaN; return v == null ? NaN : v; } }, // geometriden: dosyadan kalan measurement eskidir; açı derece
  { key: 'dimtext', cat: 'dim', label: t('Metin geçersiz kılma'), kind: 'text', get: (e) => (!e._native ? NaN : typeof e.text === 'string' && e.text !== '<>' ? e.text : ''), set: (e, v) => { e.text = v; }, valid: (v, e) => !!e._native },
];
const px = (v) => (v ? Math.hypot(v.x, v.y) : NaN);
const IMAGE = [
  { key: 'iname', cat: 'misc', label: t('Dosya'), kind: 'text', get: (e) => e._name || e._idef?.path || '' },
  { key: 'iwidth', cat: 'geometry', label: t('Genişlik'), kind: 'num', unit: 'L', get: (e) => px(e.uPixel) * (e.imageSize?.x || 0) },
  { key: 'iheight', cat: 'geometry', label: t('Yükseklik'), kind: 'num', unit: 'L', get: (e) => px(e.vPixel) * (e.imageSize?.y || 0) },
  { key: 'ipx', cat: 'geometry', label: t('Boyut (px)'), kind: 'text', q: false, get: (e) => `${e.imageSize?.x ?? 0} × ${e.imageSize?.y ?? 0}` },
  { key: 'iopacity', cat: 'misc', label: t('Soldurma (%)'), kind: 'num', q: false, get: (e) => (e._src ? Math.round((1 - (e._opacity ?? 0.6)) * 100) : NaN), set: (e, v) => { e._opacity = 1 - v / 100; }, valid: (v, e) => !!e._src && v >= 0 && v <= 95 },
  // Ü2.4: dosya başvurulu resim (0–100)
  ...[['ibright', t('Parlaklık'), 'brightness', 50], ['icontrast', t('Karşıtlık'), 'contrast', 50], ['ifade', t('Soldurma'), 'fade', 0]].map(([key, label, k, d]) => ({ key, cat: 'misc', label, kind: 'int', q: false, get: (e) => (e._src ? NaN : e[k] ?? d), set: (e, v) => { e[k] = v; }, valid: (v, e) => !e._src && Number.isInteger(v) && v >= 0 && v <= 100 })),
  { key: 'iclip', cat: 'misc', label: t('Kırpma'), kind: 'bool', q: false, get: (e) => (e._src ? NaN : !!e.clipping), set: (e, v) => { e.clipping = v ? 1 : 0; if (v) e.flags = (e.flags ?? 3) | 4; }, valid: (v, e) => !e._src },
  { key: 'iframe', cat: 'misc', label: t('Çerçeve'), kind: 'bool', q: false, get: (e) => (e._src ? e._frame !== false : NaN), set: (e, v) => { e._frame = v; }, valid: (v, e) => !!e._src },
  ...pt('pos', tc('özellik', 'Konum'), (e) => e.insertionPoint || e.position, moves),
];

const PDFU = [ // r6: src/raster/pdfunder.js
  ...IMAGE.filter((f) => /^(iname|iwidth|iheight|iclip|pos)/.test(f.key)),
  { key: 'upage', cat: 'misc', label: t('Sayfa'), kind: 'text', get: (e) => String(e._idef?.page ?? '') },
  ...[['ucontrast', t('Karşıtlık'), 'contrast', 100, 20, 100], ['ufade', t('Soldurma'), 'fade', 0, 0, 80]].map(([key, label, k, d, a, b]) => ({ key, cat: 'misc', label, kind: 'int', q: false, get: (e) => e[k] ?? d, set: (e, v) => { e[k] = v; }, valid: (v, e) => !!e.uPixel && Number.isInteger(v) && v >= a && v <= b })),
  ...[['umono', t('Tek renk'), 'mono'], ['ubg', t('Zemine uydur'), 'bg']].map(([key, label, k]) => ({ key, cat: 'misc', label, kind: 'bool', q: false, get: (e) => !!e._und?.[k], set: (e, v) => { e._und = { ...e._und, [k]: v ? 1 : 0 }; }, valid: (v, e) => !!e._und })),
];

const TYPES = {
  LINE, CIRCLE, ARC, LWPOLYLINE: POLY, POLYLINE2D: POLY, POLYLINE3D: POLY3D, ELLIPSE, SPLINE, POINT, RAY, XLINE: RAY,
  SOLID: SOLID2, TRACE: SOLID2, '3DFACE': SOLID2, TEXT, MTEXT, INSERT, HATCH, DIMENSION, IMAGE, PDFUNDERLAY: PDFU, REGION: [areaF],
};

/** Türün bütün alanları (genel + türe özgü + kayıtlı ekler); e: örnek nesne (öznitelik gibi nesneye bağlı alanlar için) */
export function defsFor(type, e = null, c = IDENT) {
  const out = new Map(GENERAL.map((f) => [f.key, f]));
  if (THICKNESS_TYPES.has(type)) out.set(THICKNESS.key, THICKNESS);
  out.set(MATERIAL.key, MATERIAL);
  const add = (f) => { if (typeof f === 'function') { for (const g of f(e, c) || []) add(g); } else out.set(f.key, f); };
  for (const f of TYPES[type] || []) add(f);
  for (const src of REG.get(type) || []) for (const f of [].concat(src)) add(f);
  return [...out.values()];
}
