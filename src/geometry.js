// Varlıkları (entity) çizilebilir ilkel öğelere (primitive) dönüştürür.
// Matris: [a, b, c, d, e, f]  =>  x' = a*x + c*y + e ; y' = b*x + d*y + f
import { clipNested } from './xclip.js'; // döngüsel içe aktarma: yalnız çağrı anında kullanılır
import { dimIsUnit, dimLengthText, dimAngleText } from './units.js';
import { mlinePaths } from './mline.js';
import { dimDisplayBlock } from './dimblock.js'; // Ü2.10b
import { tessRaster, imgBox } from './raster/prims.js'; // Ü2.4
import { tameAngle } from './angle.js'; // Ü7
import { ACI, rgbIntToHex } from './colors.js';
import { wipeoutRing } from './wipeout.js';
import { textProps, DEFAULT_FONT } from './textltype.js';
import { withFallbacks } from './fontstack.js';
import { registry as EXT } from './ext-api.js';
import { transformDefLines, defLinesOf, gradientSpec, selectRingsByStyle } from './hatchpat.js';
import { proxyPrims } from './proxy/display.js'; // Ü2.7: proxy / özel sınıf grafiği
import { isOle, oleInfo, olePlaceholder } from './ole.js'; // u2-1-ole: OLE2FRAME yer tutucu
import { olePreview, emitPreview } from './ole/preview.js'; // u2-2-ole-onizleme: gömülü önizleme (EMF/WMF/DIB)
import { hasFormatting } from './text/mtext.js'; // Ü3.7: biçimli MTEXT yerleşimi
import { layoutMText } from './text/mtextlayout.js';
import { fitAligned } from './text/dtext.js';
import { readableMirror, generationOf } from './textmirror.js';
import { OCS_TYPES, isTilted, normalOf, ocsHeight, ocsPlan, ellipseAxes, ocsMatrix, ocsApply, isTiltedOcs } from './ocs.js';

export const I = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const rotate = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const scale = (sx, sy) => [sx, 0, 0, sy, 0, 0];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const FLIP_OCS = [-1, 0, 0, 1, 0, 0];
/** Ters OCS'li (extrusion −Z: AutoCAD 3B ayna) INSERT'in dünya koordinatındaki eşdeğeri: X ölçeği ve dönüş işaret değiştirir. Öteki ekleme kendisi döner */
export function flatInsert(e) {
  if (!(e?.extrusionDirection?.z < -0.5)) return e;
  const p = e.insertionPoint || { x: 0, y: 0 };
  return { ...e, extrusionDirection: { x: 0, y: 0, z: 1 }, insertionPoint: { x: -p.x, y: p.y, z: -(p.z || 0) }, rotation: -(e.rotation || 0),
    xScale: -(e.xScale ?? 1), zScale: -(e.zScale ?? 1), columnSpacing: -(e.columnSpacing || 0) };
}
const TAU = Math.PI * 2;

// ---------- Yardımcılar ----------
function arcPts(cx, cy, r, a0, a1, ccw = true) {
  let sweep = tameAngle(ccw ? a1 - a0 : a0 - a1);
  while (sweep <= 1e-9) sweep += TAU;
  if (sweep > TAU) sweep = TAU;
  const n = Math.max(6, Math.ceil((sweep / TAU) * 96));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = ccw ? a0 + (sweep * i) / n : a0 - (sweep * i) / n;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

function ellipsePts(cx, cy, mx, my, ratio, t0, t1, ccw = true) {
  let sweep = tameAngle(ccw ? t1 - t0 : t0 - t1);
  while (sweep <= 1e-9) sweep += TAU;
  if (sweep > TAU + 1e-9) sweep = TAU;
  const n = Math.max(8, Math.ceil((sweep / TAU) * 128));
  const nx = -my * ratio, ny = mx * ratio; // küçük eksen vektörü
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = ccw ? t0 + (sweep * i) / n : t0 - (sweep * i) / n;
    const c = Math.cos(t), s = Math.sin(t);
    pts.push(cx + mx * c + nx * s, cy + my * c + ny * s);
  }
  return pts;
}

/** Bulge'lı köşe dizisini nokta listesine çevirir */
/** Nesne düzlemindeki düz [x, y, …] dizisini yerinde üstten görünüme taşır (−Z: ayna, eğik: izdüşüm) */
export function flatToWorld(e, r) {
  const m = ocsMatrix(e);
  if (m) for (let i = 0; i + 1 < r.length; i += 2) [r[i], r[i + 1]] = ocsApply(m, [r[i], r[i + 1]]);
  return r;
}
/** Polyline köşeleri üstten görünümde [{x, y, b}]; eğik düzlemde yaylar parçalanmış (b = 0) gelir */
export function worldVerts(e, vs = e.vertices || []) {
  if (isTiltedOcs(e)) { const r = flatToWorld(e, [...bulgePts(vs, (e.flag & 1) === 1)]), o = []; for (let i = 0; i + 1 < r.length; i += 2) o.push({ x: r[i], y: r[i + 1], b: 0 }); return o; }
  const f = ocsMatrix(e) ? -1 : 1;
  return vs.map((v) => ({ x: f * v.x, y: v.y, b: f * (v.bulge || 0) }));
}

export function bulgePts(verts, closed) {
  const pts = [];
  const n = verts.length;
  if (!n) return pts;
  const segs = closed ? n : n - 1;
  pts.push(verts[0].x, verts[0].y);
  for (let i = 0; i < segs; i++) {
    const p = verts[i], q = verts[(i + 1) % n];
    const b = p.bulge || 0;
    if (Math.abs(b) < 1e-9) { pts.push(q.x, q.y); continue; }
    const theta = 4 * Math.atan(b);
    const dx = q.x - p.x, dy = q.y - p.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-12) continue;
    const r = chord / (2 * Math.sin(theta / 2));
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const h = r * Math.cos(theta / 2); // merkezden kirişe uzaklık (işaretli)
    const cx = mx - (h * dy) / chord, cy = my + (h * dx) / chord;
    const a0 = Math.atan2(p.y - cy, p.x - cx);
    const steps = Math.max(4, Math.ceil((Math.abs(theta) / TAU) * 96));
    for (let k = 1; k <= steps; k++) {
      const a = a0 + (theta * k) / steps;
      pts.push(cx + Math.abs(r) * Math.cos(a), cy + Math.abs(r) * Math.sin(a));
    }
  }
  return pts;
}

/**
 * Polyline yakalama noktaları (Ü1.1): köşeler (END, k=0) ve parça ortaları (MID, k=1). Yaylı parçanın ortası kirişin
 * ortası değil yayın orta noktasıdır: kiriş ortası + (b·dy/2, −b·dx/2) (b = bulge; sagitta = b·kiriş/2, sağ normal yönünde).
 * Dönüş düz sayı dizisi [x, y, k, …] (m matrisiyle dönüştürülmüş; işçi paketlemesinde sayı dizisi olarak taşınır).
 */
export function polySnapPts(verts, closed, m = null) {
  const out = [];
  const n = verts.length;
  const push = (x, y, k) => {
    if (m) out.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], k);
    else out.push(x, y, k);
  };
  for (let i = 0; i < n; i++) push(verts[i].x, verts[i].y, 0);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p = verts[i], q = verts[(i + 1) % n];
    const dx = q.x - p.x, dy = q.y - p.y;
    if (Math.hypot(dx, dy) < 1e-12) continue;
    const b = p.bulge || 0;
    push((p.x + q.x) / 2 + (b * dy) / 2, (p.y + q.y) / 2 - (b * dx) / 2, 1);
  }
  return out;
}

/** NURBS (de Boor) değerlendirmesi. shape: örnek sıklığını belirleyen denetim noktaları (Z ayrı örneklenirken XY'ninkiler: model3d.js splinePts3) */
function nurbsPts(deg, ctrl, knots, weights, shape = ctrl) {
  const n = ctrl.length;
  if (n < 2) return ctrl.flatMap((p) => [p.x, p.y]);
  if (!knots || knots.length !== n + deg + 1) {
    // uniform clamped düğüm vektörü üret
    knots = [];
    for (let i = 0; i <= n + deg; i++) knots.push(i <= deg ? 0 : i >= n ? n - deg : i - deg);
  }
  const w = weights && weights.length === n ? weights : ctrl.map((p) => p.weight ?? 1);
  const t1 = knots[n];
  // düğüm aralığı başına örnek: köşeli (çok katlı düğümlü) birleşik eğride köşe kesilmez, çok aralıklı eğri kabalaşmaz
  const spans = [];
  for (let i = deg; i < n; i++) if (knots[i + 1] > knots[i]) spans.push(i);
  const base = Math.max(spans.length > 1000 ? 2 : spans.length > 100 ? 4 : 12, Math.ceil(32 / (spans.length || 1)));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of shape) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const tol = 2e-4 * Math.hypot(x1 - x0, y1 - y0); // uzun ve kıvrımlı aralık daha sık örneklenir: kiriş sapması ≤ d(d−1)·M / (8n²), M: denetim noktalarının ikinci farkı
  const stepsOf = (i) => {
    let M = 0;
    for (let j = i - deg + 1; j < i; j++) M = Math.max(M, Math.hypot(shape[j - 1].x - 2 * shape[j].x + shape[j + 1].x, shape[j - 1].y - 2 * shape[j].y + shape[j + 1].y));
    return Math.max(base, Math.min(64, tol > 0 ? Math.ceil(Math.sqrt((deg * (deg - 1) * M) / (8 * tol))) : 0));
  };
  const out = [], T = spans.flatMap((i) => { const per = stepsOf(i); return Array.from({ length: per }, (_, s) => [knots[i] + ((knots[i + 1] - knots[i]) * s) / per, i]); });
  T.push([t1, spans.at(-1) ?? n - 1]);
  for (const [t, k] of T) {
    const d = [];
    for (let j = 0; j <= deg; j++) {
      const p = ctrl[k - deg + j], ww = w[k - deg + j];
      d.push([p.x * ww, p.y * ww, ww]);
    }
    for (let r = 1; r <= deg; r++) {
      for (let j = deg; j >= r; j--) {
        const i = k - deg + j;
        const den = knots[i + deg + 1 - r] - knots[i];
        const a = den === 0 ? 0 : (t - knots[i]) / den;
        d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
      }
    }
    out.push(d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]);
  }
  return out;
}

/** Parça başına başlangıç/bitiş genişliği olan polyline parçalarının dolgu halkaları (yaylar parçalanır) */
function taperedFills(verts, closed, emit) {
  const n = verts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = verts[i], b = verts[(i + 1) % n], w0 = a.startWidth || 0, w1 = a.endWidth || 0;
    if (!w0 && !w1) continue;
    const p = bulgePts([{ x: a.x, y: a.y, bulge: a.bulge || 0 }, { x: b.x, y: b.y, bulge: 0 }], false), m = p.length / 2, L = [], R = [];
    if (m < 2) continue;
    for (let k = 0; k < m; k++) {
      const q = Math.max(0, k - 1) * 2, r = Math.min(m - 1, k + 1) * 2, dx = p[r] - p[q], dy = p[r + 1] - p[q + 1], d = Math.hypot(dx, dy) || 1;
      const h = (w0 + ((w1 - w0) * k) / (m - 1)) / 2, nx = (-dy / d) * h, ny = (dx / d) * h;
      L.push(p[2 * k] + nx, p[2 * k + 1] + ny); R.unshift(p[2 * k] - nx, p[2 * k + 1] - ny);
    }
    emit([...L, ...R]);
  }
}

/** Uydurma noktalarından Catmull-Rom eğrisi */
function catmullPts(fp, closed) {
  const n = fp.length;
  if (n < 3) return fp.flatMap((p) => [p.x, p.y]);
  const out = [];
  const get = (i) => (closed ? fp[(i + n) % n] : fp[Math.max(0, Math.min(n - 1, i))]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    for (let k = 0; k < 12; k++) {
      const t = k / 12, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push(f(p0.x, p1.x, p2.x, p3.x), f(p0.y, p1.y, p2.y, p3.y));
    }
  }
  const last = closed ? fp[0] : fp[n - 1];
  out.push(last.x, last.y);
  return out;
}

export function splinePts(e, shape) {
  const closed = (e.flag & 1) === 1;
  if (e.controlPoints?.length >= 2) return nurbsPts(e.degree || 3, e.controlPoints, e.knots, e.weights, shape);
  if (e.fitPoints?.length >= 2) return catmullPts(e.fitPoints, closed);
  return [];
}

// ---------- MTEXT biçim kodlarını temizleme ----------
export function cleanMText(s) {
  if (!s) return '';
  return s
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S([^;^/#]*)[\^/#]([^;]*);/g, '$1/$2')
    .replace(/\\[ACFHQTWfhqtwacp][^;\\]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\P/g, '\n')
    .replace(/\\\\/g, '\u0000')
    .replace(/\\([{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\u0000/g, '\\')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%')
    .replace(/%%[uUoO]/g, '');
}
export const cleanText = (s) => cleanMText(s || '').replace(/\n/g, ' ');

let measureCtx = null;
/** Büyük harf yüksekliği / em oranı (Arial/Helvetica ≈ 0.716) */
export const CAP = 0.716;
// Ölçüm önbelleği: aynı dize her zaman aynı genişliği verir (sabit yazı tipi); büyük çizimlerde
// binlerce yinelenen etiket için measureText çağrısı atlanır. Sınırsız büyümesin diye dolunca boşaltılır.
const measureCache = new Map();
// d2/perfworker: ölçüm kaydı — geometri işçisi hangi nesnenin yazı ölçümüne bağlı olduğunu ve hangi dizelerin
// ölçüldüğünü bilmelidir (ana iş parçacığı aynı dizeleri ölçüp sonucu doğrular; src/perfworker.js)
let measureTally = 0, measureLog = null;
export const textMeasureTally = () => measureTally;
export function textMeasureLog(set) { measureLog = set || null; }
function textWidth(str, h) {
  // h = yazı yüksekliği (AutoCAD: büyük harf yüksekliği); Arial büyük harf ≈ 0.716 em
  return (textMeasureRaw(str) / 100) * (h / CAP);
}
/** 100 px Arial (yoksa metrik eşi; bkz. DEFAULT_FONT) ile ölçülen ham genişlik (önbellekli); textWidth bunun ölçeklenmiş halidir */
export function textMeasureRaw(str) {
  measureTally++;
  if (measureLog) measureLog.add(str);
  let w = measureCache.get(str);
  if (w === undefined) {
    if (!measureCtx) {
      try {
        measureCtx = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas')).getContext('2d');
        measureCtx.font = '100px ' + withFallbacks(DEFAULT_FONT); // Arial; Linux'ta metrik eşi Liberation Sans (src/fontstack.js)
      } catch { measureCtx = { measureText: (t) => ({ width: t.length * 60 }) }; }
    }
    w = measureCtx.measureText(str).width;
    if (measureCache.size >= 50000) measureCache.clear();
    measureCache.set(str, w);
  }
  return w;
}
export { textWidth };

function wrapLines(text, h, width) {
  const paras = text.split('\n');
  if (!(width > 0)) return paras;
  const out = [];
  for (const p of paras) {
    const words = p.split(' ');
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (line && textWidth(t, h) > width * 1.02) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

// ---------- Renk / katman çözümleme ----------
export function entColor(e, inherited) {
  const ci = e.colorIndex;
  if (ci === 0) return inherited ?? null; // ByBlock
  if (ci >= 1 && ci <= 255) return ACI[ci];
  if ((ci === undefined || ci === 256 || ci < 0 || ci > 256) && e.color != null && e.color >= 0 && (ci < 0 || ci > 256)) return rgbIntToHex(e.color);
  return null; // ByLayer
}

// ---------- Tesselasyon ----------
/**
 * Atası olan blok adları zinciri (ctx.chain: {name, up} bağlı listesi, derinlik ≤ 17) `name` içeriyor mu?
 * Kendi kendini birden çok kez ekleyen döngüsel bloklar (A içinde 3× INSERT A) aksi halde 16 düzeye kadar
 * üstel (3^17) açılıp belleği tüketiyordu; döngüdeki geri kenar atlanınca her düzey bir kez çizilir.
 */
export function inBlockChain(chain, name) {
  for (let c = chain; c; c = c.up) if (c.name === name) return true;
  return false;
}
/**
 * @param e ham varlık
 * @param ctx { m, layer, color, blocks, depth, styles?, pass? } — pass: açılım bütçesi (newTessPass / fullTessPass)
 * @param out ilkel listesi
 */
// DWG çizgi kalınlığı indeksleri (mm x 100); 29=ByLayer, 30=ByBlock, 31=Default
export const LW_TABLE = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
export function lwValue(idx, inherited = null) {
  if (idx == null || idx === 29 || idx === 31 || idx < 0) return idx === -2 ? inherited : null;
  if (idx === 30) return inherited;
  if (idx < LW_TABLE.length) return LW_TABLE[idx];
  return idx > 31 ? idx : null;
}
function ltOf(e, inherited) {
  const n = (e.lineType || '').toUpperCase();
  if (!n || n === 'BYLAYER') return null;
  if (n === 'BYBLOCK') return inherited ?? null;
  return n;
}

// Ü7 O-2: kötü niyetli çizime karşı açılım bütçesi (TEK düzen: 2B, işçi, 3B, dosya yazımı). Derinlik sınırı (16) tek başına
// yetmez: her düzeyde 10 INSERT içeren 16 düzeylik blok zinciri 10^16 çağrı, 10^6 × 10^6 MINSERT de aynı biçimde arayüzü
// dondurur. Üst düzey her blok başvurusu kendi payını açar; paylar çizim düzeyindeki ortak bütçeden (ctx.pass) düşer.
// Harcama birimi: gezilen her alt nesne ve her MINSERT kopyası 1 (boş ya da görünmez içerik de sayılır), bir alt nesnenin ilk
// ilkelinden sonraki her ilkel 1, ilkellerin veri yükünün her POINTS_PER_UNIT noktası 1 (küsurat başvuru içinde birikir; her
// ilkelin ilk 5 noktası — çizgi, kapalı dikdörtgen — ilkelin içindedir). Yani harcama hem süreyi hem belleği sınırlar: bir nokta
// 16 bayttır, belge toplamının (6M birim) nokta belleği en çok ~1,2 GB, tek başvurununki ~0,4 GB olur.
// Bütçe bitince kalan alt nesneler çizilmez ve sonuç SESSİZCE eksik kalmaz: pass.truncated (document.js truncated →
// src/ext/tesslimit.js uyarısı; perfworker.js F_TRUNC).
/**
 * Birim cinsinden sınırlar (sınamalar değiştirebilir). ref: tek üst düzey başvuru · doc: belge toplamı · rest: belge bütçesinin
 * son onda birine girilince başvuru başına pay (görünüm tümden boş kalmasın) · minsert: tek dizide en çok kopya (ilk satırlar) ·
 * explode: PARÇALA'nın üretebileceği en çok nesne (aşan başvuru olduğu gibi kalır)
 */
export const TESS_LIMITS = { ref: 2_000_000, doc: 6_000_000, rest: 200, minsert: 1_000_000, explode: 1_000_000 };
/** Bir harcama birimine karşılık gelen nokta (belleğin üst sınırını belirler: birim başına 192 bayt) */
const POINTS_PER_UNIT = 12, FREE_POINTS = 5;
/** Kalan bütçeden bir başvurunun payı: olağan durumda en çok ref; son onda birlik yedekten en çok rest (view3d.js de kullanır) */
export const budgetShare = (left, ref, rest, total) => Math.max(0, Math.min(ref, Math.max(left - Math.floor(total / 10), Math.min(rest, left))));
/**
 * Bütçe kaydı; tess bağlamında ctx.pass olarak verilir ve çağrılar arasında paylaşılabilir. Verilmezse her başvuru TESS_LIMITS.ref
 * ile sınırlıdır ama kesilme bildirilemez: sonucu SAKLAYAN çağıran pass vermeli ve truncated'a bakmalıdır.
 * left: kalan birim · used: bu kayıtla harcanan · truncated: en az bir başvuru kısaltıldı (çağıran sıfırlar)
 */
export const newTessPass = (left = TESS_LIMITS.doc) => ({ left: Math.max(0, left), used: 0, truncated: false });
/** Pay kuralı çağıranda (3B): kalan bütçenin tamamı tek başvuruya verilir */
export const wholeTessPass = (left) => ({ ...newTessPass(left), whole: true });
/** Sınırsız açılım: DOSYAYA YAZIM yolları kullanır; kesilmiş açılım kaydedilirse veri kaybı olurdu */
export const fullTessPass = () => ({ ...wholeTessPass(Number.MAX_SAFE_INTEGER), full: true });
/** Bütçeden bir birim harcar; bittiyse false */
function spend(b) {
  if (b.left > 0) { b.left--; return true; }
  b.hit = true;
  return false;
}
/** Son sayımdan beri out'a eklenen ilkelleri bütçeye yazar (yeni nesnenin ilk ilkeli ziyaret biriminin içindedir) */
function charge(b, out) {
  let w = -1;
  for (let i = b.seen; i < out.length; i++) {
    const p = out[i];
    w++;
    let n = 0; // nokta (iki sayı) cinsinden veri yükü
    if (p.pts) n = (p.pts.length + (p.sn ? p.sn.length : 0)) >> 1;
    else if (p.rings) for (const r of p.rings) n += r.length >> 1;
    else if (p.str) n = p.str.length >> 4;
    if (n > FREE_POINTS) b.pts += n - FREE_POINTS;
  }
  b.seen = out.length;
  if (b.pts >= POINTS_PER_UNIT) { const u = Math.floor(b.pts / POINTS_PER_UNIT); w = Math.max(w, 0) + u; b.pts -= u * POINTS_PER_UNIT; }
  if (w > 0) b.left -= w;
}
/** MINSERT satır / sütun sayısı: tam sayı ve en çok max kopya (ilk satırlar). view3d.js de kullanır. */
export function minsertGrid(e, max = TESS_LIMITS.minsert) {
  let cols = Math.max(1, Math.floor(e.columnCount) || 1), rows = Math.max(1, Math.floor(e.rowCount) || 1);
  const clamped = cols * rows > max;
  if (clamped) {
    cols = Math.min(cols, max);
    rows = Math.max(1, Math.min(rows, Math.floor(max / cols)));
  }
  return { cols, rows, clamped };
}

/** Eğik düzlemdeki elips / elips yayının üstten görünümü (küçük eksen = normal × büyük eksen) */
function ellipsePlan(e) {
  const { U, V } = ellipseAxes(e);
  let s = e.startAngle || 0, d = (e.endAngle ?? TAU) - s;
  while (d <= 1e-12) d += TAU;
  const n = Math.max(8, Math.ceil(d / TAU * 72)), out = [];
  for (let i = 0; i <= n; i++) { const a = s + d * i / n, c = Math.cos(a), q = Math.sin(a); out.push(e.center.x + U[0] * c + V[0] * q, e.center.y + U[1] * c + V[1] * q); }
  return out;
}

const ONE_CELL = [[0, 0]];
/** MINSERT hücrelerinin ilk hücreye göre dünya kayması [dx, dy] (ters / eğik OCS'de üstten görünüm) */
export function* cellOffsets(e, full = false) {
  const { cols, rows } = minsertGrid(e, full ? Infinity : undefined), a = e.rotation || 0, c = Math.cos(a), s = Math.sin(a), M = ocsMatrix(e);
  for (let r = 0; r < rows; r++) for (let i = 0; i < cols; i++) { const x = i * (e.columnSpacing || 0), y = r * (e.rowSpacing || 0), u = x * c - y * s, v = x * s + y * c; yield M ? [M[0] * u + M[2] * v, M[1] * u + M[3] * v] : [u, v]; }
}

/**
 * Blok içindeki ByBlock nesne, ByLayer eklemede EKLEMENİN katmanından devralır (kendi katmanından değil). İlkel bunu yalnız
 * gerektiğinde taşır: cl renk, tl çizgi tipi, wl çizgi kalınlığı katmanı (yoksa p.layer).
 */
function inheritLayers(e, ctx, out, n0) {
  const c = e.colorIndex === 0 && ctx.color == null, l = isByBlockLt(e) && ctx.lt == null, w = isByBlockLw(e) && ctx.lw == null;
  if (!c && !l && !w) return;
  for (let i = n0; i < out.length; i++) {
    const p = out[i];
    if (c && p.color == null && ctx.cl !== p.layer) p.cl = ctx.cl;
    if (l && p.t === 'pl' && p.lt == null && ctx.tl !== p.layer) p.tl = ctx.tl;
    if (w && p.t === 'pl' && p.lw == null && ctx.wl !== p.layer) p.wl = ctx.wl;
  }
}
const isByBlockLt = (e) => !!e.lineType && e.lineType.length === 7 && e.lineType.toUpperCase() === 'BYBLOCK';
const isByBlockLw = (e) => e.lineweight === 30 || e.lineweight === -2;
const OWN_BLOCK = new Set(['INSERT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);

export function tess(e, ctx, out) {
  if (e.isVisible === false) return;
  const layer = e.layer === '0' && ctx.layer ? ctx.layer : e.layer || '0';
  const ownColor = entColor(e, ctx.color);
  const color = ownColor;
  const lt = ltOf(e, ctx.lt), lw = lwValue(e.lineweight, ctx.lw), lts = (e.lineTypeScale || 1) * (ctx.lts || 1);
  let m = e._xf ? mul(ctx.m, e._xf) : ctx.m;
  const ext = e.extrusionDirection;
  const ocsFlip = ext && ext.z < -0.5;
  // blok tabanlı ölçü / tablo / kılavuz aynalanınca (_xf) yazısı okunur kalır; aynalı blok başvurusundaki yazı ters görünür (AutoCAD)
  const readable = ctx.readable || !!(e._xf && e._xf[0] * e._xf[3] - e._xf[1] * e._xf[2] < 0);
  const tilt = isTilted(normalOf(e)) && OCS_TYPES.has(e.type); // eğik düzlem: üstten izdüşüm (src/ocs.js)
  const mo = tilt ? mul(m, ocsPlan(normalOf(e), ocsHeight(e))) : ocsFlip ? mul(m, FLIP_OCS) : m;

  const pl = (pts, closed = false, curve = false, mm = m) => {
    if (pts.length < 4) return;
    const t = new Array(pts.length);
    const m0 = mm[0], m1 = mm[1], m2 = mm[2], m3 = mm[3], m4 = mm[4], m5 = mm[5];
    for (let i = 0; i < pts.length; i += 2) { // apply() ile aynı işlem, ara dizi ayırmadan
      const x = pts[i], y = pts[i + 1];
      t[i] = m0 * x + m2 * y + m4; t[i + 1] = m1 * x + m3 * y + m5;
    }
    out.push({ t: 'pl', pts: t, closed, curve, layer, color, lt, lw, lts });
  };
  const fill = (rings, mm = m, extra = {}) => {
    const rr = rings.filter((r) => r.length >= 6).map((r) => {
      const t = new Array(r.length);
      for (let i = 0; i < r.length; i += 2) { const p = apply(mm, r[i], r[i + 1]); t[i] = p[0]; t[i + 1] = p[1]; }
      return t;
    });
    if (rr.length) out.push({ t: 'fill', rings: rr, layer, color, ...extra });
  };
  // st: yazı stili özellikleri (textltype.js textProps) — eğiklik (obl, rad), yazı tipi ailesi (ff), italik (fi), stil adı (sn)
  const text = (x, y, h, rot, str, ha, va, mm = m, wf = 1, st = null) => {
    if (!str || !(h > 0)) return;
    const p = apply(mm, x, y);
    const ux = apply(mm, Math.cos(rot), Math.sin(rot)), o = apply(mm, 0, 0);
    const vx = apply(mm, -Math.sin(rot) * h, Math.cos(rot) * h);
    let angle = Math.atan2(ux[1] - o[1], ux[0] - o[0]), obl = st?.obl || 0;
    const hh = Math.hypot(vx[0] - o[0], vx[1] - o[1]);
    if (st?.back) { wf = -wf; obl = -obl; } // DXF 71: ters yazı — ilkelde eksi genişlik çarpanı
    if (mm[0] * mm[3] - mm[1] * mm[2] < 0) {
      if (readable) { // yazı, aynalanan kutusunda okunur çizilir
        const r = readableMirror(angle, Math.atan2(mm[1], mm[0]) - angle), k = r.flipU || va === 'middle' ? 0 : va === 'top' ? hh : -hh;
        angle = r.rot;
        if (r.flipU) ha = ha === 'left' ? 'right' : ha === 'right' ? 'left' : ha;
        p[0] -= Math.sin(angle) * k; p[1] += Math.cos(angle) * k;
      } else { angle += Math.PI; wf = -wf; obl = -obl; }
    }
    const q = { t: 'text', x: p[0], y: p[1], h: hh, rot: angle, str, ha, va, wf, layer, color };
    if (obl) q.obl = obl;
    if (st?.ff) q.ff = st.ff;
    if (st?.fi) q.fi = true;
    if (st?.sn) q.sn = st.sn;
    if (st?.sx) { q.sx = st.sx; if (st.bx) q.bx = st.bx; } // u2-9-shx-font: SHX ana / büyük yazı tipi (çizici çözümler)
    if (st?.tf) q.tf = st.tf; // TrueType dosya anahtarı (kullanıcı aile eşlemesi)
    if (st?.fb) q.fb = true;
    if (lw != null) q.lw = lw; // r5-plot: SHX yazı nesne kalınlığıyla çizdirilir
    out.push(q);
  };

  switch (e.type) {
    case 'LINE':
      pl([e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y]);
      break;
    case 'XLINE': case 'RAY': {
      const p = e.firstPoint || e.basePoint || e.position, d = e.unitDirection || e.direction;
      if (!p || !d) break;
      const L = 1e7;
      pl(e.type === 'RAY' ? [p.x, p.y, p.x + d.x * L, p.y + d.y * L] : [p.x - d.x * L, p.y - d.y * L, p.x + d.x * L, p.y + d.y * L]);
      out[out.length - 1] && (out[out.length - 1].infinite = true);
      break;
    }
    case 'CIRCLE':
      pl(arcPts(e.center.x, e.center.y, e.radius, 0, TAU), true, true, mo);
      break;
    case 'ARC':
      pl(arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle), false, true, mo);
      break;
    case 'ELLIPSE': {
      if (isTilted(ext)) { pl(ellipsePlan(e), false, true); break; }
      const ccw = !(ext && ext.z < -0.5);
      pl(ellipsePts(e.center.x, e.center.y, e.majorAxisEndPoint.x, e.majorAxisEndPoint.y, e.axisRatio, ccw ? e.startAngle : -e.startAngle, ccw ? e.endAngle : -e.endAngle, ccw), false, true);
      break;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const verts = (e.vertices || []).filter((v) => !(v.flag & 16)); // spline kontrol noktalarını atla
      const closed = (e.flag & 1) === 1;
      const w = e.constantWidth || e.startWidth || 0;
      const pts = bulgePts(verts, closed);
      if (w > 0 && verts.length === 2 && !verts[0].bulge) {
        // kalın tek parça: dolgu
        const [x0, y0, x1, y1] = pts; const L = Math.hypot(x1 - x0, y1 - y0) || 1;
        const nx = (-(y1 - y0) / L) * w / 2, ny = ((x1 - x0) / L) * w / 2;
        fill([[x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]], mo, { wd: true }); // wd: pdf.js yalnız kalın çizgiyi basar
      }
      if (!w && verts.some((v) => v.startWidth || v.endWidth)) taperedFills(verts, closed, (rg) => fill([rg], mo)); // Ü1.10: parça başına genişlik
      const hasBulge = verts.some((v) => v.bulge);
      const n0 = out.length;
      pl(pts, closed, hasBulge, mo);
      if (w > 0 && out.length > n0) out[out.length - 1].width = w * Math.sqrt(Math.abs(mo[0] * mo[3] - mo[1] * mo[2])); // r5-plot: ölçekli blokta genişlik de ölçeklenir
      // Ü1.1: yaylı polylinede tesselasyon noktaları köşe değildir — gerçek köşeler (END) ve parça ortaları (MID; yay
      // parçasında yayın orta noktası) ilkelde taşınır (editor.snapsOf). Düz polylinede noktalar zaten köşedir.
      if (hasBulge && out.length > n0) out[out.length - 1].sn = polySnapPts(verts, closed, mo);
      break;
    }
    case 'POLYLINE3D': {
      const pts = (e.vertices || []).filter((v) => !(v.flag & 16)).flatMap((v) => [v.x, v.y]);
      pl(pts, (e.flag & 1) === 1);
      break;
    }
    case 'POLYLINE_MESH': case 'POLYLINE_PFACE': case 'POLYFACE_MESH': {
      const pts = (e.vertices || []).filter((v) => !(v.flag & 128) || v.x !== undefined).flatMap((v) => [v.x, v.y]);
      pl(pts, false);
      break;
    }
    case 'SPLINE':
      pl(splinePts(e), false, true);
      break;
    case 'POINT':
      pl([e.position.x, e.position.y, e.position.x, e.position.y]);
      out[out.length - 1].point = true;
      break;
    case 'SOLID': case 'TRACE': case '3DFACE': {
      const c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean);
      const pts = c.flatMap((p) => [p.x, p.y]);
      if (e.type === '3DFACE' && (e.flag & 15)) { // görünmez kenarlar (DXF 70: 1,2,4,8) çizilmez
        const q = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3];
        for (let k = 0; k < 4; k++) { const a = q[k], b = q[(k + 1) % 4]; if (!(e.flag & (1 << k)) && a && b && (a.x !== b.x || a.y !== b.y)) pl([a.x, a.y, b.x, b.y]); }
      } else if (e.type === '3DFACE') pl(pts.length >= 6 ? [c[0].x, c[0].y, c[1].x, c[1].y, e.corner3.x, e.corner3.y, (e.corner4 || e.corner3).x, (e.corner4 || e.corner3).y] : pts, true);
      else fill([pts], mo);
      break;
    }
    case 'TEXT': case 'ATTDEF': case 'ATTRIB': {
      const t = e.type === 'TEXT' ? e : (e.text && typeof e.text === 'object' ? e.text : e);
      // ATTMODE (ATTDISP): 0 hiçbiri, 1 normal (görünmezler gizli), 2 hepsi
      const inBlk = e.type === 'ATTDEF' && ctx.depth > 0;
      if (inBlk && !(e.flags & 2)) break; // blok içi tanım gösterilmez; SABİT öznitelik değeriyle çizilir (ATTRIB'i yoktur)
      if ((inBlk || e.type === 'ATTRIB') && ((e.flags & 1 && ctx.attmode !== 2) || ctx.attmode === 0)) break;
      let str = e.type === 'ATTDEF' && !inBlk ? (e.tag || t.text) : t.text;
      if (typeof str !== 'string') str = '';
      const moT = tilt ? mo : mul(m, FLIP_OCS); // ATTRIB / ATTDEF: normal yazı alanlarındadır
      const ha = t.halign || 0, va = t.valign || 0;
      const aligned = ha !== 0 || va !== 0;
      const pos = aligned && t.endPoint && (t.endPoint.x !== 0 || t.endPoint.y !== 0) ? t.endPoint : t.startPoint;
      if (!pos) break;
      const hmap = { 0: 'left', 1: 'center', 2: 'right', 3: 'left', 4: 'center', 5: 'left' };
      const vmap = { 0: 'alphabetic', 1: 'bottom', 2: 'middle', 3: 'top' };
      const sp = textProps(t, ctx.styles, false); // genişlik/eğiklik nesneden, yazı tipi ve sabit yükseklik stilden
      const gen = generationOf(t), turn = gen.turn ? Math.PI : 0; // DXF 71: ters / baş aşağı
      if (gen.back) sp.back = true;
      if (ha === 3 || ha === 5) { // Ü3.7: hizalı (A) / sığdır (F) — iki noktanın arasını doldurur
        const s = cleanText(str), ft = fitAligned(t, { h: sp.h, wf: sp.wf, w: sp.h > 0 && s ? textWidth(s, sp.h) : 0 });
        if (ft) { text(ft.x, ft.y, ft.h, ft.rot + turn, s, gen.back !== gen.turn ? 'right' : 'left', vmap[va] || 'alphabetic', tilt || t.extrusionDirection?.z < -0.5 ? moT : m, ft.wf, sp); break; }
      }
      text(pos.x, pos.y, sp.h, (t.rotation || 0) + turn, cleanText(str), hmap[ha] || 'left', ha === 4 ? 'middle' : vmap[va] || 'alphabetic', tilt || t.extrusionDirection?.z < -0.5 ? moT : m, sp.wf, sp);
      break;
    }
    case 'MTEXT': {
      const sp = textProps(e, ctx.styles, true); // MTEXT: genişlik faktörü ve eğiklik stilden
      const h = sp.h, down = ocsFlip ? scale(1, -1) : I; // normal −Z: ters (aynalı) yazı
      const rot = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0;
      if (e.columnCount > 1 || hasFormatting(e.text)) { // Ü3.7: biçimli MTEXT (yükseklik, renk, çizgiler, yığın, hizalama, sütun)
        const ip0 = e.insertionPoint;
        const mm0 = mul(m, mul(translate(ip0.x, ip0.y), mul(rotate(rot), down)));
        const L = layoutMText(e, { measure: textWidth, baseH: h, wf: sp.wf, width: e.rectWidth > 0 ? e.rectWidth : 0 });
        for (const g of L.glyphs) {
          const n0 = out.length;
          text(g.x, g.y, g.h, 0, g.str, 'left', 'alphabetic', mm0, g.wf, { ...sp, ff: g.ff || sp.ff, fi: g.fi || sp.fi, obl: g.obl ?? sp.obl });
          const q = out[n0];
          if (q) { if (g.color) q.color = g.color; if (g.fb) q.fb = true; }
        }
        for (const ln of L.lines) { const n0 = out.length; pl(ln.pts, false, false, mm0); if (ln.color && out[n0]) out[n0].color = ln.color; }
        break;
      }
      const lines = wrapLines(cleanMText(e.text), h, e.rectWidth > 0 ? e.rectWidth / sp.wf : e.rectWidth);
      const ap = e.attachmentPoint || 1;
      const col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3);
      const ha = ['left', 'center', 'right'][col];
      const ls = h * 1.667 * (e.lineSpacing || 1);
      const total = (lines.length - 1) * ls + h;
      const top = row === 0 ? 0 : row === 1 ? total / 2 : total; // ilk satırın üstünden uzaklık
      const ip = e.insertionPoint;
      const mm = mul(m, mul(translate(ip.x, ip.y), mul(rotate(rot), down)));
      lines.forEach((ln, i) => {
        const y = top - h - i * ls;
        text(0, y, h, 0, ln, ha, 'alphabetic', mm, sp.wf, sp);
      });
      break;
    }
    case 'INSERT': case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION': case 'ACAD_TABLE': {
      if (ctx.depth > 16) break;
      let blk = e._native ? null : ctx.blocks.get(e.name);
      if (blk && e._pass?.snap) blk = dimDisplayBlock(e, blk); // Ü2.10b: ölçeklenen / metni değişen ölçünün değeri güncel çizilir
      // u2-9-shx-font: bloksuz (VoltCAD) ölçü yazısı DIMTXSTY varsayılanı olan STANDARD stilinin yazı tipiyle çizilir
      const dimFont = e.type !== 'INSERT' && ctx.styles?.size ? dimFontProps(ctx.styles) : null;
      const dtext = dimFont ? (x, y, h, rot, str, ha, va, mm, wf, st) => text(x, y, h, rot, str, ha, va, mm, wf, st || dimFont) : text;
      if (e._native && e._kind && ['rad', 'dia', 'ang', 'arclen', 'ord'].includes(e._kind)) { dimSpecial(e, pl, fill, dtext); break; }
      if (!blk && e.type !== 'INSERT' && e.subDefinitionPoint1 && e.subDefinitionPoint2) {
        dimNative(e, ctx, pl, fill, dtext);
        break;
      }
      if (blk && inBlockChain(ctx.chain, e.name)) break; // döngüsel blok başvurusu (A→…→A): bir kez çizilir, geri kenar atlanır
      if (blk) {
        const pass = ctx.pass || null;
        const start = ctx.budget ? 0 : pass?.whole ? pass.left : budgetShare(pass ? pass.left : TESS_LIMITS.doc, TESS_LIMITS.ref, TESS_LIMITS.rest, TESS_LIMITS.doc);
        const budget = ctx.budget || { left: start, hit: false, seen: out.length, pts: 0 };
        const childCtx = { ...ctx, layer, color: color, lt, lw, lts, depth: ctx.depth + 1, chain: { name: e.name, up: ctx.chain }, budget,
          cl: e.colorIndex === 0 && ctx.cl ? ctx.cl : layer, tl: isByBlockLt(e) && ctx.tl ? ctx.tl : layer, wl: isByBlockLw(e) && ctx.wl ? ctx.wl : layer };
        const children = (ents) => { for (const be of ents) { if (!spend(budget)) break; const n0 = out.length; tess(be, childCtx, out); if (out.length > n0 && !OWN_BLOCK.has(be.type)) inheritLayers(be, childCtx, out, n0); charge(budget, out); } };
        try {
          if (e.type === 'INSERT') {
            const bp = blk.basePoint || { x: 0, y: 0 };
            const ip = e.insertionPoint;
            const { cols, rows, clamped } = minsertGrid(e, pass?.full ? Infinity : undefined); // dev dizi kırpılır (ilk satırlar çizilir)
            if (clamped) budget.hit = true;
            // görünürlük durumlu (dinamik) blok: yalnız etkin duruma ait nesneler
            let ents = blk.entities;
            if (blk._vis?.states?.length) {
              const st = blk._vis.states.find((s) => s.name === e._state) || blk._vis.states[0];
              const keep = new Set(st.idx);
              ents = blk.entities.filter((_, i) => keep.has(i));
              budget.left -= blk.entities.length - ents.length; // elenenler de gezildi
            }
            const n = cols * rows, from = out.length;
            for (let k = 0; k < n; k++) {
              if (!spend(budget)) break; // her kopya da bir birim: boş bloğun dizisi de sınırlı
              const c = k % cols, r = (k - c) / cols;
              const local = mul(translate(ip.x, ip.y), mul(rotate(e.rotation || 0), mul(translate(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0)), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y)))));
              childCtx.m = mul(mo, local);
              children(ents);
            }
            if (ctx.depth && e._xclip) { // üst düzey eklemeyi belgenin ilkel süzgeci kırpar
              const res = clipNested(e, blk, out.slice(from), ctx.m);
              out.length = from;
              for (const p of res) out.push(p);
              budget.seen = Math.min(budget.seen, out.length);
            }
          } else {
            childCtx.m = m;
            children(blk.entities); // aynalanan ölçünün yazısı: yukarıdaki readable
          }
        } finally {
          if (!ctx.budget && pass) { // üst düzey başvuru bitti: harcama ortak bütçeye yazılır
            const used = start - Math.max(0, budget.left);
            pass.left -= used; pass.used += used;
            if (budget.hit) pass.truncated = true;
          }
        }
      } else if (e.type === 'ACAD_TABLE') {
        tableGrid(e, pl, text); // u2-1-ole: grafik bloğu çözülemeyen tablo hücre verisinden çizilir
      } else if (e.type !== 'INSERT' && e.textPoint) {
        dtext(e.textPoint.x, e.textPoint.y, 2.5, e.textRotation || 0, e.text || String(+(e.measurement || 0).toFixed(2)), 'center', 'middle');
      }
      if (e.attribs?.length) for (const [dx, dy] of e.columnCount > 1 || e.rowCount > 1 ? cellOffsets(e, ctx.pass?.full) : ONE_CELL) { // MINSERT: öznitelikler her hücrede
        const extra = dx || dy, am = extra ? mul(m, translate(dx, dy)) : m, bud = ctx.budget || (extra ? ctx.pass : null);
        if (bud && bud.left <= 0) { if (ctx.budget) bud.hit = true; else bud.truncated = true; break; }
        if (bud && !ctx.budget) { bud.left -= e.attribs.length; bud.used += e.attribs.length; }
        for (const a of e.attribs) { if (ctx.budget && !spend(ctx.budget)) break; const n0 = out.length, ac = { ...ctx, m: am, color, lt, lw, lts, cl: layer, tl: layer, wl: layer }; tess(a, ac, out); inheritLayers(a, ac, out, n0); } // ByBlock öznitelik eklemenin özelliklerini alır
      }
      break;
    }
    case 'HATCH': {
      const rings = [];
      for (const bp of e.boundaryPaths || []) {
        if (bp.vertices) { rings.push(bulgePts(bp.vertices, true)); continue; }
        const r = [];
        for (const ed of bp.edges || []) {
          let seg = [];
          if (ed.type === 1) seg = [ed.start.x, ed.start.y, ed.end.x, ed.end.y];
          else if (ed.type === 2) {
            const ccw = ed.isCCW !== false;
            seg = ccw ? arcPts(ed.center.x, ed.center.y, ed.radius, ed.startAngle, ed.endAngle, true)
              : arcPts(ed.center.x, ed.center.y, ed.radius, -ed.startAngle, -ed.endAngle, false);
          } else if (ed.type === 3) {
            const ccw = ed.isCCW !== false;
            const ratio = ed.lengthOfMinorAxis / (Math.hypot(ed.end.x, ed.end.y) || 1);
            seg = ccw ? ellipsePts(ed.center.x, ed.center.y, ed.end.x, ed.end.y, ratio, ed.startAngle, ed.endAngle, true)
              : ellipsePts(ed.center.x, ed.center.y, ed.end.x, ed.end.y, ratio, -ed.startAngle, -ed.endAngle, false);
          } else if (ed.type === 4) {
            seg = ed.controlPoints?.length ? nurbsPts(ed.degree || 3, ed.controlPoints, ed.knots) : catmullPts(ed.fitDatum || [], false);
          }
          r.push(...seg);
        }
        rings.push(r);
      }
      const solid = e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '');
      // desen çizgileri dünya koordinatında (kesik uzunluklarıyla), ada biçimi (DXF 75) ve gradyan: src/hatchpat.js
      const lines = solid || (tilt && Math.abs(mo[0] * mo[3] - mo[1] * mo[2]) < 1e-9) ? null : transformDefLines(defLinesOf(e), mo);
      const grad = solid ? gradientSpec(e) : null;
      fill(selectRingsByStyle(rings, e.hatchStyle), mo, { ...(lw != null && !solid ? { lw } : {}), hatch: !solid, lines, alpha: solid ? 1 : 0.12, ...(grad ? { gradient: { ...grad, angle: grad.angle + Math.atan2(mo[1], mo[0]) } } : {}) });
      if (!solid) {
        // desen çizgileri ayrı ilkel olarak üretilir (sınır içine kırpılır)
        const last = out[out.length - 1];
        if (last && last.t === 'fill' && lines?.length) last.patternM = mo;
      }
      break;
    }
    case 'LEADER': {
      const pts = (e.vertices || []).flatMap((v) => [v.x, v.y]);
      pl(pts);
      if (e.isArrowheadEnabled && e.vertices?.length >= 2) arrow(e.vertices[1], e.vertices[0], ctx.arrowSize || 2.5, pl);
      break;
    }
    case 'MULTILEADER': case 'MLEADER': {
      const as = e.arrowheadSize || 2.5;
      for (const sec of e.leaderSections || []) {
        for (const ln of sec.leaderLines || []) {
          const v = [...(ln.vertices || [])];
          if (sec.lastLeaderLinePoint) v.push(sec.lastLeaderLinePoint);
          pl(v.flatMap((p) => [p.x, p.y]));
          if (v.length >= 2) arrow(v[1], v[0], as, pl);
        }
        if (sec.lastLeaderLinePoint && sec.doglegVector && e.doglegEnabled !== false) {
          const p = sec.lastLeaderLinePoint, d = sec.doglegVector, L = sec.doglegLength || e.doglegLength || 0;
          pl([p.x, p.y, p.x + d.x * L, p.y + d.y * L]);
        }
      }
      if (e.textContent && e.textAnchor) {
        const h = e.textHeight || 2.5;
        const rot = e.textDirection ? Math.atan2(e.textDirection.y, e.textDirection.x) : e.textRotation || 0;
        const mm = mul(m, mul(translate(e.textAnchor.x, e.textAnchor.y), rotate(rot)));
        wrapLines(cleanMText(e.textContent), h, e.textWidth || 0).forEach((ln, i) => text(0, -h - i * h * 1.667 * (e.textLineSpacingFactor || 1), h, 0, ln, 'left', 'alphabetic', mm));
      }
      if (e._ml?.ins?.name && ctx.blocks?.has?.(e._ml.ins.name)) tess({ ...e._ml.ins, type: 'INSERT', layer: e.layer, colorIndex: e.colorIndex ?? 256, ...(e.color != null ? { color: e.color } : {}) }, { ...ctx, m, depth: ctx.depth + 1 }, out); // d3b/annot: yerel MLEADER blok içeriği (devre balonu)
      break;
    }
    case 'WIPEOUT': case 'IMAGE': case 'PDFUNDERLAY': {
      if (e.type === 'WIPEOUT') { // maske (src/wipeout.js): altındakileri zemin rengiyle örter; çerçeve isteğe bağlı
        const r = wipeoutRing(e);
        if (r) { fill([r], m, { t: 'wipe' }); if (e._frame !== false) pl(r, true); }
        break;
      }
      const o = e.position || e.insertionPoint, u = e.uPixel || e.uVector, v = e.vPixel || e.vVector, s = e.imageSize;
      if (!e._src && e._idef) { tessRaster(e, { m, apply, pl, text, out, layer, color, blocks: ctx.blocks, full: !!ctx.pass?.full }); break; } // Ü2.4: dosyadan resim
      if (o && u && v && s) {
        const W = s.x, H = s.y;
        if (e._src) {
          // altlık resim: dünya koordinatında piksel eksenleri (m ile dönüştürülmüş)
          const oo = apply(m, o.x, o.y), uu = [m[0] * u.x + m[2] * u.y, m[1] * u.x + m[3] * u.y], vv = [m[0] * v.x + m[2] * v.y, m[1] * v.x + m[3] * v.y];
          out.push({ t: 'img', src: e._src, o: oo, u: uu, v: vv, W, H, alpha: e._opacity ?? 0.6, layer, color, ...(e._onTop && { raster: true }) }); // _onTop: çizim sırasında örter (src/viewer/pdfopen.js)
          if (e._frame === false) break;
        }
        pl([o.x, o.y, o.x + u.x * W, o.y + u.y * W, o.x + u.x * W + v.x * H, o.y + u.y * W + v.y * H, o.x + v.x * H, o.y + v.y * H], true);
      }
      break;
    }
    case 'MLINE': {
      for (const q of mlinePaths(e)) { // Ü2.10b: elemanlar, kapaklar, gönye, dolgu (src/mline.js)
        const n0 = out.length;
        if (q.fill) fill([q.fill]); else pl(q.pts, q.closed);
        if (out.length === n0) continue;
        const o = out[n0], s = q.fill ? { c: q.c, tc: q.tc } : q.el;
        if (s?.tc != null || (s?.c > 0 && s.c < 256)) o.color = entColor(s.tc != null ? { colorIndex: 257, color: s.tc } : { colorIndex: s.c }, ctx.color);
        if (!q.fill && q.el?.lt && !/^BY(LAYER|BLOCK)$/i.test(q.el.lt)) o.lt = q.el.lt.toUpperCase();
      }
      break;
    }
    case 'OLE2FRAME': case 'OLEFRAME': { // u2-1-ole: içerik çizilemez → çerçeve + etiketli yer tutucu (ilkeller ph: DXF'e yazılmaz)
      const info = isOle(e) ? oleInfo(e) : null;
      if (!info) break;
      const n0 = out.length;
      // u2-2-ole-onizleme: gömülü önizleme (EMF/WMF vektör, DIB/PNG/JPEG resim) çözülebiliyorsa çerçevenin içine çizilir;
      // çözülemezse (bozuk/büyük/tanınmayan veri) Ü2.1 yer tutucusu kalır. Veri hiç değiştirilmez.
      const pv = info.hex ? olePreview(info.hex) : null;
      if (pv) olePreviewPrims(pv, info.corners, m, out, pl, fill, text, layer, color);
      else olePlaceholder(info, pl, text);
      for (let k = n0; k < out.length; k++) out[k].ph = true;
      break;
    }
    default: { // eklenti türleri (ext-api registerEntityTess, ör. yerel REGION)
      const f = EXT.entityTess?.[e.type];
      if (f) f(e, { pl, fill, m, ctx, out });
      else if (e._pass?.raw) proxyPrims(e, ctx, out, m, tess, pl); // Ü2.7: ham varlığın kendi grafik metadosyası
      break;
    }
  }
}

/**
 * u2-2-ole-onizleme: OLE önizleme öğelerini ilkellere çevirir. Renkler gerçek renktir (tc: ekran/PDF görüntü rengi dönüşümü
 * uygulanmaz — beyaz hücre zemini açık arka planda siyaha dönmesin), çizgi tipi sürekli, ince kalem. Çerçeve çizgisi oleFrame
 * işaretlidir (AutoCAD OLEFRAME=2: ekranda görünür, çizdirilmez). Metadosya önizlemesinin altına beyaz zemin konur (AutoCAD gibi
 * opak; koyu arka planda siyah yazı okunur, içine tıklayınca nesne seçilir).
 */
function olePreviewPrims(pv, corners, m, out, pl, fill, text, layer, color) {
  const det = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const mark = (n0, extra) => { for (let k = n0; k < out.length; k++) Object.assign(out[k], extra); };
  if (pv.kind === 'emf' || pv.kind === 'wmf') { const n0 = out.length; fill([corners.flatMap((p) => [p.x, p.y])]); mark(n0, { tc: '#ffffff', oleBg: true }); }
  emitPreview(pv, corners, {
    pl: (pts, closed, c, w) => { const n0 = out.length; pl(pts, closed); mark(n0, { tc: c, lt: 'CONTINUOUS', lw: 9, ...(w > 0 ? { width: w * det } : {}) }); },
    fill: (rings, c) => { const n0 = out.length; fill(rings); mark(n0, { tc: c }); },
    text: (q) => {
      const wf = q.adv > 0 ? Math.max(0.3, Math.min(3, q.adv / (textWidth(q.str, q.h) || q.adv))) : 1;
      const n0 = out.length; text(q.x, q.y, q.h, q.rot, q.str, q.ha, 'alphabetic', m, wf, { ff: q.ff || null, fi: !!q.it }); mark(n0, { tc: q.color });
    },
    img: (q) => {
      const oo = apply(m, q.o[0], q.o[1]), uu = [m[0] * q.u[0] + m[2] * q.u[1], m[1] * q.u[0] + m[3] * q.u[1]], vv = [m[0] * q.v[0] + m[2] * q.v[1], m[1] * q.v[0] + m[3] * q.v[1]];
      out.push({ t: 'img', src: q.src, o: oo, u: uu, v: vv, W: q.W, H: q.H, alpha: 1, layer, color, ole: true });
    },
  });
  const c = corners;
  const n0 = out.length;
  pl(c.flatMap((p) => [p.x, p.y]), true);
  mark(n0, { oleFrame: true });
}

/**
 * u2-1-ole: grafik bloğu (*T) çözülemeyen ACAD_TABLE — satır yükseklikleri / sütun genişlikleri ve hücre metinlerinden ızgara.
 * Ekleme noktası tablonun sol üst köşesidir; sütunlar yön vektörü boyunca, satırlar aşağı doğru. Birleştirilmiş hücreler ayrı çizilir.
 */
function tableGrid(e, pl, text) {
  const ws = Array.isArray(e.columnWidthArr) ? e.columnWidthArr.map(Number) : [], hs = Array.isArray(e.rowHeightArr) ? e.rowHeightArr.map(Number) : [];
  if (!ws.length || !hs.length || ws.length * hs.length > 20000 || ![...ws, ...hs].every((v) => Number.isFinite(v) && v >= 0)) return;
  const o = e.startPoint || e.insertionPoint || { x: 0, y: 0 };
  const d = e.directionVector, rot = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : 0;
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (u, v) => [o.x + u * c - v * s, o.y + u * s + v * c];
  const W = ws.reduce((a, b) => a + b, 0), Hh = hs.reduce((a, b) => a + b, 0);
  if (!(W > 0 && Hh > 0)) return;
  const xs = [0]; for (const w of ws) xs.push(xs[xs.length - 1] + w);
  const ys = [0]; for (const h of hs) ys.push(ys[ys.length - 1] - h);
  for (const y of ys) pl([...P(0, y), ...P(W, y)]);
  for (const x of xs) pl([...P(x, 0), ...P(x, -Hh)]);
  const cells = Array.isArray(e.cells) ? e.cells : [];
  for (let r = 0; r < hs.length; r++) for (let k = 0; k < ws.length; k++) {
    const cell = cells[r * ws.length + k];
    const str = cell && typeof cell.text === 'string' ? cleanMText(cell.text).replace(/\n/g, ' ').trim() : '';
    if (!str) continue;
    const th = Math.min(cell.textHeight > 0 ? cell.textHeight : hs[r] * 0.5, hs[r] * 0.8);
    const [cx, cy] = P((xs[k] + xs[k + 1]) / 2, (ys[r] + ys[r + 1]) / 2);
    text(cx, cy, th, rot, str, 'center', 'middle');
  }
}

/** Doğrusal / hizalı ölçünün doğrudan çizimi (DIMENSION bloğu olmadığında veya VoltCAD ölçülerinde) */
export function dimGeometry(e, scale = 1) {
  const p1 = e.subDefinitionPoint1, p2 = e.subDefinitionPoint2, dl = e.definitionPoint || p2;
  const aligned = ((e.dimensionType ?? 0) & 15) === 1;
  let ux, uy;
  if (aligned) { const L = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1; ux = (p2.x - p1.x) / L; uy = (p2.y - p1.y) / L; }
  else { const a = e.rotationAngle || 0; ux = Math.cos(a); uy = Math.sin(a); }
  const nx = -uy, ny = ux;
  const off = (p) => (dl.x - p.x) * nx + (dl.y - p.y) * ny;
  const q1 = { x: p1.x + nx * off(p1), y: p1.y + ny * off(p1) }, q2 = { x: p2.x + nx * off(p2), y: p2.y + ny * off(p2) };
  const meas = Math.abs((p2.x - p1.x) * ux + (p2.y - p1.y) * uy);
  const txt = (e._dimTxt || 2.5) * scale, asz = (e._dimAsz || txt) , exo = (e._dimExo ?? txt * 0.25), exe = (e._dimExe ?? txt * 0.5);
  return { p1, p2, q1, q2, ux, uy, nx, ny, meas, txt, asz, exo, exe, off1: off(p1), off2: off(p2) };
}
export function dimText(e, meas) {
  const raw = e.text && e.text !== '<>' ? e.text : '';
  const prec = e._prec ?? 2;
  let s;
  if (dimIsUnit(e._lunit)) s = dimLengthText(meas * (e._lfac || 1), e._lunit, prec, e._dsep || ',');
  else {
    s = (meas * (e._lfac || 1)).toFixed(prec);
    if (prec > 0) s = s.replace(/\.?0+$/, '');
    s = s.replace('.', e._dsep || ',');
  }
  if (e._suffix) s += e._suffix;
  return raw ? raw.replace('<>', s) : s;
}
/** Yarıçap / çap / açısal VoltCAD ölçüleri
 *  rad/dia: centerPoint (merkez), arcPoint (çember üzerindeki nokta), radius
 *  ang: centerPoint (köşe), firstPoint ve arcPoint (kollar üzerindeki noktalar), textPoint (yay konumu) */
export function dimSpecial(e, pl, fill, text) {
  const txt = e._dimTxt || 2.5, asz = e._dimAsz || txt;
  const head = (tip, dirx, diry) => {
    const L = Math.hypot(dirx, diry) || 1, ux = dirx / L, uy = diry / L, nx = -uy, ny = ux;
    if (e._tick) { pl([tip.x - (ux + nx) * asz * 0.5, tip.y - (uy + ny) * asz * 0.5, tip.x + (ux + nx) * asz * 0.5, tip.y + (uy + ny) * asz * 0.5]); return; }
    const bx = tip.x + ux * asz, by = tip.y + uy * asz, w = asz / 6;
    fill([[tip.x, tip.y, bx + nx * w, by + ny * w, bx - nx * w, by - ny * w]]);
  };
  const readable = (a) => { if (a > Math.PI / 2 + 1e-9) a -= Math.PI; else if (a <= -Math.PI / 2 + 1e-9) a += Math.PI; return a; };
  const c = e.centerPoint, p = e.arcPoint;
  if (e._kind === 'ord') {
    // firstPoint: özellik noktası, textPoint: kılavuz ucu, basePoint: orijin
    const f = e.firstPoint, t = e.textPoint, o = e.basePoint || { x: 0, y: 0 };
    const isY = e._axis === 'Y';
    const val = isY ? f.y - o.y : f.x - o.x;
    const gap = txt * 0.3;
    if (isY) {
      const dir = Math.sign(t.x - f.x) || 1, kx = t.x - dir * txt * 1.2;
      pl([f.x + dir * gap, f.y, kx - dir * txt * 0.6, f.y, kx, t.y, t.x, t.y]);
      text(t.x + dir * gap, t.y, txt, 0, dimText(e, val), dir > 0 ? 'left' : 'right', 'middle');
    } else {
      const dir = Math.sign(t.y - f.y) || 1, ky = t.y - dir * txt * 1.2;
      pl([f.x, f.y + dir * gap, f.x, ky - dir * txt * 0.6, t.x, ky, t.x, t.y]);
      text(t.x, t.y + dir * gap, txt, Math.PI / 2, dimText(e, val), dir > 0 ? 'left' : 'right', 'middle');
    }
    return;
  }
  if (e._kind === 'arclen') {
    // centerPoint, firstPoint (yay başı), arcPoint (yay sonu, CCW), textPoint (ölçü yayı konumu)
    const q = e.firstPoint, loc = e.textPoint || p;
    const r0 = Math.hypot(q.x - c.x, q.y - c.y);
    const a1 = Math.atan2(q.y - c.y, q.x - c.x), a2 = Math.atan2(p.y - c.y, p.x - c.x);
    let sw = a2 - a1; while (sw <= 0) sw += Math.PI * 2;
    const R = Math.max(Math.hypot(loc.x - c.x, loc.y - c.y), 1e-9);
    const n = Math.max(8, Math.ceil(sw / (Math.PI / 48)));
    const pts = []; for (let k = 0; k <= n; k++) { const t2 = a1 + (sw * k) / n; pts.push(c.x + R * Math.cos(t2), c.y + R * Math.sin(t2)); }
    pl(pts);
    for (const aa of [a1, a1 + sw]) { const s = Math.sign(R - r0) || 1; pl([c.x + Math.cos(aa) * (r0 + s * asz * 0.3), c.y + Math.sin(aa) * (r0 + s * asz * 0.3), c.x + Math.cos(aa) * (R + s * asz * 0.5), c.y + Math.sin(aa) * (R + s * asz * 0.5)]); }
    const t0 = { x: c.x + R * Math.cos(a1), y: c.y + R * Math.sin(a1) }, t1 = { x: c.x + R * Math.cos(a1 + sw), y: c.y + R * Math.sin(a1 + sw) };
    head(t0, -Math.sin(a1), Math.cos(a1)); head(t1, Math.sin(a1 + sw), -Math.cos(a1 + sw));
    const mid = a1 + sw / 2;
    text(c.x + (R + txt * 0.4) * Math.cos(mid), c.y + (R + txt * 0.4) * Math.sin(mid), txt, readable(mid - Math.PI / 2), '⌒' + dimText(e, r0 * sw), 'center', 'bottom');
    return;
  }
  if (e._kind === 'rad' || e._kind === 'dia') {
    const r = e.radius ?? Math.hypot(p.x - c.x, p.y - c.y);
    const a = Math.atan2(p.y - c.y, p.x - c.x), ux = Math.cos(a), uy = Math.sin(a);
    const tip = { x: c.x + ux * r, y: c.y + uy * r };
    const tail = e._kind === 'dia' ? { x: c.x - ux * r, y: c.y - uy * r } : c;
    // dışarıdaki metin konumu (tıklanan nokta çemberin dışındaysa oraya kadar uzat)
    const far = Math.hypot(p.x - c.x, p.y - c.y) > r ? p : tip;
    pl([tail.x, tail.y, far.x, far.y]);
    head(tip, -ux, -uy);
    if (e._kind === 'dia') head(tail, ux, uy);
    const val = e._kind === 'dia' ? 2 * r : r;
    const s = (e._kind === 'dia' ? 'Ø' : 'R') + dimText(e, val);
    const ang = readable(a);
    const mx = e._kind === 'dia' ? c.x : (c.x + tip.x) / 2, my = e._kind === 'dia' ? c.y : (c.y + tip.y) / 2;
    const at = far === p ? p : { x: mx, y: my };
    text(at.x - Math.sin(ang) * txt * 0.35, at.y + Math.cos(ang) * txt * 0.35, txt, ang, s, far === p ? (Math.cos(a) >= 0 ? 'left' : 'right') : 'center', 'bottom');
    return;
  }
  // açısal
  const q = e.firstPoint, loc = e.textPoint || p;
  const a1 = Math.atan2(q.y - c.y, q.x - c.x), a2 = Math.atan2(p.y - c.y, p.x - c.x);
  const R = Math.hypot(loc.x - c.x, loc.y - c.y) || txt * 4;
  let sw = a2 - a1; while (sw < 0) sw += Math.PI * 2;
  // konum hangi açı aralığındaysa onu ölç (iç / dış açı)
  const al = Math.atan2(loc.y - c.y, loc.x - c.x);
  let rel = al - a1; while (rel < 0) rel += Math.PI * 2;
  let s0 = a1, sweep = sw;
  if (rel > sw) { s0 = a2; sweep = Math.PI * 2 - sw; }
  const n = Math.max(8, Math.ceil(sweep / (Math.PI / 48)));
  const pts = [];
  for (let k = 0; k <= n; k++) { const t = s0 + (sweep * k) / n; pts.push(c.x + R * Math.cos(t), c.y + R * Math.sin(t)); }
  pl(pts);
  // uzatma çizgileri (kollar yay yarıçapına ulaşmıyorsa)
  for (const [pp, aa] of [[q, a1], [p, a2]]) { const L = Math.hypot(pp.x - c.x, pp.y - c.y); if (L < R) pl([c.x + Math.cos(aa) * L, c.y + Math.sin(aa) * L, c.x + Math.cos(aa) * (R + asz * 0.5), c.y + Math.sin(aa) * (R + asz * 0.5)]); }
  const t0 = { x: c.x + R * Math.cos(s0), y: c.y + R * Math.sin(s0) }, t1 = { x: c.x + R * Math.cos(s0 + sweep), y: c.y + R * Math.sin(s0 + sweep) };
  head(t0, -Math.sin(s0), Math.cos(s0)); head(t1, Math.sin(s0 + sweep), -Math.cos(s0 + sweep));
  const mid = s0 + sweep / 2;
  const deg = (sweep * 180) / Math.PI;
  const prec = e._aprec ?? 0;
  const val = e._aunit ? dimAngleText(deg, e._aunit, prec, e._dsep || ',') : deg.toFixed(prec).replace('.', e._dsep || ',') + '°';
  const s = (e.text || '<>').replace('<>', val);
  text(c.x + (R + txt * 0.4) * Math.cos(mid), c.y + (R + txt * 0.4) * Math.sin(mid), txt, readable(mid - Math.PI / 2), s, 'center', 'bottom');
}

function dimNative(e, ctx, pl, fill, text) {
  const g = dimGeometry(e);
  const { p1, p2, q1, q2, ux, uy, nx, ny, txt, asz, exo, exe } = g;
  const ext = (p, q, o) => { const s = Math.sign(o) || 1; pl([p.x + nx * s * exo, p.y + ny * s * exo, q.x + nx * s * exe, q.y + ny * s * exe]); };
  if (Math.abs(g.off1) > exo) ext(p1, q1, g.off1);
  if (Math.abs(g.off2) > exo) ext(p2, q2, g.off2);
  pl([q1.x, q1.y, q2.x, q2.y]);
  const dir = Math.sign((q2.x - q1.x) * ux + (q2.y - q1.y) * uy) || 1;
  const head = (q, d) => {
    if (e._tick) { pl([q.x - (ux + nx) * asz * 0.5, q.y - (uy + ny) * asz * 0.5, q.x + (ux + nx) * asz * 0.5, q.y + (uy + ny) * asz * 0.5]); return; }
    const bx = q.x + ux * d * asz, by = q.y + uy * d * asz, w = asz / 6;
    fill([[q.x, q.y, bx + nx * w, by + ny * w, bx - nx * w, by - ny * w]]);
  };
  head(q1, dir); head(q2, -dir);
  let ang = Math.atan2(uy, ux);
  if (ang > Math.PI / 2 + 1e-9) ang -= Math.PI; else if (ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
  const tx = e.textPoint && e._textMoved ? e.textPoint : { x: (q1.x + q2.x) / 2 - Math.sin(ang) * txt * 0.35, y: (q1.y + q2.y) / 2 + Math.cos(ang) * txt * 0.35 };
  text(tx.x, tx.y, txt, ang, dimText(e, g.meas), 'center', 'bottom');
}

/** u2-9-shx-font: ölçü yazısı için STANDARD stilinin yalnız yazı tipi alanları (genişlik / eğiklik ölçünün kendisinde) */
const dimFontMemo = new WeakMap();
function dimFontProps(styles) {
  if (dimFontMemo.has(styles)) { const m = dimFontMemo.get(styles); if (m.st === styles.get('STANDARD')) return m.v; }
  const st = styles.get('STANDARD');
  const p = st ? textProps({ styleName: 'STANDARD', textHeight: 1 }, styles, true) : null;
  const v = p && (p.sx || p.ff || p.tf) ? { ff: p.ff, fi: p.fi, fb: p.fb, sx: p.sx, bx: p.bx, tf: p.tf } : null;
  dimFontMemo.set(styles, { st, v });
  return v;
}

function arrow(from, tip, size, pl) {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x);
  const s = size, w = 0.33;
  pl([tip.x - s * Math.cos(a - w), tip.y - s * Math.sin(a - w), tip.x, tip.y, tip.x - s * Math.cos(a + w), tip.y - s * Math.sin(a + w)]);
}

export function primsBBox(prims) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
  for (const p of prims) {
    if (p.infinite) continue;
    if (p.t === 'pl') for (let i = 0; i < p.pts.length; i += 2) add(p.pts[i], p.pts[i + 1]);
    else if (p.t === 'fill' || p.t === 'wipe') for (const r of p.rings) for (let i = 0; i < r.length; i += 2) add(r[i], r[i + 1]);
    else if (p.t === 'img') { const b = imgBox(p); add(b[0], b[1]); add(b[2], b[3]); }
    else if (p.t === 'text') {
      const w = textWidth(p.str, p.h) * (p.wf || 1);
      const c = Math.cos(p.rot), s = Math.sin(p.rot), k = Math.tan(p.obl || 0); // eğiklik: üst kenar k·h kayar
      const dx = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0;
      for (const [u, v] of [[dx - 0.3 * k * p.h, -p.h * 0.3], [dx + w - 0.3 * k * p.h, -p.h * 0.3], [dx + k * p.h, p.h], [dx + w + k * p.h, p.h]]) add(p.x + u * c - v * s, p.y + u * s + v * c);
    }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}
