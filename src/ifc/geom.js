// IFC içe aktarma (Dalga 3, ifcin): yerleşik geometri değerlendiricisi. IFC temsil öğelerini (IfcExtrudedAreaSolid,
// IfcFacetedBrep, IfcTriangulatedFaceSet, IfcPolygonalFaceSet, IfcMappedItem, IfcBooleanResult, kabuk / yüzey modelleri,
// IfcBlock, IfcBoundingBox) üçgen çorbasına çevirir. Saf mantık (DOM yok); işçide çalışır. Belge: docs/features/ifcin.md
//
// Koordinatlar model biriminde hesaplanır; birim ölçeği (uzunluk birimi → metre) en sonda tek çarpanla uygulanır
// (düzgün ölçek dönüşümlerle değişmelidir). Yerleşimler (IfcLocalPlacement) zincirleme çarpılır (IFC4 IfcLocalPlacement
// tanımı: PlacementRelTo'nun koordinat sistemine göre). Matris gösterimi: 3×4 afin, satır düzeni
//   [r00 r01 r02 tx, r10 r11 r12 ty, r20 r21 r22 tz].
//
// Yaklaşımlar (docs/features/ifcin.md §4): IfcBooleanResult / IfcBooleanClippingResult'ta FARK ve KESİŞİM işleminin
// yalnız ilk işleneni alınır (yarım uzay kırpması ve boşluk çıkarma 3B'de yapılmaz; kat kesitinde duvar boşlukları 2B fark
// ile uygulanır); eğriler (yay, çember, elips) sabit adımla çokgene çevrilir; profil köşe yuvarlatmaları yok sayılır.
import { tameAngle } from '../angle.js'; // Ü7
import { isRef, num, str, enumOf } from './step.js';
/** Ü7 fuzz: STEP değeri liste değilse (sayı, nesne, $) boş liste — bozuk tek örnek tüm içe aktarmayı TypeError ile düşürüyordu */
const arr = (v) => (Array.isArray(v) ? v : []);

export const IDENT = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
const ARC_SEG = 24;
/**
 * Ü7 fuzz: açılım bütçesi. Eşlenmiş öğe (IfcMappedItem), UNION ve bileşik profil / eğri birbirini çağırarak üstel büyür:
 * her düzeyi bir sonrakini 10 kez eşleyen 16 düzeylik 28 KB dosya hiç bitmiyordu (yalnız derinlik sınırlıydı).
 *   work  bir elemanın iş birimi (gezilen öğe `visit`, okunan nokta / yüz ve üst düzeye kopyalanan üçgen 1 birim), tris bir elemanın üçgeni
 *   modelWork / modelTris  modelin toplamı; modelWork dosyadaki örnek sayısıyla da büyür (perEntity)
 *   rest  toplam dolduktan sonra eleman başına kalan pay: olağan elemanlar yine görünür
 * Aşılınca o elemanın açılımı durur (o ana kadarki üçgenler kalır) ve stats.truncated artar. Tek bir yaprak ağ (ör. 5 milyon
 * üçgenli arazi) kesilmez: sınır yalnız yeni öğe açılırken denetlenir.
 */
export const GEOM_LIMITS = { depth: 16, visit: 20, work: 8e6, tris: 2e6, modelWork: 6e7, perEntity: 40, modelTris: 2e7, restWork: 4000, restTris: 2000 };

// ------------------------------------------------------------------ matris yardımcıları

export function mmul(A, B) {
  const o = new Array(12);
  for (let r = 0; r < 3; r++) {
    const a0 = A[4 * r], a1 = A[4 * r + 1], a2 = A[4 * r + 2];
    o[4 * r] = a0 * B[0] + a1 * B[4] + a2 * B[8];
    o[4 * r + 1] = a0 * B[1] + a1 * B[5] + a2 * B[9];
    o[4 * r + 2] = a0 * B[2] + a1 * B[6] + a2 * B[10];
    o[4 * r + 3] = a0 * B[3] + a1 * B[7] + a2 * B[11] + A[4 * r + 3];
  }
  return o;
}
export const mapply = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]];
export const mdir = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[4] * x + M[5] * y + M[6] * z, M[8] * x + M[9] * y + M[10] * z];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a, def) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : def; };
/** Eksenlerden matris: sütunlar X, Y, Z, başlangıç O */
const fromAxes = (X, Y, Z, O) => [X[0], Y[0], Z[0], O[0], X[1], Y[1], Z[1], O[1], X[2], Y[2], Z[2], O[2]];

// ------------------------------------------------------------------ değerlendirici

/**
 * Geometri değerlendiricisi. M: step.js modeli. Önbellekler: yerleşim matrisleri, nokta koordinatları, temsil öğesi üçgenleri.
 * @param {object} M parseStep çıktısı
 * @param {{scale?: number, angle?: number, arcSeg?: number}} o scale: uzunluk birimi → metre; angle: düzlem açı birimi → radyan
 */
export function createGeometry(M, { scale = 1, angle = 1, arcSeg = ARC_SEG } = {}) {
  const placeCache = new Map();
  const itemCache = new Map();
  const stats = { items: 0, unsupported: new Map(), approx: new Map(), failed: 0, truncated: 0 };
  const L = GEOM_LIMITS;
  let modelWork = Math.max(L.modelWork, (M.count || 0) * L.perEntity), modelTris = L.modelTris;
  let work = L.work, tris = L.tris, cut = false; // etkin elemanın kalan payı; cut: açılımı kesildi (bir kez sayılır)
  const begin = () => {
    cut = false;
    const rest = modelWork <= 0 || modelTris <= 0;
    work = rest ? L.restWork : L.work; tris = rest ? L.restTris : L.tris;
  };
  const charge = (n) => { work -= n; modelWork -= n; };
  const chargeTris = (n) => { tris -= n; modelTris -= n; };
  /** Pay bittiyse true: çağıran açılımı durdurur */
  const over = () => { if (work >= 0 && tris >= 0) return false; if (!cut) { cut = true; stats.truncated++; } return true; };
  const spend = (n) => { charge(n); return over(); };
  /** flatMap'in bütçe dolunca duran ve ara kopya yapmayan eşi */
  const gather = (list, fn) => {
    const out = [];
    for (const x of arr(list)) { if (over()) break; const t = fn(x); for (let i = 0; i < t.length; i++) out.push(t[i]); charge(t.length / 9); }
    return out;
  };
  const note = (map, t) => map.set(t, (map.get(t) || 0) + 1);
  const ent = (v) => (isRef(v) ? M.get(v.ref) : null);

  const point = (v) => {
    const e = ent(v);
    const c = e?.args?.[0];
    if (!Array.isArray(c)) return [0, 0, 0];
    return [num(c[0], 0), num(c[1], 0), num(c[2], 0)];
  };
  const direction = (v, def) => {
    const e = ent(v);
    const c = e?.args?.[0];
    if (!Array.isArray(c)) return def;
    return [num(c[0], 0), num(c[1], 0), num(c[2], 0)];
  };

  /** IfcAxis2Placement3D / 2D / IfcAxis1Placement → matris */
  function axisPlacement(v) {
    const e = ent(v);
    if (!e) return IDENT;
    const a = e.args;
    if (e.type === 'IFCAXIS2PLACEMENT2D') {
      const O = point(a[0]);
      const X = unit(direction(a[1], [1, 0, 0]), [1, 0, 0]);
      const X2 = unit([X[0], X[1], 0], [1, 0, 0]);
      return fromAxes(X2, [-X2[1], X2[0], 0], [0, 0, 1], [O[0], O[1], 0]);
    }
    // 3B (IfcAxis2Placement3D; IfcAxis1Placement: yalnız Z)
    const O = point(a[0]);
    const Z = unit(direction(a[1], [0, 0, 1]), [0, 0, 1]);
    let Xr = e.type === 'IFCAXIS1PLACEMENT' ? null : direction(a[2], null);
    if (!Xr) Xr = Math.abs(Z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
    // RefDirection Z'ye dik olacak biçimde izdüşürülür (IFC Axis2Placement3D tanımı: P[1] = Ref − (Ref·Z)Z)
    const d = dot(Xr, Z);
    let X = unit([Xr[0] - d * Z[0], Xr[1] - d * Z[1], Xr[2] - d * Z[2]], null);
    if (!X) X = unit(cross(Math.abs(Z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], Z), [1, 0, 0]);
    const Y = cross(Z, X);
    return fromAxes(X, Y, Z, O);
  }

  /** IfcLocalPlacement / IfcGridPlacement (yaklaşık: kimlik) → dünya matrisi (model biriminde) */
  function placement(v) {
    if (!isRef(v)) return IDENT;
    const key = v.ref;
    const c = placeCache.get(key);
    if (c) return c;
    placeCache.set(key, IDENT); // döngü koruması
    const e = M.get(key);
    let m = IDENT;
    if (e?.type === 'IFCLOCALPLACEMENT') {
      const rel = axisPlacement(e.args[1]);
      m = isRef(e.args[0]) ? mmul(placement(e.args[0]), rel) : rel;
    } else if (e) note(stats.approx, e.type);
    placeCache.set(key, m);
    return m;
  }

  /** IfcCartesianTransformationOperator(2D/3D)(NonUniform) → matris */
  function cartesianOperator(v) {
    const e = ent(v);
    if (!e) return IDENT;
    const a = e.args;
    const is2 = /2D/.test(e.type);
    const O = point(a[2]);
    const s = num(a[3], 1) ?? 1;
    const Z = is2 ? [0, 0, 1] : unit(direction(a[4], [0, 0, 1]), [0, 0, 1]);
    let X = unit(direction(a[0], null) || (Math.abs(Z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]), [1, 0, 0]);
    const dx = dot(X, Z); X = unit([X[0] - dx * Z[0], X[1] - dx * Z[1], X[2] - dx * Z[2]], [1, 0, 0]);
    let Y = direction(a[1], null);
    if (Y) { const dz = dot(Y, Z), dxy = dot(Y, X); Y = unit([Y[0] - dz * Z[0] - dxy * X[0], Y[1] - dz * Z[1] - dxy * X[1], Y[2] - dz * Z[2] - dxy * X[2]], cross(Z, X)); } else Y = cross(Z, X);
    const s2 = /NONUNIFORM/.test(e.type) ? (num(a[is2 ? 4 : 5], s) ?? s) : s;
    const s3 = /NONUNIFORM/.test(e.type) && !is2 ? (num(a[6], s) ?? s) : s;
    return fromAxes([X[0] * s, X[1] * s, X[2] * s], [Y[0] * s2, Y[1] * s2, Y[2] * s2], [Z[0] * s3, Z[1] * s3, Z[2] * s3], O);
  }

  // ---------------------------------------------------------------- eğriler ve profiller (2B halkalar, model birimi)

  /** Eğri → 2B nokta listesi [[x, y], …] (kapalı eğride son nokta tekrarlanmaz) */
  function curve2D(v, depth = 0) {
    const e = ent(v);
    if (!e || depth > L.depth || spend(L.visit)) return [];
    const a = e.args;
    switch (e.type) {
      case 'IFCPOLYLINE': charge(arr(a[0]).length); return dedupe(arr(a[0]).map((p) => { const q = point(p); return [q[0], q[1]]; }));
      case 'IFCINDEXEDPOLYCURVE': {
        const pl = ent(a[0]);
        const coords = arr(pl?.args?.[0]).map((c) => [num(c?.[0], 0), num(c?.[1], 0)]);
        const segs = a[1];
        charge(coords.length + arr(segs).length);
        if (!Array.isArray(segs) || !segs.length) return dedupe(coords);
        const out = [];
        for (const s of segs) {
          const idx = (Array.isArray(s?.value) ? s.value : []).map((k) => coords[(num(k, 1) | 0) - 1]).filter(Boolean);
          if (s?.type === 'IFCARCINDEX' && idx.length === 3) { const arc = arc3(idx[0], idx[1], idx[2], arcSeg); out.push(...(out.length ? arc.slice(1) : arc)); }
          else out.push(...(out.length ? idx.slice(1) : idx));
        }
        return dedupe(out);
      }
      case 'IFCCOMPOSITECURVE': case 'IFCCOMPOSITECURVEONSURFACE': {
        const out = [];
        for (const sv of arr(a[0])) {
          if (over()) break;
          const s = ent(sv);
          if (!s) continue;
          const sense = enumOf(s.args[1]) !== 'F';
          let pts = curve2D(s.args[2], depth + 1);
          charge(pts.length);
          if (!sense) pts = pts.slice().reverse();
          if (out.length && pts.length && near2(out[out.length - 1], pts[0])) pts = pts.slice(1);
          for (const p of pts) out.push(p);
        }
        return dedupe(out);
      }
      case 'IFCTRIMMEDCURVE': return trimmed(e, depth);
      case 'IFCCIRCLE': { const P = axisPlacement(a[0]); const r = num(a[1], 0); return circlePts(P, r, r, 0, 2 * Math.PI, arcSeg, true); }
      case 'IFCELLIPSE': { const P = axisPlacement(a[0]); return circlePts(P, num(a[1], 0), num(a[2], 0), 0, 2 * Math.PI, arcSeg, true); }
      case 'IFCLINE': return [];
      default: note(stats.unsupported, e.type); return [];
    }
  }
  function trimmed(e, depth) {
    const a = e.args;
    const basis = ent(a[0]);
    const sense = enumOf(a[3]) !== 'F';
    const trimPt = (lst) => arr(lst).find((x) => isRef(x) && M.typeOf(x.ref) === 'IFCCARTESIANPOINT');
    const trimPar = (lst) => { const p = arr(lst).find((x) => x && typeof x === 'object' && x.type === 'IFCPARAMETERVALUE'); return p ? num(p) : null; };
    if (!basis) return [];
    if (basis.type === 'IFCLINE') { // kırpılmış eğri her zaman Trim1'den Trim2'ye gider (ISO 10303-42); SenseAgreement yalnız temel doğruya göre yönü söyler
      const p1 = trimPt(a[1]), p2 = trimPt(a[2]);
      if (p1 && p2) { const A = point(p1), B = point(p2); return [[A[0], A[1]], [B[0], B[1]]]; }
      const P = point(basis.args[0]), V = ent(basis.args[1]);
      const d = direction(V?.args?.[0], [1, 0, 0]), mag = num(V?.args?.[1], 1);
      const t1 = trimPar(a[1]) ?? 0, t2 = trimPar(a[2]) ?? 1;
      const at = (t) => [P[0] + d[0] * mag * t, P[1] + d[1] * mag * t];
      return [at(t1), at(t2)];
    }
    if (basis.type === 'IFCCIRCLE' || basis.type === 'IFCELLIPSE') {
      const P = axisPlacement(basis.args[0]);
      const r1 = num(basis.args[1], 0), r2 = basis.type === 'IFCELLIPSE' ? num(basis.args[2], 0) : r1;
      const ang = (lst) => {
        const pr = trimPar(lst);
        if (pr != null) return pr * angle;
        const p = trimPt(lst);
        if (!p) return null;
        const q = point(p);
        // yerel koordinata: P⁻¹ (dikey eksenler, ölçeksiz)
        const dx = q[0] - P[3], dy = q[1] - P[7];
        const lx = dx * P[0] + dy * P[4], ly = dx * P[1] + dy * P[5];
        return Math.atan2(ly / (r2 || 1), lx / (r1 || 1));
      };
      let t1 = ang(a[1]), t2 = ang(a[2]);
      if (t1 != null && t2 != null) { t1 = tameAngle(t1); t2 = tameAngle(t2); }
      if (t1 == null || t2 == null) { note(stats.approx, 'IFCTRIMMEDCURVE'); return []; }
      if (sense) { while (t2 <= t1) t2 += 2 * Math.PI; return circlePts(P, r1, r2, t1, t2, arcSeg, false); }
      while (t1 <= t2) t1 += 2 * Math.PI;
      return circlePts(P, r1, r2, t1, t2, arcSeg, false);
    }
    return curve2D(a[0], depth + 1);
  }

  /** Profil → [{outer: [[x,y]…], holes: [[[x,y]…]]}] (Position uygulanmış, model birimi) */
  function profile(v, depth = 0) {
    const e = ent(v);
    if (!e || depth > L.depth || spend(L.visit)) return [];
    const a = e.args;
    const pos = () => (isRef(a[2]) ? axisPlacement(a[2]) : IDENT);
    const xf = (P, pts) => pts.map(([x, y]) => { const q = mapply(P, x, y, 0); return [q[0], q[1]]; });
    const rect = (w, h, cx = 0, cy = 0) => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
    switch (e.type) {
      case 'IFCRECTANGLEPROFILEDEF': case 'IFCROUNDEDRECTANGLEPROFILEDEF': {
        if (e.type !== 'IFCRECTANGLEPROFILEDEF') note(stats.approx, e.type);
        return [{ outer: xf(pos(), rect(num(a[3], 0), num(a[4], 0))), holes: [] }];
      }
      case 'IFCRECTANGLEHOLLOWPROFILEDEF': {
        const w = num(a[3], 0), h = num(a[4], 0), t = num(a[5], 0);
        const P = pos();
        return [{ outer: xf(P, rect(w, h)), holes: t > 0 && w > 2 * t && h > 2 * t ? [xf(P, rect(w - 2 * t, h - 2 * t))] : [] }];
      }
      case 'IFCCIRCLEPROFILEDEF': { const r = num(a[3], 0); return [{ outer: circlePts(pos(), r, r, 0, 2 * Math.PI, arcSeg, true), holes: [] }]; }
      case 'IFCCIRCLEHOLLOWPROFILEDEF': {
        const r = num(a[3], 0), t = num(a[4], 0), P = pos();
        return [{ outer: circlePts(P, r, r, 0, 2 * Math.PI, arcSeg, true), holes: t > 0 && t < r ? [circlePts(P, r - t, r - t, 0, 2 * Math.PI, arcSeg, true)] : [] }];
      }
      case 'IFCELLIPSEPROFILEDEF': return [{ outer: circlePts(pos(), num(a[3], 0), num(a[4], 0), 0, 2 * Math.PI, arcSeg, true), holes: [] }];
      case 'IFCISHAPEPROFILEDEF': case 'IFCASYMMETRICISHAPEPROFILEDEF': {
        const W = num(a[3], 0), D = num(a[4], 0), tw = num(a[5], 0), tf = num(a[6], 0);
        const x = W / 2, y = D / 2, w = tw / 2;
        note(stats.approx, e.type);
        return [{ outer: xf(pos(), [[-x, -y], [x, -y], [x, -y + tf], [w, -y + tf], [w, y - tf], [x, y - tf], [x, y], [-x, y], [-x, y - tf], [-w, y - tf], [-w, -y + tf], [-x, -y + tf]]), holes: [] }];
      }
      case 'IFCLSHAPEPROFILEDEF': {
        const D = num(a[3], 0), W = num(a[4], D) ?? D, t = num(a[5], 0);
        const x = W / 2, y = D / 2;
        return [{ outer: xf(pos(), [[-x, -y], [x, -y], [x, -y + t], [-x + t, -y + t], [-x + t, y], [-x, y]]), holes: [] }];
      }
      case 'IFCTSHAPEPROFILEDEF': {
        const D = num(a[3], 0), W = num(a[4], 0), tw = num(a[5], 0), tf = num(a[6], 0);
        const x = W / 2, y = D / 2, w = tw / 2;
        return [{ outer: xf(pos(), [[-w, -y], [w, -y], [w, y - tf], [x, y - tf], [x, y], [-x, y], [-x, y - tf], [-w, y - tf]]), holes: [] }];
      }
      case 'IFCUSHAPEPROFILEDEF': case 'IFCCSHAPEPROFILEDEF': {
        const D = num(a[3], 0), W = num(a[4], 0), tw = num(a[5], 0), tf = e.type === 'IFCCSHAPEPROFILEDEF' ? tw : num(a[6], 0);
        const x = W / 2, y = D / 2;
        if (e.type === 'IFCCSHAPEPROFILEDEF') note(stats.approx, e.type);
        return [{ outer: xf(pos(), [[-x, -y], [x, -y], [x, -y + tf], [-x + tw, -y + tf], [-x + tw, y - tf], [x, y - tf], [x, y], [-x, y]]), holes: [] }];
      }
      case 'IFCARBITRARYCLOSEDPROFILEDEF': case 'IFCARBITRARYPROFILEDEFWITHVOIDS': {
        const outer = curve2D(a[2]);
        const holes = e.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS' ? gather(a[3], (c) => [curve2D(c)]).filter((h) => h.length >= 3) : [];
        return outer.length >= 3 ? [{ outer, holes }] : [];
      }
      case 'IFCDERIVEDPROFILEDEF': {
        const P = cartesianOperator(a[3]);
        return profile(a[2], depth + 1).map((p) => ({ outer: xf(P, p.outer), holes: p.holes.map((h) => xf(P, h)) }));
      }
      case 'IFCCOMPOSITEPROFILEDEF': return gather(a[2], (p) => profile(p, depth + 1));
      default: note(stats.unsupported, e.type); return [];
    }
  }

  // ---------------------------------------------------------------- katılar → üçgenler (model birimi, dünya değil; T uygulanır)

  /** Temsil öğesi → üçgen dizisi (düz [x,y,z ×3 …], model biriminde, T dönüşümüyle) */
  function item(v, T = IDENT, depth = 0) {
    const e = ent(v);
    if (!e || depth > L.depth || spend(L.visit)) return [];
    stats.items++;
    const a = e.args;
    try {
      switch (e.type) {
        case 'IFCEXTRUDEDAREASOLID': case 'IFCEXTRUDEDAREASOLIDTAPERED': {
          if (e.type !== 'IFCEXTRUDEDAREASOLID') note(stats.approx, e.type);
          const P = mmul(T, isRef(a[1]) ? axisPlacement(a[1]) : IDENT);
          const d = unit(direction(a[2], [0, 0, 1]), [0, 0, 1]);
          const depthV = num(a[3], 0);
          const out = [];
          for (const pr of profile(a[0])) { if (over()) break; const n0 = out.length; extrude(pr, P, [d[0] * depthV, d[1] * depthV, d[2] * depthV], out); chargeTris((out.length - n0) / 9); }
          return out;
        }
        case 'IFCFACETEDBREP': case 'IFCFACETEDBREPWITHVOIDS': return shell(a[0], T, depth + 1);
        case 'IFCCLOSEDSHELL': case 'IFCOPENSHELL': case 'IFCCONNECTEDFACESET': return faces(a[0], T);
        case 'IFCSHELLBASEDSURFACEMODEL': return gather(a[0], (s) => shell(s, T, depth + 1));
        case 'IFCFACEBASEDSURFACEMODEL': return gather(a[0], (s) => shell(s, T, depth + 1));
        case 'IFCTRIANGULATEDFACESET': case 'IFCTRIANGULATEDIRREGULARNETWORK': {
          const coords = pointList3(a[0]);
          const ci = a[3];
          charge(arr(ci).length);
          const pn = Array.isArray(a[4]) && a[4].length && typeof a[4][0] === 'number' ? a[4] : null;
          const vx = (k) => { const i = (pn ? pn[(k | 0) - 1] : k) | 0; return coords[i - 1]; };
          const out = [];
          const W = coords.map((c) => (c ? mapply(T, c[0], c[1], c[2]) : null));
          const wv = (k) => { const i = (pn ? pn[(k | 0) - 1] : k) | 0; return W[i - 1]; };
          for (const t of arr(ci)) {
            if (!Array.isArray(t) || t.length < 3) continue;
            const A = wv(t[0]), B = wv(t[1]), C = wv(t[2]);
            if (A && B && C && vx(t[0])) out.push(...A, ...B, ...C);
          }
          chargeTris(out.length / 9);
          return out;
        }
        case 'IFCPOLYGONALFACESET': {
          const coords = pointList3(a[0]);
          const W = coords.map((c) => (c ? mapply(T, c[0], c[1], c[2]) : null));
          const pn = Array.isArray(a[3]) && a[3].length && typeof a[3][0] === 'number' ? a[3] : null;
          const wv = (k) => W[((pn ? pn[(k | 0) - 1] : k) | 0) - 1];
          const out = [];
          for (const fv of arr(a[2])) {
            charge(1);
            const f = ent(fv);
            if (!f) continue;
            const outer = arr(f.args[0]).map(wv).filter(Boolean);
            const holes = f.type === 'IFCINDEXEDPOLYGONALFACEWITHVOIDS' ? arr(f.args[1]).map((h) => arr(h).map(wv).filter(Boolean)) : [];
            const n0 = out.length;
            polygon3(outer, holes, out);
            charge(outer.length + holes.length); chargeTris((out.length - n0) / 9);
          }
          return out;
        }
        case 'IFCMAPPEDITEM': {
          const src = ent(a[0]);
          if (!src) return [];
          const T2 = mmul(mmul(T, cartesianOperator(a[1])), axisPlacement(src.args[0]));
          const rep = ent(src.args[1]);
          return gather(rep?.args?.[3], (it) => item(it, T2, depth + 1));
        }
        case 'IFCBOOLEANRESULT': case 'IFCBOOLEANCLIPPINGRESULT': {
          const op = enumOf(a[0]);
          if (op === 'UNION') return gather([a[1], a[2]], (q) => item(q, T, depth + 1));
          note(stats.approx, `${e.type}/${op || '?'}`);
          return item(a[1], T, depth + 1);
        }
        case 'IFCCSGSOLID': return item(a[0], T, depth + 1);
        case 'IFCBLOCK': {
          const P = mmul(T, axisPlacement(a[0]));
          const x = num(a[1], 0), y = num(a[2], 0), z = num(a[3], 0);
          const out = [];
          extrude({ outer: [[0, 0], [x, 0], [x, y], [0, y]], holes: [] }, P, [0, 0, z], out);
          return out;
        }
        case 'IFCBOUNDINGBOX': {
          const C = point(a[0]);
          const x = num(a[1], 0), y = num(a[2], 0), z = num(a[3], 0);
          const out = [];
          extrude({ outer: [[C[0], C[1]], [C[0] + x, C[1]], [C[0] + x, C[1] + y], [C[0], C[1] + y]], holes: [] }, mmul(T, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, C[2]]), [0, 0, z], out);
          return out;
        }
        case 'IFCHALFSPACESOLID': case 'IFCPOLYGONALBOUNDEDHALFSPACE': case 'IFCBOXEDHALFSPACE': return [];
        default: note(stats.unsupported, e.type); return [];
      }
    } catch (err) {
      stats.failed++;
      return [];
    }
  }

  function pointList3(v) {
    const e = ent(v);
    charge(arr(e?.args?.[0]).length);
    return arr(e?.args?.[0]).map((c) => (Array.isArray(c) ? [num(c[0], 0), num(c[1], 0), num(c[2], 0)] : null));
  }
  function shell(v, T, depth) {
    const e = ent(v);
    if (!e) return [];
    if (e.type === 'IFCCLOSEDSHELL' || e.type === 'IFCOPENSHELL' || e.type === 'IFCCONNECTEDFACESET') return faces(e.args[0], T);
    return item(v, T, depth);
  }
  function faces(list, T) {
    const out = [];
    const W = new Map(); // nokta kimliği → dünya noktası (komşu yüzeyler bit düzeyinde aynı köşeyi üretir)
    const wp = (pv) => {
      if (!isRef(pv)) return null;
      let q = W.get(pv.ref);
      if (!q) { const p = point(pv); q = mapply(T, p[0], p[1], p[2]); W.set(pv.ref, q); }
      return q;
    };
    for (const fv of arr(list)) {
      charge(1);
      const f = ent(fv);
      if (!f) continue;
      let outer = null;
      const holes = [];
      for (const bv of arr(f.args[0])) {
        const b = ent(bv);
        if (!b) continue;
        const loop = ent(b.args[0]);
        if (!loop || loop.type !== 'IFCPOLYLOOP') { if (loop) note(stats.unsupported, loop.type); continue; }
        charge(arr(loop.args[0]).length);
        let pts = arr(loop.args[0]).map(wp).filter(Boolean);
        if (enumOf(b.args[1]) === 'F') pts = pts.slice().reverse();
        if (b.type === 'IFCFACEOUTERBOUND' && !outer) outer = pts; else holes.push(pts);
      }
      if (!outer && holes.length) outer = holes.shift();
      if (outer) { const n0 = out.length; polygon3(outer, holes, out); chargeTris((out.length - n0) / 9); }
    }
    return out;
  }

  /** Temsil (IfcProductDefinitionShape) → üçgenler (dünya, metre). Gövde (Body) temsili tercih edilir. */
  function productShape(shapeRef, placeRef) {
    const ps = ent(shapeRef);
    if (!ps) return null;
    const reps = arr(ps.args[2]).map(ent).filter(Boolean);
    const pick = pickBody(reps);
    if (!pick) return null;
    const P = placement(placeRef);
    begin();
    const soup = gather(pick.args[3], (it) => item(it, P));
    if (scale !== 1) for (let i = 0; i < soup.length; i++) soup[i] *= scale;
    return { tris: soup, rep: str(pick.args[1]), repType: str(pick.args[2]) };
  }

  /** Gövde temsili seçimi */
  function pickBody(reps) {
    const isShape = (r) => r && (r.type === 'IFCSHAPEREPRESENTATION' || r.type === 'IFCTOPOLOGYREPRESENTATION');
    const ident = (r) => str(r.args[1]).toUpperCase();
    const typ = (r) => str(r.args[2]).toUpperCase();
    const ok3 = new Set(['SWEPTSOLID', 'ADVANCEDSWEPTSOLID', 'BREP', 'ADVANCEDBREP', 'SURFACEMODEL', 'TESSELLATION', 'TRIANGULATEDFACESET', 'MAPPEDREPRESENTATION', 'CLIPPING', 'CSG', 'SOLIDMODEL', 'BOUNDINGBOX']);
    const cands = reps.filter(isShape);
    return cands.find((r) => ident(r) === 'BODY' && ok3.has(typ(r)))
      || cands.find((r) => ident(r) === 'BODY')
      || cands.find((r) => ident(r) === 'FACETATION' || ident(r) === 'MESH')
      || cands.find((r) => ok3.has(typ(r)) && typ(r) !== 'BOUNDINGBOX' && ident(r) !== 'FOOTPRINT' && ident(r) !== 'AXIS')
      || cands.find((r) => typ(r) === 'BOUNDINGBOX' || ident(r) === 'BOX');
  }

  /** Mahal ayak izi için: tek düşey ekstrüzyonlu gövdenin profili (dünya, metre) ya da null */
  function extrusionFootprint(shapeRef, placeRef) {
    const ps = ent(shapeRef);
    if (!ps) return null;
    const body = pickBody(arr(ps.args[2]).map(ent).filter(Boolean));
    if (!body) return null;
    const items = arr(body.args[3]).map(ent).filter(Boolean);
    if (items.length !== 1) return null;
    let T = placement(placeRef);
    let x = items[0];
    // eşlenmiş öğe: dönüşüm zinciri
    for (let k = 0; k < 4 && x?.type === 'IFCMAPPEDITEM'; k++) {
      const src = ent(x.args[0]);
      const rep = ent(src?.args?.[1]);
      const its = arr(rep?.args?.[3]).map(ent).filter(Boolean);
      if (!src || its.length !== 1) return null;
      T = mmul(mmul(T, cartesianOperator(x.args[1])), axisPlacement(src.args[0]));
      x = its[0];
    }
    if (x?.type !== 'IFCEXTRUDEDAREASOLID') return null;
    const P = mmul(T, isRef(x.args[1]) ? axisPlacement(x.args[1]) : IDENT);
    const d0 = unit(direction(x.args[2], [0, 0, 1]), [0, 0, 1]);
    const d = unit(mdir(P, d0[0], d0[1], d0[2]), [0, 0, 1]);
    const n = unit(mdir(P, 0, 0, 1), [0, 0, 1]); // profil düzlemi normali
    if (Math.abs(n[2]) < 0.999 || Math.abs(d[2]) < 0.999) return null; // düşey değil
    const dep = num(x.args[3], 0) * Math.abs(d[2]) * scale;
    begin();
    const prs = profile(x.args[0]);
    if (cut) return null; // eksik profil ayak izi sayılmaz: ağ kesitine geçilir
    if (prs.length !== 1) return null;
    const w = (pts) => { const o = []; for (const [px, py] of pts) { const q = mapply(P, px, py, 0); o.push(q[0] * scale, q[1] * scale); } return o; };
    const z0 = mapply(P, 0, 0, 0)[2] * scale;
    const zA = d[2] > 0 ? z0 : z0 - dep;
    return { ring: w(prs[0].outer), holes: prs[0].holes.map(w), zmin: zA, zmax: zA + dep, height: dep };
  }

  return { placement, axisPlacement, item, productShape, extrusionFootprint, profile, curve2D, stats, scale };
}

// ------------------------------------------------------------------ yardımcılar

const near2 = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
function dedupe(pts) {
  const out = [];
  for (const p of pts) if (!out.length || !near2(out[out.length - 1], p)) out.push(p);
  if (out.length > 2 && near2(out[0], out[out.length - 1])) out.pop();
  return out;
}
/** P yerleşiminde elips / çember yayı: t0 → t1 (n parça); full: kapalı (son nokta yok) */
function circlePts(P, r1, r2, t0, t1, nFull, full) {
  const sw = t1 - t0;
  const n = full ? nFull : Math.max(2, Math.ceil((Math.abs(sw) / (2 * Math.PI)) * nFull));
  const out = [];
  for (let i = 0; i < (full ? n : n + 1); i++) {
    const t = t0 + (sw * i) / n;
    const q = mapply(P, r1 * Math.cos(t), r2 * Math.sin(t), 0);
    out.push([q[0], q[1]]);
  }
  return out;
}
/** Üç noktadan geçen yay (2B); çember A'ya göre hesaplanır (harita koordinatının karesi basamak yitirir) */
function arc3(A, B, C, nFull) {
  const ax = A[0], ay = A[1], bx = B[0], by = B[1], cx = C[0], cy = C[1];
  const mx = bx - ax, my = by - ay, ex = cx - ax, ey = cy - ay, b2 = mx * mx + my * my, c2 = ex * ex + ey * ey;
  const d = 2 * (mx * ey - my * ex);
  if (Math.abs(d) < 1e-14) return [A, C];
  const vx = (ey * b2 - my * c2) / d, vy = (mx * c2 - ex * b2) / d, ux = ax + vx, uy = ay + vy, r = Math.hypot(vx, vy);
  const a0 = Math.atan2(ay - uy, ax - ux), a1 = Math.atan2(by - uy, bx - ux), a2 = Math.atan2(cy - uy, cx - ux);
  const norm = (x) => { let y = x; while (y < 0) y += 2 * Math.PI; while (y >= 2 * Math.PI) y -= 2 * Math.PI; return y; };
  // yön: B, A→C yayının üzerinde olmalı
  const ccw = norm(a1 - a0) < norm(a2 - a0);
  const sw = ccw ? norm(a2 - a0) : -norm(a0 - a2);
  const n = Math.max(2, Math.ceil((Math.abs(sw) / (2 * Math.PI)) * nFull));
  const out = [];
  for (let i = 0; i <= n; i++) { const t = a0 + (sw * i) / n; out.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]); }
  out[0] = A; out[n] = C;
  return out;
}

/** 2B halkanın işaretli alanı (CCW > 0); noktalar [[x,y]…] */
export function area2(pts) {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; s += (p[0] - pts[0][0]) * (q[1] - pts[0][1]) - (q[0] - pts[0][0]) * (p[1] - pts[0][1]); }
  return s / 2;
}

/**
 * Profil ekstrüzyonu: alt / üst kapaklar (kulak kırpma, delikli) + yan dörtgenler. Köşe değerleri bir kez hesaplanır ve
 * yeniden kullanılır (düzlem kesişiminde kaynak için bit eşitliği).
 */
function extrude(pr, P, D, out) {
  let outer = dedupe(pr.outer);
  if (outer.length < 3) return;
  if (area2(outer) < 0) outer = outer.slice().reverse();
  const holes = (pr.holes || []).map(dedupe).filter((h) => h.length >= 3).map((h) => (area2(h) > 0 ? h.slice().reverse() : h));
  const rings = [outer, ...holes];
  const lo = rings.map((r) => r.map(([x, y]) => mapply(P, x, y, 0)));
  const dW = mdir(P, D[0], D[1], D[2]);
  const hi = lo.map((r) => r.map((p) => [p[0] + dW[0], p[1] + dW[1], p[2] + dW[2]]));
  // yan yüzler
  for (let k = 0; k < rings.length; k++) {
    const L = lo[k], H = hi[k], n = L.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      out.push(...L[i], ...L[j], ...H[j], ...L[i], ...H[j], ...H[i]);
    }
  }
  // kapaklar
  const idx = triangulate2D(rings);
  const vlo = lo.flat(), vhi = hi.flat();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    out.push(...vlo[a], ...vlo[c], ...vlo[b]); // alt: ters yön
    out.push(...vhi[a], ...vhi[b], ...vhi[c]);
  }
}

/** 3B düzlemsel çokgen (delikli) → üçgenler. Newell normalinin en büyük bileşeni düşürülerek 2B'ye izdüşürülür; izdüşüm
 *  yönü normale göre seçildiğinden dış halka 2B'de CCW olur ve üçgenler 3B yönünü korur. */
function polygon3(outer, holes, out) {
  if (outer.length < 3) return;
  if (outer.length === 3 && !holes.length) { out.push(...outer[0], ...outer[1], ...outer[2]); return; }
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0, n = outer.length; i < n; i++) {
    const p = outer[i], q = outer[(i + 1) % n];
    nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const N = unit([nx, ny, nz], null);
  if (!N) return;
  const ax = Math.abs(N[0]), ay = Math.abs(N[1]), az = Math.abs(N[2]);
  const pr = az >= ax && az >= ay ? (p) => [p[0], p[1] * Math.sign(N[2])] : ax >= ay ? (p) => [p[1], p[2] * Math.sign(N[0])] : (p) => [p[2], p[0] * Math.sign(N[1])];
  const rings3 = [outer, ...holes.filter((h) => h.length >= 3)];
  // dış CCW, delikler CW
  const fixed = rings3.map((r, k) => { const a = area2(r.map(pr)); return (k === 0 ? a >= 0 : a <= 0) ? r : r.slice().reverse(); });
  const vlist = fixed.flat();
  const idx = triangulate2D(fixed.map((r) => r.map(pr)));
  for (let t = 0; t < idx.length; t += 3) out.push(...vlist[idx[t]], ...vlist[idx[t + 1]], ...vlist[idx[t + 2]]);
}

/**
 * Kulak kırpma ile delikli çokgen üçgenleme. rings[0] dış (CCW), diğerleri delik (CW). Delikler, görünür bir dış köşeye
 * köprüyle bağlanır (köprü parçası hiçbir kenarı kesmeyecek biçimde en yakın köşe seçilir). Dönüş: düzleştirilmiş köşe
 * listesindeki (rings.flat()) üçgen indeksleri.
 */
export function triangulate2D(rings) {
  const P = [];
  const base = [];
  for (const r of rings) { base.push(P.length); for (const p of r) P.push(p); }
  let poly = rings[0].map((_, i) => i);
  if (rings.length > 1) {
    // delikleri en sağdaki x'e göre azalan sırada köprüle
    const hs = rings.slice(1).map((r, k) => ({ k: k + 1, r, maxX: Math.max(...r.map((p) => p[0])) })).sort((a, b) => b.maxX - a.maxX);
    for (const h of hs) {
      const hi = h.r.map((_, i) => base[h.k] + i);
      let m = 0;
      for (let i = 1; i < hi.length; i++) if (P[hi[i]][0] > P[hi[m]][0]) m = i;
      const M = P[hi[m]];
      // aday köşeler uzaklığa göre; köprü hiçbir kenarı (poly + tüm delikler) kesmemeli
      const edges = [];
      const addEdges = (lst) => { for (let i = 0; i < lst.length; i++) edges.push([lst[i], lst[(i + 1) % lst.length]]); };
      addEdges(poly);
      for (const h2 of hs) addEdges(h2.r.map((_, i) => base[h2.k] + i));
      const order = poly.map((v, i) => ({ i, d: (P[v][0] - M[0]) ** 2 + (P[v][1] - M[1]) ** 2 })).sort((a, b) => a.d - b.d);
      let pick = order[0]?.i ?? 0;
      for (const o of order) {
        const V = P[poly[o.i]];
        let ok = true;
        for (const [a, b] of edges) {
          if (a === poly[o.i] || b === poly[o.i] || a === hi[m] || b === hi[m]) continue;
          if (segCross(M, V, P[a], P[b])) { ok = false; break; }
        }
        if (ok) { pick = o.i; break; }
      }
      const hole = [...hi.slice(m), ...hi.slice(0, m + 1)];
      poly = [...poly.slice(0, pick + 1), ...hole, ...poly.slice(pick)];
    }
  }
  const out = [];
  const V = poly.slice();
  let guard = 0;
  while (V.length > 3 && guard++ < 10 * poly.length + 100) {
    let cut = false;
    for (let i = 0; i < V.length; i++) {
      const ia = V[(i + V.length - 1) % V.length], ib = V[i], ic = V[(i + 1) % V.length];
      const A = P[ia], B = P[ib], C = P[ic];
      const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (cr <= 1e-18) continue; // içbükey ya da dejenere
      let inside = false;
      for (const iv of V) {
        if (iv === ia || iv === ib || iv === ic) continue;
        const Q = P[iv];
        if ((Q[0] === A[0] && Q[1] === A[1]) || (Q[0] === B[0] && Q[1] === B[1]) || (Q[0] === C[0] && Q[1] === C[1])) continue;
        if (inTri(Q, A, B, C)) { inside = true; break; }
      }
      if (inside) continue;
      out.push(ia, ib, ic);
      V.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // dejenere köşe (eş doğrusal) varsa at; yoksa yelpaze ile bitir
      let removed = false;
      for (let i = 0; i < V.length; i++) {
        const A = P[V[(i + V.length - 1) % V.length]], B = P[V[i]], C = P[V[(i + 1) % V.length]];
        const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(cr) <= 1e-18) { V.splice(i, 1); removed = true; break; }
      }
      if (!removed) { for (let i = 1; i + 1 < V.length; i++) out.push(V[0], V[i], V[i + 1]); V.length = 0; }
    }
  }
  if (V.length === 3) out.push(V[0], V[1], V[2]);
  return out;
}
function inTri(Q, A, B, C) {
  const d1 = (B[0] - A[0]) * (Q[1] - A[1]) - (B[1] - A[1]) * (Q[0] - A[0]);
  const d2 = (C[0] - B[0]) * (Q[1] - B[1]) - (C[1] - B[1]) * (Q[0] - B[0]);
  const d3 = (A[0] - C[0]) * (Q[1] - C[1]) - (A[1] - C[1]) * (Q[0] - C[0]);
  return d1 >= 0 && d2 >= 0 && d3 >= 0;
}
function segCross(p, q, a, b) {
  const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const d1 = o(p, q, a), d2 = o(p, q, b), d3 = o(a, b, p), d4 = o(a, b, q);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
