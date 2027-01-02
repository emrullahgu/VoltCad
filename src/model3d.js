// 3B modelleme yardımcıları (DOM'suz, three.js'siz): yükseklik (elevation) / kalınlık (thickness),
// EXTRUDE profil ağı, 3DFACE, kulak kırpma (ear clipping) üçgenlemesi ve 3B ölçüm için köşe yakalama.
// Kalınlık, DXF'te grup kodu 39 ile taşınır; 3DFACE görünmez kenar bayrakları grup kodu 70 (1,2,4,8).
import { isTiltedOcs, planeCopy, wcsPoint } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { bulgePts, splinePts } from './geometry.js';
import { t, tn } from './i18n.js';

/** 3B görsel stiller (AutoCAD VSCURRENT karşılıkları) */
export const VISUAL_STYLES = { wire: t('Tel kafes'), shaded: t('Gölgeli'), shadedEdges: t('Gölgeli + kenar'), hidden: t('Gizli çizgi') };

/** Kalınlık (DXF 39) yazılan / düzenlenen nesne türleri */
export const THICK_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D']);

/** collect3D stats.truncated bildirimi (3B görünüm, dışa aktarma, kesit) ya da '' */
export const cutNote3D = (stats) => (stats?.truncated ? tn('3B geometri EKSİK: {n} nesnenin blok içeriği açılım sınırında kesildi', stats.truncated) : '');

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

/** Kotu açıkça verilmiş noktalar (src/commands/util.js XY) */
export const Z_GIVEN = new WeakSet();
/** Kotu nokta nokta verilen (3B) türlerin noktaları */
const PTS3 = /^(LINE|SPLINE|POLYLINE3D|3DFACE)$/;
const pts3 = (e) => [e.startPoint, e.endPoint, e.corner1, e.corner2, e.corner3, e.corner4, ...(e.controlPoints || []), ...(e.fitPoints || []), ...(e.vertices || [])];
/**
 * Geçerli yükseklik/kalınlık (ELEV) ayarını yeni çizilen nesneye uygular. Yükseklik yalnız kotu verilmemiş noktaya yazılır:
 * yazılan ya da yakalanan Z mutlaktır, üstüne eklenmez (AutoCAD). src: e kopyaysa Z_GIVEN'daki noktaların asıl sahibi.
 */
export function applyCurrent3D(e, { elevation = 0, thickness = 0 } = {}, src = e) {
  if (elevation) {
    const given = (p) => p?.z || Z_GIVEN.has(p);
    if (PTS3.test(e.type)) { const S = pts3(src); pts3(e).forEach((p, i) => { if (p && !given(S[i])) p.z = elevation; }); }
    else if (getElevation(e) === 0 && !('elevation' in src) && !given(src.center || src.insertionPoint || src.position || src.startPoint || src.corner1)) setElevation(e, elevation);
  }
  if (thickness) setThickness(e, thickness);
  return e;
}

// ---------------------------------------------------------------- 2B çokgen yardımcıları

/** İşaretli alan (shoelace / Gauss alan formülü): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ); saat yönü tersi (CCW) pozitif */
export function signedArea(pts) {
  let a = 0;
  const [ox, oy] = pts[0] || [0, 0]; // ilk köşeye göre: UTM koordinatında küçük profilin alanı ve yönü yuvarlamada kaybolmasın
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += (p[0] - ox) * (q[1] - oy) - (q[0] - ox) * (p[1] - oy); }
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
  if (!isProfile(e) || isTiltedOcs(e)) return null; // eğik düzlem: Z yönünde profil değildir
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
  if (!Number.isFinite(h) || Math.abs(h) < 1e-12) return { modified: null, faces: [], warning: t('Yükseklik sıfır olamaz') };
  if (!isProfile(e)) return { modified: null, faces: [], warning: t('Kapalı polyline veya daire değil') };
  const props = { layer: e.layer || '0', colorIndex: e.colorIndex ?? 256 };
  if (e.color != null && e.colorIndex > 256) props.color = e.color;
  if (e._hex) props._hex = e._hex;
  const out = { modified: null, faces: [] };
  if (mode === 'thickness') { out.modified = structuredClone(e); setThickness(out.modified, h); }
  const pr = (mode === 'mesh' || caps) ? profileOf(e, { segments }) : null;
  if ((mode === 'mesh' || caps) && !pr) { out.warning = t('Profil geometrisi geçersiz (sıfır alan)'); return out; }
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
    if (selfIntersects(pts)) out.warning = t('Kendini kesen profil: kapak üretilmedi');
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
export function pickVertex(verts, m, W, H, mx, my, radius = 12, zMax = Infinity, keep = null) {
  let best = null;
  for (let i = 0; i + 2 < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    if (z > zMax || (keep && !keep([x, y, z]))) continue;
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

// ---------------------------------------------------------------- SWEEP (süpürme) — döndürmesiz çerçeve (RMF)
// Dalga 3C sweeptray. Belge: docs/features/sweeptray.md · Testler: tests/sweeptray*.test.js
// Profil (2B halkalar, yerel u/v) bir 3B yol boyunca süpürülür. Çerçeve, Wang–Jüttler–Zheng–Liu (2008, ACM TOG 27(1)
// "Computation of rotation minimizing frames") çift yansıma yöntemiyle taşınır: her adımda iki yansıma (kiriş ve teğet
// farkı düzlemleri) — düzlemsel yolda yukarı vektör tam korunur (dönme ≈ makine duyarlığı). Kırık köşelerde kesit açıortay
// düzlemine konur ve büküm yönünde 1/cos(θ/2) uzatılır (gönye birleşimi): kesit ağırlık merkezi yoldaysa hacim = A · yol boyu.
const v3sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const v3add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const v3mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const v3crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const v3len = (a) => Math.hypot(a[0], a[1], a[2]);
const v3unit = (a) => { const l = v3len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
/** a vektörünü n normalli düzleme göre yansıtır (c = n·n; c = 0 ise değişmez) */
const reflect = (a, n, c = v3dot(n, n)) => (c > 0 ? v3sub(a, v3mul(n, (2 / c) * v3dot(n, a))) : a);
/** Rodrigues: v'yi birim eksen k etrafında ang radyan döndürür */
function rotAxis(v, k, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), kv = v3crs(k, v), d = v3dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
}
const P3 = (p) => (Array.isArray(p) ? [+p[0] || 0, +p[1] || 0, +p[2] || 0] : [+p.x || 0, +p.y || 0, +p.z || 0]);

/**
 * Yolu temizler: ardışık çakışık noktalar atılır; kapalı yolda kapanış tekrarı atılır.
 * @returns {{pts: number[][], closed: boolean}}
 */
export function cleanPath(pts, closed = false) {
  const P = (pts || []).map(P3).filter((p) => p.every(Number.isFinite));
  let ext = 1e-12, far = 0; // yolun kendi boyutu; far: koordinatın yuvarlaması
  for (const p of P) for (let k = 0; k < 3; k++) { ext = Math.max(ext, Math.abs(p[k] - P[0][k])); far = Math.max(far, Math.abs(p[k])); }
  const eps = Math.max(ext * 1e-10, far * 1e-15);
  const out = [];
  for (const p of P) if (!out.length || v3len(v3sub(p, out[out.length - 1])) > eps) out.push(p);
  // son nokta ilkine eşitse kapalı yol — yalnız atıldıktan sonra en az 3 nokta kalırsa (A→B→A gidiş-dönüş açık kalır,
  // rmfFrames 180° köşe hatası verir; sessizce A→B'ye kısalmaz)
  if (out.length > 3 && v3len(v3sub(out[0], out[out.length - 1])) <= eps) { out.pop(); closed = true; }
  if (out.length < 3) closed = false;
  return { pts: out, closed };
}

/**
 * Döndürmesiz çerçeveler (çift yansıma). pts: temizlenmiş yol (cleanPath) — yol bir çokgen zincirdir (yay / spline
 * örneklenmiş gelir). Her düz parçanın çerçevesi sabittir (doğru boyunca RMF dönmez); köşede çerçeve iki yansımayla taşınır:
 * önce açıortay yönüne b = d_gelen + d_giden dik düzleme, sonra d_giden'e dik düzleme göre. İki yansımanın bileşkesi
 * d_gelen × d_giden ekseni etrafında tam dönüş açısı θ kadar dönmedir — Wang ve ark. (2008) çift yansıma adımının sıfır
 * boylu kiriş limiti (kiriş yönü = açıortay); düzlemsel yolda yukarı vektör hiç değişmez.
 * Çerçeve: T teğet, U yukarı (profilin +v ekseni), B = T × U sağ (profilin +u ekseni).
 * Başlangıç U: `up` (varsayılan dünya +Z) vektörünün up'a paralel olmayan ilk parçaya dik izdüşümü (önceki düşey parçalara
 * geriye taşınır); bütün yol up'a paralelse +Y, o da olmazsa +X.
 * Kapalı yolda tur sonundaki açı farkı φ (holonomi) parça orta noktalarının yay boyuyla doğrusal dağıtılır.
 * @returns {{T, U, B (köşe çerçeveleri: açıortay düzleminde, dönüşün yarısı), d, segU, segB (parça çerçeveleri), seg (boylar),
 *   s: number[] (köşelerin yay boyu), L, miter: [{turn, f}] (θ ve 1/cos(θ/2)), closure: number (kapalı yolda φ, rad)}}
 */
export function rmfFrames(pts, { closed = false, up = [0, 0, 1] } = {}) {
  const n = pts.length;
  if (n < 2) throw new Error(t('Yol en az iki farklı nokta içermeli'));
  const ns = closed ? n : n - 1;
  const d = [], seg = [];
  for (let i = 0; i < ns; i++) { const v = v3sub(pts[(i + 1) % n], pts[i]); seg.push(v3len(v)); d.push(v3unit(v)); }
  const inSeg = (i) => (closed ? (i - 1 + ns) % ns : i > 0 ? i - 1 : -1);
  const outSeg = (i) => (closed ? i : i < n - 1 ? i : -1);
  const T = [], miter = [];
  for (let i = 0; i < n; i++) {
    const a = inSeg(i), b = outSeg(i);
    if (a >= 0 && b >= 0) {
      const bv = v3add(d[a], d[b]);
      if (v3len(bv) < 1e-9) throw new Error(t('Yol {i}. noktada geri dönüyor (180° köşe)', { i: i + 1 }));
      const tv = v3unit(bv), ch = v3dot(d[a], tv); // cos(θ/2)
      T.push(tv); miter.push({ turn: 2 * Math.acos(Math.max(-1, Math.min(1, ch))), f: 1 / ch });
    } else { T.push(d[a >= 0 ? a : b]); miter.push({ turn: 0, f: 1 }); }
  }
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + seg[i - 1]);
  const L = s[n - 1] + (closed ? seg[ns - 1] : 0);
  /** çift yansıma: U (d_a'ya dik) → d_b'ye dik (ters yönde de aynı bağıntı: taşıma tersinirdir) */
  const carry = (u, da, db) => {
    const r = reflect(reflect(u, v3add(da, db)), db);
    return v3unit(v3sub(r, v3mul(db, v3dot(r, db)))); // sayısal sapma: dikliği koru
  };
  // başlangıç yukarı vektörü: `up`'a dik olmayan İLK parçada U = up'ın izdüşümü; önceki (up'a paralel, ör. düşey çıkış)
  // parçalara geriye taşınır — yol düşey başlasa da yatay kısımlarda profilin +v ekseni yukarı bakar (tava, kanal)
  const upv = P3(up), ul = v3len(upv);
  let j0 = -1, u0 = null;
  for (let j = 0; j < ns && ul > 0; j++) {
    const p = v3sub(upv, v3mul(d[j], v3dot(upv, d[j])));
    if (v3len(p) > 1e-6 * ul) { j0 = j; u0 = v3unit(p); break; }
  }
  if (j0 < 0) {
    j0 = 0;
    for (const c of [[0, 1, 0], [1, 0, 0]]) { const p = v3sub(c, v3mul(d[0], v3dot(c, d[0]))); if (v3len(p) > 1e-6) { u0 = v3unit(p); break; } }
  }
  const segU = new Array(ns);
  segU[j0] = u0;
  for (let j = j0 - 1; j >= 0; j--) segU[j] = carry(segU[j + 1], d[j + 1], d[j]);
  for (let j = j0 + 1; j < ns; j++) segU[j] = carry(segU[j - 1], d[j - 1], d[j]);
  let closure = 0;
  if (closed) {
    const uEnd = carry(segU[ns - 1], d[ns - 1], d[0]);
    closure = Math.atan2(v3dot(v3crs(segU[0], uEnd), d[0]), v3dot(segU[0], uEnd));
    if (Math.abs(closure) > 1e-15) for (let j = 1; j < ns; j++) segU[j] = rotAxis(segU[j], d[j], (-closure * (s[j] + seg[j] / 2)) / L);
  }
  const segB = segU.map((u, j) => v3crs(d[j], u));
  // köşe çerçevesi: gelen parça çerçevesi dönüşün yarısı kadar (açıortay düzlemine) döndürülür
  const U = [];
  for (let i = 0; i < n; i++) {
    const a = inSeg(i), b = outSeg(i);
    if (a < 0) { U.push(segU[b]); continue; }
    if (b < 0 || !(miter[i].turn > 1e-15)) { U.push(a >= 0 && b >= 0 ? v3unit(v3sub(segU[a], v3mul(T[i], v3dot(segU[a], T[i])))) : segU[a]); continue; }
    U.push(rotAxis(segU[a], v3unit(v3crs(d[a], d[b])), miter[i].turn / 2));
  }
  const B = U.map((u, i) => v3crs(T[i], u));
  return { T, U, B, d, segU, segB, seg, s, L, miter, closure };
}

/** Açık yolu en az `count` kesit aralığına böler (doğrusal ara noktalar; köşeler korunur) */
function subdividePath(pts, count) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += v3len(v3sub(pts[i], pts[i - 1]));
  if (!(L > 0) || count <= pts.length - 1) return pts;
  const step = L / count, out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], k = Math.max(1, Math.ceil(v3len(v3sub(b, a)) / step - 1e-9));
    for (let j = 1; j < k; j++) out.push(v3add(a, v3mul(v3sub(b, a), j / k)));
    out.push(b);
  }
  return out;
}

/** Halkayı CCW (dış) / CW (delik) yapar, kapanış tekrarını atar; geçersizse null */
function normRing(r, outer) {
  let pts = (r || []).map((p) => [+p[0], +p[1]]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length < 3) return null;
  const { pts: c } = cleanRing(pts, extentOf(pts) * 1e-12);
  if (c.length < 3) return null;
  const a = signedArea(c);
  if (!(Math.abs(a) > 0)) return null;
  return (a > 0) === outer ? c : c.slice().reverse();
}

/** Halkaların (ilki dış, sonrakiler delik; yönleri önemsiz) ağırlık merkezi. İlk köşeye göre hesaplanır: UTM koordinatında duyarlık korunur */
export function ringsCentroid(rings) {
  const o = rings[0]?.[0] || [0, 0];
  let A = 0, cx = 0, cy = 0;
  rings.forEach((r, k) => {
    let a = 0, x = 0, y = 0;
    for (let i = 0, n = r.length; i < n; i++) {
      const p = r[i], q = r[(i + 1) % n], px = p[0] - o[0], py = p[1] - o[1], qx = q[0] - o[0], qy = q[1] - o[1], c = px * qy - qx * py;
      a += c; x += (px + qx) * c; y += (py + qy) * c;
    }
    const s = (a < 0 ? -1 : 1) * (k ? -1 : 1);
    A += s * a; cx += s * x; cy += s * y;
  });
  return Math.abs(A) > 0 ? [o[0] + cx / (3 * A), o[1] + cy / (3 * A)] : [0, 0];
}

/**
 * SWEEP (saf): profil halkalarını yol boyunca süpürür → su geçirmez üçgen ağı.
 * @param {number[][][]} rings  [dış, delik…] — profil yerel koordinatları [u, v] (yol noktası profilin `base` noktasına gelir)
 * @param {Array} path  yol noktaları ([x,y,z] ya da {x,y,z})
 * @param {object} o
 *   closed: kapalı yol (kapak yok) · up: başlangıç yukarı vektörü · base: [u,v] profilde yola oturan nokta (varsayılan [0,0])
 *   twist: toplam ek dönme (rad, yol boyunca doğrusal; açık yolda) · scale: son kesit ölçeği (> 0; doğrusal; açık yolda)
 *   capTris(rings) → [[i,j,k]…] birleşik halka dizinleriyle kapak üçgenleri (delikli profil için gerekli; tek halkada
 *     yerleşik kulak kırpma kullanılır) · maxTurnDeg: tek köşede izin verilen en büyük dönüş (varsayılan 150°)
 * @returns {{mesh: {pos: Float64Array, tri: Uint32Array}, length, sections, area, frames, warnings: string[]}}
 */
export function sweepProfile(rings, path, o = {}) {
  const { up = [0, 0, 1], base = [0, 0], capTris = null, maxTurnDeg = 150 } = o;
  const rs = [];
  (rings || []).forEach((r, i) => { const q = normRing(r, i === 0); if (q) rs.push(q.map((p) => [p[0] - (+base[0] || 0), p[1] - (+base[1] || 0)])); else if (i === 0) rs.push(null); });
  if (!rs.length || !rs[0]) throw new Error(t('Profil geçersiz (en az üç köşeli, alanı sıfırdan büyük kapalı halka)'));
  const cp = cleanPath(path, !!o.closed);
  if (cp.pts.length < 2) throw new Error(t('Yol en az iki farklı nokta içermeli'));
  const closed = cp.closed;
  let pts = cp.pts;
  const warnings = [];
  let twist = Number.isFinite(+o.twist) ? +o.twist : 0, scale = Number.isFinite(+o.scale) && +o.scale > 0 ? +o.scale : 1;
  if (closed && (twist || scale !== 1)) { warnings.push(t('Kapalı yolda burulma / ölçek uygulanmadı')); twist = 0; scale = 1; }
  if (twist) pts = subdividePath(pts, 2 * Math.ceil(Math.abs(twist) / (Math.PI / 45))); // kesit başına ≤ 2° burulma, çift sayıda aralık
  const n = pts.length;
  if (o.scale != null && !(+o.scale > 0)) warnings.push(t('Ölçek sıfırdan büyük olmalı: 1 alındı'));
  const F = rmfFrames(pts, { closed, up });
  const maxTurn = (maxTurnDeg * Math.PI) / 180;
  F.miter.forEach((m, i) => { if (m.turn > maxTurn + 1e-12) throw new Error(t('Yol {i}. noktada çok keskin dönüyor ({deg}° > {max}°)', { i: i + 1, deg: (m.turn * 180 / Math.PI).toFixed(1), max: maxTurnDeg })); });
  const nr = rs.reduce((s, r) => s + r.length, 0);
  const pos = new Float64Array(n * nr * 3), ns = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    const fr = closed ? 0 : F.L > 0 ? F.s[i] / F.L : 0;
    const ang = twist * fr, sc = 1 + (scale - 1) * fr, ca = Math.cos(ang), sa = Math.sin(ang);
    // kesit: gelen parçanın çerçevesinde kurulur, gelen doğrultuda açıortay düzlemine izdüşürülür (gönye); uçlarda düz kesit
    const a = closed ? (i - 1 + ns) % ns : i - 1, j = a >= 0 ? a : 0;
    const B = F.segB[j], U = F.segU[j], dj = F.d[j], t = F.T[i], p = pts[i];
    const miter = a >= 0 && F.miter[i].turn > 1e-15, dt = v3dot(dj, t);
    let off = i * nr * 3;
    for (const r of rs) {
      for (const [u0, v0] of r) {
        const u = (u0 * ca - v0 * sa) * sc, v = (u0 * sa + v0 * ca) * sc;
        let w = [B[0] * u + U[0] * v, B[1] * u + U[1] * v, B[2] * u + U[2] * v];
        if (miter) w = v3sub(w, v3mul(dj, v3dot(w, t) / dt));
        pos[off++] = p[0] + w[0]; pos[off++] = p[1] + w[1]; pos[off++] = p[2] + w[2];
      }
    }
  }
  // öz kesişim: her parçada her profil köşesinin parça doğrultusundaki izdüşümü baştan sona artmalı (dar büküm → ters döner)
  let bad = 0;
  for (let i = 0; i < ns; i++) {
    const j = (i + 1) % n, dj = F.d[i];
    for (let q = 0; q < nr; q++) {
      const A = (i * nr + q) * 3, Bq = (j * nr + q) * 3;
      const da = (pos[Bq] - pos[A]) * dj[0] + (pos[Bq + 1] - pos[A + 1]) * dj[1] + (pos[Bq + 2] - pos[A + 2]) * dj[2];
      if (da <= F.seg[i] * 1e-9) { bad++; break; }
    }
  }
  if (bad) warnings.push(t('Büküm yarıçapı profile göre küçük: {n} parçada katı kendini kesebilir', { n: bad }));
  const tri = [];
  const ringBase = [];
  { let b = 0; for (const r of rs) { ringBase.push(b); b += r.length; } }
  // yan yüzler (CCW profil, B×U = −T: dışa dönük dörtgen a_i → a_{i+1} → b_{i+1} → b_i)
  for (let i = 0; i < ns; i++) {
    const j = (i + 1) % n, si = i * nr, sj = j * nr;
    rs.forEach((r, k) => {
      const L = r.length, b0 = ringBase[k];
      for (let q = 0; q < L; q++) {
        const a = b0 + q, b = b0 + (q + 1) % L;
        // köşegen her kesit aralığında değişir: burulmuş (düzlemsel olmayan) dörtgenlerde katlanma hacim hatası birinci
        // mertebede birbirini götürür
        if (i % 2 === 0) tri.push(si + a, sj + b, si + b, si + a, sj + a, sj + b);
        else tri.push(si + a, sj + a, si + b, sj + a, sj + b, si + b);
      }
    });
  }
  if (!closed) {
    let caps;
    if (typeof capTris === 'function') caps = capTris(rs);
    else if (rs.length === 1) caps = triangulate(rs[0]);
    else throw new Error(t('Delikli profilin uç yüzeyi oluşturulamadı'));
    if (!caps?.length) throw new Error(t('Profil kapağı üçgenlenemedi'));
    const flat = rs.flat();
    const last = (n - 1) * nr;
    for (const [a, b, c] of caps) {
      const A = flat[a], Bq = flat[b], C = flat[c];
      const ccw = (Bq[0] - A[0]) * (C[1] - A[1]) - (Bq[1] - A[1]) * (C[0] - A[0]) > 0;
      // başlangıç kapağı normali −T (CCW profil = −T), bitiş kapağı +T (ters)
      if (ccw) { tri.push(a, b, c); tri.push(last + a, last + c, last + b); } else { tri.push(a, c, b); tri.push(last + a, last + b, last + c); }
    }
  }
  const area = rs.reduce((s, r, i) => s + (i === 0 ? 1 : -1) * Math.abs(signedArea(r)), 0);
  return { mesh: { pos, tri: Uint32Array.from(tri) }, length: F.L, sections: n, area, frames: F, warnings, rings: rs, pts, closed };
}

/**
 * Süpürmenin düz yol parçaları (yalnız dış halka) kapalı ağlar olarak: kendini kesen yolun denetimi için.
 * @param {object} r sweepProfile çıktısı
 * @returns {{mesh, i: number, loop: boolean, clear: (pos) => boolean}[]} i: parça sırası; loop: kapalı yol; clear: noktaların hepsi parçanın uç düzlemlerinden birinin dışında mı
 */
export function sweepPieces(r) {
  const nr = r.rings.reduce((s, q) => s + q.length, 0), L = r.rings[0].length, P = r.mesh.pos, n = r.sections, T = r.frames.T, caps = triangulate(r.rings[0]), out = [];
  for (let i = 0; i < (r.closed ? n : n - 1); i++) {
    const j = (i + 1) % n, tri = [];
    for (let a = 0; a < L; a++) { const b = (a + 1) % L; if (i % 2 === 0) tri.push(a, L + b, b, a, L + a, L + b); else tri.push(a, L + a, b, L + a, L + b, b); }
    for (const [a, b, c] of caps) tri.push(a, b, c, L + a, L + c, L + b);
    const beyond = (pos, k, s) => { for (let q = 0; q < pos.length; q += 3) if (s * v3dot(v3sub([pos[q], pos[q + 1], pos[q + 2]], r.pts[k]), T[k]) < 0) return false; return true; };
    out.push({ i, loop: r.closed, mesh: { pos: Float64Array.from([...P.subarray(i * nr * 3, (i * nr + L) * 3), ...P.subarray(j * nr * 3, (j * nr + L) * 3)]), tri: Uint32Array.from(tri) }, clear: (pos) => beyond(pos, i, -1) || beyond(pos, j, 1) });
  }
  return out;
}

/** SPLINE'ın 3B noktaları: Z, XY ile aynı parametrelerde (örnek sıklığı XY'den) ikinci kez örneklenir */
export function splinePts3(e) {
  const xy = splinePts(e), zp = (a) => a?.map((p) => ({ ...p, x: +p.z || 0, y: 0 })), out = [];
  const z = [...(e.controlPoints || []), ...(e.fitPoints || [])].some((p) => p.z) ? splinePts({ ...e, controlPoints: zp(e.controlPoints), fitPoints: zp(e.fitPoints) }, e.controlPoints) : null;
  for (let i = 0; i + 1 < xy.length; i += 2) out.push([xy[i], xy[i + 1], z ? z[i] : 0]);
  return out;
}

/**
 * Süpürme yolu olarak kullanılabilecek nesnenin 3B noktaları (WCS).
 * LINE, LWPOLYLINE / 2B POLYLINE (yaylı; yükseklik; OCS Z=−1 aynası), POLYLINE3D, ARC, CIRCLE (kapalı), SPLINE (nokta
 * Z dahil). segments: tam tur başına yay bölümü.
 * smooth (yalnız yay içeren nesnelerde): yay örneklemesinden gelen iç nokta sıraları — gerçek köşe değil (tava ağı bunları
 * dirsek saymaz).
 * @returns {{pts: number[][], closed: boolean, smooth?: number[]}|null}
 */
export function pathOfEntity(e, { segments = 64 } = {}) {
  if (!e) return null;
  if (isTiltedOcs(e)) { // eğik düzlem: yol 3B konumunda (uzunluk gerçek)
    const r = pathOfEntity(planeCopy(e), { segments });
    return r && { ...r, pts: r.pts.map(([x, y, z]) => { const p = wcsPoint(e, { x, y, z }); return [p.x, p.y, p.z]; }) };
  }
  const fx = ocsSign(e) < 0 ? -1 : 1;
  const arcPts = (cx, cy, r, a0, a1, z) => {
    let sweep = tameAngle(a1 - a0);
    while (sweep <= 0) sweep += 2 * Math.PI;
    const k = Math.max(2, Math.ceil((sweep / (2 * Math.PI)) * segments));
    const out = [];
    for (let i = 0; i <= k; i++) { const a = a0 + (sweep * i) / k; out.push([fx * (cx + r * Math.cos(a)), cy + r * Math.sin(a), z]); }
    return out;
  };
  switch (e.type) {
    case 'LINE': return { pts: [P3(e.startPoint), P3(e.endPoint)], closed: false };
    case 'POLYLINE3D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16));
      return v.length >= 2 ? { pts: v.map(P3), closed: (e.flag & 1) === 1 } : null;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16));
      if (v.length < 2) return null;
      const closed = (e.flag & 1) === 1, z = getElevation(e) || 0, n = v.length, out = [[fx * v[0].x, v[0].y, z]], smooth = [];
      const segs = closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const p = v[i], q = v[(i + 1) % n], b = +p.bulge || 0;
        if (Math.abs(b) < 1e-12) { out.push([fx * q.x, q.y, z]); continue; }
        const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
        if (ch < 1e-15) continue;
        const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
        const cx = (p.x + q.x) / 2 - (h * dy) / ch, cy = (p.y + q.y) / 2 + (h * dx) / ch, a0 = Math.atan2(p.y - cy, p.x - cx), R = Math.abs(r);
        const k = Math.max(2, Math.ceil((Math.abs(th) / (2 * Math.PI)) * segments));
        for (let j = 1; j <= k; j++) { if (j < k) smooth.push(out.length); const a = a0 + (th * j) / k; out.push([fx * (cx + R * Math.cos(a)), cy + R * Math.sin(a), z]); }
      }
      return smooth.length ? { pts: out, closed, smooth } : { pts: out, closed };
    }
    case 'ARC': {
      if (!(e.radius > 0)) return null;
      const pts = arcPts(e.center.x, e.center.y, e.radius, e.startAngle || 0, e.endAngle ?? 2 * Math.PI, getElevation(e) || 0);
      return { pts, closed: false, smooth: pts.slice(1, -1).map((_, i) => i + 1) };
    }
    case 'CIRCLE': {
      if (!(e.radius > 0)) return null;
      const pts = arcPts(e.center.x, e.center.y, e.radius, 0, 2 * Math.PI, getElevation(e) || 0);
      pts.pop();
      return { pts, closed: true, smooth: pts.map((_, i) => i) };
    }
    case 'SPLINE': {
      const pts = splinePts3(e);
      if (pts.length < 2) return null;
      return { pts, closed: (e.flag & 1) === 1 };
    }
    default: return null;
  }
}
/** Süpürme yolu olabilir mi */
export const isSweepPath = (e) => !!e && ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ARC', 'CIRCLE', 'SPLINE'].includes(e.type);
