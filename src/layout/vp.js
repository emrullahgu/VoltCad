// Pafta görünüm penceresi (VIEWPORT) — saf mantık, DOM yok. Belge: docs/features/pafta.md · testler: tests/r6-pafta*.test.js
//
// Model alanları (layout.viewports[i]):
//   viewportCenter, width, height   kâğıttaki dikdörtgen
//   displayCenter                   görünüm merkezi (DCS): DCS = R(twist)·(WCS − targetPoint)
//   viewHeight                      pencerenin yüksekliğine düşen model boyu (ölçek = height / viewHeight)
//   twistAngle                      görünüm dönüklüğü, derece (içerik saat yönünün tersine döner; DXF 51)
//   off                             true: içeriği gösterilmez (DXF 68 = 0, 90 bit 0x20000)
//   locked                          görünüm kilidi (tanımsızsa statusBitFlags bit 0x4000)
//   clipUid                         dikdörtgen olmayan pencerede sınır nesnesinin UID'si (paftadaki kapalı nesne)
//
// Kâğıt = merkez + (height / viewHeight) · (R(twist)·(WCS − hedef) − displayCenter)

export const VP_LOCK = 0x4000, VP_OFF = 0x20000, VP_NONRECT = 0x10000;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const fin = Number.isFinite;

export const vpValid = (vp) => !!vp?.viewportCenter && vp.width > 0 && vp.height > 0 && vp.viewHeight > 0;
export const vpLocked = (vp) => (vp?.locked !== undefined ? !!vp.locked : !!((vp?.statusBitFlags | 0) & VP_LOCK));
export const vpOff = (vp) => !!vp?.off;
export const vpTwist = (vp) => (fin(vp?.twistAngle) ? vp.twistAngle : 0) * D2R;
/** Yazıcıların 90 grubu: bilinen bitler + kilit, kapalı, dikdörtgen olmayan */
export function vpFlags(vp, base = vp?.statusBitFlags ?? 32864, clip = null) {
  let f = (base | 0) & ~(VP_LOCK | VP_OFF);
  if (vpLocked(vp)) f |= VP_LOCK;
  if (vpOff(vp)) f |= VP_OFF;
  if (clip != null) f = clip ? f | VP_NONRECT : f & ~VP_NONRECT;
  return f;
}

/**
 * Eski sürümün .vcad'inde yanlışlıkla kapalı kalmış olabilecek pencereler. LibreDWG geçerli olmayan paftaların penceresine durum = 0 yazar;
 * eski sürüm bunu "kapalı" diye saklıyordu. Gerçekten kapalı pencerede bayrak biti (VP_OFF) de vardır. Dönüş: [{L, vps}]
 */
export const suspectOff = (layouts) => (layouts || []).map((L) => ({ L, vps: (L.viewports || []).filter((v) => vpOff(v) && v.status === 0 && Number.isInteger(v.statusBitFlags) && !(v.statusBitFlags & VP_OFF)) })).filter((x) => x.vps.length);
/** Dosyadan okunan pencere → model alanları (yerinde); önceden yazılmış alana dokunulmaz (.vcad) */
export function normalizeVp(vp) {
  if (vp.off === undefined && (vp.status === 0 || (vp.statusBitFlags | 0) & VP_OFF)) vp.off = true;
  if (!fin(vp.twistAngle) && fin(vp.viewTwistAngle) && Math.abs(vp.viewTwistAngle) > 1e-12) vp.twistAngle = norm360(+(vp.viewTwistAngle * R2D).toFixed(10));
  return vp;
}
/**
 * Yükleme sonu (kancalardan sonra: UID'ler kesin): dikdörtgen olmayan pencerenin sınır nesnesi tutamaçtan UID'ye bağlanır,
 * dönüklük dosyadaki 51 grubundan (derece) alınır. raws: tutamaç → {body} (db.x2.vps; DWG'de boş)
 * native: .vcad açılışı. Önceki sürümün dosyasında kapalı / dönük / sınır alanları yoktur, ham alanlardan tamamlanır;
 * dosyada bulunan alan (false, 0, null dâhil) kullanıcının son hâlidir, değiştirilmez.
 */
export function linkVps(layouts, raws, norm, ensureUid, native = false) {
  for (const L of layouts || []) {
    let by = null;
    for (const vp of L.viewports || []) {
      if (!vp) continue;
      const own = native && fin(vp.twistAngle);
      if (native) normalizeVp(vp);
      const raw = raws?.[norm(vp.handle)]?.body, b = Array.isArray(raw) ? raw : null, val = (c) => b?.find((p) => p?.[0] === c)?.[1];
      const tw = Number.parseFloat(val(51));
      if (fin(tw) && !own) { if (norm360(tw)) vp.twistAngle = norm360(tw); else if (vp.twistAngle) vp.twistAngle = 0; }
      const h = norm(b ? val(340) : vp.clippingBoundaryId);
      if (!h || (native ? vp.clipUid !== undefined : vp.clipUid)) continue;
      by ||= new Map((L.entities || []).map((e) => [norm(e.handle), e]));
      const e = by.get(h);
      if (e) vp.clipUid = ensureUid(e);
    }
  }
}
export const norm360 = (a) => { const r = ((a % 360) + 360) % 360; return 360 - r < 1e-9 ? 0 : r; };

/** {s: kâğıt/model, c, s: sinüs…} — tekrarlı dönüşümlerde bir kez hesaplanır */
export function vpMap(vp) {
  const k = vp.height / vp.viewHeight, a = vpTwist(vp), ca = Math.cos(a), sa = Math.sin(a);
  const c = vp.viewportCenter, dc = vp.displayCenter || { x: 0, y: 0 }, T = vp.targetPoint || { x: 0, y: 0 };
  const tx = T.x || 0, ty = T.y || 0, dx = dc.x || 0, dy = dc.y || 0;
  return {
    k, a,
    toPaper: (x, y) => { const u = x - tx, v = y - ty; return [c.x + k * (ca * u - sa * v - dx), c.y + k * (sa * u + ca * v - dy)]; },
    toModel: (x, y) => { const u = (x - c.x) / k + dx, v = (y - c.y) / k + dy; return [tx + ca * u + sa * v, ty - sa * u + ca * v]; },
    /** afin [a b c d e f] (src/geometry.js apply): model → kâğıt */
    matrix: () => [k * ca, k * sa, -k * sa, k * ca, c.x - k * (ca * tx - sa * ty + dx), c.y - k * (sa * tx + ca * ty + dy)],
  };
}
export const modelToPaper = (vp, x, y) => vpMap(vp).toPaper(x, y);
export const paperToModel = (vp, x, y) => vpMap(vp).toModel(x, y);
/** Pencerenin ortasındaki model noktası (WCS) */
export const vpModelCenter = (vp) => paperToModel(vp, vp.viewportCenter.x, vp.viewportCenter.y);
export function setVpModelCenter(vp, x, y) {
  const a = vpTwist(vp), T = vp.targetPoint || { x: 0, y: 0 }, u = x - (T.x || 0), v = y - (T.y || 0);
  vp.displayCenter = { ...(vp.displayCenter || {}), x: Math.cos(a) * u - Math.sin(a) * v, y: Math.sin(a) * u + Math.cos(a) * v };
}
/** Görünümü döndürür (derece); pencerenin ortasındaki model noktası yerinde kalır */
export function setVpTwist(vp, deg) {
  const [x, y] = vpModelCenter(vp);
  const d = norm360(deg);
  if (d) vp.twistAngle = d; else vp.twistAngle = 0;
  setVpModelCenter(vp, x, y);
}
/** 1:N ölçeği (kâğıt mm); unitMm: 1 model birimi kaç mm */
export const vpScaleN = (vp, unitMm) => (vpValid(vp) ? (vp.viewHeight * unitMm) / vp.height : NaN);
export function setVpScaleN(vp, N, unitMm) { if (N > 0 && unitMm > 0) vp.viewHeight = (vp.height * N) / unitMm; }

/** Pencere başka birimli çizime geçti: model birimindeki alanlar f ile çarpılır (kâğıt boyu, 1:N ölçeği ve gösterilen yer aynı kalır) */
export function scaleVpModel(vp, f) {
  if (f === 1 || !(f > 0)) return;
  const xy = (p) => p && { ...p, x: p.x * f, y: p.y * f };
  vp.viewHeight *= f; vp.displayCenter = xy(vp.displayCenter); vp.targetPoint = xy(vp.targetPoint);
}

/** Pencerede görünen model alanını saran WCS kutusu [x0, y0, x1, y1] */
export function vpModelBox(vp) {
  const m = vpMap(vp), c = vp.viewportCenter, w = vp.width / 2, h = vp.height / 2;
  const P = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => m.toModel(c.x + x, c.y + y));
  return [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
}
export const vpBox = (vp) => { const c = vp.viewportCenter; return [c.x - vp.width / 2, c.y - vp.height / 2, c.x + vp.width / 2, c.y + vp.height / 2]; };

/**
 * Pencerenin kâğıttaki dikdörtgenini değiştirir; ölçek ve modelin kâğıttaki yeri korunur (AutoCAD: sınırı esnetmek görünümü
 * ölçeklemez). follow: içerik pencereyle birlikte taşınır (görünüm merkezi değişmez).
 */
export function setVpBox(vp, [x0, y0, x1, y1], { follow = false } = {}) {
  const w = x1 - x0, h = y1 - y0;
  if (!(w > 1e-9) || !(h > 1e-9)) return false;
  const k = vp.height / vp.viewHeight, c = vp.viewportCenter, nx = (x0 + x1) / 2, ny = (y0 + y1) / 2;
  if (!follow && k > 0) { const dc = vp.displayCenter || { x: 0, y: 0 }; vp.displayCenter = { ...dc, x: dc.x + (nx - c.x) / k, y: dc.y + (ny - c.y) / k }; }
  vp.viewportCenter = { ...c, x: nx, y: ny };
  vp.width = w; vp.height = h;
  if (k > 0) vp.viewHeight = h / k;
  return true;
}

/**
 * TAŞI / DÖNDÜR / ÖLÇEKLE / AYNALA. İçerik ölçeği değişmez; döndürmede görünüm de döner (VPROTATEASSOC = 1).
 * VIEWPORT dikdörtgeni eksenlere paraleldir: 90°'nin katında en ve boy yer değiştirir, ara açıda dikdörtgen dik kalır.
 */
export function transformVp(e, m) {
  const c = e.viewportCenter, det = m[0] * m[3] - m[1] * m[2], s = Math.sqrt(Math.abs(det)) || 1;
  const x = m[0] * c.x + m[2] * c.y + m[4], y = m[1] * c.x + m[3] * c.y + m[5];
  const k = e.height / e.viewHeight;
  let w = e.width * s, h = e.height * s;
  if (det > 0) {
    const a = Math.atan2(m[1], m[0]) * R2D;
    if (Math.abs(a) > 1e-9) {
      const q = Math.round(a / 90);
      if (Math.abs(a - q * 90) < 1e-9 && q % 2) [w, h] = [h, w];
      setVpTwist(e, (e.twistAngle || 0) + a);
    }
  }
  e.viewportCenter = { ...c, x, y };
  e.width = w; e.height = h;
  if (k > 0) e.viewHeight = h / k;
}

/** ESNET: pencerede kalan köşelerin kenarları taşınır (dört köşe: pencere bütünüyle, içeriğiyle taşınır) */
export function stretchVp(e, inside, dx, dy) {
  let [x0, y0, x1, y1] = vpBox(e);
  const a = inside({ x: x0, y: y0 }), b = inside({ x: x1, y: y0 }), c = inside({ x: x1, y: y1 }), d = inside({ x: x0, y: y1 }), n = a + b + c + d;
  if (!n) return false;
  if (n === 4) { e.viewportCenter = { ...e.viewportCenter, x: e.viewportCenter.x + dx, y: e.viewportCenter.y + dy }; return true; }
  const one = n === 1, L = one ? a || d : a && d, R = one ? b || c : b && c, B = one ? a || b : a && b, T = one ? c || d : c && d;
  if (L) x0 += dx; if (R) x1 += dx; if (B) y0 += dy; if (T) y1 += dy;
  return setVpBox(e, [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]);
}

/** Model sınırlarını pencereye sığdıran standart ölçek (N) ve merkez uygulanır; dönen: N */
export function fitVp(vp, ext, unitMm, scales = []) {
  const [x0, y0, x1, y1] = ext, a = vpTwist(vp), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), w = x1 - x0, h = y1 - y0;
  const n = Math.max(((c * w + s * h) * unitMm) / vp.width, ((s * w + c * h) * unitMm) / vp.height, 1e-9);
  const N = [...scales].filter((v) => v > 0).sort((p, q) => p - q).find((v) => v >= n * (1 - 1e-9)) || (n > 1 ? Math.ceil(n) : n);
  setVpScaleN(vp, N, unitMm);
  setVpModelCenter(vp, (x0 + x1) / 2, (y0 + y1) / 2);
  return N;
}

/** Alanı n pencereye böler. düzen: 'v' yan yana, 'h' alt alta, 'l' / 'r' / 't' / 'b' büyük pencerenin yeri (3'lü), '4' 2×2 → [[x0, y0, x1, y1], …] */
export function splitBox([x0, y0, x1, y1], n, mode, gap = 0) {
  const w = x1 - x0, h = y1 - y0, g = Math.min(Math.max(0, gap), w / 4, h / 4), xs = (k) => Array.from({ length: k }, (_, i) => { const u = (w - g * (k - 1)) / k; return [x0 + i * (u + g), x0 + i * (u + g) + u]; });
  const ys = (k) => Array.from({ length: k }, (_, i) => { const u = (h - g * (k - 1)) / k; return [y1 - i * (u + g) - u, y1 - i * (u + g)]; });
  if (n === 4) return ys(2).flatMap(([a, b]) => xs(2).map(([p, q]) => [p, a, q, b]));
  if (n === 2 || mode === 'v' || mode === 'h') return n < 2 ? [[x0, y0, x1, y1]] : mode === 'h' ? ys(n).map(([a, b]) => [x0, a, x1, b]) : xs(n).map(([a, b]) => [a, y0, b, y1]);
  const X = xs(2), Y = ys(2);
  if (mode === 'l') return [[X[0][0], y0, X[0][1], y1], ...Y.map(([a, b]) => [X[1][0], a, X[1][1], b])];
  if (mode === 't') return [[x0, Y[0][0], x1, Y[0][1]], ...X.map(([a, b]) => [a, Y[1][0], b, Y[1][1]])];
  if (mode === 'b') return [[x0, Y[1][0], x1, Y[1][1]], ...X.map(([a, b]) => [a, Y[0][0], b, Y[0][1]])];
  return [[X[1][0], y0, X[1][1], y1], ...Y.map(([a, b]) => [X[0][0], a, X[0][1], b])];
}

// ---------------------------------------------------------------- dikdörtgen olmayan sınır
const CLIP_TYPES = new Set(['LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ELLIPSE', 'SPLINE', 'REGION']);
/** Nesne pencere sınırı olabilir mi (kapalı eğri) */
export function clipCandidate(e) {
  if (!CLIP_TYPES.has(e?.type)) return false;
  if (e.type === 'CIRCLE' || e.type === 'REGION') return true;
  if (e.type === 'ELLIPSE') { const d = Math.abs((e.endAngle ?? 2 * Math.PI) - (e.startAngle ?? 0)); return d < 1e-9 || d > 2 * Math.PI - 1e-9; }
  const P = e.type === 'SPLINE' ? (e.fitPoints?.length ? e.fitPoints : e.controlPoints) || [] : e.vertices || [];
  if ((e.flag ?? 0) & 1) return P.length >= (e.type === 'SPLINE' ? 3 : P.some((v) => v.bulge) ? 2 : 3);
  return P.length >= 4 && Math.hypot(P[0].x - P.at(-1).x, P[0].y - P.at(-1).y) < 1e-9;
}
/** Kâğıt belgesinde sınır öğesi {id, e, prims, bbox} ya da null */
export function clipItem(pd, vp) {
  if (!vp?.clipUid || !pd?.items) return null;
  const c = pd._clipIdx?.get(vp.clipUid), hit = c != null ? pd.items.get(c) : null;
  if (hit?.e?.uid === vp.clipUid) return hit;
  for (const it of pd.items.values()) if (it.e?.uid === vp.clipUid) {
    if (!pd._clipIdx) Object.defineProperty(pd, '_clipIdx', { value: new Map(), configurable: true });
    pd._clipIdx.set(vp.clipUid, it.id);
    return it;
  }
  return null;
}
/** Kırpma halkası [x0, y0, x1, y1, …] (kâğıt); pencere dikdörtgense ya da sınır bulunamıyorsa null */
export function clipRing(pd, vp) {
  return itemRing(clipItem(pd, vp));
}
/** Öğenin kapalı halkası [x0, y0, x1, y1, …] ya da null */
export function itemRing(it) {
  if (!it) return null;
  let best = null;
  for (const p of it.prims || []) {
    const r = p.t === 'pl' ? p.pts : p.t === 'fill' ? p.rings?.[0] : null;
    if (r?.length >= 6 && (!best || r.length > best.length)) best = r;
  }
  return best;
}
/** Halka alan kaplamıyor mu: bütün noktalar tek noktada ya da tek doğru üzerinde (kendini kesen halka geçerlidir) */
export function flatRing(r, tol = 1e-6) {
  let far = 0, dx = 0, dy = 0;
  for (let i = 2; i < r.length; i += 2) { const u = r[i] - r[0], v = r[i + 1] - r[1], d = Math.hypot(u, v); if (d > far) { far = d; dx = u / d; dy = v / d; } }
  for (let i = 2; i < r.length; i += 2) if (Math.abs((r[i] - r[0]) * dy - (r[i + 1] - r[1]) * dx) > tol) return false;
  return true;
}
/**
 * Halka alan kapatıyor mu (çift–tek kuralı; pencere kırpması da bu kuralla çizilir). Kendi üstünden geri dönen halka
 * (A-B-C-B) tek doğru üzerinde olmasa da alan kapatmaz. Köşe yükseklikleri arasındaki her bantta üç yatay kesite bakılır:
 * alan yoksa bütün kesişimler ikişer ikişer çakışır.
 */
export function ringEncloses(r, tol = 1e-6) {
  if (!(r?.length >= 6) || flatRing(r, tol)) return false;
  const Y = [...new Set(r.filter((_, i) => i % 2))].sort((a, b) => a - b);
  for (let k = 1; k < Y.length; k++) {
    if (Y[k] - Y[k - 1] < 1e-9) continue;
    for (const q of [0.31, 0.5, 0.83]) {
      const y = Y[k - 1] + (Y[k] - Y[k - 1]) * q, X = [];
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y)) X.push(((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]);
      X.sort((a, b) => a - b);
      for (let i = 1; i < X.length; i += 2) if (X[i] - X[i - 1] > tol) return true;
    }
  }
  return false;
}
export function pointInRing(r, x, y) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  return c;
}
/** Nokta pencerenin içinde mi (kırpma sınırı dâhil) */
export function inVp(pd, vp, x, y) {
  const c = vp.viewportCenter;
  if (!(Math.abs(x - c.x) <= vp.width / 2 && Math.abs(y - c.y) <= vp.height / 2)) return false;
  const r = clipRing(pd, vp);
  return !r || pointInRing(r, x, y);
}
