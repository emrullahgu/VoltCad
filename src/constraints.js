// Geometrik ve boyutsal kısıtlamalar + çözücü (saf mantık, DOM yok)
//
// Çözücü: PlaneGCS (FreeCAD Sketcher, WASM — src/gcs-adapter.js) hazırsa o kullanılır; yüklenmemişse ya da
// çözemezse bu dosyadaki yinelemeli Gauss–Seidel izdüşüm çözücüsü (ilk sürüm, yedek) devreye girer.
//
// Nesneler ve başvurular (ref = {id, k?, s?}):
//   LINE                  k: 'p0' başlangıç, 'p1' bitiş; k yoksa çizginin kendisi
//   CIRCLE                k: 'c' merkez; k yoksa daire
//   ARC                   k: 'c' merkez, 'p0' başlangıç ucu, 'p1' bitiş ucu (yay CCW); k yoksa yay
//   LWPOLYLINE/POLYLINE2D k: 'v<i>' i. köşe; s: <i> i. düz parça (köşe i → i+1, kapalıda son parça → 0)
//   POINT / INSERT        k: 'p' konum / ekleme noktası
// Türler (AutoCAD karşılığı):
//   HOR, VER (GCHORIZONTAL/GCVERTICAL; çizgi ya da iki nokta), PAR, PERP, EQ, COIN, FIX, CONC,
//   TAN (GCTANGENT), SYM (GCSYMMETRIC; m: simetri çizgisi), COL (GCCOLLINEAR), MID (orta nokta), PON (nesne üzerinde nokta),
//   boyutsal: LEN (DCLINEAR/DCALIGNED; çizgi ya da iki nokta), RAD, DIA, ANG (DCANGULAR, derece), DX (DCHORIZONTAL), DY (DCVERTICAL)
// Boyutsal kısıtta isteğe bağlı c.name (d1, rad1, dia1, ang1 …) ve c.expr (formül, src/params.js) bulunur.
import { gcsReady, solveSketch } from './gcs-adapter.js';
import { reindexed, polyMap } from './polyremap.js';
import { t } from './i18n.js';

export const CONSTRAINT_LABEL = {
  HOR: t('Yatay'), VER: t('Düşey'), PAR: t('Paralel'), PERP: t('Dik'), EQ: t('Eşit'), COIN: t('Çakışık'), FIX: t('Sabit'), CONC: t('Eşmerkezli'), LEN: t('Uzunluk'), RAD: t('Yarıçap'),
  TAN: t('Teğet'), SYM: t('Simetrik'), COL: t('Eşdoğrusal'), MID: t('Orta nokta'), PON: t('Nesne üzerinde nokta'), ANG: t('Açı'), DX: t('Yatay uzaklık'), DY: t('Düşey uzaklık'), DIA: t('Çap'),
};
export const CONSTRAINT_GLYPH = {
  HOR: 'H', VER: 'V', PAR: '∥', PERP: '⊥', EQ: '=', COIN: '•', FIX: '⚓', CONC: '◎', LEN: 'L', RAD: 'R',
  TAN: '◡', SYM: '⇋', COL: '≡', MID: '△', PON: '⊙', ANG: '∠', DX: '↔', DY: '↕', DIA: 'Ø',
};
/** Boyutsal (değer taşıyan) kısıt türleri ve AutoCAD ad önekleri */
export const DIMENSIONAL = new Set(['LEN', 'RAD', 'DIA', 'ANG', 'DX', 'DY']);
export const DIM_PREFIX = { LEN: 'd', DX: 'd', DY: 'd', RAD: 'rad', DIA: 'dia', ANG: 'ang' };

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;
const isPolyT = (t) => t === 'LWPOLYLINE' || t === 'POLYLINE2D';
const isLine = (e) => e?.type === 'LINE';
const isCirc = (e) => e?.type === 'CIRCLE' || e?.type === 'ARC';
const len = (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y);
const ang = (e) => Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const norm2pi = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };

// ---------------------------------------------------------------- başvuru erişimi

/** Nesnenin dayanak noktası (tek nesne kısıtında yerinde tutulan uç): çizgi başı, merkez, ilk köşe, konum */
export const anchorKey = (e) => (e?.type === 'LINE' ? 'p0' : e?.type === 'CIRCLE' || e?.type === 'ARC' ? 'c' : e?.type === 'POINT' || e?.type === 'INSERT' ? 'p' : 'v0');

/** Polyline köşe indeksi: 'v12' → 12 (geçersizse -1) */
const vIndex = (k) => (typeof k === 'string' && /^v\d+$/.test(k) ? +k.slice(1) : -1);
const polyVerts = (e) => (Array.isArray(e?.vertices) ? e.vertices : []);
const polyClosed = (e) => (e?.flag & 1) === 1;

/** Nesnenin nokta anahtarları (çözücüde yer alan tüm noktalar) */
export function pointKeys(e) {
  if (!e) return [];
  switch (e.type) {
    case 'LINE': return ['p0', 'p1'];
    case 'CIRCLE': return ['c'];
    case 'ARC': return ['c', 'p0', 'p1'];
    case 'POINT': case 'INSERT': return ['p'];
    default: if (isPolyT(e.type)) return polyVerts(e).map((_, i) => `v${i}`); return [];
  }
}

/** Başvurunun noktası ({x, y} — LINE/CIRCLE/polyline/POINT/INSERT için canlı nesne, ARC ucu için hesaplanmış kopya) */
export function refPoint(e, k) {
  if (!e || !k) return null;
  switch (e.type) {
    case 'LINE': return k === 'p0' ? e.startPoint : k === 'p1' ? e.endPoint : null;
    case 'CIRCLE': return k === 'c' ? e.center : null;
    case 'ARC':
      if (k === 'c') return e.center;
      if (k === 'p0' || k === 'p1') { const a = k === 'p0' ? e.startAngle : e.endAngle; return { x: e.center.x + e.radius * Math.cos(a), y: e.center.y + e.radius * Math.sin(a) }; }
      return null;
    case 'POINT': return k === 'p' ? e.position : null;
    case 'INSERT': return k === 'p' ? e.insertionPoint : null;
    default: {
      if (!isPolyT(e.type)) return null;
      const i = vIndex(k), V = polyVerts(e);
      return i >= 0 && i < V.length ? V[i] : null;
    }
  }
}

/** Noktayı taşır (ARC ucu: açı değişir, yarıçap korunur) */
export function setRefPoint(e, k, x, y) {
  if (e?.type === 'ARC' && (k === 'p0' || k === 'p1')) {
    const a = Math.atan2(y - e.center.y, x - e.center.x);
    if (k === 'p0') e.startAngle = norm2pi(a); else e.endAngle = norm2pi(a);
    return true;
  }
  const p = refPoint(e, k);
  if (!p) return false;
  p.x = x; p.y = y;
  return true;
}

/** Polyline'ın i. parçası düz mü (köşe i → i+1); geçerliyse [i, j] */
export function polySegment(e, i) {
  if (!isPolyT(e?.type) || !Number.isInteger(i) || i < 0) return null;
  const V = polyVerts(e), n = V.length;
  if (n < 2) return null;
  const last = polyClosed(e) ? n - 1 : n - 2;
  if (i > last) return null;
  const j = (i + 1) % n;
  if (Math.abs(V[i].bulge || 0) > 1e-9) return null; // yaylı parça çizgi kısıtı alamaz
  return [i, j];
}

/** Çizgi görünümü: LINE'ın kendisi (k yok sayılır — eski kayıtlarda uç anahtarı bulunabilir) ya da polyline parçası için
 *  {type:'LINE', startPoint, endPoint} (canlı köşelere bağlı) */
export function lineView(e, ref) {
  if (!e || !ref) return null;
  if (e.type === 'LINE' && ref.s == null) return e;
  if (ref.s != null) { const s = polySegment(e, ref.s); if (!s) return null; const V = polyVerts(e); return { type: 'LINE', startPoint: V[s[0]], endPoint: V[s[1]], _seg: s }; }
  return null;
}
const isPt = (e, r) => !!r?.k && !!refPoint(e, r.k);
const isLn = (e, r) => !!lineView(e, r);
const isCr = (e, r) => isCirc(e) && r?.s == null;

/** Başvurunun biçim türü: 'point' (k'li), 'line', 'circle' | null (daire/yay merkezi 'c' biçim olarak daire sayılır) */
export function refKind(e, ref) {
  if (!e || !ref) return null;
  if (ref.k && !(isCirc(e) && ref.k === 'c')) return refPoint(e, ref.k) ? 'point' : null;
  if (isLn(e, ref)) return 'line';
  if (isCr(e, ref)) return 'circle';
  return null;
}

const SWAP = {}; // çizginin / yayın iki ucu yer değiştirdi (ters çevir, ayna)
const swapEnd = (r, ids) => (ids.has(r?.id) && (r.k === 'p0' || r.k === 'p1') ? { ...r, k: r.k === 'p0' ? 'p1' : 'p0' } : r);
/** Yay hep saat yönünün tersine tutulur: aynalanınca başı ile sonu yer değiştirir. Kısıtlar yalnız uçlar değişince sağlanıyorsa öyledir */
function mirroredArcs(cons, ents, ids) {
  const err = (c) => Math.max(0, ...residuals(ents, c).map(Math.abs)), tol = 1e-6 * Math.max(1, ...[...ids].map((id) => ents.get(id)?.radius || 0));
  const L = cons.filter((c) => ['a', 'b', 'm'].some((k) => swapEnd(c[k], ids) !== c[k]));
  const s = L.map((c) => ({ ...c, a: swapEnd(c.a, ids), b: swapEnd(c.b, ids), m: swapEnd(c.m, ids) }));
  return L.some((c) => err(c) > tol) && s.every((c) => err(c) <= tol);
}
const AXIS = { HOR: 'VER', VER: 'HOR', DX: 'DY', DY: 'DX' };
/**
 * Boyu değişmeden dönen nesnedeki yatay / düşey kısıtı: 90°'de öbür eksene geçer (yeni tür), başka açıda kalkar (true). Kalsaydı
 * çözücü döndürülen çizgiyi eksene izdüşürür, 90°'de sıfır boya indirirdi.
 */
function turnedAxis(c, o, was, now) {
  if (!AXIS[c.type] || !consIds(c).every((id) => was.has(id))) return null;
  const v = (ents, x) => { const [p, q] = twoPoints(ents, x); return p && q ? [q.x - p.x, q.y - p.y] : null; }, a = v(was, c), b = v(now, o);
  if (!a || !b) return null;
  const L = Math.hypot(...a), M = Math.hypot(...b), eps = 1e-6 * L;
  if (!(L > 0) || Math.abs(L - M) > eps) return null;
  const off = (w) => Math.abs(c.type === 'HOR' ? w[1] : c.type === 'VER' ? w[0] : Math.abs(w[c.type === 'DX' ? 0 : 1]) - c.value);
  if (off(a) > eps || off(b) <= eps) return null; // yalnız düzenlemeden önce sağlanan, sonra bozulan kısıt (çözücünün kendi düzeltmesi değil)
  const sin = (a[0] * b[1] - a[1] * b[0]) / L, cos = (a[0] * b[0] + a[1] * b[1]) / L;
  return Math.abs(sin) <= eps ? null : Math.abs(cos) <= eps ? AXIS[c.type] : true;
}
/**
 * Değişiklikte köşe sırası bozulan polyline'lara (YUVARLA, PAH, köşe ekle / sil, ters çevir) bağlı kısıtlar köşeyi ve parçayı yeni
 * sırasında izler. Karşılığı kalmayanlar ile kısalan kenarın uzunluk / eşitlik kısıtları kalkar: sıra numarasıyla kalsalardı çözücü başka
 * bir kenarı zorlayıp şekli bozardı. @returns {{list: object[], dropped: number}|null} null: değişen yok
 */
export function remapConstraints(cons, changes, ents = null) {
  const maps = new Map();
  for (const [id, [b, a]] of reindexed(changes.filter((c) => c?.before && c.after).map((c) => ({ key: c.id, before: c.before, after: c.after })))) maps.set(id, a.type === 'LINE' ? SWAP : polyMap(b, a));
  const arcs = new Set(ents ? changes.filter((c) => c?.before && c.after?.type === 'ARC').map((c) => c.id) : []);
  if (arcs.size && mirroredArcs(cons, ents, arcs)) for (const id of arcs) maps.set(id, SWAP);
  const was = new Map(changes.filter((c) => c?.before && c.after).map((c) => [c.id, c.before])), now = ents || new Map(changes.filter((c) => c?.after).map((c) => [c.id, c.after]));
  const list = [];
  let turned = 0;
  for (const c of cons) {
    const o = { ...c };
    let ok = true;
    for (const key of ['a', 'b', 'm']) {
      const r = c[key], m = r && maps.get(r.id);
      if (!m) continue;
      const i = vIndex(r.k), n = { ...r };
      if (m === SWAP) { if (r.k === 'p0' || r.k === 'p1') n.k = r.k === 'p0' ? 'p1' : 'p0'; o[key] = n; continue; }
      if (i >= 0) { const j = m.v(i); if (j == null) ok = false; else n.k = `v${j}`; }
      if (r.s != null) { const q = m.seg(r.s); if (!q || (!q.exact && ['LEN', 'DX', 'DY', 'EQ'].includes(c.type))) ok = false; else n.s = q.i; }
      o[key] = n;
    }
    const r = ok && turnedAxis(c, o, was, now);
    if (r) { turned++; if (r === true) ok = false; else o.type = r; }
    if (ok) list.push(r || consIds(c).some((id) => maps.has(id)) ? o : c);
  }
  if (!turned && !cons.some((c) => consIds(c).some((id) => maps.has(id)))) return null;
  return { list, dropped: cons.length - list.length };
}

/** Kısıtın başvurduğu nesne kimlikleri */
export const consIds = (c) => [c.a?.id, c.b?.id, c.m?.id].filter((x) => x != null);

/** SYM türü: nokta çifti (k'li), çizgi çifti ya da daire/yay çifti */
const symKind = (ents, c) => (c.a.k && c.b.k ? 'point' : isLn(ents.get(c.a.id), c.a) ? 'line' : 'circle');

/** Kısıt geçerli mi (tüm başvurular mevcut nesnelere ve uygun öğelere işaret ediyor mu) */
export function validConstraint(ents, c) {
  const A = ents.get(c.a?.id), B = c.b ? ents.get(c.b.id) : null, M = c.m ? ents.get(c.m.id) : null;
  if (!A || (c.b && !B) || (c.m && !M)) return false;
  const v = c.value, a = c.a, b = c.b;
  switch (c.type) {
    case 'HOR': case 'VER': return b ? isPt(A, a) && isPt(B, b) : isLn(A, a);
    case 'PAR': case 'PERP': case 'COL': return !!b && isLn(A, a) && isLn(B, b);
    case 'EQ': return !!b && ((isLn(A, a) && isLn(B, b)) || (isCr(A, a) && isCr(B, b)));
    case 'COIN': return !!b && isPt(A, a) && isPt(B, b);
    case 'FIX': return !!v && typeof v === 'object';
    case 'CONC': return !!b && isCr(A, a) && isCr(B, b);
    case 'LEN': return Number.isFinite(v) && (b ? isPt(A, a) && isPt(B, b) : isLn(A, a));
    case 'RAD': case 'DIA': return Number.isFinite(v) && v > 0 && isCr(A, a);
    case 'TAN': return !!b && ((isLn(A, a) && isCr(B, b)) || (isCr(A, a) && (isCr(B, b) || isLn(B, b))));
    case 'SYM': {
      if (!b || !M || !isLn(M, c.m)) return false;
      const k = symKind(ents, c);
      return k === 'point' ? isPt(A, a) && isPt(B, b) : k === 'line' ? isLn(A, a) && isLn(B, b) : isCr(A, a) && isCr(B, b);
    }
    case 'MID': return !!b && isPt(A, a) && isLn(B, b);
    case 'PON': return !!b && isPt(A, a) && (isLn(B, b) || isCr(B, b));
    case 'ANG': return Number.isFinite(v) && (b ? isLn(A, a) && isLn(B, b) : A.type === 'ARC' && v > 0 && v < 360);
    case 'DX': case 'DY': return Number.isFinite(v) && v >= 0 && (b ? isPt(A, a) && isPt(B, b) : isLn(A, a));
    default: return false;
  }
}

/** İki noktalı boyutsal kısıtın uç noktaları (DX/DY/LEN: iki nokta ya da çizginin uçları) */
function twoPoints(ents, c) {
  const A = ents.get(c.a.id);
  if (c.b) return [refPoint(A, c.a.k), refPoint(ents.get(c.b.id), c.b.k)];
  const L = lineView(A, c.a);
  return L ? [L.startPoint, L.endPoint] : [null, null];
}

/** SYM: çizgi/daire çiftinin eşlenen nokta başvuruları [[refA, refB], …] (c.swap: uçlar çapraz eşlenir) */
function symPairs(ents, c) {
  const A = ents.get(c.a.id), B = ents.get(c.b.id);
  const ka = symKind(ents, c);
  if (ka === 'point') return [[c.a, c.b]];
  if (ka === 'circle') return [[{ id: c.a.id, k: 'c' }, { id: c.b.id, k: 'c' }]];
  const ea = segEnds(A, c.a), eb = segEnds(B, c.b);
  return c.swap ? [[ea[0], eb[1]], [ea[1], eb[0]]] : [[ea[0], eb[0]], [ea[1], eb[1]]];
}
/** Çizgi başvurusunun uç nokta başvuruları */
function segEnds(e, ref) {
  if (e.type === 'LINE') return [{ id: ref.id, k: 'p0' }, { id: ref.id, k: 'p1' }];
  const s = polySegment(e, ref.s);
  return [{ id: ref.id, k: `v${s[0]}` }, { id: ref.id, k: `v${s[1]}` }];
}

// ---------------------------------------------------------------- ölçüm ve artıklar

const mirror = (p, L) => {
  const ax = L.startPoint.x, ay = L.startPoint.y, dx = L.endPoint.x - ax, dy = L.endPoint.y - ay, d2 = dx * dx + dy * dy || 1;
  const t = ((p.x - ax) * dx + (p.y - ay) * dy) / d2, qx = ax + t * dx, qy = ay + t * dy;
  return { x: 2 * qx - p.x, y: 2 * qy - p.y };
};
const lineDist = (p, L) => { // işaretli uzaklık (sol pozitif)
  const dx = L.endPoint.x - L.startPoint.x, dy = L.endPoint.y - L.startPoint.y, l = Math.hypot(dx, dy) || 1;
  return ((p.x - L.startPoint.x) * dy - (p.y - L.startPoint.y) * dx) / -l;
};
/** A'dan B'ye yönlü açı (rad, (-π, π]) */
const dirAngle = (A, B) => wrapPi(ang(B) - ang(A));
/** Açı kısıtı için hedef: {±v, ±(π−v)} içinden mevcut duruma en yakını (çizgiler yönsüz) */
function angTarget(A, B, vDeg) {
  const v = vDeg * D2R, cur = dirAngle(A, B);
  let best = v, bd = Infinity;
  for (const t of [v, -v, Math.PI - v, -(Math.PI - v)]) { const d = Math.abs(wrapPi(cur - t)); if (d < bd) { bd = d; best = t; } }
  return best;
}
const arcSpan = (e) => { let s = norm2pi(e.endAngle - e.startAngle); if (s < 1e-12) s = TAU; return s; };

/** Boyutsal kısıtın mevcut (ölçülen) değeri — ANG derece cinsinden; ölçülemiyorsa null */
export function measure(ents, c) {
  const A = ents.get(c.a?.id);
  if (!A) return null;
  switch (c.type) {
    case 'LEN': { const [p, q] = twoPoints(ents, c); return p && q ? Math.hypot(q.x - p.x, q.y - p.y) : null; }
    case 'DX': { const [p, q] = twoPoints(ents, c); return p && q ? Math.abs(q.x - p.x) : null; }
    case 'DY': { const [p, q] = twoPoints(ents, c); return p && q ? Math.abs(q.y - p.y) : null; }
    case 'RAD': return isCirc(A) ? A.radius : null;
    case 'DIA': return isCirc(A) ? 2 * A.radius : null;
    case 'ANG': {
      if (!c.b) return A.type === 'ARC' ? arcSpan(A) / D2R : null;
      const L1 = lineView(A, c.a), L2 = lineView(ents.get(c.b.id), c.b);
      return L1 && L2 ? Math.abs(dirAngle(L1, L2)) / D2R : null;
    }
    default: return null;
  }
}

/** Kısıtın artık (hata) vektörü — sağlanmışsa tüm öğeler ~0. Geçersiz kısıt: [] */
export function residuals(ents, c) {
  if (!validConstraint(ents, c)) return [];
  const A = ents.get(c.a.id), B = c.b ? ents.get(c.b.id) : null;
  const P = (r) => refPoint(ents.get(r.id), r.k);
  switch (c.type) {
    case 'HOR': if (c.b) return [P(c.b).y - P(c.a).y]; { const L = lineView(A, c.a); return [L.endPoint.y - L.startPoint.y]; }
    case 'VER': if (c.b) return [P(c.b).x - P(c.a).x]; { const L = lineView(A, c.a); return [L.endPoint.x - L.startPoint.x]; }
    case 'PAR': case 'PERP': {
      const L1 = lineView(A, c.a), L2 = lineView(B, c.b), l1 = len(L1) || 1;
      const ux = (L1.endPoint.x - L1.startPoint.x) / l1, uy = (L1.endPoint.y - L1.startPoint.y) / l1;
      const vx = L2.endPoint.x - L2.startPoint.x, vy = L2.endPoint.y - L2.startPoint.y;
      return [c.type === 'PAR' ? ux * vy - uy * vx : ux * vx + uy * vy];
    }
    case 'EQ': return isLn(A, c.a) && isLn(B, c.b) ? [len(lineView(A, c.a)) - len(lineView(B, c.b))] : [A.radius - B.radius];
    case 'COIN': { const p = P(c.a), q = P(c.b); return [q.x - p.x, q.y - p.y]; }
    case 'FIX': {
      const out = [];
      for (const [k, v] of Object.entries(c.value || {})) {
        if (k === 'r') { if (isCirc(A) && Number.isFinite(v)) out.push(A.radius - v); continue; }
        if (k === 'sa' || k === 'ea') { if (A.type === 'ARC' && Number.isFinite(v)) out.push(wrapPi((k === 'sa' ? A.startAngle : A.endAngle) - v) * A.radius); continue; }
        const p = refPoint(A, k); if (p && v) out.push(p.x - v.x, p.y - v.y);
      }
      return out;
    }
    case 'CONC': return [B.center.x - A.center.x, B.center.y - A.center.y];
    case 'LEN': { const [p, q] = twoPoints(ents, c); return [Math.hypot(q.x - p.x, q.y - p.y) - c.value]; }
    case 'DX': { const [p, q] = twoPoints(ents, c); return [Math.abs(q.x - p.x) - c.value]; }
    case 'DY': { const [p, q] = twoPoints(ents, c); return [Math.abs(q.y - p.y) - c.value]; }
    case 'RAD': return [A.radius - c.value];
    case 'DIA': return [2 * A.radius - c.value];
    case 'TAN': {
      const ka = isLn(A, c.a) ? 'line' : 'circle', kb = isLn(B, c.b) ? 'line' : 'circle';
      if (ka === 'line' || kb === 'line') {
        const [L, C] = ka === 'line' ? [lineView(A, c.a), B] : [lineView(B, c.b), A];
        return [Math.abs(lineDist(C.center, L)) - C.radius];
      }
      const d = Math.hypot(B.center.x - A.center.x, B.center.y - A.center.y);
      const ext = d - (A.radius + B.radius), int = d - Math.abs(A.radius - B.radius);
      return [d < Math.max(A.radius, B.radius) ? int : ext];
    }
    case 'SYM': {
      const M = lineView(ents.get(c.m.id), c.m), out = [];
      for (const [ra, rb] of symPairs(ents, c)) { const p = P(ra), q = mirror(P(rb), M); out.push(q.x - p.x, q.y - p.y); }
      if (symKind(ents, c) === 'circle') out.push(A.radius - B.radius);
      return out;
    }
    case 'COL': { const L = lineView(A, c.a), M = lineView(B, c.b); return [lineDist(M.startPoint, L), lineDist(M.endPoint, L)]; }
    case 'MID': { const p = P(c.a), L = lineView(B, c.b); return [p.x - (L.startPoint.x + L.endPoint.x) / 2, p.y - (L.startPoint.y + L.endPoint.y) / 2]; }
    case 'PON': {
      const p = P(c.a);
      if (isLn(B, c.b)) return [lineDist(p, lineView(B, c.b))];
      return [Math.hypot(p.x - B.center.x, p.y - B.center.y) - B.radius];
    }
    case 'ANG': {
      if (!c.b) return [(arcSpan(A) - c.value * D2R) * A.radius];
      const L1 = lineView(A, c.a), L2 = lineView(B, c.b);
      return [wrapPi(dirAngle(L1, L2) - angTarget(L1, L2, c.value)) * Math.max(1e-9, Math.min(len(L1), len(L2)))];
    }
    default: return [];
  }
}

/** Kısıtların en büyük mutlak artığı */
export function maxResidual(ents, cons) {
  let m = 0;
  for (const c of cons) for (const r of residuals(ents, c)) { const a = Math.abs(r); if (!(a <= m)) m = Number.isFinite(a) ? Math.max(m, a) : Infinity; }
  return m;
}

// ---------------------------------------------------------------- yedek çözücü (Gauss–Seidel izdüşümleri)

/** Çizginin p1 ucunu p0 etrafında hedef açıya döndür (uzunluğu koru); p0 sabitse p1, değilse ve p1 sabitse p0 */
function setAngle(e, a, fixed) {
  const L = len(e);
  if (fixed.has('p0') || !fixed.has('p1')) { e.endPoint.x = e.startPoint.x + L * Math.cos(a); e.endPoint.y = e.startPoint.y + L * Math.sin(a); }
  else { e.startPoint.x = e.endPoint.x - L * Math.cos(a); e.startPoint.y = e.endPoint.y - L * Math.sin(a); }
}
function nearestDir(cur, target) {
  // target ya da target+π'den cur'a yakın olanı
  const d = (x) => Math.abs(Math.atan2(Math.sin(x - cur), Math.cos(x - cur)));
  return d(target) <= d(target + Math.PI) ? target : target + Math.PI;
}
const translateRef = (e, ref, dx, dy) => {
  if (ref.s != null) { const L = lineView(e, ref); L.startPoint.x += dx; L.startPoint.y += dy; L.endPoint.x += dx; L.endPoint.y += dy; return; }
  if (e.type === 'LINE') { e.startPoint.x += dx; e.startPoint.y += dy; e.endPoint.x += dx; e.endPoint.y += dy; return; }
  if (isCirc(e)) { e.center.x += dx; e.center.y += dy; }
};

/**
 * İlk sürüm çözücü (Gauss–Seidel izdüşümleri) — PlaneGCS yüklenemezse kullanılır. Yeni türler için de basit izdüşüm adımları içerir.
 * @param {Map<number,object>} ents  id -> çalışma kopyası
 * @param {object[]} cons kısıtlamalar
 * @param {Set<number>} locked kullanıcının az önce değiştirdiği nesneler (mümkünse diğer taraf ayarlanır)
 * @returns {number} son hata
 */
export function solveLegacy(ents, cons, locked = new Set(), maxIter = 200) {
  // sabit noktalar
  const fixedPts = new Map(); // id -> Set(k)
  for (const c of cons) if (c.type === 'FIX') { const s = fixedPts.get(c.a.id) || new Set(); (c.a.k ? [c.a.k] : ['p0', 'p1', 'c', ...Object.keys(c.value || {})]).forEach((k) => s.add(k)); fixedPts.set(c.a.id, s); }
  const fx = (id) => fixedPts.get(id) || new Set();
  // polyline parçası için köşe sabitliği p0/p1'e çevrilir
  const fxr = (ref, view) => { if (!view?._seg) return fx(ref.id); const f = fx(ref.id), s = new Set(); if (f.has(`v${view._seg[0]}`)) s.add('p0'); if (f.has(`v${view._seg[1]}`)) s.add('p1'); return s; };
  const valid = cons.filter((c) => validConstraint(ents, c));
  let err = 0;
  for (let it = 0; it < maxIter; it++) {
    err = 0;
    for (const c of valid) {
      const A0 = ents.get(c.a.id), B0 = c.b ? ents.get(c.b.id) : null;
      // hangi taraf ayarlanacak: kilitli/sabit olmayan
      const moveB = !(locked.has(c.b?.id) && !locked.has(c.a.id));
      const A = lineView(A0, c.a) || A0, B = B0 ? (lineView(B0, c.b) || B0) : null;
      switch (c.type) {
        case 'HOR': case 'VER': {
          const ax = c.type === 'HOR' ? 'y' : 'x';
          if (c.b) {
            const pa = refPoint(A0, c.a.k), pb = refPoint(B0, c.b.k);
            const e = Math.abs(pb[ax] - pa[ax]); err = Math.max(err, e);
            if (e > 1e-12) { const bF = fx(c.b.id).has(c.b.k); if ((moveB && !bF) || fx(c.a.id).has(c.a.k)) setRefPoint(B0, c.b.k, ax === 'x' ? pa.x : pb.x, ax === 'y' ? pa.y : pb.y); else setRefPoint(A0, c.a.k, ax === 'x' ? pb.x : pa.x, ax === 'y' ? pb.y : pa.y); }
            break;
          }
          if (isLine(A)) { const e = Math.abs(A.endPoint[ax] - A.startPoint[ax]); err = Math.max(err, e); if (e > 1e-12) { if (fxr(c.a, A).has('p1')) A.startPoint[ax] = A.endPoint[ax]; else A.endPoint[ax] = A.startPoint[ax]; } }
          break;
        }
        case 'PAR': case 'PERP': {
          if (!isLine(A) || !isLine(B)) break;
          const [S, T, sr] = moveB ? [A, B, c.b] : [B, A, c.a];
          const want = ang(S) + (c.type === 'PERP' ? Math.PI / 2 : 0);
          const tgt = nearestDir(ang(T), want);
          const e = Math.abs(Math.sin(ang(T) - tgt)) * len(T);
          err = Math.max(err, e);
          const f = fxr(sr, T);
          if (e > 1e-12 && !(f.has('p0') && f.has('p1'))) setAngle(T, tgt, f);
          break;
        }
        case 'EQ': {
          if (isLine(A) && isLine(B)) {
            const [S, T, sr] = moveB ? [A, B, c.b] : [B, A, c.a];
            const e = Math.abs(len(S) - len(T)); err = Math.max(err, e);
            if (e > 1e-12) {
              const a = ang(T), L = len(S), f = fxr(sr, T);
              if (f.has('p1') && !f.has('p0')) { T.startPoint.x = T.endPoint.x - L * Math.cos(a); T.startPoint.y = T.endPoint.y - L * Math.sin(a); }
              else { T.endPoint.x = T.startPoint.x + L * Math.cos(a); T.endPoint.y = T.startPoint.y + L * Math.sin(a); }
            }
          } else if (isCirc(A) && isCirc(B)) { const [S, T] = moveB ? [A, B] : [B, A]; const e = Math.abs(S.radius - T.radius); err = Math.max(err, e); T.radius = S.radius; }
          break;
        }
        case 'COIN': {
          const pa = refPoint(A0, c.a.k), pb = refPoint(B0, c.b.k);
          if (!pa || !pb) break;
          const e = Math.hypot(pa.x - pb.x, pa.y - pb.y); err = Math.max(err, e);
          if (e <= 1e-12) break;
          const bFixed = fx(c.b.id).has(c.b.k), aFixed = fx(c.a.id).has(c.a.k);
          if ((moveB && !bFixed) || aFixed) setRefPoint(B0, c.b.k, pa.x, pa.y); else setRefPoint(A0, c.a.k, pb.x, pb.y);
          break;
        }
        case 'FIX': {
          for (const [k, v] of Object.entries(c.value || {})) {
            if (k === 'r') { if (isCirc(A0) && Number.isFinite(v)) { err = Math.max(err, Math.abs(A0.radius - v)); A0.radius = v; } continue; }
            if (k === 'sa' || k === 'ea') { if (A0.type === 'ARC' && Number.isFinite(v)) { const key = k === 'sa' ? 'startAngle' : 'endAngle'; err = Math.max(err, Math.abs(wrapPi(A0[key] - v)) * A0.radius); A0[key] = norm2pi(v); } continue; }
            const p = refPoint(A0, k); if (!p || !v) continue; const e = Math.hypot(p.x - v.x, p.y - v.y); err = Math.max(err, e); setRefPoint(A0, k, v.x, v.y);
          }
          break;
        }
        case 'CONC': {
          if (!isCirc(A) || !isCirc(B)) break;
          const [S, T] = moveB ? [A, B] : [B, A];
          const e = Math.hypot(S.center.x - T.center.x, S.center.y - T.center.y); err = Math.max(err, e);
          T.center.x = S.center.x; T.center.y = S.center.y;
          break;
        }
        case 'LEN': {
          if (c.b) { // iki nokta arası (hizalı) uzaklık: ikinci nokta doğrultu boyunca kaydırılır
            const pa = refPoint(A0, c.a.k), pb = refPoint(B0, c.b.k), d = Math.hypot(pb.x - pa.x, pb.y - pa.y);
            const e = Math.abs(d - c.value); err = Math.max(err, e);
            if (e > 1e-12) { const a = d > 1e-12 ? Math.atan2(pb.y - pa.y, pb.x - pa.x) : 0; if (fx(c.b.id).has(c.b.k) && !fx(c.a.id).has(c.a.k)) setRefPoint(A0, c.a.k, pb.x - c.value * Math.cos(a), pb.y - c.value * Math.sin(a)); else setRefPoint(B0, c.b.k, pa.x + c.value * Math.cos(a), pa.y + c.value * Math.sin(a)); }
            break;
          }
          if (!isLine(A)) break;
          const e = Math.abs(len(A) - c.value); err = Math.max(err, e);
          if (e > 1e-12) { const a = ang(A), f = fxr(c.a, A); if (f.has('p1') && !f.has('p0')) { A.startPoint.x = A.endPoint.x - c.value * Math.cos(a); A.startPoint.y = A.endPoint.y - c.value * Math.sin(a); } else { A.endPoint.x = A.startPoint.x + c.value * Math.cos(a); A.endPoint.y = A.startPoint.y + c.value * Math.sin(a); } }
          break;
        }
        case 'RAD': if (isCirc(A)) { err = Math.max(err, Math.abs(A.radius - c.value)); A.radius = c.value; } break;
        case 'DIA': if (isCirc(A)) { err = Math.max(err, Math.abs(2 * A.radius - c.value)); A.radius = c.value / 2; } break;
        case 'TAN': {
          if (isLine(A) || isLine(B)) {
            const [L, C, lr, cr] = isLine(A) ? [A, B, c.a, c.b] : [B, A, c.b, c.a];
            const d = lineDist(C.center, L), e = Math.abs(Math.abs(d) - C.radius); err = Math.max(err, e);
            if (e <= 1e-12) break;
            const l = len(L) || 1, nx = -(L.endPoint.y - L.startPoint.y) / l, ny = (L.endPoint.x - L.startPoint.x) / l; // sol normal
            const want = (d < 0 ? -1 : 1) * C.radius, k = want - d;
            const circFixed = fx(cr.id).has('c') || (locked.has(cr.id) && !locked.has(lr.id));
            if (!circFixed) { C.center.x += nx * k; C.center.y += ny * k; } else { const f = fxr(lr, L); if (!(f.has('p0') || f.has('p1'))) translateRef(lr.id === c.a.id ? A0 : B0, lr, -nx * k, -ny * k); }
            break;
          }
          const [S, T] = moveB ? [A, B] : [B, A];
          const dx = T.center.x - S.center.x, dy = T.center.y - S.center.y, d = Math.hypot(dx, dy);
          const tgt = d < Math.max(S.radius, T.radius) ? Math.abs(S.radius - T.radius) : S.radius + T.radius;
          const e = Math.abs(d - tgt); err = Math.max(err, e);
          if (e > 1e-12) { const ux = d > 1e-12 ? dx / d : 1, uy = d > 1e-12 ? dy / d : 0; T.center.x = S.center.x + ux * tgt; T.center.y = S.center.y + uy * tgt; }
          break;
        }
        case 'SYM': {
          const M = lineView(ents.get(c.m.id), c.m);
          for (const [ra, rb] of symPairs(ents, c)) {
            const EA = ents.get(ra.id), EB = ents.get(rb.id), pa = refPoint(EA, ra.k), pb = refPoint(EB, rb.k);
            const q = mirror(pa, M), e = Math.hypot(q.x - pb.x, q.y - pb.y); err = Math.max(err, e);
            if (e <= 1e-12) continue;
            if ((moveB && !fx(rb.id).has(rb.k)) || fx(ra.id).has(ra.k)) setRefPoint(EB, rb.k, q.x, q.y); else { const r = mirror(pb, M); setRefPoint(EA, ra.k, r.x, r.y); }
          }
          if (symKind(ents, c) === 'circle') { const [S, T] = moveB ? [A0, B0] : [B0, A0]; err = Math.max(err, Math.abs(S.radius - T.radius)); T.radius = S.radius; }
          break;
        }
        case 'COL': {
          const [S, T, tr] = moveB ? [A, B, c.b] : [B, A, c.a];
          const d0 = lineDist(T.startPoint, S), d1 = lineDist(T.endPoint, S); err = Math.max(err, Math.abs(d0), Math.abs(d1));
          if (Math.max(Math.abs(d0), Math.abs(d1)) <= 1e-12) break;
          const l = len(S) || 1, nx = -(S.endPoint.y - S.startPoint.y) / l, ny = (S.endPoint.x - S.startPoint.x) / l, f = fxr(tr, T);
          if (!f.has('p0')) { T.startPoint.x -= nx * d0; T.startPoint.y -= ny * d0; }
          if (!f.has('p1')) { T.endPoint.x -= nx * d1; T.endPoint.y -= ny * d1; }
          break;
        }
        case 'MID': {
          const p = refPoint(A0, c.a.k), L = B, mx = (L.startPoint.x + L.endPoint.x) / 2, my = (L.startPoint.y + L.endPoint.y) / 2;
          const e = Math.hypot(p.x - mx, p.y - my); err = Math.max(err, e);
          if (e <= 1e-12) break;
          const f = fxr(c.b, L);
          if (fx(c.a.id).has(c.a.k) && !f.has('p0') && !f.has('p1')) translateRef(B0, c.b, p.x - mx, p.y - my); else setRefPoint(A0, c.a.k, mx, my);
          break;
        }
        case 'PON': {
          const p = refPoint(A0, c.a.k);
          let q;
          if (isLine(B)) { const d = lineDist(p, B), l = len(B) || 1, nx = -(B.endPoint.y - B.startPoint.y) / l, ny = (B.endPoint.x - B.startPoint.x) / l; q = { x: p.x - nx * d, y: p.y - ny * d }; }
          else { const dx = p.x - B.center.x, dy = p.y - B.center.y, d = Math.hypot(dx, dy) || 1; q = { x: B.center.x + dx / d * B.radius, y: B.center.y + dy / d * B.radius }; }
          const e = Math.hypot(q.x - p.x, q.y - p.y); err = Math.max(err, e);
          if (e <= 1e-12) break;
          if (fx(c.a.id).has(c.a.k) || (locked.has(c.a.id) && !locked.has(c.b.id))) translateRef(B0, c.b, p.x - q.x, p.y - q.y); else setRefPoint(A0, c.a.k, q.x, q.y);
          break;
        }
        case 'ANG': {
          if (!c.b) { const want = c.value * D2R, e = Math.abs(arcSpan(A0) - want) * A0.radius; err = Math.max(err, e); if (e > 1e-12) A0.endAngle = norm2pi(A0.startAngle + want); break; }
          const tgt = angTarget(A, B, c.value);
          const [S, T, tr, sgn] = moveB ? [A, B, c.b, 1] : [B, A, c.a, -1];
          const want = ang(S) + sgn * tgt, e = Math.abs(Math.sin((ang(T) - want) / 2)) * 2 * len(T); err = Math.max(err, e);
          const f = fxr(tr, T);
          if (e > 1e-12 && !(f.has('p0') && f.has('p1'))) setAngle(T, want, f);
          break;
        }
        case 'DX': case 'DY': {
          const ax = c.type === 'DX' ? 'x' : 'y';
          const [p, q] = twoPoints(ents, c), cur = q[ax] - p[ax], sgn = cur < 0 ? -1 : 1, e = Math.abs(Math.abs(cur) - c.value); err = Math.max(err, e);
          if (e <= 1e-12) break;
          const rb = c.b || { id: c.a.id, k: A0.type === 'LINE' ? 'p1' : `v${A._seg[1]}` }, ra = c.b ? c.a : { id: c.a.id, k: A0.type === 'LINE' ? 'p0' : `v${A._seg[0]}` };
          if (fx(rb.id).has(rb.k) && !fx(ra.id).has(ra.k)) setRefPoint(ents.get(ra.id), ra.k, ax === 'x' ? q.x - sgn * c.value : p.x, ax === 'y' ? q.y - sgn * c.value : p.y);
          else setRefPoint(ents.get(rb.id), rb.k, ax === 'x' ? p.x + sgn * c.value : q.x, ax === 'y' ? p.y + sgn * c.value : q.y);
          break;
        }
        default: break;
      }
    }
    if (err < 1e-9) break;
  }
  return err;
}

// ---------------------------------------------------------------- PlaneGCS taslağı

/** Kısıtların nesne bileşenleri (birbirine kısıtla bağlı nesne kümeleri) */
export function components(cons) {
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
  for (const c of cons) { const ids = consIds(c); ids.forEach(add); for (let i = 1; i < ids.length; i++) { const a = find(ids[0]), b = find(ids[i]); if (a !== b) parent.set(a, b); } }
  const groups = new Map();
  for (const c of cons) { const r = find(c.a.id); if (!groups.has(r)) groups.set(r, { ids: new Set(), cons: [] }); const g = groups.get(r); g.cons.push(c); consIds(c).forEach((x) => g.ids.add(x)); }
  return [...groups.values()];
}

/**
 * VoltCAD kısıtları → PlaneGCS ilkel nesneleri.
 * @returns {{prims: object[], owner: Map<string, object>, writeBack: (values: Map) => void}}  owner: ilkel kimliği → kısıt
 */
export function buildSketch(ents, cons, fixedPt = null, opts = {}) {
  const geoms = [], cp = [], owner = new Map(), added = new Map(); // id → {e, pts: {k: primId}, line, circ, segs}
  const P = (id, k) => `g${id}.${k}`;
  const isFixed = typeof fixedPt === 'function' ? fixedPt : fixedPt instanceof Set ? (id) => fixedPt.has(id) : () => false;
  const addEnt = (id) => {
    if (added.has(id)) return added.get(id);
    const e = ents.get(id);
    const rec = { e, pts: {}, line: null, circ: null, arc: false, segs: {} };
    added.set(id, rec);
    const pt = (k) => { const p = refPoint(e, k); const pid = P(id, k); geoms.push({ id: pid, type: 'point', x: p.x, y: p.y, fixed: !!isFixed(id, k) }); rec.pts[k] = pid; };
    if (e.type === 'LINE') { pt('p0'); pt('p1'); rec.line = P(id, 'L'); geoms.push({ id: rec.line, type: 'line', p1_id: rec.pts.p0, p2_id: rec.pts.p1 }); }
    else if (e.type === 'CIRCLE') { pt('c'); rec.circ = P(id, 'C'); geoms.push({ id: rec.circ, type: 'circle', c_id: rec.pts.c, radius: e.radius }); }
    else if (e.type === 'ARC') {
      pt('c'); pt('p0'); pt('p1');
      const sa = norm2pi(e.startAngle), ea = sa + arcSpan(e);
      rec.circ = P(id, 'A'); rec.arc = true; rec.sa = sa; rec.ea = ea;
      geoms.push({ id: rec.circ, type: 'arc', c_id: rec.pts.c, start_id: rec.pts.p0, end_id: rec.pts.p1, start_angle: sa, end_angle: ea, radius: e.radius });
      geoms.push({ id: P(id, 'R'), type: 'arc_rules', a_id: rec.circ });
    } else for (const k of pointKeys(e)) pt(k);
    if (rec.circ && opts.fixRadius?.(id)) cp.push(rec.arc ? { id: `r${id}`, type: 'arc_radius', a_id: rec.circ, radius: e.radius } : { id: `r${id}`, type: 'circle_radius', c_id: rec.circ, radius: e.radius });
    return rec;
  };
  const ptOf = (ref) => addEnt(ref.id).pts[ref.k];
  const lineOf = (ref) => {
    const r = addEnt(ref.id);
    if (ref.s == null) return r.line;
    if (!r.segs[ref.s]) { const s = polySegment(r.e, ref.s); r.segs[ref.s] = P(ref.id, `s${ref.s}`); geoms.push({ id: r.segs[ref.s], type: 'line', p1_id: r.pts[`v${s[0]}`], p2_id: r.pts[`v${s[1]}`] }); }
    return r.segs[ref.s];
  };
  const circOf = (ref) => addEnt(ref.id);
  const lineEnds = (ref) => { const r = addEnt(ref.id); if (ref.s == null) return [r.pts.p0, r.pts.p1]; const s = polySegment(r.e, ref.s); return [r.pts[`v${s[0]}`], r.pts[`v${s[1]}`]]; };
  const radiusRef = (ref) => { const r = circOf(ref); return { o_id: r.circ, prop: 'radius' }; };

  cons.forEach((c, ci) => {
    if (!validConstraint(ents, c)) return;
    const base = `k${c.id ?? `i${ci}`}`;
    let j = 0;
    const push = (o) => { o.id = `${base}.${j++}`; cp.push(o); owner.set(o.id, c); };
    const A = ents.get(c.a.id), B = c.b ? ents.get(c.b.id) : null;
    switch (c.type) {
      case 'HOR': case 'VER': {
        const t = c.type === 'HOR' ? 'horizontal' : 'vertical';
        if (c.b) push({ type: `${t}_pp`, p1_id: ptOf(c.a), p2_id: ptOf(c.b) }); else push({ type: `${t}_l`, l_id: lineOf(c.a) });
        break;
      }
      case 'PAR': push({ type: 'parallel', l1_id: lineOf(c.a), l2_id: lineOf(c.b) }); break;
      case 'PERP': push({ type: 'perpendicular_ll', l1_id: lineOf(c.a), l2_id: lineOf(c.b) }); break;
      case 'EQ':
        if (isLn(A, c.a) && isLn(B, c.b)) push({ type: 'equal_length', l1_id: lineOf(c.a), l2_id: lineOf(c.b) });
        else push({ type: 'equal', param1: radiusRef(c.a), param2: radiusRef(c.b) });
        break;
      case 'COIN': push({ type: 'p2p_coincident', p1_id: ptOf(c.a), p2_id: ptOf(c.b) }); break;
      case 'FIX': {
        for (const [k, v] of Object.entries(c.value || {})) {
          if (k === 'r') { if (isCirc(A) && Number.isFinite(v)) { const r = circOf(c.a); push(r.arc ? { type: 'arc_radius', a_id: r.circ, radius: v } : { type: 'circle_radius', c_id: r.circ, radius: v }); } continue; }
          if (k === 'sa' || k === 'ea') {
            if (A.type !== 'ARC' || !Number.isFinite(v)) continue;
            const r = circOf(c.a), cur = k === 'sa' ? r.sa : r.ea; // taslaktaki açı dalı (ea = sa + açıklık) korunur
            push({ type: 'equal', param1: { o_id: r.circ, prop: k === 'sa' ? 'start_angle' : 'end_angle' }, param2: cur + wrapPi(v - cur) });
            continue;
          }
          if (!refPoint(A, k) || !v) continue;
          const pid = addEnt(c.a.id).pts[k];
          push({ type: 'coordinate_x', p_id: pid, x: v.x }); push({ type: 'coordinate_y', p_id: pid, y: v.y });
        }
        break;
      }
      case 'CONC': push({ type: 'p2p_coincident', p1_id: ptOf({ id: c.a.id, k: 'c' }), p2_id: ptOf({ id: c.b.id, k: 'c' }) }); break;
      case 'LEN': { const [p, q] = c.b ? [ptOf(c.a), ptOf(c.b)] : lineEnds(c.a); push({ type: 'p2p_distance', p1_id: p, p2_id: q, distance: c.value }); break; }
      case 'DX': case 'DY': {
        const [p, q] = c.b ? [ptOf(c.a), ptOf(c.b)] : lineEnds(c.a), [pp, qq] = twoPoints(ents, c), ax = c.type === 'DX' ? 'x' : 'y';
        const sgn = qq[ax] - pp[ax] < 0 ? -1 : 1;
        push({ type: 'difference', param1: { o_id: p, prop: ax }, param2: { o_id: q, prop: ax }, difference: sgn * c.value });
        break;
      }
      case 'RAD': case 'DIA': { const r = circOf(c.a), v = c.type === 'DIA' ? c.value / 2 : c.value; push(r.arc ? { type: 'arc_radius', a_id: r.circ, radius: v } : { type: 'circle_radius', c_id: r.circ, radius: v }); break; }
      case 'TAN': {
        const ka = isLn(A, c.a) ? 'line' : 'circle';
        if (ka === 'line' || isLn(B, c.b)) {
          const [lr, cr] = ka === 'line' ? [c.a, c.b] : [c.b, c.a];
          const r = circOf(cr);
          push(r.arc ? { type: 'tangent_la', l_id: lineOf(lr), a_id: r.circ } : { type: 'tangent_lc', l_id: lineOf(lr), c_id: r.circ });
        } else {
          const r1 = circOf(c.a), r2 = circOf(c.b);
          if (!r1.arc && !r2.arc) push({ type: 'tangent_cc', c1_id: r1.circ, c2_id: r2.circ });
          else if (r1.arc && r2.arc) push({ type: 'tangent_aa', a1_id: r1.circ, a2_id: r2.circ });
          else { const [cc, aa] = r1.arc ? [r2, r1] : [r1, r2]; push({ type: 'tangent_ca', c_id: cc.circ, a_id: aa.circ }); }
        }
        break;
      }
      case 'SYM': {
        const l = lineOf(c.m);
        for (const [ra, rb] of symPairs(ents, c)) push({ type: 'p2p_symmetric_ppl', p1_id: ptOf(ra), p2_id: ptOf(rb), l_id: l });
        if (symKind(ents, c) === 'circle') push({ type: 'equal', param1: radiusRef(c.a), param2: radiusRef(c.b) });
        break;
      }
      case 'COL': { const l = lineOf(c.a), [p, q] = lineEnds(c.b); push({ type: 'point_on_line_pl', p_id: p, l_id: l }); push({ type: 'point_on_line_pl', p_id: q, l_id: l }); break; }
      case 'MID': { const [p, q] = lineEnds(c.b); push({ type: 'p2p_symmetric_ppp', p1_id: p, p2_id: q, p_id: ptOf(c.a) }); break; }
      case 'PON': {
        if (isLn(B, c.b)) push({ type: 'point_on_line_pl', p_id: ptOf(c.a), l_id: lineOf(c.b) });
        else { const r = circOf(c.b); push(r.arc ? { type: 'point_on_arc', p_id: ptOf(c.a), a_id: r.circ } : { type: 'point_on_circle', p_id: ptOf(c.a), c_id: r.circ }); }
        break;
      }
      case 'ANG': {
        if (!c.b) { const r = circOf(c.a); push({ type: 'difference', param1: { o_id: r.circ, prop: 'start_angle' }, param2: { o_id: r.circ, prop: 'end_angle' }, difference: c.value * D2R }); break; }
        const tgt = angTarget(lineView(A, c.a), lineView(B, c.b), c.value);
        push({ type: 'l2l_angle_ll', l1_id: lineOf(c.a), l2_id: lineOf(c.b), angle: tgt });
        break;
      }
      default: break;
    }
  });
  const writeBack = (values) => {
    const put = (o, k, v) => { if (Number.isFinite(v) && Math.abs(o[k] - v) > 1e-12 * Math.max(1, Math.abs(v))) o[k] = v; };
    for (const [, r] of added) {
      const e = r.e;
      if (r.arc) {
        const a = values.get(r.circ), c = values.get(r.pts.c);
        if (!a || !c) continue;
        put(e.center, 'x', c.x); put(e.center, 'y', c.y); put(e, 'radius', a.radius);
        const sa = norm2pi(a.start_angle), span = a.end_angle - a.start_angle;
        put(e, 'startAngle', sa); put(e, 'endAngle', norm2pi(sa + span));
        continue;
      }
      for (const [k, pid] of Object.entries(r.pts)) { const v = values.get(pid); const p = refPoint(e, k); if (v && p) { put(p, 'x', v.x); put(p, 'y', v.y); } }
      if (r.circ && e.type === 'CIRCLE') { const v = values.get(r.circ); if (v) put(e, 'radius', v.radius); }
    }
  };
  return { prims: [...geoms, ...cp], owner, writeBack };
}

// ---------------------------------------------------------------- çözüm ve teşhis

/** Son çözümün özeti (PlaneGCS kullanıldıysa) — teşhis için */
export let lastSolveInfo = null;
/** PlaneGCS'e verilecek bileşenin en çok parametre sayısı (üstü seyrek yedek çözücüyle çözülür / teşhis edilir) */
let gcsMaxParams = 200;
/** gcsMaxParams okur / ayarlar (testler; Infinity: sınırsız) */
export function gcsParamLimit(n) { if (n !== undefined) gcsMaxParams = n > 0 ? n : Infinity; return gcsMaxParams; }
const paramCount = (ents, ids) => { let n = 0; for (const id of ids) { const e = ents.get(id); if (e) n += entParams(e).length; } return n; };
const snapshot = (ents, ids) => new Map([...ids].filter((id) => ents.has(id)).map((id) => [id, structuredClone(ents.get(id))]));
const restore = (ents, snap) => { for (const [id, e] of snap) { const cur = ents.get(id); for (const k of Object.keys(cur)) delete cur[k]; Object.assign(cur, e); } };

/**
 * Kısıtları çözer (ents yerinde değişir). PlaneGCS hazırsa bileşen bileşen onunla, değilse yedek çözücüyle.
 * @returns {number} en büyük kalan artık
 */
export function solve(ents, cons, locked = new Set(), maxIter = 200) {
  if (!gcsReady()) {
    lastSolveInfo = { engine: 'yedek' };
    const err = solveLegacy(ents, cons, locked, maxIter);
    return err > 1e-9 ? refineNumeric(ents, cons, locked) : err;
  }
  const info = { engine: 'planegcs', comps: [] };
  let err = 0;
  for (const comp of components(cons.filter((c) => validConstraint(ents, c)))) {
    const r0 = maxResidual(ents, comp.cons);
    if (r0 < 1e-9) continue; // zaten sağlanıyor: geometriye dokunulmaz
    const lk = new Set([...comp.ids].filter((id) => locked.has(id)));
    // Denemeler (ilk başarılı olan uygulanır; ilk sürüm çözücünün "diğer taraf ayarlanır" davranışıyla uyumlu):
    //  (0) değişen nesnelerin tüm noktaları + diğer nesnelerin dayanak noktası (çizgi başı, merkez, ilk köşe) sabit — ikinci nesne
    //      ilk ucu etrafında döner/uzar; (1) yalnız değişen nesneler sabit; (2) değişen nesnelerin yalnız dayanak noktası sabit — tek
    //      nesne kısıtında ilk uç yerinde kalır; (3) serbest: PlaneGCS en az hareketli (DogLeg) çözümü.
    const anchor = (id, k) => k === anchorKey(ents.get(id));
    // büyük bileşen PlaneGCS'e verilmez: yoğun DogLeg süresi kabaca kübik büyür (84 çizgilik ızgarada deneme başına ~0,6 s,
    // ~140 çizgide WASM belleği tükenir); seyrek yedek çözücü aynı sonucu çok daha hızlı bulur
    const big = paramCount(ents, comp.ids) > gcsMaxParams;
    const modes = big ? [] : lk.size ? ['tümü+dayanak', 'tümü', 'dayanak', 'serbest'] : ['dayanak', 'serbest'];
    let res = null, used = null, bestErr = r0, bestSnap = null;
    for (const mode of modes) {
      // (0)'da diğer daire/yayların merkezi değil yarıçapı korunur: teğet/eşmerkezli kısıtta daire boyu değişmeden yer değiştirir
      const circ = (id) => isCirc(ents.get(id));
      const fixed = mode === 'tümü+dayanak' ? (id, k) => lk.has(id) || (anchor(id, k) && !circ(id)) : mode === 'tümü' ? (id) => lk.has(id)
        : mode === 'dayanak' ? (id, k) => (lk.size ? lk.has(id) : true) && anchor(id, k) : null;
      // kilitli daire yarıçapıyla birlikte sabittir (yayın yarıçapı sabit uç noktalarından zaten belirlenir)
      const lockedCircle = (id) => lk.has(id) && ents.get(id)?.type === 'CIRCLE';
      const fixRadius = mode === 'tümü+dayanak' ? (id) => (lk.has(id) ? lockedCircle(id) : circ(id)) : mode === 'tümü' ? lockedCircle : null;
      const sk = buildSketch(ents, comp.cons, fixed, { fixRadius });
      let r = solveSketch(sk.prims);
      if (mode === 'serbest' && !r?.ok) r = solveSketch(sk.prims, { algorithm: 1 }); // DogLeg yakınsamazsa Levenberg–Marquardt
      res = r;
      if (r?.oom) break; // WASM belleği yetmiyor: diğer denemeler de aynı boyutta — doğrudan yedek çözücü
      if (!r?.ok || !r.values || (mode !== 'serbest' && r.conflicting.length)) continue;
      const snap = snapshot(ents, comp.ids);
      sk.writeBack(r.values);
      const after = maxResidual(ents, comp.cons);
      if (after <= 1e-6) { used = mode; break; }
      if (after < bestErr) { bestErr = after; bestSnap = snapshot(ents, comp.ids); }
      restore(ents, snap);
    }
    if (!used) { // PlaneGCS tam çözemedi: yedek çözücü (Gauss–Seidel + sayısal); en iyi sonuç alınır, hiçbiri iyileştirmezse geometri korunur
      const snap = snapshot(ents, comp.ids);
      if (solveLegacy(ents, comp.cons, locked, maxIter) > 1e-9) refineNumeric(ents, comp.cons, locked);
      const e2 = maxResidual(ents, comp.cons);
      if (e2 <= 1e-6) used = 'yedek';
      else if (bestSnap && bestErr < e2) { restore(ents, bestSnap); used = 'kısmi'; }
      else if (e2 > r0) { restore(ents, snap); used = 'çözülemedi'; } else used = 'kısmi';
    }
    info.comps.push({ ids: [...comp.ids], used, status: res?.status, conflicting: res?.conflicting || [] });
    err = Math.max(err, maxResidual(ents, comp.cons));
  }
  lastSolveInfo = info;
  return err;
}

// ---- yedek teşhis: sayısal Jacobian ve rank (PlaneGCS yokken DOF / gereksiz / çelişkili) ----

/** Nesnenin çözücü parametreleri: [get, set] çiftleri */
function entParams(e) {
  const out = [];
  const xy = (p) => { out.push([() => p.x, (v) => { p.x = v; }], [() => p.y, (v) => { p.y = v; }]); };
  switch (e.type) {
    case 'LINE': xy(e.startPoint); xy(e.endPoint); break;
    case 'CIRCLE': xy(e.center); out.push([() => e.radius, (v) => { e.radius = v; }]); break;
    case 'ARC': xy(e.center); out.push([() => e.radius, (v) => { e.radius = v; }], [() => e.startAngle, (v) => { e.startAngle = v; }], [() => e.endAngle, (v) => { e.endAngle = v; }]); break;
    case 'POINT': xy(e.position); break;
    case 'INSERT': xy(e.insertionPoint); break;
    default: if (isPolyT(e.type)) polyVerts(e).forEach(xy);
  }
  return out;
}
/** Matris rankı (kısmi pivotlu Gauss eleme; göreli tolerans) */
export function matrixRank(rows, tol = 1e-9) {
  const M = rows.map((r) => r.slice());
  const m = M.length, n = m ? M[0].length : 0;
  let scale = 0; for (const r of M) for (const v of r) scale = Math.max(scale, Math.abs(v));
  const eps = tol * Math.max(1, scale) * Math.max(m, n, 1);
  let rank = 0;
  for (let col = 0; col < n && rank < m; col++) {
    let piv = rank, best = Math.abs(M[rank][col]);
    for (let i = rank + 1; i < m; i++) if (Math.abs(M[i][col]) > best) { best = Math.abs(M[i][col]); piv = i; }
    if (best <= eps) continue;
    [M[rank], M[piv]] = [M[piv], M[rank]];
    for (let i = rank + 1; i < m; i++) { const f = M[i][col] / M[rank][col]; if (f) for (let j = col; j < n; j++) M[i][j] -= f * M[rank][j]; }
    rank++;
  }
  return rank;
}
/** Kare doğrusal sistem A·x = b (kısmi pivotlu Gauss eleme); tekilse null */
function linSolve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (!(Math.abs(M[p][c]) > 1e-300)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = c + 1; i < n; i++) { const f = M[i][c] / M[c][c]; if (f) for (let j = c; j <= n; j++) M[i][j] -= f * M[c][j]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
  return x;
}

/** Küçük ikili yığın (en küçük önce) — SparseRank'ın pivot sırası için */
class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p] <= x) break; a[i] = a[p]; i = p; } a[i] = x; }
  pop() {
    const a = this.a, top = a[0], x = a.pop();
    if (a.length) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i, v = x; if (l < a.length && a[l] < v) { m = l; v = a[l]; } if (r < a.length && a[r] < v) m = r; if (m === i) break; a[i] = a[m]; i = m; } a[i] = x; }
    return top;
  }
}

/**
 * Artımlı seyrek rank izleyici: satırlar (Jacobian satırları) sırayla eklenir; her satır önceki pivot satırlarıyla oluşturma
 * sırasında indirgenir (seyrek Gauss eleme; satır içinde en büyük öğe pivot). Pivot satırı k, kendinden önceki pivot sütunlarında
 * sıfırdır; bu yüzden indirgeme tek geçişte (artan pivot sırasıyla, yığınla) biter. Bağlı kısıt ağlarında (zincir, ızgara)
 * doldurma sınırlı kaldığından yoğun Gram–Schmidt'in O(m²n) maliyeti yerine pratikte ~O(m·doldurma) çalışır.
 * Bağımsızlık ölçütü: en büyük öğesi 1'e ölçeklenmiş satırın indirgenmiş hâlinin en büyük öğesi > tol.
 */
export class SparseRank {
  constructor(tol = 1e-7) { this.tol = tol; this.rows = []; this.pivCol = []; this.colPiv = new Map(); }
  get rank() { return this.rows.length; }
  /**
   * @param {Iterable<[number, number]>} entries  (sütun, değer) çiftleri
   * @param {boolean} commit  bağımsızsa tabana eklensin mi
   * @param {number} commitTol  yalnız rho bundan büyükse tabana eklenir (belirsiz bölge: bağımsız sayılır ama tabana katılmaz)
   * @returns {{independent: boolean, rho: number, committed: boolean}}  rho: indirgenmiş satırın en büyük öğesi (ölçekli)
   */
  add(entries, commit = true, commitTol = this.tol) {
    const v = new Map();
    for (const [j, x] of entries) if (x) v.set(j, (v.get(j) || 0) + x);
    let s = 0; for (const x of v.values()) s = Math.max(s, Math.abs(x));
    if (!(s > 0)) return { independent: false, rho: 0, committed: false };
    for (const [j, x] of v) v.set(j, x / s);
    const heap = new MinHeap(), seen = new Set();
    const mark = (j) => { const k = this.colPiv.get(j); if (k != null && !seen.has(k)) { seen.add(k); heap.push(k); } };
    for (const j of v.keys()) mark(j);
    while (heap.size) {
      const k = heap.pop(), c = this.pivCol[k], f = v.get(c);
      if (!f) continue;
      for (const [j, x] of this.rows[k]) {
        if (j === c) continue;
        const y = (v.get(j) || 0) - f * x;
        if (Math.abs(y) < 1e-15) v.delete(j); else { v.set(j, y); mark(j); }
      }
      v.delete(c);
    }
    let rho = 0, pc = -1;
    for (const [j, x] of v) if (Math.abs(x) > rho) { rho = Math.abs(x); pc = j; }
    if (!(rho > this.tol)) return { independent: false, rho, committed: false };
    if (!commit || !(rho > commitTol)) return { independent: true, rho, committed: false };
    {
      const p = v.get(pc), row = [];
      for (const [j, x] of v) row.push([j, j === pc ? 1 : x / p]);
      this.colPiv.set(pc, this.rows.length); this.pivCol.push(pc); this.rows.push(row);
    }
    return { independent: true, rho, committed: true };
  }
}

/** Nesnelerin çözücü parametreleri: [{id, get, set}] (sütun sırası) */
function paramList(ents, ids) {
  const out = [];
  for (const id of ids) { const e = ents.get(id); if (e) for (const [get, set] of entParams(e)) out.push({ id, get, set }); }
  return out;
}

/**
 * Seyrek sayısal Jacobian (merkezi fark): her parametre için yalnız o nesneye başvuran kısıtların artıkları yeniden hesaplanır.
 * @returns {{blocks: number[][], rows: Array<Array<[number, number]>>, offs: number[]}}  blocks: kısıt başına artıklar; rows: satır başına (sütun, türev)
 */
function sparseJacobian(ents, cons, params, hRel = 1e-6) {
  const blocks = cons.map((c) => residuals(ents, c));
  const offs = []; let o = 0; for (const b of blocks) { offs.push(o); o += b.length; }
  const rows = Array.from({ length: o }, () => []);
  const byEnt = new Map();
  cons.forEach((c, i) => { for (const id of new Set(consIds(c))) { if (!byEnt.has(id)) byEnt.set(id, []); byEnt.get(id).push(i); } });
  params.forEach(({ id, get, set }, j) => {
    const v0 = get(), h = hRel * Math.max(1, Math.abs(v0)), cis = byEnt.get(id) || [];
    set(v0 + h); const fp = cis.map((i) => residuals(ents, cons[i]));
    set(v0 - h); const fm = cis.map((i) => residuals(ents, cons[i]));
    set(v0);
    cis.forEach((i, q) => { for (let r = 0; r < blocks[i].length; r++) { const d = ((fp[q][r] ?? 0) - (fm[q][r] ?? 0)) / (2 * h); if (d) rows[offs[i] + r].push([j, d]); } });
  });
  return { blocks, rows, offs };
}

/**
 * (J·Jᵀ + λ·D) y = b — seyrek J ile ön koşullu eşlenik gradyan (D = 1 + diag(J·Jᵀ); Jacobi ön koşulu).
 * Büyük bileşenlerde yoğun m×m çözümün yerine geçer.
 */
function cgSolveJJt(rows, n, b, lambda, maxIt = 0) {
  const m = rows.length, g = new Float64Array(m), diag = new Float64Array(m);
  for (let i = 0; i < m; i++) { let s = 0; for (const [, x] of rows[i]) s += x * x; g[i] = s; diag[i] = s + lambda * (1 + s); }
  const t = new Float64Array(n);
  const mul = (y, out) => { // out = J·(Jᵀ·y) + λ(1 + g)·y
    t.fill(0);
    for (let i = 0; i < m; i++) { const yi = y[i]; if (yi) for (const [j, x] of rows[i]) t[j] += x * yi; }
    for (let i = 0; i < m; i++) { let s = 0; for (const [j, x] of rows[i]) s += x * t[j]; out[i] = s + lambda * (1 + g[i]) * y[i]; }
  };
  const x = new Float64Array(m), r = Float64Array.from(b), z = new Float64Array(m), p = new Float64Array(m), q = new Float64Array(m);
  const bn = Math.sqrt(b.reduce((s, v) => s + v * v, 0));
  if (!(bn > 0)) return Array.from(x);
  for (let i = 0; i < m; i++) z[i] = r[i] / (diag[i] || 1);
  p.set(z);
  let rz = 0; for (let i = 0; i < m; i++) rz += r[i] * z[i];
  for (let it = 0, lim = maxIt || Math.max(50, 2 * m); it < lim; it++) {
    mul(p, q);
    let pq = 0; for (let i = 0; i < m; i++) pq += p[i] * q[i];
    if (!(pq > 0)) break;
    const a = rz / pq;
    let rn = 0;
    for (let i = 0; i < m; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; rn += r[i] * r[i]; }
    if (Math.sqrt(rn) <= 1e-10 * bn) break;
    for (let i = 0; i < m; i++) z[i] = r[i] / (diag[i] || 1);
    let rz2 = 0; for (let i = 0; i < m; i++) rz2 += r[i] * z[i];
    const beta = rz2 / rz; rz = rz2;
    for (let i = 0; i < m; i++) p[i] = z[i] + beta * p[i];
  }
  return Array.from(x);
}

/**
 * Yedek çözücünün ikinci aşaması: sayısal Jacobian ile sönümlü en az normlu Gauss–Newton (Levenberg–Marquardt;
 * adım Δ = Jᵀ(J·Jᵀ + λI)⁻¹(−r) — eksik kısıtlı sistemde en az hareket; SolveSpace "least-norm Newton" fikri, kod alınmadı).
 * Gauss–Seidel izdüşümleri yakınsamazsa (ör. teğet + orta nokta zinciri) kullanılır. Önce kilitli nesneler sabit, sonra serbest denenir.
 * @returns {number} kalan en büyük artık
 */
export function refineNumeric(ents, cons, locked = new Set(), iters = 60) {
  const valid = cons.filter((c) => validConstraint(ents, c));
  let worst = 0;
  for (const comp of components(valid)) {
    const r0 = maxResidual(ents, comp.cons);
    if (r0 < 1e-9) continue;
    const lk = [...comp.ids].filter((id) => locked.has(id));
    let best = r0;
    for (const fixed of lk.length ? [new Set(lk), new Set()] : [new Set()]) {
      const snap = snapshot(ents, comp.ids);
      const params = paramList(ents, [...comp.ids].filter((id) => !fixed.has(id)));
      const F = () => comp.cons.flatMap((c) => residuals(ents, c));
      let r = F(), norm = Math.max(0, ...r.map(Math.abs)), lambda = 1e-9;
      for (let it = 0; it < iters && norm > 1e-11 && params.length; it++) {
        // seyrek Jacobian; küçük sistemde yoğun J·Jᵀ + Gauss, büyükte (m > 200) eşlenik gradyan — O(m²n) yoğun adım donmaya yol açıyordu
        const { rows } = sparseJacobian(ents, comp.cons, params, 1e-7);
        const m = rows.length, n = params.length, dense = m <= 200;
        // büyük sistemde doğrusal bağımlı satırlar (kısmen gereksiz kısıtlar) atılır: tekil J·Jᵀ eşlenik gradyanı çok yavaşlatıyordu
        const use = dense ? rows.map((_, i) => i) : (() => { const sr = new SparseRank(1e-3), k = []; rows.forEach((row, i) => { if (sr.add(row).independent) k.push(i); }); return k; })();
        const JJt = dense ? rows.map((ri) => { const d = new Float64Array(n); for (const [j, x] of ri) d[j] = x; return rows.map((rk) => { let s = 0; for (const [j, x] of rk) s += d[j] * x; return s; }); }) : null;
        let improved = false;
        for (let tries = 0; tries < 12 && !improved; tries++) {
          const y = dense ? linSolve(JJt.map((row, i) => row.map((v, k) => v + (i === k ? lambda * (1 + Math.abs(JJt[i][i])) : 0))), r.map((v) => -v))
            : cgSolveJJt(use.map((i) => rows[i]), n, use.map((i) => -r[i]), lambda);
          if (y) {
            const x0 = params.map(({ get }) => get()), dx = new Float64Array(n);
            use.forEach((i, q) => { if (y[q]) for (const [j, x] of rows[i]) dx[j] += x * y[q]; });
            params.forEach(({ set }, j) => set(x0[j] + dx[j]));
            const r2 = F(), n2 = Math.max(0, ...r2.map(Math.abs));
            if (Number.isFinite(n2) && n2 < norm) { r = r2; norm = n2; lambda = Math.max(1e-12, lambda / 10); improved = true; break; }
            params.forEach(({ set }, j) => set(x0[j]));
          }
          lambda *= 10;
        }
        if (!improved) break;
      }
      if (norm < 1e-9 || (!fixed.size && norm < best)) { best = norm; break; }
      restore(ents, snap);
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

/** Kısıtlı çizgi sıfır uzunluğa, daire/yay sıfır yarıçapa inmiş mi */
export function degenerate(ents, cons) {
  for (const c of cons) {
    if (!validConstraint(ents, c)) continue;
    for (const r of [c.a, c.b, c.m]) {
      if (!r) continue;
      const e = ents.get(r.id);
      if (isCirc(e) && !(e.radius > 1e-9)) return true;
      if (!r.k) { const L = lineView(e, r); if (L && len(L) <= 1e-9) return true; }
    }
  }
  return false;
}

/**
 * Sayısal teşhis (çözücüden bağımsız): kısıt Jacobian'ı merkezi farkla (seyrek: her parametre için yalnız o nesneye
 * başvuran kısıtlar yeniden hesaplanır), satırlar kısıt sırasıyla seyrek artımlı Gauss eleme (SparseRank) ile tabana eklenir
 * (ilk sürümdeki yoğun Gram–Schmidt O(m²n) idi; yüzlerce çizgilik ağda her değişiklikte saniyeler sürüyordu).
 * Tabana hiçbir yeni yön katmayan kısıt bağımlıdır: sistem çözülebiliyorsa gereksiz, çözülemiyorsa çelişkili.
 * DOF = parametre sayısı − rank. Doğrusallaştırma çözüm noktasında yapılır (doğrusal olmayan bağımlılıklar — ör. paralelkenarın
 * karşı kenarlarının eşitliği — ancak orada görünür). Çözülemeyen sistemde çelişki doğrusal değilse (ör. aynı çizgiye yatay +
 * düşey + uzunluk) SolveSpace'in "hangisi çıkarılırsa çözülür" yaklaşımı uygulanır (fikir; kod alınmadı, GPL-3.0).
 */
function numericDiag(ents0, comp, hint = null, maxSize = 1e8) {
  let ents = ents0, solved = true;
  if (maxResidual(ents0, comp.cons) > 1e-9) {
    // denemeler (ilk geçerli olan): dayanak noktaları sabit en az hareket (çökmüş — sıfır uzunluklu — çözümden kaçınır),
    // serbest çözüm, başlangıçtan doğrudan en az normlu Newton
    const ok = (w) => maxResidual(w, comp.cons) < 1e-7 && !degenerate(w, comp.cons);
    solved = false;
    const runs = [(w) => solve(w, comp.cons, new Set(comp.ids)), (w) => solve(w, comp.cons), (w) => refineNumeric(w, comp.cons, new Set(), 200)];
    if (hint?.size) runs.unshift((w) => solve(w, comp.cons, hint)); // yeni kısıtın referans nesneleri yerinde (AutoCAD davranışı)
    for (const run of runs) {
      const w = cloneComp(ents0, comp);
      run(w);
      if (ok(w)) { ents = w; solved = true; break; }
    }
  }
  const params = paramList(ents, comp.ids);
  const n = params.length;
  if (comp.cons.length * n > maxSize) return null;
  const { blocks, rows, offs } = sparseJacobian(ents, comp.cons, params);
  const rank = new SparseRank(1e-7);
  const conflicting = [], redundant = [];
  comp.cons.forEach((c, i) => {
    let dependent = 0;
    for (let r = 0; r < blocks[i].length; r++) if (!rank.add(rows[offs[i] + r]).independent) dependent++;
    if (dependent && dependent === blocks[i].length) {
      const bad = !solved && blocks[i].some((x) => Math.abs(x) > 1e-6);
      (bad ? conflicting : redundant).push(c);
    } else if (dependent && !solved && blocks[i].some((x) => Math.abs(x) > 1e-6)) conflicting.push(c);
  });
  if (!solved && !conflicting.length) {
    // doğrusal olmayan çelişki: sondan başlayarak çıkarıldığında sistemi çözülebilir kılan kısıtlar çelişkilidir
    for (let i = comp.cons.length - 1, tries = 0; i >= 0 && tries < 40; i--, tries++) {
      const rest = comp.cons.filter((_, k) => k !== i);
      const work = cloneComp(ents0, comp);
      solve(work, rest);
      if (maxResidual(work, rest) < 1e-7 && !degenerate(work, rest)) conflicting.push(comp.cons[i]);
    }
    if (!conflicting.length) conflicting.push(...comp.cons);
  }
  return { dof: n - rank.rank, conflicting, redundant, solved };
}
const cloneComp = (ents, comp) => new Map([...comp.ids].filter((id) => ents.has(id)).map((id) => [id, structuredClone(ents.get(id))]));

/**
 * Kısıt teşhisi: serbestlik derecesi (DOF), çelişkili ve gereksiz kısıtlar — bileşen bazında.
 * Sayısal teşhis (numericDiag) esastır; PlaneGCS hazırsa onun System::diagnose sonucu (rank gösteren QR) ile birleştirilir.
 * Çok büyük bileşende (kısıt sayısı × parametre > 10⁸) yalnız PlaneGCS teşhisi kullanılır. opts.cache (Map) verilirse
 * bileşen sonuçları geometri + kısıt imzasıyla saklanır: değişmeyen bileşen yeniden hesaplanmaz.
 * @returns {{engine, dof, components: {ids:number[], cons:object[], dof, status:'full'|'under'|'conflict'|'redundant', conflicting:object[], redundant:object[]}[],
 *            conflicting: Set, redundant: Set, broken: object[], status: Map<constraint, string>, entityStatus: Map<id, string>}}
 */
export function diagnose(ents, cons, opts = {}) {
  const broken = cons.filter((c) => !validConstraint(ents, c));
  const valid = cons.filter((c) => !broken.includes(c));
  const out = { engine: gcsReady() ? 'planegcs' : 'yedek', dof: 0, components: [], conflicting: new Set(), redundant: new Set(), broken, status: new Map(), entityStatus: new Map() };
  const keepInfo = lastSolveInfo;
  for (const comp of components(valid)) {
    const key = opts.cache ? diagKey(ents, comp, opts.locked) : null, hit = key && opts.cache.get(key);
    let d = hit ? { dof: hit.dof, conflicting: hit.conflicting.map((i) => comp.cons[i]), redundant: hit.redundant.map((i) => comp.cons[i]), solved: hit.solved }
      : numericDiag(ents, comp, opts.locked ? new Set(opts.locked) : null);
    // PlaneGCS teşhisi yalnız sayısal teşhis yapılamadığında ya da sistem çözülemediğinde kullanılır (aksi hâlde sonucu kullanılmıyordu)
    if (!hit && gcsReady() && (!d || !d.solved) && (!d || paramCount(ents, comp.ids) <= gcsMaxParams)) {
      const sk = buildSketch(ents, comp.cons);
      const r = solveSketch(sk.prims, { apply: false });
      if (r && r.status !== -1 && r.dof >= 0) {
        const map = (ids) => [...new Set(ids.map((x) => sk.owner.get(x)).filter(Boolean))];
        const g = { dof: r.dof, conflicting: map(r.conflicting), redundant: map(r.redundant) };
        if (!d) d = { ...g, redundant: g.redundant.filter((c) => !g.conflicting.includes(c)) };
        else if (!d.solved && g.conflicting.length) d.conflicting = g.conflicting; // çözülemeyen sistemde PlaneGCS'in çelişki listesi
      }
    }
    if (!d) d = { dof: -1, conflicting: [], redundant: [] };
    d.redundant = d.redundant.filter((c) => !d.conflicting.includes(c));
    if (key && !hit) {
      const idx = (list) => list.map((c) => comp.cons.indexOf(c)).filter((i) => i >= 0);
      if (opts.cache.size > 2000) opts.cache.clear();
      opts.cache.set(key, { dof: d.dof, conflicting: idx(d.conflicting), redundant: idx(d.redundant), solved: d.solved });
    }
    const status = d.conflicting.length ? 'conflict' : d.redundant.length ? 'redundant' : d.dof === 0 ? 'full' : 'under';
    out.components.push({ ids: [...comp.ids], cons: comp.cons, ...d, status });
    out.dof += Math.max(0, d.dof);
    d.conflicting.forEach((c) => out.conflicting.add(c));
    d.redundant.forEach((c) => out.redundant.add(c));
    for (const c of comp.cons) out.status.set(c, out.conflicting.has(c) ? 'conflict' : out.redundant.has(c) ? 'redundant' : status === 'full' ? 'full' : 'under');
    for (const id of comp.ids) out.entityStatus.set(id, status);
  }
  for (const c of broken) out.status.set(c, 'broken');
  lastSolveInfo = keepInfo;
  return out;
}

/** Belgenin kısıtlarının çalışma kopyası (kısıtlı nesneler) */
export function workCopy(doc, cons = doc.constraints) {
  const ents = new Map();
  for (const c of cons) for (const id of consIds(c)) { const it = doc.items.get(id); if (it && !ents.has(id)) ents.set(id, structuredClone(it.e)); }
  return ents;
}

/** Belge teşhisi (geometri değiştirilmez); extra: denenen ek kısıtlar; opts.cache: bileşen önbelleği (Map, bkz. diagnose) */
export function diagnoseDoc(doc, extra = [], opts = {}) {
  const cons = [...(doc.constraints || []), ...extra];
  return diagnose(workCopy(doc, cons), cons, { ...opts, locked: extra.flatMap(referenceIds) });
}

/** Bileşen teşhis önbelleği anahtarı: çözücü, kilitli nesneler, kısıtlar (sırasıyla) ve nesnelerin geometrisi */
function diagKey(ents, comp, locked) {
  const ids = [...comp.ids].sort((a, b) => a - b);
  return JSON.stringify([gcsReady(), (locked || []).filter((id) => comp.ids.has(id)), comp.cons, ids.map((id) => [id, ents.get(id)])]);
}

/**
 * Yeni kısıt eklenebilir mi: geçersiz, çelişkili ya da gereksiz (aşırı kısıtlama) ise eklenmez — AutoCAD davranışı.
 * @returns {{ok:boolean, reason?:'invalid'|'conflict'|'redundant', diag?:object}}
 */
export function checkConstraint(doc, c) {
  const ents = workCopy(doc, [...doc.constraints, c]);
  if (!validConstraint(ents, c)) return { ok: false, reason: 'invalid' };
  const diag = diagnose(ents, [...doc.constraints, c], { locked: referenceIds(c) });
  if (diag.conflicting.has(c)) return { ok: false, reason: 'conflict', diag };
  if (diag.redundant.has(c)) return { ok: false, reason: 'redundant', diag };
  // eklenince çözülemiyorsa (ör. negatif / tutarsız değer) çelişkili sayılır
  const solved = workCopy(doc, [...doc.constraints, c]);
  const err = solve(solved, [...doc.constraints, c], new Set(referenceIds(c)));
  if (err > 1e-6 * Math.max(1, Math.abs(c.value || 0))) return { ok: false, reason: 'conflict', diag };
  // doğrusal olmayan çelişki (ör. aynı çizgiye yatay + düşey → sıfır uzunluk): sonuç geometri bozulmamalı
  if (degenerate(solved, [...doc.constraints, c])) return { ok: false, reason: 'conflict', diag };
  return { ok: true, diag };
}

/** doc._cid sayacını mevcut kısıt kimliklerinin üstüne taşır (yüklemeden sonra çakışmayı önler) */
export function syncConstraintIds(doc) {
  let m = doc._cid || 0;
  for (const c of doc.constraints || []) if (Number.isFinite(c.id) && c.id > m) m = c.id;
  doc._cid = m;
  return m;
}

/** Boyutsal kısıt için benzersiz ad (AutoCAD: d1, rad1, dia1, ang1 …); taken: kullanılan adlar */
export function nextDimName(type, taken) {
  const pre = DIM_PREFIX[type] || 'd';
  for (let i = 1; ; i++) if (!taken.has(`${pre}${i}`)) return `${pre}${i}`;
}

/** Adsız boyutsal kısıtlara ad verir; değişen sayısını döner */
export function ensureDimNames(doc, extraTaken = []) {
  const taken = new Set([...extraTaken, ...(doc.constraints || []).map((c) => c.name).filter(Boolean)]);
  let n = 0;
  for (const c of doc.constraints || []) if (DIMENSIONAL.has(c.type) && !c.name) { c.name = nextDimName(c.type, taken); taken.add(c.name); n++; }
  return n;
}

/**
 * Birden çok kısıtı tek geri alma adımıyla ekler (AUTOCONSTRAIN, yükleme dışı toplu ekleme).
 * @returns {object[]} eklenen kısıtlar
 */
/**
 * Yeni kısıtta yerinde kalan (referans) nesneler — AutoCAD: ikinci seçilen birinciye uyar; nesne üzerinde nokta / orta noktada
 * nokta nesneye gider; simetrikte ilk nesne ve simetri çizgisi yerinde kalır.
 */
export const referenceIds = (c) => (c.type === 'PON' || c.type === 'MID' ? [c.b?.id] : c.type === 'SYM' ? [c.a?.id, c.m?.id] : [c.a?.id]).filter((x) => x != null);

/** Tek kısıt ekler (referans nesneler kilitli çözülür) — tek geri alma adımı */
export function addConstraintRef(doc, c) {
  syncConstraintIds(doc);
  c.id = (doc._cid = (doc._cid || 0) + 1);
  doc.constraints.push(c);
  const extra = doc.solveConstraints(new Set(referenceIds(c)));
  doc.commit(t('Kısıtlama: {type}', { type: c.type }), extra, { undo: () => { doc.constraints = doc.constraints.filter((x) => x !== c); }, redo: () => { doc.constraints.push(c); } });
  return c;
}

export function addConstraintsToDoc(doc, list, label = t('Kısıtlamalar')) {
  if (!list.length) return [];
  syncConstraintIds(doc);
  for (const c of list) c.id = (doc._cid = (doc._cid || 0) + 1);
  doc.constraints.push(...list);
  const extra = doc.solveConstraints(new Set());
  doc.commit(label, extra, { undo: () => { doc.constraints = doc.constraints.filter((x) => !list.includes(x)); }, redo: () => { doc.constraints.push(...list); } });
  return list;
}

// ---------------------------------------------------------------- AUTOCONSTRAIN

/**
 * Seçili nesnelere yaklaşık sağlanan geometrik kısıtları önerir (AutoCAD AUTOCONSTRAIN; öncelik sırası:
 * çakışık, eşdoğrusal, paralel, dik, teğet, eşmerkezli, yatay, düşey, eşit). Zaten (doğrudan ya da dolaylı)
 * var olan ilişki eklenmez: çakışık/eşmerkezli için nokta birleşim kümeleri, yön için paralellik sınıfları
 * (yatay/düşey sınıf düğümleri dahil) ve sınıflar arası diklik ilişkisi tutulur.
 * @param {Map<number,object>} ents  id → nesne
 * @param {number[]} ids  seçili nesneler
 * @param {object[]} existing  mevcut kısıtlar
 * @param {{dist?:number, angle?:number, types?:string[], perpNeedsCommon?:boolean, tanNeedsCommon?:boolean, accept?:(list:object[]) => boolean}} opts
 *        dist: uzaklık toleransı (çizim birimi, AutoCAD varsayılanı 0.05), angle: açı toleransı (derece, varsayılan 1)
 * @returns {object[]} önerilen kısıtlar (kimliksiz)
 */
export function autoConstrain(ents, ids, existing = [], opts = {}) {
  const dTol = opts.dist ?? 0.05, aTol = (opts.angle ?? 1) * D2R;
  const want = new Set(opts.types || ['COIN', 'COL', 'PAR', 'PERP', 'TAN', 'CONC', 'HOR', 'VER', 'EQ']);
  const perpCommon = opts.perpNeedsCommon ?? true, tanCommon = opts.tanNeedsCommon ?? true;
  const out = [];
  // Yapısal süzgeçlerin yakalayamadığı dolaylı ilişkiler (ör. ızgarada karşı kenarların eşitliği) için her aday seyrek artımlı
  // rankla (SparseRank) sınanır: Jacobian satırları mevcut + kabul edilmiş kısıtların tabanına hiçbir yeni yön katmıyorsa aday
  // gereksizdir — eklenmez; ilişki zaten gerektiği için yapısal kümelere yine işlenir (aynı sınıftaki sonraki adaylar sınanmaz).
  // Bütçe yoktur: her aday sınanır (ilk sürümde 200 aday sonrası sınamasız kabul ediliyordu → gereksiz kısıt). Doğrusallaştırma
  // tolerans içindeki (tam sağlanmayan) geometride yapıldığından: (1) yalnız tam bağımlı satır (rho ≤ 1e-7) gereksiz sayılır;
  // (2) belirsiz bölgedeki satırlar (1e-7 < rho ≤ 0,1 — sapma düzeyinde) bağımsız sayılır ama tabana katılmaz: sapmadan doğan
  // sahte yönler sonraki gerçek bağımsız adayları (ör. yatay, dik) yanlışlıkla gereksiz göstermesin; (3) sonda tam teşhis
  // (çözüm noktasında) kalan gereksiz / çelişkili adayları ayıklar.
  const work = new Map([...ents].map(([id, e]) => [id, structuredClone(e)]));
  const pcols = new Map();
  { let col = 0; for (const [id, e] of work) { const ps = entParams(e).map(([get, set]) => ({ id, get, set, col: col++ })); pcols.set(id, ps); } }
  const tracker = new SparseRank(1e-7);
  const addRows = (c, commitTol = 0.1) => {
    const ps = [...new Set(consIds(c))].flatMap((id) => pcols.get(id) || []);
    const { rows } = sparseJacobian(work, [c], ps);
    let ind = 0;
    for (const row of rows) if (tracker.add(row.map(([j, x]) => [ps[j].col, x]), true, commitTol).independent) ind++;
    return ind;
  };
  for (const c of existing) if (validConstraint(work, c)) addRows(c, 1e-7); // mevcutlar çözülmüş geometride sağlanır
  /** 'ok' eklendi, 'implied' zaten gerekiyor (eklenmedi ama yapısal ilişki işlenir), false reddedildi */
  const accept = (c) => {
    if (opts.accept) { if (!opts.accept([...out, c])) return false; out.push(c); return 'ok'; }
    if (!addRows(c)) return 'implied';
    out.push(c);
    return 'ok';
  };
  // öğeler
  const points = [], lines = [], circs = [];
  for (const id of ids) {
    const e = ents.get(id); if (!e) continue;
    if (e.type === 'LINE') { points.push({ id, k: 'p0' }, { id, k: 'p1' }); if (len(e) > dTol) lines.push({ id }); }
    else if (e.type === 'ARC') { points.push({ id, k: 'p0' }, { id, k: 'p1' }); circs.push({ id }); }
    else if (e.type === 'CIRCLE') circs.push({ id });
    else if (e.type === 'POINT' || e.type === 'INSERT') points.push({ id, k: 'p' });
    else if (isPolyT(e.type)) {
      polyVerts(e).forEach((_, i) => points.push({ id, k: `v${i}` }));
      const n = polyVerts(e).length, last = polyClosed(e) ? n - 1 : n - 2;
      for (let s = 0; s <= last; s++) { const L = lineView(e, { id, s }); if (L && len(L) > dTol) lines.push({ id, s }); }
    }
  }
  const key = (r) => `${r.id}|${r.k ?? ''}|${r.s ?? ''}`;
  // birleşim kümeleri
  const uf = new Map();
  const find = (x) => { if (!uf.has(x)) uf.set(x, x); while (uf.get(x) !== x) { uf.set(x, uf.get(uf.get(x))); x = uf.get(x); } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) uf.set(a, b); };
  const perp = []; // [sınıfA, sınıfB] düğüm anahtarları
  const isPerp = (a, b) => { a = find(a); b = find(b); return perp.some(([x, y]) => { x = find(x); y = find(y); return (x === a && y === b) || (x === b && y === a); }); };
  const HORN = 'dir:H', VERN = 'dir:V';
  perp.push([HORN, VERN]);
  const dirN = (r) => `dir:${key(r)}`, colN = (r) => `col:${key(r)}`, ptN = (r) => `pt:${key(r)}`, eqL = (r) => `eql:${key(r)}`, eqR = (r) => `eqr:${key(r)}`;
  // polyline'ın ardışık köşeleri zaten bağlı değildir (ayrı noktalar) ama aynı köşe tek noktadır
  for (const c of existing) {
    const A = ents.get(c.a?.id); if (!A) continue;
    switch (c.type) {
      case 'COIN': union(ptN(c.a), ptN(c.b)); break;
      case 'CONC': union(ptN({ id: c.a.id, k: 'c' }), ptN({ id: c.b.id, k: 'c' })); break;
      case 'HOR': if (!c.b) union(dirN(c.a), HORN); break;
      case 'VER': if (!c.b) union(dirN(c.a), VERN); break;
      case 'PAR': union(dirN(c.a), dirN(c.b)); break;
      case 'COL': union(dirN(c.a), dirN(c.b)); union(colN(c.a), colN(c.b)); break;
      case 'PERP': perp.push([dirN(c.a), dirN(c.b)]); break;
      case 'EQ': if (isLn(A, c.a)) union(eqL(c.a), eqL(c.b)); else union(eqR(c.a), eqR(c.b)); break;
      default: break;
    }
  }
  const has = (type, r1, r2) => existing.concat(out).some((c) => c.type === type && ((key(c.a) === key(r1) && key(c.b) === key(r2)) || (key(c.a) === key(r2) && key(c.b) === key(r1))));
  const P = (r) => refPoint(ents.get(r.id), r.k);
  const L = (r) => lineView(ents.get(r.id), r);
  const lineAng = (r) => ang(L(r));
  const angDiff = (a, b) => { const d = Math.abs(wrapPi(a - b)); return Math.min(d, Math.PI - d); }; // yönsüz
  const segDist = (p, l) => { const dx = l.endPoint.x - l.startPoint.x, dy = l.endPoint.y - l.startPoint.y, d2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p.x - l.startPoint.x) * dx + (p.y - l.startPoint.y) * dy) / d2)); return Math.hypot(p.x - l.startPoint.x - t * dx, p.y - l.startPoint.y - t * dy); };
  const sameEntPoly = (r1, r2) => r1.id === r2.id;
  const onArc = (C, p) => { if (C.type !== 'ARC') return true; const a = norm2pi(Math.atan2(p.y - C.center.y, p.x - C.center.x) - C.startAngle); return a <= arcSpan(C) + dTol / Math.max(C.radius, 1e-9); };

  for (const type of ['COIN', 'COL', 'PAR', 'PERP', 'TAN', 'CONC', 'HOR', 'VER', 'EQ']) {
    if (!want.has(type)) continue;
    if (type === 'COIN') {
      for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
        const a = points[i], b = points[j];
        if (sameEntPoly(a, b)) continue;
        const p = P(a), q = P(b);
        if (Math.hypot(p.x - q.x, p.y - q.y) > dTol || find(ptN(a)) === find(ptN(b))) continue;
        if (accept({ type: 'COIN', a: { id: a.id, k: a.k }, b: { id: b.id, k: b.k } })) union(ptN(a), ptN(b));
      }
    } else if (type === 'COL' || type === 'PAR' || type === 'PERP') {
      for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i], b = lines[j], la = L(a), lb = L(b);
        const d = angDiff(lineAng(a), lineAng(b));
        if (type === 'PERP') {
          if (Math.abs(d - Math.PI / 2) > aTol || isPerp(dirN(a), dirN(b))) continue;
          if (perpCommon && !segTouch(la, lb, dTol)) continue;
          if (accept({ type: 'PERP', a: rr(a), b: rr(b) })) perp.push([dirN(a), dirN(b)]);
          continue;
        }
        if (d > aTol) continue;
        const colin = Math.abs(lineDist(lb.startPoint, la)) <= dTol && Math.abs(lineDist(lb.endPoint, la)) <= dTol;
        if (type === 'COL') {
          if (!colin || find(colN(a)) === find(colN(b))) continue;
          if (sameEntPoly(a, b) && !polyClosed(ents.get(a.id)) && Math.abs(a.s - b.s) === 1) { /* ardışık parçalar: eşdoğrusal kabul edilir */ }
          if (accept({ type: 'COL', a: rr(a), b: rr(b) })) { union(colN(a), colN(b)); union(dirN(a), dirN(b)); }
        } else {
          if (colin || find(dirN(a)) === find(dirN(b))) continue;
          // iki sınıf da yatay (ya da düşey) düğüme bağlıysa paralellik zaten gerekir
          if (accept({ type: 'PAR', a: rr(a), b: rr(b) })) union(dirN(a), dirN(b));
        }
      }
    } else if (type === 'TAN') {
      for (const lr of lines) for (const cr of circs) {
        const l = L(lr), C = ents.get(cr.id);
        const d = lineDist(C.center, l);
        if (Math.abs(Math.abs(d) - C.radius) > dTol || has('TAN', lr, cr)) continue;
        const dx = l.endPoint.x - l.startPoint.x, dy = l.endPoint.y - l.startPoint.y, d2 = dx * dx + dy * dy || 1;
        const t = ((C.center.x - l.startPoint.x) * dx + (C.center.y - l.startPoint.y) * dy) / d2;
        const tp = { x: l.startPoint.x + t * dx, y: l.startPoint.y + t * dy };
        if (tanCommon && (segDist(tp, l) > dTol || !onArc(C, tp))) continue;
        accept({ type: 'TAN', a: rr(lr), b: { id: cr.id } });
      }
      for (let i = 0; i < circs.length; i++) for (let j = i + 1; j < circs.length; j++) {
        const A = ents.get(circs[i].id), B = ents.get(circs[j].id);
        const d = Math.hypot(B.center.x - A.center.x, B.center.y - A.center.y);
        if (d <= dTol || has('TAN', circs[i], circs[j])) continue;
        const ext = Math.abs(d - A.radius - B.radius) <= dTol, int = Math.abs(d - Math.abs(A.radius - B.radius)) <= dTol;
        if (!ext && !int) continue;
        const ux = (B.center.x - A.center.x) / d, uy = (B.center.y - A.center.y) / d, s = ext || A.radius >= B.radius ? 1 : -1;
        const tp = { x: A.center.x + s * ux * A.radius, y: A.center.y + s * uy * A.radius };
        if (tanCommon && (!onArc(A, tp) || !onArc(B, tp))) continue;
        accept({ type: 'TAN', a: { id: circs[i].id }, b: { id: circs[j].id } });
      }
    } else if (type === 'CONC') {
      for (let i = 0; i < circs.length; i++) for (let j = i + 1; j < circs.length; j++) {
        const a = { id: circs[i].id, k: 'c' }, b = { id: circs[j].id, k: 'c' }, p = P(a), q = P(b);
        if (Math.hypot(p.x - q.x, p.y - q.y) > dTol || find(ptN(a)) === find(ptN(b))) continue;
        if (accept({ type: 'CONC', a: { id: a.id }, b: { id: b.id } })) union(ptN(a), ptN(b));
      }
    } else if (type === 'HOR' || type === 'VER') {
      const node = type === 'HOR' ? HORN : VERN, other = type === 'HOR' ? VERN : HORN;
      for (const r of lines) {
        const a = lineAng(r), d = type === 'HOR' ? angDiff(a, 0) : angDiff(a, Math.PI / 2);
        if (d > aTol || find(dirN(r)) === find(node)) continue;
        if (isPerp(dirN(r), other)) continue; // yatay/düşey olan bir sınıfa dik: zaten gerekir
        if (accept({ type, a: rr(r) })) union(dirN(r), node);
      }
    } else if (type === 'EQ') {
      for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i], b = lines[j];
        if (Math.abs(len(L(a)) - len(L(b))) > dTol || find(eqL(a)) === find(eqL(b))) continue;
        if (accept({ type: 'EQ', a: rr(a), b: rr(b) })) union(eqL(a), eqL(b));
      }
      for (let i = 0; i < circs.length; i++) for (let j = i + 1; j < circs.length; j++) {
        const a = circs[i], b = circs[j];
        if (Math.abs(ents.get(a.id).radius - ents.get(b.id).radius) > dTol || find(eqR(a)) === find(eqR(b))) continue;
        if (find(ptN({ id: a.id, k: 'c' })) === find(ptN({ id: b.id, k: 'c' })) && has('CONC', a, b)) { /* eşmerkezli ve eşit yarıçap: aynı daire — atla */ continue; }
        if (accept({ type: 'EQ', a: { id: a.id }, b: { id: b.id } })) union(eqR(a), eqR(b));
      }
    }
  }
  if (!opts.accept && out.length) {
    // son denetim: tam teşhis (gerekirse önce çözüm noktasına gidilir); gereksiz / çelişkili çıkan adaylar çıkarılır
    for (let pass = 0; pass < 3; pass++) {
      const mine = new Set(out), bad = new Set();
      const all = [...existing.filter((c) => validConstraint(work, c)), ...out];
      for (const comp of components(all)) {
        if (!comp.cons.some((c) => mine.has(c))) continue;
        const d = diagnose(work, comp.cons);
        for (const c of [...d.redundant, ...d.conflicting]) if (mine.has(c)) bad.add(c);
      }
      if (!bad.size) break;
      for (let i = out.length - 1; i >= 0; i--) if (bad.has(out[i])) out.splice(i, 1);
    }
  }
  return out;
}
const rr = (r) => (r.s != null ? { id: r.id, s: r.s } : { id: r.id });
/** İki doğru parçası tolerans içinde kesişiyor / dokunuyor mu */
function segTouch(a, b, tol) {
  const d = (p, l) => { const dx = l.endPoint.x - l.startPoint.x, dy = l.endPoint.y - l.startPoint.y, d2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p.x - l.startPoint.x) * dx + (p.y - l.startPoint.y) * dy) / d2)); return Math.hypot(p.x - l.startPoint.x - t * dx, p.y - l.startPoint.y - t * dy); };
  if (Math.min(d(a.startPoint, b), d(a.endPoint, b), d(b.startPoint, a), d(b.endPoint, a)) <= tol) return true;
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a.startPoint, a.endPoint, b.startPoint) !== o(a.startPoint, a.endPoint, b.endPoint) && o(b.startPoint, b.endPoint, a.startPoint) !== o(b.startPoint, b.endPoint, a.endPoint);
}

// ---------------------------------------------------------------- görüntüleme

/** Kısıtlamanın görüntüleneceği nokta (ekran simgesi); ref = {k?, s?} ya da eski kullanım k dizgisi */
export function glyphAnchor(e, k) {
  if (!e) return null;
  const ref = k && typeof k === 'object' ? k : { k };
  if (ref.k) { const p = refPoint(e, ref.k); return p ? { x: p.x, y: p.y } : null; }
  if (ref.s != null) { const L = lineView(e, { s: ref.s }); return L ? { x: (L.startPoint.x + L.endPoint.x) / 2, y: (L.startPoint.y + L.endPoint.y) / 2 } : null; }
  if (isLine(e)) return { x: (e.startPoint.x + e.endPoint.x) / 2, y: (e.startPoint.y + e.endPoint.y) / 2 };
  if (isCirc(e)) return { x: e.center.x + e.radius * 0.7, y: e.center.y + e.radius * 0.7 };
  if (isPolyT(e.type) && polyVerts(e).length) { const v = polyVerts(e)[0]; return { x: v.x, y: v.y }; }
  const p = e.position || e.insertionPoint;
  return p ? { x: p.x, y: p.y } : null;
}
