// XCLIP — blok / dış referans eklemesinin (INSERT) kırpma sınırı. Saf geometri (DOM yok).
//
// Veri modeli (INSERT._xclip):
//   { pts: [x0, y0, x1, y1, ...]   kırpma çokgeni, BLOK TANIMI koordinatlarında (ekleme dönüşümünden önce)
//     invert: false                 true: sınırın İÇİ gizlenir (AutoCAD "Invert clip")
//     on: true }                    false: sınır saklanır ama kırpma uygulanmaz (XCLIP OFF)
// Sınır blok koordinatlarında tutulduğundan ekleme taşınınca / döndürülünce / ölçeklenince sınır da onunla gider
// (AutoCAD SPATIAL_FILTER mantığı). Dikdörtgen sınır 4 köşeli çokgen olarak saklanır.
//
// Kırpma algoritmaları:
//   - Çizgi / çoklu çizgi: her doğru parçası sınır kenarlarıyla kesiştirilir (parametrik t değerleri), parça
//     alt parçalara bölünür ve her alt parçanın orta noktası çokgen içinde mi diye çift-tek (even-odd) ışın
//     testiyle sınanır. İçbükey (konkav) sınırlarda da doğrudur. Karmaşıklık O(parça × kenar).
//   - Dolgu (tarama / SOLID): Sutherland–Hodgman çokgen kırpması (Sutherland & Hodgman, "Reentrant polygon
//     clipping", CACM 17(1), 1974). İçbükey sınır önce kulak kesme (ear clipping) ile üçgenlere ayrılır; her üçgenle
//     kesişim ayrı halkadır. Ters kırpmada kesişim bölgesi ek halka olarak eklenir (çift-tek kuralıyla delik).
//   - Yazı ve resim: dayanak noktası (yazı) / merkez (resim) sınır içindeyse tutulur (AutoCAD yazıyı geometrik
//     kırpar; VoltCAD'de yazı bütün kalır — belgelenmiş sınır).
// Kaynak fikir: ezdxf xclip modülü (MIT, src/ezdxf/xclip.py) — kod kopyalanmadı, yalnız veri modeli karşılaştırıldı.

import { infPrim, infSpan } from './infline.js';
import { mul, translate, rotate, scale, apply } from './geometry.js';
import { ocsMatrix, planMul } from './ocs.js';
import { t } from './i18n.js';

/** INSERT'in blok koordinatından dünya koordinatına dönüşümü (geometry.js tess ile aynı sıra; ilk dizi hücresi) */
export function insertMatrix(e, block) {
  const bp = block?.basePoint || { x: 0, y: 0 };
  const ip = e.insertionPoint || { x: 0, y: 0 };
  return mul(translate(ip.x, ip.y), mul(rotate(e.rotation || 0), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y))));
}

/** Eklemenin blok → bulunduğu alan matrisi, geometry.js tess ile aynı: serbest dönüşüm (_xf) ve ters ekstrüzyon (0,0,-1: X aynalanır) dahil */
export function clipMatrix(e, block) {
  let m = insertMatrix(e, block);
  m = planMul(ocsMatrix(e), m); // −Z normal: ayna, eğik: izdüşüm
  return e._xf ? mul(e._xf, m) : m;
}

/** 2B afin matrisin tersi (tekil ise null) */
export function invertMatrix(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** Düz dizi [x,y,...] noktalarını dönüştürür */
export function transformPts(m, pts) {
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) { const p = apply(m, pts[i], pts[i + 1]); out[i] = p[0]; out[i + 1] = p[1]; }
  return out;
}

/** İki köşeden eksene paralel dikdörtgen (dünya koordinatı, saat yönü tersine) */
export function rectPts(a, b) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/** Ardışık yinelenen ve kapanışta tekrar eden noktaları temizler; en az 3 köşe yoksa null */
export function cleanPolygon(pts, eps = 1e-9) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const n = out.length;
    if (n >= 2 && Math.abs(out[n - 2] - x) <= eps && Math.abs(out[n - 1] - y) <= eps) continue;
    out.push(x, y);
  }
  while (out.length >= 4 && Math.abs(out[0] - out[out.length - 2]) <= eps && Math.abs(out[1] - out[out.length - 1]) <= eps) out.length -= 2;
  if (out.length < 6) return null;
  return Math.abs(polygonArea(out)) > eps * eps ? out : null;
}

/** İşaretli alan (saat yönü tersine pozitif) */
export function polygonArea(p) {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i += 2) { const j = (i + 2) % n; s += (p[i] - p[0]) * (p[j + 1] - p[1]) - (p[j] - p[0]) * (p[i + 1] - p[1]); } // ilk köşeye göre: UTM koordinatında yuvarlama hatası olmaz
  return s / 2;
}

/** Çift-tek kuralıyla nokta çokgen içinde mi (kenar üstü belirsiz) */
export function pointInPolygon(x, y, p) {
  let inside = false;
  for (let i = 0, n = p.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Çokgen dışbükey mi (Sutherland–Hodgman kesinliği için) */
export function isConvex(p) {
  let sign = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = p[2 * i], ay = p[2 * i + 1], bx = p[2 * ((i + 1) % n)], by = p[2 * ((i + 1) % n) + 1], cx = p[2 * ((i + 2) % n)], cy = p[2 * ((i + 2) % n) + 1];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-12) continue;
    const s = z > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

export function bboxOf(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < p.length; i += 2) { const x = p[i], y = p[i + 1]; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
const boxesOverlap = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/**
 * Bir doğru parçasını sınırla böler: [t0, t1] aralıklarından tutulacak olanlar (keepInside xor invert)
 * @returns {Array<[number, number]>} t aralıkları (0..1)
 */
export function clipSegment(ax, ay, bx, by, poly, invert = false) {
  const ts = [0, 1];
  const dx = bx - ax, dy = by - ay;
  for (let i = 0, n = poly.length, j = n - 2; i < n; j = i, i += 2) {
    const cx = poly[j], cy = poly[j + 1], ex = poly[i] - cx, ey = poly[i + 1] - cy;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-18) continue;
    const t = ((cx - ax) * ey - (cy - ay) * ex) / den;
    const u = ((cx - ax) * dy - (cy - ay) * dx) / den;
    if (t > 0 && t < 1 && u >= -1e-12 && u <= 1 + 1e-12) ts.push(t);
  }
  ts.sort((a, b) => a - b);
  const out = [];
  for (let k = 0; k + 1 < ts.length; k++) {
    const t0 = ts[k], t1 = ts[k + 1];
    if (t1 - t0 < 1e-12) continue;
    const tm = (t0 + t1) / 2;
    const inside = pointInPolygon(ax + dx * tm, ay + dy * tm, poly);
    if (inside !== invert) {
      const last = out[out.length - 1];
      if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1; else out.push([t0, t1]);
    }
  }
  return out;
}

/**
 * Çoklu çizgiyi (düz dizi) kırpar → tutulan parçalar (her biri açık çoklu çizgi düz dizisi)
 * closed: kapalı çizgide son → ilk kenar da işlenir.
 */
export function clipPolyline(pts, closed, poly, invert = false) {
  const n = pts.length / 2;
  if (n < 2) return [];
  const segs = closed ? n : n - 1;
  const pieces = [];
  let cur = null;
  for (let s = 0; s < segs; s++) {
    const i = s * 2, j = ((s + 1) % n) * 2;
    const ax = pts[i], ay = pts[i + 1], bx = pts[j], by = pts[j + 1];
    const keep = clipSegment(ax, ay, bx, by, poly, invert);
    for (const [t0, t1] of keep) {
      const x0 = ax + (bx - ax) * t0, y0 = ay + (by - ay) * t0, x1 = ax + (bx - ax) * t1, y1 = ay + (by - ay) * t1;
      if (cur && t0 < 1e-12 && Math.abs(cur[cur.length - 2] - x0) < 1e-9 && Math.abs(cur[cur.length - 1] - y0) < 1e-9) cur.push(x1, y1);
      else { cur = [x0, y0, x1, y1]; pieces.push(cur); }
      if (t1 < 1 - 1e-12) cur = null;
    }
    if (!keep.length) cur = null;
  }
  // kapalı çizgide ilk ve son parça başlangıç noktasında birleşiyorsa tek parça yapılır
  if (closed && pieces.length > 1) {
    const f = pieces[0], l = pieces[pieces.length - 1];
    if (Math.abs(f[0] - l[l.length - 2]) < 1e-9 && Math.abs(f[1] - l[l.length - 1]) < 1e-9) { pieces.pop(); pieces[0] = l.concat(f.slice(2)); }
  }
  return pieces;
}

/** Çokgeni dışbükey parçalara ayırır: dışbükeyse kendisi, değilse kulak kesme üçgenleri (köprülü "anahtar deliği" halkası dahil) */
export function convexParts(poly) {
  if (isConvex(poly)) return [poly];
  let idx = Array.from({ length: poly.length / 2 }, (_, i) => i);
  if (polygonArea(poly) < 0) idx.reverse();
  const X = (i) => poly[2 * i], Y = (i) => poly[2 * i + 1], out = [];
  const cr = (a, b, c) => (X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a));
  const same = (a, b) => X(a) === X(b) && Y(a) === Y(b);
  while (idx.length > 3) {
    const n = idx.length;
    let cut = -1;
    for (let i = 0; i < n && cut < 0; i++) {
      const a = idx[(i + n - 1) % n], b = idx[i], c = idx[(i + 1) % n], area = cr(a, b, c);
      if (area === 0) { cut = i; break; } // doğrusal köşe: üçgen üretmez
      if (area < 0) continue;
      if (!idx.some((q) => q !== a && q !== b && q !== c && !same(q, a) && !same(q, b) && !same(q, c) && cr(a, b, q) >= 0 && cr(b, c, q) >= 0 && cr(c, a, q) >= 0)) cut = i;
    }
    if (cut < 0) return [poly]; // kendini kesen sınır: yaklaşık kırpma
    const a = idx[(cut + n - 1) % n], b = idx[cut], c = idx[(cut + 1) % n];
    if (cr(a, b, c) > 0) out.push([X(a), Y(a), X(b), Y(b), X(c), Y(c)]);
    idx.splice(cut, 1);
  }
  if (cr(idx[0], idx[1], idx[2]) > 0) out.push(idx.flatMap((i) => [X(i), Y(i)]));
  return out;
}

/** Sutherland–Hodgman: subject çokgenini clip çokgeniyle kesiştirir (clip yönü otomatik) */
export function clipRing(subject, clip) {
  const ccw = polygonArea(clip) > 0;
  let out = subject;
  const n = clip.length;
  for (let i = 0, j = n - 2; i < n && out.length >= 6; j = i, i += 2) {
    const ax = clip[j], ay = clip[j + 1], bx = clip[i], by = clip[i + 1];
    const side = (x, y) => { const z = (bx - ax) * (y - ay) - (by - ay) * (x - ax); return ccw ? z >= -1e-12 : z <= 1e-12; };
    const inp = out; out = [];
    for (let k = 0, m = inp.length, q = m - 2; k < m; q = k, k += 2) {
      const px = inp[q], py = inp[q + 1], cx = inp[k], cy = inp[k + 1];
      const pin = side(px, py), cin = side(cx, cy);
      if (cin) {
        if (!pin) { const r = lineX(px, py, cx, cy, ax, ay, bx, by); if (r) out.push(r[0], r[1]); }
        out.push(cx, cy);
      } else if (pin) { const r = lineX(px, py, cx, cy, ax, ay, bx, by); if (r) out.push(r[0], r[1]); }
    }
  }
  return out.length >= 6 ? out : null;
}
function lineX(px, py, cx, cy, ax, ay, bx, by) {
  const dx = cx - px, dy = cy - py, ex = bx - ax, ey = by - ay;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-18) return null;
  const t = ((ax - px) * ey - (ay - py) * ex) / den;
  return [px + dx * t, py + dy * t];
}

/** XLINE / RAY kırpma: içte kalan parça sonlu; ters kırpmada dışa giden uçlar ışın olarak sonsuz kalır (kapsam büyümez) */
function clipInfinite(p, poly, pb, invert, out) {
  const g = infPrim(p), pad = 1 + Math.max(pb[2] - pb[0], pb[3] - pb[1]);
  const span = g && infSpan(g, pb[0] - pad, pb[1] - pad, pb[2] + pad, pb[3] + pad);
  if (!span) { if (invert) out.push(p); return; }
  if (invert && g.ray) span[0] = 0; // sınırın uzağından gelen ışın kendi başlangıcından çizilir, geriye uzamaz
  const at = (t) => [g.x + g.dx * t, g.y + g.dy * t], [t0, t1] = span;
  const pieces = clipPolyline([...at(t0), ...at(t1)], false, poly, invert);
  if (!invert) { for (const pts of pieces) out.push({ ...p, pts, infinite: undefined, ray: undefined }); return; }
  const lo = !(g.ray && t0 <= 0), touch = (x, y, t) => Math.hypot(x - at(t)[0], y - at(t)[1]) < 1e-9 * pad; // lo: çizgi geriye de sonsuz
  if (pieces.length === 1 && touch(pieces[0][0], pieces[0][1], t0) && touch(pieces[0].at(-2), pieces[0].at(-1), t1)) { out.push(p); return; }
  const ray = (x, y, s) => ({ ...p, pts: [x, y, x + s * g.dx * 1e7, y + s * g.dy * 1e7], infinite: true, ray: true });
  for (const q of pieces) {
    if (touch(q.at(-2), q.at(-1), t1)) out.push(ray(q[0], q[1], 1));
    else if (lo && touch(q[0], q[1], t0)) out.push(ray(q.at(-2), q.at(-1), -1));
    else out.push({ ...p, pts: q, infinite: undefined, ray: undefined });
  }
}

/**
 * Çizim ilkellerini (geometry.js tess çıktısı) dünya koordinatındaki kırpma çokgenine göre kırpar.
 * @param {object[]} prims  {t:'pl'|'fill'|'wipe'|'text'|'img', ...}
 * @param {number[]} poly   dünya koordinatında kırpma çokgeni (düz dizi)
 * @param {boolean} invert  true: içi gizle
 * @returns {object[]} yeni ilkel listesi (girdi değiştirilmez)
 */
export function clipPrims(prims, poly, invert = false) {
  const pb = bboxOf(poly);
  const out = [];
  const parts = prims.some((p) => p.t === 'fill' || p.t === 'wipe') ? convexParts(poly) : [];
  for (const p of prims) {
    if (p.infinite) { clipInfinite(p, poly, pb, invert, out); continue; }
    if (p.t === 'pl') {
      const b = bboxOf(p.pts);
      if (!boxesOverlap(b, pb)) { if (invert) out.push(p); continue; } // tamamen dışarıda
      for (const piece of clipPolyline(p.pts, !!p.closed, poly, invert)) {
        const closedWhole = p.closed && piece.length === p.pts.length + 2 && piece[0] === p.pts[0] && piece[1] === p.pts[1];
        out.push(closedWhole ? { ...p, pts: p.pts } : { ...p, pts: piece, closed: false, infinite: undefined });
      }
    } else if (p.t === 'fill' || p.t === 'wipe') {
      const rings = [];
      let any = false;
      for (const r of p.rings) {
        const rb = bboxOf(r);
        if (!boxesOverlap(rb, pb)) { if (invert) rings.push(r); continue; }
        const inter = parts.map((q) => clipRing(r, q)).filter(Boolean);
        if (!invert) { if (inter.length) { rings.push(...inter); any = true; } }
        else { rings.push(r, ...inter); any = true; }
      }
      if (rings.length) out.push(any || invert ? { ...p, rings } : p);
    } else if (p.t === 'text') {
      if (pointInPolygon(p.x, p.y, poly) !== invert) out.push(p);
    } else if (p.t === 'img') {
      // Ü2.4: resim gerçekten kırpılır (clips: her öğe tek–çift kuralıyla bir bölge, hepsinin kesişimi görünür)
      const c = [[0, 0], [p.W, 0], [p.W, p.H], [0, p.H]].flatMap(([i, j]) => [p.o[0] + i * p.u[0] + j * p.v[0], p.o[1] + i * p.u[1] + j * p.v[1]]);
      if (!boxesOverlap(bboxOf(c), pb)) { if (invert) out.push(p); continue; }
      out.push({ ...p, clips: [...(p.clips || []), invert ? [c, poly] : [poly]] });
    } else out.push(p);
  }
  return out;
}

/** Ekleme için dünya koordinatında kırpma çokgeni (yoksa / kapalıysa null) */
export function worldClipPolygon(e, block) {
  const c = e?._xclip;
  if (!c || c.on === false || !Array.isArray(c.pts) || c.pts.length < 6) return null;
  return transformPts(clipMatrix(e, block), c.pts);
}

/**
 * Belge öğesinin ilkellerine (doc._build sonrası) kırpma uygular; çerçeve isteğe bağlı (XCLIPFRAME ≥ 1).
 * Üst düzey INSERT içindir; iç içe eklemenin kırpmasını tess, clipNested ile uygular (çerçevesiz).
 */
export function applyXclip(e, prims, blocks, { frame = 0, frameLayer = null } = {}) {
  if (e?.type !== 'INSERT' || !e._xclip || !prims.length) return prims; // boş (boşaltılmış) içerikte çerçeve de çizilmez
  const poly = worldClipPolygon(e, blocks?.get?.(e.name));
  if (!poly) return prims;
  const res = clipPrims(prims, poly, !!e._xclip.invert);
  if (frame >= 1) res.push({ t: 'pl', pts: poly.slice(), closed: true, curve: false, layer: frameLayer || e.layer || '0', color: null, lt: null, lw: null, lts: 1, _xclipFrame: true, ...(frame === 2 ? { noplot: true } : {}) }); // 2: ekranda var, çıktıda yok
  return res;
}

/** İç içe (blok içindeki) eklemenin kırpması; m: eklemenin bulunduğu bloğun dünya matrisi (eklemenin kendi _xf / ekstrüzyonu hariç) (geometry.js tess çağırır) */
export function clipNested(e, block, prims, m) {
  const poly = worldClipPolygon(e, block);
  return poly && prims.length ? clipPrims(prims, transformPts(m, poly), !!e._xclip.invert) : prims;
}

/** Dünya koordinatındaki çokgeni ekleme için blok koordinatına çevirir (kayıt biçimi) */
export function makeClip(e, block, worldPts, { invert = false } = {}) {
  const inv = invertMatrix(clipMatrix(e, block));
  if (!inv) throw new Error(t('Ekleme ölçeği sıfır — kırpma sınırı tanımlanamaz'));
  const clean = cleanPolygon(worldPts);
  if (!clean) throw new Error(t('Kırpma sınırı en az 3 farklı köşe ve sıfırdan büyük alan gerektirir'));
  return { pts: transformPts(inv, clean).map((v) => +v.toPrecision(15)), invert: !!invert, on: true };
}

// ---------------- DXF / XDATA kalıcılığı ----------------
// VoltCAD XDATA (1000 dizgi ≤ 255 bayt) için kısa metin: "<köşe sayısı><bayraklar>;x,y;x,y;..."  bayrak: i (ters), o (kapalı).
// Köşe sayısı, parçalara bölünmüş metnin eksiksiz birleştirildiğini doğrular.
export function encodeClip(c) {
  if (!c || !Array.isArray(c.pts) || c.pts.length < 6) return '';
  const f = (c.invert ? 'i' : '') + (c.on === false ? 'o' : '');
  const nums = [];
  for (let i = 0; i + 1 < c.pts.length; i += 2) nums.push(`${fmtNum(c.pts[i])},${fmtNum(c.pts[i + 1])}`);
  return `${nums.length}${f};${nums.join(';')}`;
}
export function decodeClip(s) {
  if (typeof s !== 'string' || !s.includes(';')) return null;
  const parts = s.split(';');
  const m = /^(\d+)([io]*)$/.exec(parts.shift());
  if (!m) return null;
  const f = m[2];
  const pts = [];
  for (const q of parts) { const [x, y] = q.split(',').map(Number); if (!Number.isFinite(x) || !Number.isFinite(y)) return null; pts.push(x, y); }
  if (pts.length < 6 || pts.length !== 2 * +m[1]) return null;
  return { pts, invert: f.includes('i'), on: !f.includes('o') };
}
const fmtNum = (v) => { const s = (+v).toPrecision(12); return String(+s); };

/** XCLIP XDATA parça sayısı üst sınırı — yazıcı (src/ext/xref.js) bu kadar alan kaydeder: 16 × 240 = 3840 karakter */
export const CLIP_MAX_CHUNKS = 16;
/** Kırpma sınırı DXF XDATA'sına sığıyor mu (sığmazsa DXF'te yalnız SPATIAL_FILTER kalır; VoltCAD geri okumaz) */
export const clipFitsXdata = (c) => !!chunkString(encodeClip(c));
/** Uzun dizgiyi XDATA'ya sığacak parçalara böler (her parça ≤ size karakter) */
export function chunkString(s, size = 240, max = CLIP_MAX_CHUNKS) {
  const out = [];
  for (let i = 0; i < s.length && out.length < max; i += size) out.push(s.slice(i, i + size));
  return out.length * size >= s.length ? out : null; // sığmıyorsa null (çok köşeli sınır)
}

/**
 * AutoCAD SPATIAL_FILTER nesnesinin DXF grupları (OBJECTS bölümü) — AutoCAD/BricsCAD kırpmayı görür.
 * DXF başvurusu: SPATIAL_FILTER (AcDbFilter / AcDbSpatialFilter): 70 köşe sayısı, 10/20 köşeler (blok koordinatı),
 * 210 normal, 11 başlangıç, 71 kırpma açık mı, 72/73 ön/arka kırpma, ardından iki 3×4 matris (40 ×12, satır öncelikli):
 * eklemenin ters dönüşümü ve sınır dönüşümü. Köşeler zaten blok koordinatında olduğundan ikisi de birim matristir.
 * Ters kırpma: dış çerçeve + köprü + delik tek çokgen ("anahtar deliği") olarak yazılır; bounds = blok içeriğinin sınırları.
 */
export function spatialFilterPairs(c, { handle, owner, num, bounds = null }) {
  const p = c.invert ? keyhole(c.pts, bounds) : c.pts;
  const rect = p.length === 8 && isAxisRect(p);
  const pts = rect ? [[Math.min(p[0], p[4]), Math.min(p[1], p[5])], [Math.max(p[0], p[4]), Math.max(p[1], p[5])]] : pairsOf(p);
  const r = [[0, 'SPATIAL_FILTER'], [5, handle], [102, '{ACAD_REACTORS'], [330, owner], [102, '}'], [330, owner], [100, 'AcDbFilter'], [100, 'AcDbSpatialFilter'], [70, String(pts.length)]];
  for (const [x, y] of pts) r.push([10, num(x)], [20, num(y)]);
  r.push([210, '0.0'], [220, '0.0'], [230, '1.0'], [11, '0.0'], [21, '0.0'], [31, '0.0'], [71, c.on === false ? '0' : '1'], [72, '0'], [73, '0']);
  const id = ['1.0', '0.0', '0.0', '0.0', '0.0', '1.0', '0.0', '0.0', '0.0', '0.0', '1.0', '0.0'];
  for (const v of [...id, ...id]) r.push([40, v]);
  return r;
}
/** Ters kırpma sınırı: içeriği (bounds) aşan dış dikdörtgen, en soldaki köşeye köprü (deliğin kenarını kesemez) ve ters yönde delik */
export function keyhole(pts, bounds) {
  const b = bboxOf([...pts, ...(bounds && bounds.every(Number.isFinite) ? bounds : [])]), d = Math.max(b[2] - b[0], b[3] - b[1]) * 0.05 || 1;
  const o = [b[0] - d, b[1] - d, b[2] + d, b[3] + d], hole = pairsOf(pts);
  if (polygonArea(pts) > 0) hole.reverse();
  let k = 0;
  hole.forEach((q, i) => { if (q[0] < hole[k][0] || (q[0] === hole[k][0] && q[1] < hole[k][1])) k = i; });
  const h = [...hole.slice(k), ...hole.slice(0, k + 1)];
  return [o[0], o[1], o[2], o[1], o[2], o[3], o[0], o[3], o[0], o[1], ...h.flat()];
}

const near = (a, b, e) => Math.abs(a - b) <= e;
/** DXF / DWG'den gelen 12 sayılık matris → 2B afin; satır (3×4) ve sütun (4×3) düzeni kendiliğinden ayırt edilir */
export function affine12(v) {
  if (!Array.isArray(v) || v.length < 12 || !v.every(Number.isFinite)) return [1, 0, 0, 1, 0, 0];
  return near(v[8], 0, 1e-12) && near(v[9], 0, 1e-12) ? [v[0], v[4], v[1], v[5], v[3], v[7]] : [v[0], v[1], v[3], v[4], v[9], v[10]];
}
/**
 * SPATIAL_FILTER → INSERT._xclip. cur: aynı eklemenin VoltCAD XDATA'sından gelen sınırı; dosyadaki sınır hâlâ onunla aynıysa cur
 * döner (ters kırpma bilgisi ve tam sayılar korunur), başka programda değiştirildiyse dosyadaki geçerlidir.
 * @param {{pts: number[], on: boolean, inverse: number[], transform: number[]}} f
 */
export function clipFromFilter(f, cur = null) {
  let p = f?.pts;
  if (!Array.isArray(p) || p.length < 4 || p.length % 2 || !p.every(Number.isFinite)) return cur;
  if (p.length === 4) p = rectPts([p[0], p[1]], [p[2], p[3]]);
  const back = invertMatrix(affine12(f.transform)), pts = cleanPolygon(transformPts(mul(affine12(f.inverse), back || [1, 0, 0, 1, 0, 0]), p));
  if (!pts) return cur;
  if (cur) {
    const b = bboxOf(cur.pts), eps = 1e-6 * Math.max(b[2] - b[0], b[3] - b[1]) + 1e-10 * Math.max(1, ...b.map(Math.abs)), extra = cur.invert ? 6 : 0;
    const has = (q) => (q.length === cur.pts.length + 2 * extra) && pairsOf(cur.pts).every(([x, y]) => pairsOf(q).some((r) => near(r[0], x, eps) && near(r[1], y, eps)));
    // has(p): eski VoltCAD dosyası (matrisi yanlış yazılmıştı). Yalnız açık / kapalı durumu değişmişse sınır ve ters bilgisi korunur
    if (has(pts) || has(p)) return (cur.on !== false) === !!f.on ? cur : { ...cur, on: !!f.on };
  }
  return { pts: pts.map((v) => +v.toPrecision(15)), invert: false, on: !!f.on };
}
const hx = (h) => String(h ?? '').toUpperCase().replace(/^0+(?=.)/, '');
/** Dosyadaki kırpma sınırlarını eklemelere işler (_xclip). lists: nesne dizileri → sınırı işlenen eklemeler */
export function applyFileClips(db, lists) {
  const by = new Map(), out = [];
  for (const c of db?.xref?.clips || []) { by.set('x' + c.xdict, c); if (c.ins) by.set('h' + c.ins, c); }
  if (!by.size) return out;
  for (const l of lists) for (const e of l || []) {
    if (e?.type !== 'INSERT') continue;
    const c = (e.ownerDictionaryHardId && by.get('x' + hx(e.ownerDictionaryHardId))) || (e.handle && by.get('h' + hx(e.handle)));
    const r = c && clipFromFilter(c, e._xclip || null);
    if (r) { e._xclip = r; out.push(e); }
  }
  return out;
}
function pairsOf(p) { const o = []; for (let i = 0; i + 1 < p.length; i += 2) o.push([p[i], p[i + 1]]); return o; }
function isAxisRect(p) {
  const xs = new Set([p[0], p[2], p[4], p[6]].map((v) => +v.toPrecision(12))), ys = new Set([p[1], p[3], p[5], p[7]].map((v) => +v.toPrecision(12)));
  return xs.size === 2 && ys.size === 2;
}
