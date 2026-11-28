// 3B modelleme yardımcıları (DOM'suz, three.js'siz): yükseklik (elevation) / kalınlık (thickness),
// EXTRUDE profil ağı, 3DFACE, kulak kırpma (ear clipping) üçgenlemesi ve 3B ölçüm için köşe yakalama.
// Kalınlık, DXF'te grup kodu 39 ile taşınır; 3DFACE görünmez kenar bayrakları grup kodu 70 (1,2,4,8).
import { bulgePts } from './geometry.js';

/** 3B görsel stiller (AutoCAD VSCURRENT karşılıkları) */
export const VISUAL_STYLES = { wire: 'Tel kafes', shaded: 'Gölgeli', shadedEdges: 'Gölgeli + kenar', hidden: 'Gizli çizgi' };

/** Kalınlık (DXF 39) yazılan / düzenlenen nesne türleri */
export const THICK_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D']);

const zOf = (p) => (p && Number.isFinite(p.z) ? p.z : 0);
const setZ = (p, z) => { if (p && typeof p === 'object') p.z = z; };
const minZ = (pts) => { let m = Infinity; for (const p of pts) if (p) m = Math.min(m, zOf(p)); return Number.isFinite(m) ? m : 0; };

// ---------------------------------------------------------------- yükseklik / kalınlık

/**
 * DXF'te noktaları/yüksekliği OCS'de (nesne koordinat sistemi) saklanan türler. Ekstrüzyon yönü (210/220/230) = (0,0,−1)
 * olduğunda keyfi eksen algoritması OCS X = (−1,0,0), Y = (0,1,0), Z = (0,0,−1) verir → WCS z = −(OCS z).
 * LINE, ELLIPSE, MTEXT, POINT, SPLINE, 3DFACE, 3B polyline noktaları WCS'dedir.
 */
const OCS_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'TEXT', 'INSERT', 'SOLID', 'TRACE']);
/** Ekstrüzyon yönünün Z işareti: (0,0,−1) → −1, aksi halde +1 */
export const ocsSign = (e) => (e?.extrusionDirection?.z < -0.5 ? -1 : 1);
const zSign = (e) => (OCS_TYPES.has(e?.type) ? ocsSign(e) : 1);
const signed = (s, v) => (v === 0 ? 0 : s * v); // −0 üretme

/**
 * Nesnenin WCS yüksekliği (Z). Desteklenmeyen türde null. 3B nesnelerde (3DFACE, 3B polyline, spline) en küçük Z.
 * OCS'si ters (Z = −1) nesnelerde saklanan OCS değerinin işareti çevrilir (WCS z = −OCS z).
 */
export function getElevation(e) {
  let z;
  switch (e?.type) {
    case 'LINE': return zOf(e.startPoint);
    case 'CIRCLE': case 'ARC': case 'ELLIPSE': z = zOf(e.center); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': z = Number.isFinite(e.elevation) ? e.elevation : 0; break;
    case 'TEXT': z = e.elevation || zOf(e.startPoint); break;
    case 'MTEXT': case 'INSERT': z = zOf(e.insertionPoint); break;
    case 'POINT': return zOf(e.position);
    case 'SOLID': case 'TRACE': z = e.elevation || zOf(e.corner1); break;
    case '3DFACE': return minZ([e.corner1, e.corner2, e.corner3, e.corner4]);
    case 'POLYLINE3D': return minZ(e.vertices || []);
    case 'SPLINE': return minZ([...(e.controlPoints || []), ...(e.fitPoints || [])]);
    default: return null;
  }
  return signed(zSign(e), z);
}

/** WCS yüksekliğini z yapar (3B nesnelerde tüm noktalar birlikte kaydırılır; OCS türlerinde OCS değeri yazılır). Desteklenmiyorsa false. */
export function setElevation(e, z) {
  const z0 = getElevation(e);
  if (z0 == null || !Number.isFinite(z)) return false;
  const dz = z - z0, zo = signed(zSign(e), z); // dz: WCS kaydırma (3B nesneler); zo: saklanan (OCS) değer
  switch (e.type) {
    case 'LINE': e.startPoint.z = zOf(e.startPoint) + dz; e.endPoint.z = zOf(e.endPoint) + dz; break;
    case 'CIRCLE': case 'ARC': case 'ELLIPSE': setZ(e.center, zo); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': e.elevation = zo; break;
    case 'TEXT':
      setZ(e.startPoint, zo);
      if (e.endPoint) setZ(e.endPoint, zo);
      if ('elevation' in e) e.elevation = zo;
      break;
    case 'MTEXT': case 'INSERT': setZ(e.insertionPoint, zo); break;
    case 'POINT': setZ(e.position, zo); break;
    case 'SOLID': case 'TRACE':
      for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) if (e[k]) setZ(e[k], zo);
      if ('elevation' in e) e.elevation = zo;
      break;
    case '3DFACE': for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) if (e[k]) e[k].z = zOf(e[k]) + dz; break;
    case 'POLYLINE3D': for (const v of e.vertices || []) v.z = zOf(v) + dz; break;
    case 'SPLINE': for (const p of [...(e.controlPoints || []), ...(e.fitPoints || [])]) p.z = zOf(p) + dz; break;
    default: return false;
  }
  return true;
}

/**
 * 3B kalınlık, WCS +Z yönünde ölçülen değer: kalınlık (DXF 39) nesnenin ekstrüzyon yönünde uzanır; OCS'si ters (Z = −1)
 * nesnelerde saklanan değerin işareti çevrilir. Desteklenmeyen türde null.
 */
export const getThickness = (e) => (THICK_TYPES.has(e?.type) ? signed(ocsSign(e), Number.isFinite(e.thickness) ? e.thickness : 0) : null);
export function setThickness(e, t) {
  if (!THICK_TYPES.has(e?.type) || !Number.isFinite(t)) return false;
  e.thickness = signed(ocsSign(e), t);
  return true;
}

/** Geçerli yükseklik/kalınlık (ELEV) ayarını yeni çizilen nesneye uygular: Z += yükseklik, kalınlık = kalınlık */
export function applyCurrent3D(e, { elevation = 0, thickness = 0 } = {}) {
  if (elevation) { const z0 = getElevation(e); if (z0 != null) setElevation(e, z0 + elevation); }
  if (thickness) setThickness(e, thickness);
  return e;
}

// ---------------------------------------------------------------- 2B çokgen yardımcıları

/** İşaretli alan (shoelace / Gauss alan formülü): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ); saat yönü tersi (CCW) pozitif */
export function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Ardışık çakışık noktaları ve kapanış tekrarını atar. keep: korunacak dizinlerin eşlemi için geri çağırma */
function cleanRing(pts, eps) {
  const out = [], map = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = out[out.length - 1];
    if (q && Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps) continue;
    out.push(p); map.push(i);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out.at(-1)[0]) <= eps && Math.abs(out[0][1] - out.at(-1)[1]) <= eps) { out.pop(); map.pop(); }
  return { pts: out, map };
}

const extentOf = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return Math.max(x1 - x0, y1 - y0) || 1;
};

/** Kenarlar kendi aralarında kesişiyor mu (komşu olmayan kenar çiftleri; O(n²)) */
export function selfIntersects(pts) {
  const n = pts.length;
  if (n < 4) return false;
  const eps = extentOf(pts) * 1e-12;
  const segX = (a, b, c, d) => {
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
  };
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // komşu (kapanış kenarı)
      if (segX(a, b, pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

/**
 * Kulak kırpma (ear clipping) üçgenlemesi — basit (kendini kesmeyen, deliksiz) çokgen.
 * pts: [[x,y], ...] (kapanış tekrarı olmadan; CW veya CCW). Dönüş: [[i,j,k], ...] özgün dizinler, CCW sırada.
 * n köşeli basit çokgen n−2 üçgen verir; üçgen alanlarının toplamı çokgen alanına eşittir.
 */
export function triangulate(pts) {
  const n0 = pts.length;
  if (n0 < 3) return [];
  const eps = extentOf(pts) * 1e-10, epsA = eps * extentOf(pts);
  // ardışık tekrarları ele
  let idx = [];
  for (let i = 0; i < n0; i++) {
    const p = pts[i], q = idx.length ? pts[idx[idx.length - 1]] : null;
    if (q && Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps) continue;
    idx.push(i);
  }
  while (idx.length > 1) { const a = pts[idx[0]], b = pts[idx[idx.length - 1]]; if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) idx.pop(); else break; }
  if (idx.length < 3) return [];
  if (signedArea(idx.map((i) => pts[i])) < 0) idx.reverse(); // CCW
  const tris = [];
  const inTri = (p, a, b, c) => cross(a, b, p) >= -epsA && cross(b, c, p) >= -epsA && cross(c, a, p) >= -epsA;
  let k = 0, stall = 0;
  while (idx.length > 3) {
    const m = idx.length;
    if (stall > m) {
      // ear bulunamadı (kendini kesen / sayısal sorunlu girdi): en dışbükey köşeyi zorla kırp
      let best = 0, bv = -Infinity;
      for (let j = 0; j < m; j++) { const v = cross(pts[idx[(j - 1 + m) % m]], pts[idx[j]], pts[idx[(j + 1) % m]]); if (v > bv) { bv = v; best = j; } }
      const a = idx[(best - 1 + m) % m], b = idx[best], c = idx[(best + 1) % m];
      if (bv > epsA) tris.push([a, b, c]);
      idx.splice(best, 1); stall = 0; k = best % idx.length;
      continue;
    }
    k %= m;
    const ia = idx[(k - 1 + m) % m], ib = idx[k], ic = idx[(k + 1) % m];
    const a = pts[ia], b = pts[ib], c = pts[ic];
    const cr = cross(a, b, c);
    if (Math.abs(cr) <= epsA) {
      // doğrusal köşe: alan katkısı yok, üçgen üretmeden çıkar
      idx.splice(k, 1); stall = 0; continue;
    }
    if (cr > 0) {
      let ear = true;
      for (let j = 0; j < m && ear; j++) {
        const iv = idx[j];
        if (iv === ia || iv === ib || iv === ic) continue;
        const p = pts[iv];
        // yalnız içbükey (reflex) ya da a/b/c ile çakışmayan köşeler kulağı bozabilir
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTri(p, a, b, c)) ear = false;
      }
      if (ear) { tris.push([ia, ib, ic]); idx.splice(k, 1); stall = 0; continue; }
    }
    k++; stall++;
  }
  if (idx.length === 3 && cross(pts[idx[0]], pts[idx[1]], pts[idx[2]]) > epsA) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

// ---------------------------------------------------------------- 3B geometri

export const dist3 = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0));
const sub = (a, b) => [a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)];
const crs = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
/** Üçgen alanı (3B): ½·|AB × AC| */
export const triArea3 = (a, b, c) => Math.hypot(...crs(sub(b, a), sub(c, a))) / 2;
const same3 = (a, b, eps = 1e-9) => Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(zOf(a) - zOf(b)) <= eps;

/** 3DFACE alanı: (c1,c2,c3) + (c1,c3,c4) üçgenleri; üçgen yüzde (c4 = c3) ikinci terim sıfırdır */
export function faceArea(e) {
  const c4 = e.corner4 || e.corner3;
  return triArea3(e.corner1, e.corner2, e.corner3) + triArea3(e.corner1, e.corner3, c4);
}

/** 3 veya 4 köşeden 3DFACE (köşeler {x,y,z}); dejenere (sıfır alanlı) ise null */
export function make3dFace(corners, props = {}, flag = 0) {
  if (corners.length < 3 || corners.length > 4) return null;
  const c = corners.map((p) => ({ x: +p.x, y: +p.y, z: zOf(p) }));
  if (c.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const e = { type: '3DFACE', ...props, corner1: c[0], corner2: c[1], corner3: c[2], corner4: { ...(c[3] || c[2]) } };
  if (flag & 15) e.flag = flag & 15;
  return faceArea(e) > 1e-12 ? e : null;
}

/** 3DFACE'in görünür kenarları [[p,q], ...] (bayrak 1,2,4,8: 1.–4. kenar görünmez; sıfır boylu kenarlar atlanır) */
export function faceEdges(e) {
  const c = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3];
  const fl = e.flag | 0, out = [];
  for (let k = 0; k < 4; k++) if (!(fl & (1 << k)) && !same3(c[k], c[(k + 1) % 4])) out.push([c[k], c[(k + 1) % 4]]);
  return out;
}

// ---------------------------------------------------------------- EXTRUDE

const isClosedPoly = (e) => {
  const v = (e.vertices || []).filter((q) => !(q.flag & 16));
  if (v.length < 3) return false;
  if (e.flag & 1) return true;
  const a = v[0], b = v[v.length - 1];
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && v.length > 3;
};

/** EXTRUDE için uygun profil mi: kapalı LWPOLYLINE / 2B polyline veya daire */
export const isProfile = (e) => !!e && ((e.type === 'CIRCLE' && e.radius > 0) || ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && isClosedPoly(e)));

/**
 * Kapalı profilin WCS noktaları.
 * Dönüş: {pts: [[x,y],...] (kapanış tekrarsız), z (WCS taban yüksekliği), dir (ekstrüzyon Z işareti: +1; OCS Z=−1 ise −1),
 *         corners: Set(izo çizgi köşeleri)} ya da null. OCS Z=−1 ise x aynalanır (WCS x = −OCS x).
 * Daire `segments` (4'ün katına yuvarlanır) kenarlı düzgün çokgen olarak örneklenir; yaylı polyline yayları geometry.bulgePts ile.
 */
export function profileOf(e, { segments = 64 } = {}) {
  if (!isProfile(e)) return null;
  const flip = e.extrusionDirection && e.extrusionDirection.z < -0.5;
  const fx = flip ? -1 : 1;
  let raw = [], corners = new Set();
  if (e.type === 'CIRCLE') {
    const n = Math.max(8, Math.ceil(segments / 4) * 4);
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; raw.push([fx * (e.center.x + e.radius * Math.cos(a)), e.center.y + e.radius * Math.sin(a)]); }
    for (let i = 0; i < n; i += n / 4) corners.add(i); // AutoCAD ISOLINES=4 benzeri: çeyrek noktalarında düşey kenar
  } else {
    let v = (e.vertices || []).filter((q) => !(q.flag & 16));
    if (!(e.flag & 1)) v = v.slice(0, -1); // geometrik kapalı: son köşe ilk köşenin tekrarı
    const n = v.length;
    const cIdx = [];
    for (let i = 0; i < n; i++) {
      cIdx.push(raw.length);
      const seg = bulgePts([v[i], v[(i + 1) % n]], false); // [x0,y0, ..., x1,y1]
      for (let k = 0; k < seg.length - 2; k += 2) raw.push([fx * seg[k], seg[k + 1]]);
    }
    corners = new Set(cIdx);
  }
  const ext = extentOf(raw);
  const { pts, map } = cleanRing(raw, ext * 1e-9);
  if (pts.length < 3 || Math.abs(signedArea(pts)) <= ext * ext * 1e-12) return null;
  const cs = new Set(); map.forEach((orig, i) => { if (corners.has(orig)) cs.add(i); });
  return { pts, z: getElevation(e), dir: flip ? -1 : 1, corners: cs }; // getElevation WCS değer verir
}

/** Profil, h yüksekliği: kapak üçgenleri (alt: −Z normal, üst: +Z normal). Sınır kenarları görünür, iç köşegenler görünmez. */
function capFaces(pts, zb, zt, props, which = 'both') {
  const n = pts.length, out = [];
  const tris = triangulate(pts);
  const bnd = (i, j) => { const d = Math.abs(i - j); return d === 1 || d === n - 1; };
  const P = (i, z) => ({ x: pts[i][0], y: pts[i][1], z });
  for (const [a, b, c] of tris) {
    if (which !== 'top') { // alt kapak: ters sıra (a, c, b) → normal −Z
      const f = make3dFace([P(a, zb), P(c, zb), P(b, zb)], props, (bnd(a, c) ? 0 : 1) | (bnd(c, b) ? 0 : 2) | (bnd(b, a) ? 0 : 8));
      if (f) out.push(f);
    }
    if (which !== 'bottom') {
      const f = make3dFace([P(a, zt), P(b, zt), P(c, zt)], props, (bnd(a, b) ? 0 : 1) | (bnd(b, c) ? 0 : 2) | (bnd(c, a) ? 0 : 8));
      if (f) out.push(f);
    }
  }
  return out;
}

/**
 * EXTRUDE (saf): kapalı profil + yükseklik h (WCS Z yönünde; eksi: aşağı).
 *  mode 'thickness': profilin kalınlığı (DXF 39) = h (OCS'si ters profilde −h saklanır); caps ise alt/üst kapak 3DFACE'leri eklenir.
 *  mode 'mesh':      profil değişmez; yan yüzler (dörtgen 3DFACE) + caps ise kapak üçgenleri.
 * Dönüş: {modified: yeni profil nesnesi | null, faces: [3DFACE], warning?: string}
 */
export function extrudeProfile(e, h, { mode = 'thickness', caps = false, segments = 64 } = {}) {
  if (!Number.isFinite(h) || Math.abs(h) < 1e-12) return { modified: null, faces: [], warning: 'Yükseklik sıfır olamaz' };
  if (!isProfile(e)) return { modified: null, faces: [], warning: 'Kapalı polyline veya daire değil' };
  const props = { layer: e.layer || '0', colorIndex: e.colorIndex ?? 256 };
  if (e.color != null && e.colorIndex > 256) props.color = e.color;
  if (e._hex) props._hex = e._hex;
  const out = { modified: null, faces: [] };
  if (mode === 'thickness') { out.modified = structuredClone(e); setThickness(out.modified, h); }
  const pr = (mode === 'mesh' || caps) ? profileOf(e, { segments }) : null;
  if ((mode === 'mesh' || caps) && !pr) { out.warning = 'Profil geometrisi geçersiz (sıfır alan)'; return out; }
  if (!pr) return out;
  let { pts, corners } = pr;
  if (signedArea(pts) < 0) { // CCW yap; köşe dizinlerini aynala
    const n = pts.length;
    pts = [...pts].reverse();
    corners = new Set([...corners].map((i) => n - 1 - i)); // ters çevrilen halkada köşe dizini
  }
  const z1 = pr.z, z2 = pr.z + h; // h > 0: WCS +Z (yukarı); OCS'si ters profilde de (setThickness işareti çevirir)
  const zb = Math.min(z1, z2), zt = Math.max(z1, z2);
  if (mode === 'mesh') {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = pts[i], b = pts[j];
      // kenarlar: 1 alt (görünür), 2 b'deki düşey (her zaman gizli; komşu yüzün 4. kenarı çizer), 3 üst (görünür), 4 a'daki düşey
      const flag = 2 | (corners.has(i) ? 0 : 8);
      const f = make3dFace([{ x: a[0], y: a[1], z: zb }, { x: b[0], y: b[1], z: zb }, { x: b[0], y: b[1], z: zt }, { x: a[0], y: a[1], z: zt }], props, flag);
      if (f) out.faces.push(f);
    }
  }
  if (caps) {
    if (selfIntersects(pts)) out.warning = 'Kendini kesen profil: kapak üretilmedi';
    else out.faces.push(...capFaces(pts, zb, zt, props));
  }
  return out;
}

// ---------------------------------------------------------------- 3B ölçüm: köşe yakalama

/** Yinelenen köşeleri birleştirir (tol ızgarasında). arrays: [x,y,z,...] dizileri. Dönüş: Float64Array */
export function uniqueVertices(arrays, tol = 1e-6) {
  const seen = new Set(), out = [];
  for (const arr of arrays) {
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      const key = `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`;
      if (seen.has(key)) continue;
      seen.add(key); out.push(x, y, z);
    }
  }
  return Float64Array.from(out);
}

/**
 * Ekrandaki imlece en yakın köşe. m: kamera izdüşüm×görünüm matrisi (sütun öncelikli 16 eleman, three.js Matrix4.elements).
 * W,H: tuval boyutu (CSS piksel); mx,my: imleç; radius: yakalama yarıçapı (px); zMax: Z kesit düzleminin üstü atlanır.
 * Ekranda 2 px içinde kalan adaylardan kameraya en yakın olan (NDC derinliği küçük) seçilir.
 */
export function pickVertex(verts, m, W, H, mx, my, radius = 12, zMax = Infinity) {
  let best = null;
  for (let i = 0; i + 2 < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    if (z > zMax) continue;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (!(w > 1e-12)) continue;
    const nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, nz = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
    if (nz < -1 || nz > 1) continue;
    const sx = ((nx + 1) / 2) * W, sy = ((1 - ny) / 2) * H;
    const d = Math.hypot(sx - mx, sy - my);
    if (d > radius) continue;
    if (!best || d < best.d - 2 || (Math.abs(d - best.d) <= 2 && nz < best.depth)) best = { i: i / 3, x, y, z, sx, sy, d, depth: nz };
  }
  return best;
}

/** İki 3B nokta arası ölçüm: {d, dx, dy, dz, dxy} */
export function measure3(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = (b.z || 0) - (a.z || 0);
  return { d: Math.hypot(dx, dy, dz), dx, dy, dz, dxy: Math.hypot(dx, dy) };
}
