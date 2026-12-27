// OVERKILL — yinelenen, örtüşen ve gereksiz geometriyi temizler (AutoCAD OVERKILL anlamı). Saf mantık, DOM yok.
//
// Algoritmalar JavaScript'te yeniden yazıldı (kod kopyalanmadı); fikir kaynakları:
//   - maker.js, packages/maker.js/src/core/simplify.ts (Microsoft, Apache-2.0): eş doğrultulu doğru parçalarını ve eş
//     merkezli/eş yarıçaplı yayları tek parçada birleştirme (taşıyıcı doğru / daire üzerinde aralık birleşimi).
//   - QCAD, src/core/math/RPolyline.cpp RPolyline::simplify (RibbonSoft, GPL-3.0-or-later): polyline içinde sıfır boylu
//     parçaları atma, eş doğrultulu ardışık doğru parçalarını ve aynı daireye ait ardışık yay parçalarını birleştirme.
//
// Girdi nesneleri DEĞİŞTİRİLMEZ; değişen nesneler için yeni nesne döner (kopyala-yaz).
//
// Seçenekler (AutoCAD "Delete Duplicate Objects" iletişim kutusu / -OVERKILL):
//   tol          tolerans (çizim birimi; AutoCAD varsayılanı 0.000001)
//   ignore       yok sayılan özellikler: color, layer, linetype, ltscale, lineweight, thickness, transparency, plotstyle, material
//   plines       polyline içindeki parçaları iyileştir (sıfır boylu/eş doğrultulu/eş daireli parça birleştirme; LINE/ARC'ı
//                kapsayan polyline parçası varsa LINE/ARC silinir)
//   ignoreWidths polyline parça genişliklerini yok say (genişliği farklı parçalar da birleştirilir)
//   noBreak      polyline'ları bölme: polyline'lar hiç değiştirilmez (yalnız birebir çift ya da sıfır boylu olanlar silinir)
//   overlap      kısmen örtüşen eş doğrultulu / eş merkezli nesneleri tek nesnede birleştir
//   endToEnd     uç uca eklenmiş eş doğrultulu / eş merkezli nesneleri tek nesnede birleştir
//   contained    başka nesnenin tamamen içinde kalan eş doğrultulu / eş merkezli nesneyi sil (AutoCAD'de her zaman açık)
import { normalizeOcs } from './document.js';
import { t, tn, N_, tc } from './i18n.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;

/** Yok sayılabilir özellikler (AutoCAD OVERKILL "Ignore object property") */
export const IGNORE_PROPS = [
  { key: 'color', label: t('Renk') },
  { key: 'layer', label: t('Katman') },
  { key: 'linetype', label: t('Çizgi tipi') },
  { key: 'ltscale', label: t('Çizgi tipi ölçeği') },
  { key: 'lineweight', label: t('Çizgi kalınlığı') },
  { key: 'thickness', label: tc('özellik', 'Kalınlık') },
  { key: 'transparency', label: t('Saydamlık') },
  { key: 'plotstyle', label: t('Çizim stili') },
  { key: 'material', label: 'Malzeme' },
];

export const OVERKILL_DEFAULTS = Object.freeze({
  tol: 1e-6, ignore: [], plines: true, ignoreWidths: false, noBreak: false, overlap: true, endToEnd: false, contained: true,
});

/** Seçenekleri doğrular / tamamlar */
export function normalizeOverkillOptions(o = {}) {
  const r = { ...OVERKILL_DEFAULTS, ...o };
  const t = Number(r.tol);
  r.tol = Number.isFinite(t) && t >= 0 ? t : OVERKILL_DEFAULTS.tol;
  const keys = new Set(IGNORE_PROPS.map((p) => p.key));
  r.ignore = [...new Set([].concat(r.ignore || []).map((s) => String(s).toLowerCase()).filter((s) => keys.has(s)))];
  for (const k of ['plines', 'ignoreWidths', 'noBreak', 'overlap', 'endToEnd', 'contained']) r[k] = !!r[k];
  return r;
}

/** Sayaç etiketleri (rapor): Türkçe kaynak (N_) — kullanıldığı yerde t() (arayüz) ya da tOut() (CSV) */
export const OVERKILL_COUNT_LABELS = {
  zero: N_('Sıfır uzunluklu / bozuk nesne silindi'),
  duplicate: N_('Yinelenen (çift) nesne silindi'),
  contained: N_('Başka nesnenin içinde kalan nesne silindi'),
  merged: N_('Örtüşen / uç uca nesne birleştirildi (silinen)'),
  extended: N_('Birleştirmede uzatılan nesne'),
  plineVerts: N_('Polyline: gereksiz köşe kaldırıldı'),
  plines: N_('Polyline: iyileştirilen nesne'),
};

// ---------------------------------------------------------------- özellik anahtarı
const ltNorm = (s) => { const u = String(s ?? '').toUpperCase(); return u === '' || u === 'BYLAYER' ? 'BYLAYER' : u; };
function colorKey(e) {
  const ci = e.colorIndex ?? 256;
  if ((ci === 257 || !(ci >= 0 && ci <= 256)) && e.color != null) return `rgb${e.color}`;
  return `aci${ci}`;
}
/** Karşılaştırmaya giren (yok sayılmayan) özelliklerin imzası */
export function propKey(e, ignore = new Set()) {
  const ig = ignore instanceof Set ? ignore : new Set(ignore);
  const p = [];
  if (!ig.has('layer')) p.push('L' + String(e.layer ?? '0').toUpperCase());
  if (!ig.has('color')) p.push('C' + colorKey(e));
  if (!ig.has('linetype')) p.push('T' + ltNorm(e.lineType));
  if (!ig.has('ltscale')) p.push('S' + (e.lineTypeScale ?? 1));
  if (!ig.has('lineweight')) p.push('W' + (e.lineweight ?? -1));
  if (!ig.has('thickness')) p.push('H' + (e.thickness || 0));
  if (!ig.has('transparency')) p.push('A' + (e.transparency ?? ''));
  if (!ig.has('plotstyle')) p.push('P' + (e.plotStyleName ?? e.plotStyle ?? e.plotStyleHandle ?? ''));
  if (!ig.has('material')) p.push('M' + (e.materialName ?? e.material ?? e.materialHandle ?? ''));
  return p.join('|');
}

/** Geometri karşılaştırmasında atlanan alanlar (özellikler propKey ile, kimlikler hiç karşılaştırılmaz) */
const META_KEYS = new Set(['handle', 'uid', 'ownerHandle', 'ownerBlockRecordSoftId', 'ownerDictionarySoftId', 'ownerDictionaryHardId',
  'reactors', 'xdata', 'extensionDictionary', 'isInPaperSpace', 'ownerSoftId']);
const PROP_KEYS = new Set(['layer', 'colorIndex', 'color', '_hex', 'colorName', 'lineType', 'lineTypeScale', 'lineweight', 'thickness',
  'transparency', 'plotStyleName', 'plotStyle', 'plotStyleHandle', 'materialName', 'material', 'materialHandle']);

/** Dosyadan gelen kimlik ve geçiş kayıtları: yinelenen nesnelerde de farklıdır, veri imzasına girmez */
const FILE_KEYS = new Set(['_pass', '_vcx', '_dwgRaw', '_srcUid', '_seq', '_bh', '_native']);
/** VoltCAD verisinin imzası (alan sırası önemsiz): oda, açıklık, devre, alan kimliği… farklıysa nesneler birbirinin yinelemesi değildir */
export function dataKey(e) {
  const sort = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : Array.isArray(v) ? v.map(sort) : v);
  const ks = Object.keys(e).filter((k) => k[0] === '_' && e[k] != null && !PROP_KEYS.has(k) && !FILE_KEYS.has(k)).sort();
  return ks.length ? '|D' + JSON.stringify(ks.map((k) => [k, sort(e[k])])) : '';
}
/** Oda modelinin parçası (sınır, açıklık, engel, hesap yüzeyi): yalnız birebir yinelemesi silinir, başkasıyla birleştirilmez */
export const isRoomPart = (e) => !!(e._room || e._roomop || e._roomob || e._calcsurf);

/** Toleranslı derin eşitlik (sayılar |a−b| ≤ tol; tanımsız = yok) */
export function deepEqualTol(a, b, tol, top = true) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqualTol(a[i], b[i], tol, false)) return false;
    return true;
  }
  const skip = (k) => META_KEYS.has(k) || (top && PROP_KEYS.has(k));
  const ks = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of ks) { if (skip(k)) continue; if (!deepEqualTol(a[k], b[k], tol, false)) return false; }
  return true;
}

const REP_KEYS = ['insertionPoint', 'position', 'startPoint', 'center', 'definitionPoint', 'corner1', 'firstPoint', 'basePoint', 'location', 'textPoint'];
/** Nesnenin temsilci noktası (çift arama kovaları için; aynı nesnelerde aynı alandan) */
function repPoint(e) {
  for (const k of REP_KEYS) { const p = e[k]; if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return [p.x, p.y]; }
  for (const k of ['vertices', 'controlPoints', 'fitPoints']) { const p = e[k]?.[0]; if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return [p.x, p.y]; }
  let found = null;
  const walk = (o, d) => {
    if (found || !o || typeof o !== 'object' || d > 6) return;
    if (Number.isFinite(o.x) && Number.isFinite(o.y)) { found = [o.x, o.y]; return; }
    for (const k of Object.keys(o)) { if (META_KEYS.has(k)) continue; walk(o[k], d + 1); if (found) return; }
  };
  walk(e, 0);
  return found || [0, 0];
}

// ---------------------------------------------------------------- bozuk (sıfır boylu) nesne
const fin = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
/** Sıfır uzunluklu / bozuk nesne mi (tolerans içinde): LINE, ARC, CIRCLE, LWPOLYLINE, ELLIPSE, SPLINE, SOLID */
export function isDegenerate(e, tol = 1e-6) {
  switch (e?.type) {
    case 'LINE': return !fin(e.startPoint) || !fin(e.endPoint) || (Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y) <= tol && Math.abs((e.endPoint.z || 0) - (e.startPoint.z || 0)) <= tol);
    case 'CIRCLE': return !(e.radius > tol);
    case 'ARC': { if (!(e.radius > tol)) return true; let sw = e.endAngle - e.startAngle; if (!Number.isFinite(sw)) return true; sw = norm(sw); if (sw < 1e-15) sw = TAU; return sw * e.radius <= tol; }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16));
      if (v.length < 2) return true;
      const x0 = v[0].x, y0 = v[0].y;
      return v.every((q) => Math.hypot(q.x - x0, q.y - y0) <= tol);
    }
    case 'ELLIPSE': return !(Math.hypot(e.majorAxisEndPoint?.x || 0, e.majorAxisEndPoint?.y || 0) > tol) || !(e.axisRatio > 0);
    case 'SPLINE': {
      const p = (e.controlPoints?.length ? e.controlPoints : e.fitPoints) || [];
      if (p.length < 2) return true;
      return p.every((q) => Math.hypot(q.x - p[0].x, q.y - p[0].y) <= tol);
    }
    case 'SOLID': case 'TRACE': {
      const c = [e.corner1, e.corner2, e.corner3, e.corner4].filter(fin);
      if (c.length < 3) return true;
      return c.every((q) => Math.hypot(q.x - c[0].x, q.y - c[0].y) <= tol);
    }
    default: return false;
  }
}

// ---------------------------------------------------------------- birleşim kümesi
function uf(n) {
  const p = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; };
  return { find, union: (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) p[b] = a; else p[a] = b; } } };
}

/** x'e göre sıralı tarama ile aday çiftler: boxes [{x0,y0,x1,y1}], fn(i,j) */
function sweepPairs(boxes, tol, fn) {
  const idx = boxes.map((_, i) => i).sort((a, b) => boxes[a].x0 - boxes[b].x0);
  const active = [];
  for (const i of idx) {
    const b = boxes[i];
    let w = 0;
    for (let k = 0; k < active.length; k++) {
      const j = active[k], c = boxes[j];
      if (c.x1 + tol < b.x0) continue; // artık etkin değil
      active[w++] = j;
      if (c.y1 + tol < b.y0 || b.y1 + tol < c.y0) continue;
      fn(j, i);
    }
    active.length = w;
    active.push(i);
  }
}

/**
 * Eş doğrultulu olabilecek doğru parçası çiftleri (L: [{a:[x,y], b:[x,y]}]), fn(i, j) her çift için bir kez, (i<j) sırasıyla.
 * Uzun, birbirine paralel geometri (patlatılmış tarama, uzun ızgara çizgileri) eksene hizalı kutularda O(n²) aday üretir;
 * bu yüzden önce doğrultu açısına göre kovalanır (her parça, açısının tolerans belirsizliği asin(2·tol/boy) kadar komşu
 * kovaya da girer), kova içinde koordinatlar kovanın ortalama doğrultusuna döndürülür ve tarama DİK eksende yapılır:
 * paralel ama ayrık taşıyıcılar dik eksende ayrıştığından aday sayısı ~O(n log n + gerçek çift) olur.
 */
function linePairs(L, tol, fn) {
  const n = L.length;
  if (n < 2) return;
  const th = new Float64Array(n), u = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = L[i].b[0] - L[i].a[0], dy = L[i].b[1] - L[i].a[1], len = Math.hypot(dx, dy);
    let t = Math.atan2(dy, dx); if (t < 0) t += Math.PI; if (t >= Math.PI) t -= Math.PI;
    th[i] = t;
    u[i] = len > 2 * tol ? Math.asin(Math.min(1, (2 * tol) / len)) + 1e-9 : Math.PI / 2;
  }
  // kova sayısı: toplam ekleme ~8n'i aşmasın (çok kısa parçalar çok kovaya girer)
  let B = 1024, span;
  const spanOf = (i, d) => Math.min(B, Math.floor((th[i] + u[i]) / d) - Math.floor((th[i] - u[i]) / d) + 1);
  for (;;) { const d = Math.PI / B; span = 0; for (let i = 0; i < n; i++) span += spanOf(i, d); if (span <= 8 * n || B <= 8) break; B >>= 1; }
  const d = Math.PI / B;
  const buckets = new Map();
  for (let i = 0; i < n; i++) {
    const k0 = Math.floor((th[i] - u[i]) / d), k1 = k0 + spanOf(i, d) - 1;
    for (let k = k0; k <= k1; k++) { const kk = ((k % B) + B) % B; let a = buckets.get(kk); if (!a) buckets.set(kk, (a = [])); a.push(i); }
  }
  const seen = new Set();
  const pairs = [];
  const ttol = 2 * tol + 1e-12;
  for (const mem of buckets.values()) {
    if (mem.length < 2) continue;
    let s2 = 0, c2 = 0;
    for (const i of mem) { s2 += Math.sin(2 * th[i]); c2 += Math.cos(2 * th[i]); }
    const phi = Math.atan2(s2, c2) / 2, cs = Math.cos(phi), sn = Math.sin(phi);
    // döndürülmüş çerçeve: x' = doğrultu boyunca, y' = dik
    const boxes = mem.map((i) => {
      const p = L[i].a, q = L[i].b;
      const pa = p[0] * cs + p[1] * sn, qa = q[0] * cs + q[1] * sn, pp = -p[0] * sn + p[1] * cs, qp = -q[0] * sn + q[1] * cs;
      return { x0: Math.min(pa, qa), x1: Math.max(pa, qa), y0: Math.min(pp, qp), y1: Math.max(pp, qp) };
    });
    // dik eksende (y') tolerans içinde zincirlenen şeritler; her şerit içinde doğrultu boyunca (x') tarama.
    // Ayrık paralel taşıyıcılar ayrı şeritlere düşer; aynı taşıyıcıdaki çok sayıda parça x' boyunca sıralı taranır.
    const byY = boxes.map((_, k) => k).sort((p, q) => boxes[p].y0 - boxes[q].y0);
    const emit = (x, y) => {
      let i = mem[x], j = mem[y]; if (i > j) [i, j] = [j, i];
      const key = i * n + j;
      if (seen.has(key)) return;
      seen.add(key); pairs.push(i, j);
    };
    const flush = (strip) => {
      if (strip.length < 2) return;
      sweepPairs(strip.map((k) => boxes[k]), ttol, (x, y) => emit(strip[x], strip[y]));
    };
    let strip = [], top = -Infinity;
    for (const k of byY) {
      if (strip.length && boxes[k].y0 > top + ttol) { flush(strip); strip = []; top = -Infinity; }
      strip.push(k); if (boxes[k].y1 > top) top = boxes[k].y1;
    }
    flush(strip);
  }
  const order = Array.from({ length: pairs.length / 2 }, (_, k) => k).sort((p, q) => (pairs[2 * p] - pairs[2 * q]) || (pairs[2 * p + 1] - pairs[2 * q + 1]));
  for (const k of order) fn(pairs[2 * k], pairs[2 * k + 1]);
}

// ---------------------------------------------------------------- polyline yardımcıları
const bulgeArc = (p, q, b) => {
  const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
  if (ch < 1e-300) return null;
  const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
  const cx = (p.x + q.x) / 2 - (h * dy) / ch, cy = (p.y + q.y) / 2 + (h * dx) / ch;
  return { c: [cx, cy], r: Math.abs(r), a0: Math.atan2(p.y - cy, p.x - cx), sw: th };
};
const wOf = (v) => [v.startWidth || 0, v.endWidth || 0];

/**
 * Polyline sadeleştirme (QCAD RPolyline::simplify fikri): sıfır boylu parçalar, eş doğrultulu ardışık doğru parçaları
 * (ara köşe taşıyıcı doğruya tol içinde ve geri dönüşsüz), aynı daireye ait aynı yönlü ardışık yay parçaları birleşir.
 * @returns {{vertices, closed, removed}} — removed: kaldırılan köşe sayısı
 */
export function simplifyPolylineVertices(vertices, closed, tol = 1e-6, { ignoreWidths = false } = {}) {
  let v = vertices.map((q) => ({ ...q, bulge: Number.isFinite(q.bulge) ? q.bulge : 0 }));
  const n0 = v.length;
  const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
  // 1) sıfır boylu parçalar: ardışık çakışan köşeler (ilk köşenin konumu, sonrakinin çıkış parçası korunur)
  const out = [];
  for (const q of v) {
    const last = out[out.length - 1];
    if (last && same(last, q)) { last.bulge = q.bulge; if (!ignoreWidths) { last.startWidth = q.startWidth; last.endWidth = q.endWidth; } continue; }
    out.push(q);
  }
  v = out;
  if (closed && v.length > 1 && same(v[0], v[v.length - 1])) v.pop();
  const wEq = (a, b) => ignoreWidths || (wOf(a)[0] === wOf(b)[0] && wOf(a)[1] === wOf(b)[1] && wOf(a)[0] === wOf(a)[1]);
  // köşe i (önceki i-1, sonraki i+1) kaldırılabilir mi
  const removable = (arr, i, cyc) => {
    const m = arr.length;
    if (m < 3) return false;
    if (!cyc && (i === 0 || i === m - 1)) return false;
    const A = arr[(i - 1 + m) % m], B = arr[i], C = arr[(i + 1) % m];
    if (!wEq(A, B)) return false;
    const bA = A.bulge || 0, bB = B.bulge || 0;
    if (Math.abs(bA) < 1e-12 && Math.abs(bB) < 1e-12) {
      const dx = C.x - A.x, dy = C.y - A.y, L = Math.hypot(dx, dy);
      if (L <= tol) return false;
      const t = ((B.x - A.x) * dx + (B.y - A.y) * dy) / (L * L);
      const d = Math.abs((B.x - A.x) * dy - (B.y - A.y) * dx) / L;
      return d <= tol && t > 0 && t < 1;
    }
    if (Math.abs(bA) < 1e-12 || Math.abs(bB) < 1e-12 || Math.sign(bA) !== Math.sign(bB)) return false;
    const p = bulgeArc(A, B, bA), q = bulgeArc(B, C, bB);
    if (!p || !q) return false;
    if (Math.hypot(p.c[0] - q.c[0], p.c[1] - q.c[1]) > tol || Math.abs(p.r - q.r) > tol) return false;
    return Math.abs(p.sw + q.sw) < TAU - 1e-6;
  };
  // her köşe için, onunla sonraki köşe arasında önceden kaldırılmış köşeler (tol denetimi birikmesin: DP benzeri)
  const gone = new WeakMap();
  const chordOk = (arr, i) => {
    const m = arr.length, A = arr[(i - 1 + m) % m], B = arr[i], C = arr[(i + 1) % m];
    if (Math.abs(A.bulge || 0) >= 1e-12) return true; // yay: aynı daire denetimi yeterli
    const dx = C.x - A.x, dy = C.y - A.y, L = Math.hypot(dx, dy);
    const pts = [...(gone.get(A) || []), B, ...(gone.get(B) || [])];
    for (const P of pts) {
      if (Math.abs((P.x - A.x) * dy - (P.y - A.y) * dx) / L > tol) return false;
      const t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / (L * L);
      if (!(t > 0 && t < 1)) return false;
    }
    return true;
  };
  const merge = (arr, i) => {
    const m = arr.length, A = arr[(i - 1 + m) % m], B = arr[i];
    if (Math.abs(A.bulge || 0) >= 1e-12) A.bulge = Math.tan(Math.atan(A.bulge) + Math.atan(B.bulge));
    else gone.set(A, [...(gone.get(A) || []), { x: B.x, y: B.y }, ...(gone.get(B) || [])]);
    if (ignoreWidths && B.endWidth !== undefined) A.endWidth = B.endWidth;
    arr.splice(i, 1);
  };
  // 2) eş doğrultulu / aynı daireli ara köşeler
  if (!closed) {
    for (let i = 1; i < v.length - 1;) {
      if (removable(v, i, false) && chordOk(v, i)) merge(v, i); else i++;
    }
  } else {
    // kapalı: başlangıç köşesi de kaldırılabilir (başlangıç sonraki köşeye kayar)
    for (let i = 0, guard = 0; v.length >= 3 && i < v.length && guard < 4 * n0 + 8; guard++) {
      if (removable(v, i, true) && chordOk(v, i)) { merge(v, i); if (i > 0) i--; } else i++;
    }
  }
  return { vertices: v, closed, removed: n0 - v.length };
}

/** Polyline nesnesini sadeleştirir (yeni nesne ya da değişmediyse null) */
export function simplifyPolyline(e, tol = 1e-6, opts = {}) {
  const raw = e.vertices || [];
  if (raw.some((q) => q.flag & 16) || e.type === 'POLYLINE3D' || e._room?.wr) return null; // eğri uydurulmuş / 3B polyline, duvar başına ρ'lu oda (köşe = duvar): dokunulmaz
  if (isRoomPart(e) && raw.some((q) => q.bulge)) return null; // yaylı oda / yüzey: yay köşeleri kiriş sıklığını (hesap alanını) belirler, daire 2 köşeye inince oda sayılmazdı
  const closed = (e.flag & 1) === 1;
  const r = simplifyPolylineVertices(raw, closed, tol, opts);
  if (!r.removed) return null;
  const n = clone(e);
  n.vertices = r.vertices.map((q) => ({ ...q }));
  if (n.vertices.length < 2) return null;
  return { e: n, removed: r.removed };
}

// ---------------------------------------------------------------- polyline eşitliği (yön / başlangıç bağımsız)
function polyEq(a, b, tol, ignoreWidths) {
  const ca = (a.flag & 1) === 1, cb = (b.flag & 1) === 1;
  if (ca !== cb) return false;
  const va = (a.vertices || []).filter((q) => !(q.flag & 16)), vb = (b.vertices || []).filter((q) => !(q.flag & 16));
  const n = va.length;
  if (n !== vb.length || !n) return false;
  if (Math.abs((a.elevation || 0) - (b.elevation || 0)) > tol) return false;
  if (!ignoreWidths && Math.abs((a.constantWidth || 0) - (b.constantWidth || 0)) > tol) return false;
  const segs = ca ? n : n - 1;
  const bt = Math.max(tol, 1e-9);
  const vEq = (p, q) => Math.abs(p.x - q.x) <= tol && Math.abs(p.y - q.y) <= tol;
  const tryMap = (map, rev) => {
    for (let i = 0; i < n; i++) if (!vEq(va[i], vb[map(i)])) return false;
    for (let i = 0; i < segs; i++) {
      // a'nın i→i+1 parçası; b'de karşılığı
      const ba = va[i].bulge || 0;
      const bb = rev ? -(vb[map(i + 1 === n ? 0 : i + 1)].bulge || 0) : vb[map(i)].bulge || 0;
      if (Math.abs(ba - bb) > bt) return false;
      if (!ignoreWidths) {
        const wa = wOf(va[i]), wbv = rev ? wOf(vb[map(i + 1 === n ? 0 : i + 1)]).reverse() : wOf(vb[map(i)]);
        if (Math.abs(wa[0] - wbv[0]) > tol || Math.abs(wa[1] - wbv[1]) > tol) return false;
      }
    }
    return true;
  };
  const shifts = ca ? n : 1;
  for (let k = 0; k < shifts; k++) {
    if (tryMap((i) => (i + k) % n, false)) return true;
    if (tryMap((i) => ((ca ? k - i : n - 1 - i) % n + n) % n, true)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- ana işlem
/**
 * @param {{key:any, e:object}[]} list  çizim sırasında nesneler (key: kimlik)
 * @returns {{del:any[], mod:Map, counts:object, details:object[]}}
 *   del: silinecek anahtarlar; mod: anahtar → yeni nesne (aynı kimlikte güncellenir); details: [{key, fix, type}]
 */
export function overkillEntities(list, opts = {}) {
  const o = normalizeOverkillOptions(opts);
  const tol = o.tol, ig = new Set(o.ignore);
  const counts = { zero: 0, duplicate: 0, contained: 0, merged: 0, extended: 0, plineVerts: 0, plines: 0 };
  const details = [];
  const del = new Set();
  const mod = new Map();
  const note = (key, fix, e) => details.push({ key, fix, type: e?.type, layer: e?.layer });
  const kill = (key, fix, e) => { if (del.has(key)) return; del.add(key); mod.delete(key); counts[fix]++; note(key, fix, e); };
  const cur = (it) => mod.get(it.key) || it.e;

  // 1) bozuk nesneler
  const live = [];
  list.forEach((it, order) => {
    if (!it?.e) return;
    if (isDegenerate(it.e, tol)) { kill(it.key, 'zero', it.e); return; }
    live.push({ ...it, order });
  });

  // 2) polyline iyileştirme
  if (o.plines && !o.noBreak) {
    for (const it of live) {
      if (it.e.type !== 'LWPOLYLINE' && it.e.type !== 'POLYLINE2D') continue;
      const r = simplifyPolyline(it.e, tol, { ignoreWidths: o.ignoreWidths });
      if (!r) continue;
      mod.set(it.key, r.e);
      counts.plineVerts += r.removed; counts.plines++;
      note(it.key, 'plines', it.e);
    }
  }

  // gruplar: türe göre
  const lines = [], arcs = [], polys = [], others = [];
  for (const it of live) {
    const e0 = cur(it);
    const t = e0.type;
    if (t === 'LINE' || t === 'ARC' || t === 'CIRCLE' || t === 'LWPOLYLINE' || t === 'POLYLINE2D') {
      const e = clone(e0); normalizeOcs(e);
      const ext = e.extrusionDirection;
      const flat = !ext || (Math.abs(ext.x || 0) < 1e-12 && Math.abs(ext.y || 0) < 1e-12 && ext.z > 0);
      if (!flat) { others.push(it); continue; }
      const pk = propKey(e, ig) + dataKey(e._calcsurf?.rm ? { ...e, _calcsurf: { ...e._calcsurf, rm: undefined } } : e); // oda bağı: 5. adımda
      if (t === 'LINE') {
        const z0 = e.startPoint.z || 0, z1 = e.endPoint.z || 0;
        if (Math.abs(z0 - z1) > tol) { others.push(it); continue; }
        lines.push({ it, e, pk: pk + '|z' + Math.round(z0 / Math.max(tol, 1e-12)), a: [e.startPoint.x, e.startPoint.y], b: [e.endPoint.x, e.endPoint.y], z: z0, solo: isRoomPart(e) });
      } else if (t === 'ARC' || t === 'CIRCLE') {
        const z = e.center.z || 0;
        const c = [e.center.x, e.center.y], r = e.radius;
        const rec = { it, e, pk: pk + '|z' + Math.round(z / Math.max(tol, 1e-12)), c, r, circle: t === 'CIRCLE' };
        if (t === 'ARC') { let sw = norm(e.endAngle - e.startAngle); if (sw < 1e-15) sw = TAU; rec.s = norm(e.startAngle); rec.w = sw; } else { rec.s = 0; rec.w = TAU; }
        arcs.push(rec);
      } else {
        polys.push({ it, e, pk: pk + '|z' + Math.round((e.elevation || 0) / Math.max(tol, 1e-12)) });
      }
    } else others.push(it);
  }

  // polyline parçaları: LINE/ARC'ı kapsayabilen sabit üyeler (polyline bölünmez)
  const fixedSegs = [], fixedArcs = [];
  if (o.plines && o.contained) {
    for (const P of polys) {
      if (del.has(P.it.key)) continue;
      const v = (P.e.vertices || []).filter((q) => !(q.flag & 16));
      const closed = (P.e.flag & 1) === 1, segs = closed ? v.length : v.length - 1;
      for (let i = 0; i < segs; i++) {
        const p = v[i], q = v[(i + 1) % v.length], b = p.bulge || 0;
        if (Math.hypot(q.x - p.x, q.y - p.y) <= tol) continue;
        if (Math.abs(b) < 1e-12) fixedSegs.push({ fixed: true, pk: null, P, a: [p.x, p.y], b: [q.x, q.y] });
        else { const A = bulgeArc(p, q, b); if (A) fixedArcs.push({ fixed: true, P, c: A.c, r: A.r, s: norm(A.sw >= 0 ? A.a0 : A.a0 + A.sw), w: Math.abs(A.sw) }); }
      }
    }
  }

  // 3) eş doğrultulu doğrular (maker.js simplify: taşıyıcı doğru üzerinde aralık birleşimi)
  processLines(lines, fixedSegs, o, { kill, mod, counts, note });
  // 4) eş merkezli yay / daireler
  processArcs(arcs, fixedArcs, o, { kill, mod, counts, note });
  // 5) çift polyline
  const pb = polys.filter((P) => !del.has(P.it.key)).map((P) => {
    const v = P.e.vertices || [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of v) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
    return { x0, y0, x1, y1 };
  });
  const pl = polys.filter((P) => !del.has(P.it.key));
  const twin = new Map(), wait = []; // silinen yinelenen oda → kalan oda; odaları farklı eş yüzeyler
  const keeper = (u) => { while (twin.has(u)) u = twin.get(u); return u; };
  // çift adayı: kutu köşeleri tol içinde eşit olmalı → tarama sol-alt köşe noktasında (iç içe büyük kutular O(n²) olmasın)
  sweepPairs(pb.map((b) => ({ x0: b.x0, x1: b.x0, y0: b.y0, y1: b.y0 })), tol, (i, j) => {
    const A = pl[i], B = pl[j];
    if (del.has(A.it.key) || del.has(B.it.key) || A.pk !== B.pk) return;
    if (Math.abs(pb[i].x0 - pb[j].x0) > tol || Math.abs(pb[i].y0 - pb[j].y0) > tol || Math.abs(pb[i].x1 - pb[j].x1) > tol || Math.abs(pb[i].y1 - pb[j].y1) > tol) return;
    if (!polyEq(A.e, B.e, tol, o.ignoreWidths)) return;
    const [first, later] = A.it.order > B.it.order ? [B, A] : [A, B];
    if (A.e._calcsurf?.rm !== B.e._calcsurf?.rm) { wait.push([first, later]); return; }
    if (later.e._room && later.e.uid && first.e.uid && later.e.uid !== first.e.uid) twin.set(later.e.uid, first.e.uid);
    kill(later.it.key, 'duplicate', later.e);
  });
  // yüzey ancak odası da yineleme olarak silindiyse yinelemedir; kalan yüzey kalan odaya bağlanır
  for (const [A, B] of wait) if (!del.has(A.it.key) && !del.has(B.it.key) && keeper(A.e._calcsurf.rm) === keeper(B.e._calcsurf.rm)) kill(B.it.key, 'duplicate', B.e);
  if (twin.size) for (const P of pl) {
    const rm = P.e._calcsurf?.rm;
    if (!twin.has(rm) || del.has(P.it.key)) continue;
    const e = clone(cur(P.it)); e._calcsurf.rm = keeper(rm); mod.set(P.it.key, e);
  }

  // 6) diğer türler: toleranslı birebir çift
  const ob = others.filter((it) => !del.has(it.key)).map((it) => {
    const e = cur(it); const [x, y] = repPoint(e);
    return { it, e, pk: e.type + '#' + propKey(e, ig), x0: x, y0: y, x1: x, y1: y };
  });
  sweepPairs(ob, tol, (i, j) => {
    const A = ob[i], B = ob[j];
    if (A.pk !== B.pk || del.has(A.it.key) || del.has(B.it.key)) return;
    if (!deepEqualTol(A.e, B.e, tol)) return;
    const later = A.it.order > B.it.order ? A : B;
    kill(later.it.key, 'duplicate', later.e);
  });

  return { del: [...del], mod, counts, details };
}

// ---------------------------------------------------------------- doğrular
function processLines(lines, fixedSegs, o, ctx) {
  const { tol } = o;
  const all = [...lines, ...fixedSegs.map((f) => ({ ...f, pk: f.P.pk }))];
  if (!all.length) return;
  const len = (L) => Math.hypot(L.b[0] - L.a[0], L.b[1] - L.a[1]);
  const rel = [];
  linePairs(all, tol, (i, j) => {
    const A = all[i], B = all[j];
    if (A.pk !== B.pk || (A.fixed && B.fixed)) return;
    const la = len(A), lb = len(B);
    const R = la >= lb ? A : B, S = R === A ? B : A, lr = Math.max(la, lb);
    const ux = (R.b[0] - R.a[0]) / lr, uy = (R.b[1] - R.a[1]) / lr;
    const off = (p) => Math.abs((p[0] - R.a[0]) * uy - (p[1] - R.a[1]) * ux);
    if (off(S.a) > tol || off(S.b) > tol) return;
    const pr = (p) => (p[0] - R.a[0]) * ux + (p[1] - R.a[1]) * uy;
    const iv = (L) => { const t0 = pr(L.a), t1 = pr(L.b); return t0 <= t1 ? [t0, t1] : [t1, t0]; };
    const [sa, ea] = iv(A), [sb, eb] = iv(B);
    if (A.solo && (Math.abs(sa - sb) > tol || Math.abs(ea - eb) > tol)) return; // pk eş: ikisi de oda parçası
    rel.push({ i, j, sa, ea, sb, eb, ov: Math.min(ea, eb) - Math.max(sa, sb) });
  });
  const gone = new Set();
  // içerilen nesneler (eşitse sonraki silinir; sabit polyline parçası her zaman kalır)
  if (o.contained) {
    for (const r of rel) {
      const A = all[r.i], B = all[r.j];
      if (gone.has(r.i) || gone.has(r.j)) continue;
      const bInA = r.sb >= r.sa - tol && r.eb <= r.ea + tol, aInB = r.sa >= r.sb - tol && r.ea <= r.eb + tol;
      let victim = -1;
      if (bInA && aInB) victim = A.fixed ? r.j : B.fixed ? r.i : (A.it.order > B.it.order ? r.i : r.j);
      else if (bInA && !B.fixed) victim = r.j;
      else if (aInB && !A.fixed) victim = r.i;
      if (victim < 0) continue;
      gone.add(victim);
      const V = all[victim];
      ctx.kill(V.it.key, bInA && aInB ? 'duplicate' : 'contained', V.it.e);
    }
  } else {
    // içerme kapalı: yalnız birebir çiftler
    for (const r of rel) {
      const A = all[r.i], B = all[r.j];
      if (A.fixed || B.fixed || gone.has(r.i) || gone.has(r.j)) continue;
      const same = (Math.hypot(A.a[0] - B.a[0], A.a[1] - B.a[1]) <= tol && Math.hypot(A.b[0] - B.b[0], A.b[1] - B.b[1]) <= tol)
        || (Math.hypot(A.a[0] - B.b[0], A.a[1] - B.b[1]) <= tol && Math.hypot(A.b[0] - B.a[0], A.b[1] - B.a[1]) <= tol);
      if (!same) continue;
      const v = A.it.order > B.it.order ? r.i : r.j;
      gone.add(v); ctx.kill(all[v].it.key, 'duplicate', all[v].it.e);
    }
  }
  if (!o.overlap && !o.endToEnd) return;
  const U = uf(all.length);
  let any = false;
  for (const r of rel) {
    const A = all[r.i], B = all[r.j];
    if (A.fixed || B.fixed || gone.has(r.i) || gone.has(r.j)) continue;
    const join = (r.ov > tol && o.overlap) || (Math.abs(r.ov) <= tol && o.endToEnd);
    if (join) { U.union(r.i, r.j); any = true; }
  }
  if (!any) return;
  const groups = new Map();
  all.forEach((L, i) => { if (L.fixed || gone.has(i)) return; const g = U.find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const mem = g.map((i) => all[i]);
    const R = mem.reduce((m, L) => (len(L) > len(m) ? L : m), mem[0]);
    const lr = len(R), ux = (R.b[0] - R.a[0]) / lr, uy = (R.b[1] - R.a[1]) / lr;
    const pr = (p) => (p[0] - R.a[0]) * ux + (p[1] - R.a[1]) * uy;
    // uç noktalar: en uçtaki özgün nokta (yeniden izdüşüm yuvarlama hatası getirmesin; taşıyıcıdan sapması ≤ tol)
    let t0 = Infinity, t1 = -Infinity, P0 = null, P1 = null;
    for (const L of mem) for (const p of [L.a, L.b]) { const t = pr(p); if (t < t0) { t0 = t; P0 = p; } if (t > t1) { t1 = t; P1 = p; } }
    const keep = mem.reduce((m, L) => (L.it.order < m.it.order ? L : m), mem[0]);
    const fwd = (keep.b[0] - keep.a[0]) * ux + (keep.b[1] - keep.a[1]) * uy >= 0;
    const ne = clone(keep.e);
    const [S, E] = fwd ? [P0, P1] : [P1, P0];
    ne.startPoint = { ...ne.startPoint, x: S[0], y: S[1], z: keep.z };
    ne.endPoint = { ...ne.endPoint, x: E[0], y: E[1], z: keep.z };
    ctx.mod.set(keep.it.key, ne);
    ctx.counts.extended++;
    ctx.note(keep.it.key, 'extended', keep.it.e);
    for (const L of mem) if (L !== keep) ctx.kill(L.it.key, 'merged', L.it.e);
  }
}

// ---------------------------------------------------------------- yaylar / daireler
function processArcs(arcs, fixedArcs, o, ctx) {
  const { tol } = o;
  const all = [...arcs, ...fixedArcs.map((f) => ({ ...f, pk: f.P.pk }))];
  if (!all.length) return;
  const boxes = all.map((A) => ({ x0: A.c[0], x1: A.c[0], y0: A.c[1], y1: A.c[1] }));
  const U = uf(all.length);
  sweepPairs(boxes, tol, (i, j) => {
    const A = all[i], B = all[j];
    if (A.pk !== B.pk || (A.fixed && B.fixed)) return;
    if (Math.hypot(A.c[0] - B.c[0], A.c[1] - B.c[1]) > tol || Math.abs(A.r - B.r) > tol) return;
    U.union(i, j);
  });
  const groups = new Map();
  all.forEach((A, i) => { const g = U.find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const mem = g.map((i) => all[i]);
    const ents = mem.filter((m) => !m.fixed);
    if (!ents.length) continue;
    const circles = ents.filter((m) => m.circle);
    const r = mem.reduce((s, m) => s + m.r, 0) / mem.length;
    const at = Math.max(tol / Math.max(r, 1e-300), 1e-12);
    if (circles.length) {
      const keep = circles.reduce((m, c) => (c.it.order < m.it.order ? c : m), circles[0]);
      for (const m of ents) if (m !== keep) {
        if (m.circle) ctx.kill(m.it.key, 'duplicate', m.it.e);
        else if (o.contained) ctx.kill(m.it.key, 'contained', m.it.e);
      }
      continue;
    }
    // yay aralıkları (daire üzerinde)
    const gone = new Set();
    const off = (a, b) => { let d = norm(b - a); if (d > TAU - at) d -= TAU; return d; }; // b'nin a'ya göre konumu
    const inside = (X, Y) => { const d = off(X.s, Y.s); return d >= -at && d + Y.w <= X.w + at; }; // Y ⊆ X
    const relOv = (X, Y) => { // örtüşme (rad): >0 örtüşür, ≈0 uç uca, <0 ayrık
      const d1 = off(X.s, Y.s); if (d1 >= -at && d1 <= X.w + at) return X.w - d1;
      const d2 = off(Y.s, X.s); if (d2 >= -at && d2 <= Y.w + at) return Y.w - d2;
      return -Infinity;
    };
    if (o.contained) {
      for (let a = 0; a < mem.length; a++) for (let b = a + 1; b < mem.length; b++) {
        const X = mem[a], Y = mem[b];
        if ((X.fixed && Y.fixed) || gone.has(X) || gone.has(Y)) continue;
        const yx = inside(X, Y), xy = inside(Y, X);
        let v = null;
        if (yx && xy) v = X.fixed ? Y : Y.fixed ? X : (X.it.order > Y.it.order ? X : Y);
        else if (yx && !Y.fixed) v = Y;
        else if (xy && !X.fixed) v = X;
        if (!v) continue;
        gone.add(v);
        ctx.kill(v.it.key, yx && xy ? 'duplicate' : 'contained', v.it.e);
      }
    } else {
      for (let a = 0; a < mem.length; a++) for (let b = a + 1; b < mem.length; b++) {
        const X = mem[a], Y = mem[b];
        if (X.fixed || Y.fixed || gone.has(X) || gone.has(Y)) continue;
        if (Math.abs(off(X.s, Y.s)) <= at && Math.abs(X.w - Y.w) <= at) { const v = X.it.order > Y.it.order ? X : Y; gone.add(v); ctx.kill(v.it.key, 'duplicate', v.it.e); }
      }
    }
    if (!o.overlap && !o.endToEnd) continue;
    const live = ents.filter((m) => !gone.has(m));
    const V = uf(live.length);
    let any = false;
    for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) {
      const ov = relOv(live[a], live[b]);
      if ((ov > at && o.overlap) || (Math.abs(ov) <= at && o.endToEnd)) { V.union(a, b); any = true; }
    }
    if (!any) continue;
    const sub = new Map();
    live.forEach((m, i) => { const k = V.find(i); if (!sub.has(k)) sub.set(k, []); sub.get(k).push(m); });
    for (const grp of sub.values()) {
      if (grp.length < 2) continue;
      // birleşim: başı başka yayın içinde kalmayan yay başlangıcı (yoksa tam daire)
      const covered = (S, self) => grp.some((m) => m !== self && (() => { const d = off(m.s, S); return d > at && d < m.w - at; })());
      const startM = grp.find((m) => !covered(m.s, m));
      const keep = grp.reduce((m, c) => (c.it.order < m.it.order ? c : m), grp[0]);
      const ne = clone(keep.e);
      if (!startM) {
        ne.type = 'CIRCLE'; delete ne.startAngle; delete ne.endAngle;
      } else {
        const S = startM.s;
        let E = 0;
        const sorted = grp.slice().sort((x, y) => norm(x.s - S + at) - norm(y.s - S + at));
        for (const m of sorted) { const d = norm(m.s - S + at) - at; if (d <= E + at) E = Math.max(E, d + m.w); }
        if (E >= TAU - at) { ne.type = 'CIRCLE'; delete ne.startAngle; delete ne.endAngle; } else { ne.startAngle = norm(S); ne.endAngle = norm(S + E); }
      }
      ctx.mod.set(keep.it.key, ne);
      ctx.counts.extended++;
      ctx.note(keep.it.key, 'extended', keep.it.e);
      for (const m of grp) if (m !== keep) ctx.kill(m.it.key, 'merged', m.it.e);
    }
  }
}

// ---------------------------------------------------------------- belge düzeyi
/**
 * Belgedeki kimlikler için OVERKILL planı (belge değişmez). Kilitli katmandaki nesneler atlanır (AutoCAD gibi).
 * @returns {{del:number[], mod:Map<number,object>, counts, details, locked:number}}
 */
export function overkillPlan(doc, ids, opts = {}) {
  const pos = new Map(doc.order.map((id, i) => [id, i]));
  const sorted = [...new Set(ids)].filter((id) => doc.items.has(id)).sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
  let locked = 0;
  const list = [];
  for (const id of sorted) {
    const it = doc.items.get(id);
    if (opts.skipLocked !== false && doc.layers.get(it.e.layer)?.locked) { locked++; continue; }
    list.push({ key: id, e: it.e });
  }
  const r = overkillEntities(list, opts);
  return { ...r, locked };
}

/** Planı tek geri alma adımı olarak uygular; dönüş: değişen nesne sayısı */
export function applyOverkillPlan(doc, plan, label = 'Overkill') {
  const changes = [];
  for (const [id, e] of plan.mod) { const it = doc.items.get(id); if (it) changes.push({ id, before: clone(it.e), after: e }); }
  for (const id of plan.del) { const it = doc.items.get(id); if (it) changes.push({ id, before: clone(it.e), after: null }); }
  if (changes.length) doc.commit(label, changes);
  return changes.length;
}

// ---------------------------------------------------------------- komut satırı (-OVERKILL) ayrıştırma
const fold = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => ({ İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' })[c]);
/**
 * -OVERKILL ana istemi — AutoCAD harfleri: Done(D) / Ignore(I) / tOlerance(O) / optimize Plines(P) / combine parTial overlap(T) /
 * combine Endtoend(E) / Associativity(A); VoltCAD eki: Bloklar(B). Eski VoltCAD harfi L (örtüşen) geriye uyum için kabul edilir.
 */
export function parseOverkillOption(s) {
  const t = fold(s);
  if (t === '' || t === 'D' || t === 'DONE' || t === 'BITTI') return 'done';
  const map = { I: 'ignore', IGNORE: 'ignore', YOKSAY: 'ignore', Y: 'ignore', O: 'tol', TOLERANCE: 'tol', TOLERANS: 'tol', P: 'plines', PLINES: 'plines', POLYLINE: 'plines',
    T: 'overlap', PARTIAL: 'overlap', COMBINEPARTIALOVERLAP: 'overlap', L: 'overlap', OVERLAP: 'overlap', ORTUSEN: 'overlap', KISMI: 'overlap', E: 'endToEnd', ENDTOEND: 'endToEnd', COMBINEENDTOEND: 'endToEnd', UCUCA: 'endToEnd', A: 'assoc', ASSOCIATIVITY: 'assoc', ILISKISELLIK: 'assoc', OPTIMIZEPLINES: 'plines', B: 'blocks', BLOCKS: 'blocks', BLOKLAR: 'blocks' };
  return map[t.replace(/\s+/g, '')] || null;
}
/**
 * -OVERKILL "Nesneleri seçin" istemi (betik uyumu): ALL/Tümü → 'all', P/Previous/Önceki → 'previous', L/Last/Son → 'last',
 * boş (Enter) → 'end'; tanınmayan girdi null.
 */
export function parseSelectWord(s) {
  const t = fold(s).replace(/\s+/g, '');
  if (t === '') return 'end';
  if (['ALL', 'TUMU', 'HEPSI'].includes(t)) return 'all';
  if (['P', 'PREVIOUS', 'ONCEKI'].includes(t)) return 'previous';
  if (['L', 'LAST', 'SON'].includes(t)) return 'last';
  return null;
}
/** Evet/Hayır: true | false | null (geçersiz) */
export function parseYesNo(s) {
  const t = fold(s);
  if (['E', 'EVET', 'Y', 'YES', '1', 'ON', 'ACIK'].includes(t)) return true;
  if (['H', 'HAYIR', 'N', 'NO', '0', 'OFF', 'KAPALI'].includes(t)) return false;
  return null;
}
const IGNORE_ALIASES = {
  color: ['C', 'COLOR', 'RENK'], layer: ['LA', 'LAYER', 'KATMAN'], linetype: ['L', 'LT', 'LTYPE', 'LINETYPE', 'CIZGITIPI'], ltscale: ['LTS', 'LTSCALE', 'CIZGITIPIOLCEGI', 'OLCEK'],
  lineweight: ['LW', 'LINEWEIGHT', 'CIZGIKALINLIGI'], thickness: ['T', 'TH', 'THICKNESS', 'KALINLIK'], transparency: ['TR', 'TRANSPARENCY', 'SAYDAMLIK'],
  plotstyle: ['PL', 'PS', 'PLOTSTYLE', 'CIZIMSTILI'], material: ['M', 'MAT', 'MATERIAL', 'MALZEME'],
};
/** Yok sayılacak özellik listesi — AutoCAD anahtar sözcükleri [None/All/Color/LAyer/Ltype/LTScale/LWeight/Thickness/TRansparency/PLotstyle/Material] ("renk,katman", "*" tümü, "-" / "yok" hiçbiri); geçersiz ad varsa null */
export function parseIgnoreList(s) {
  const t = fold(s);
  if (t === '*' || t === 'A' || t === 'ALL' || t === 'TUMU') return IGNORE_PROPS.map((p) => p.key);
  if (t === '' || t === '-' || t === 'N' || t === 'NONE' || t === 'YOK' || t === 'HICBIRI') return [];
  const out = [];
  for (const w of t.split(/[,;\s]+/).filter(Boolean)) {
    const k = Object.keys(IGNORE_ALIASES).find((key) => IGNORE_ALIASES[key].includes(w.replace(/[^A-Z]/g, '')));
    if (!k) return null;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** Sayaçların kısa metni */
export function overkillSummary(counts) {
  const parts = [];
  if (counts.duplicate) parts.push(tn('{n} çift', '{n} çift', counts.duplicate));
  if (counts.zero) parts.push(tn('{n} sıfır uzunluklu', '{n} sıfır uzunluklu', counts.zero));
  if (counts.contained) parts.push(tn('{n} örtüşen (içerilen)', '{n} örtüşen (içerilen)', counts.contained));
  if (counts.merged) parts.push(tn('{n} birleştirilen', '{n} birleştirilen', counts.merged));
  if (counts.plineVerts) parts.push(tn('{n} polyline köşesi', '{n} polyline köşesi', counts.plineVerts));
  return parts.length ? parts.join(', ') : t('değişiklik yok');
}
