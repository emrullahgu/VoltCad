// Topoloji haritası (brep-pick, Dalga 4C): bir katının yüz / kenar / köşe topolojisi ile görüntü üçgenleri arasındaki eşleme.
// Saf mantık, DOM yok. OCCT çağrıları yalnız extractTopology'de ve çağıranın verdiği kapsam (`s`: runtime ya da withScope
// içindeki kapsam) üzerinden yapılır. Belge: docs/features/brep-pick.md
//
// İki kaynak:
//   'occt' — kesin B-rep'ten: OCCT `meshShape` yüz grupları (üçgen aralığı + yüz özeti + yüz konumu), `wireframe` kenar
//            çoklu çizgileri, `ancestorsIndexed` kenar→yüz ve köşe→kenar bağları, yüz/kenar/köşe kesin ölçüleri.
//            Not (occt-wasm 5.27.0, sınamada görüldü): `tessellate` faceGroups DÖNDÜRMEZ; yalnız `meshShape` doldurur.
//   'mesh' — OCCT yokken ya da B-rep'siz katıda görüntü ağından yaklaşık topoloji: komşu üçgenler normal açısı eşiğin
//            (varsayılan 30°) altındaysa aynı yüzde birleşir; farklı yüzleri ayıran ağ kenarları zincirlenip kenar olur.
//
// Harita (düz nesne; tipli diziler + JSON'a uygun alanlar):
//   { v: 1, source, pos: Float64Array (dünya xyz), tri: Uint32Array, triFace: Int32Array (üçgen → yüz konumu, −1: yüzsüz),
//     faces: [{ i, hash, kind, area, center: [3], normal: [3]|null }],
//     edges: [{ i, hash, kind, length, pts: Float64Array, faces: [..], v: [v0, v1] (−1: yok), closed, seam, smooth,
//               t0: [3] (başta, kenar boyunca), t1: [3] (sonda, kenar boyunca), err: [2] (teğet tahmin hatası, rad;
//               kesin teğette 0), mid: [3] }],
//     verts: [{ i, p: [3], edges: [..] }],
//     bbox: [6], diag }
// Konumlar (i) OCCT `getSubShapes` sırasıdır (TopExp::MapShapes); aynı B-rep yeniden yüklendiğinde (BRep gidiş-dönüşü,
// yeni çekirdek) değişmez. `hash` OCCT `hashCode` kalanıdır: aynı şekil yeniden üçgenlendiğinde değişmez, ama BRep
// gidiş-dönüşünde değişir (sınamada görüldü) — bu yüzden kalıcı eşleme remapTopology ile konum + geometrik parmak izine dayanır.

export const TOPO_VERSION = 1;
/** Ağ kaynağında yüz birleştirme eşiği (derece) */
export const MESH_FEATURE_ANGLE = 30;
/** İki yüz bir kenar boyunca teğet (G1) sayılır: normaller arası açı ≤ bu (derece) */
export const SMOOTH_ANGLE = 1;
/** Kesin ölçü çağrılarının üst sınırı (yüz + kenar + köşe sayısı); aşılırsa ölçüler görüntü ağından yaklaşık alınır */
export const DETAIL_LIMIT = 4000;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const v3 = (p) => (Array.isArray(p) ? p.map(Number) : p && typeof p === 'object' ? [+p.x, +p.y, +p.z] : null);

// ---------------------------------------------------------------- çoklu çizgi yardımcıları
/** Çoklu çizgi uzunluğu (pts: xyz düz dizi) */
export function polylineLength(pts) {
  let L = 0;
  for (let i = 3; i + 2 < pts.length; i += 3) L += Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2], pts[i + 2] - pts[i - 1]);
  return L;
}
/** Çoklu çizginin yay uzunluğu ortasındaki nokta */
export function polylineMid(pts) {
  const n = Math.floor(pts.length / 3);
  if (n === 0) return null;
  if (n === 1) return [pts[0], pts[1], pts[2]];
  const half = polylineLength(pts) / 2;
  let acc = 0;
  for (let i = 1; i < n; i++) {
    const a = [pts[3 * i - 3], pts[3 * i - 2], pts[3 * i - 1]], b = [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]];
    const l = len(sub(b, a));
    if (acc + l >= half && l > 0) { const k = (half - acc) / l; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
    acc += l;
  }
  return [pts[3 * n - 3], pts[3 * n - 2], pts[3 * n - 1]];
}
/**
 * Çoklu çizginin baş / son birim teğetleri (ilk ve son sıfır olmayan parça yönü, kenar boyunca) ve tahmin hatası (radyan):
 * kiriş yönü gerçek teğetten yaklaşık, uçtaki iki parça arasındaki dönüş açısının yarısı kadar sapar (eşit adımlı yay).
 */
export function polylineTangents(pts) {
  const n = Math.floor(pts.length / 3);
  const segs = [];
  for (let i = 1; i < n; i++) { const d = unit([pts[3 * i] - pts[3 * i - 3], pts[3 * i + 1] - pts[3 * i - 2], pts[3 * i + 2] - pts[3 * i - 1]]); if (len(d) > 0) segs.push(d); }
  if (!segs.length) return { t0: [0, 0, 0], t1: [0, 0, 0], err: [0, 0] };
  const turn = (a, b) => (a && b ? Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2 : 0);
  const k = segs.length;
  return { t0: segs[0], t1: segs[k - 1], err: [turn(segs[0], segs[1]), turn(segs[k - 2], segs[k - 1])] };
}
/** Çoklu çizgi doğru mu (bütün noktalar uçları birleştiren doğruya tol içinde) */
function isStraight(pts, tol) {
  const n = Math.floor(pts.length / 3);
  if (n < 2) return false;
  const a = [pts[0], pts[1], pts[2]], b = [pts[3 * n - 3], pts[3 * n - 2], pts[3 * n - 1]];
  const d = sub(b, a), L = len(d);
  if (!(L > 0)) return false;
  for (let i = 1; i < n - 1; i++) { const p = [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]]; if (len(cross(sub(p, a), d)) / L > tol) return false; }
  return true;
}

function bboxOf(pos) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
  return b[0] <= b[3] ? b : [0, 0, 0, 0, 0, 0];
}
const diagOf = (b) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);

/** Yüz başına üçgen alanı, alan ağırlıklı merkez ve (düzlemse) normal; yalnız eksik alanları doldurur */
function fillFaceGeometry(map) {
  const { pos, tri, triFace, faces } = map;
  const acc = faces.map(() => ({ a: 0, c: [0, 0, 0], n: [0, 0, 0], n0: null, flat: true }));
  for (let t = 0; t < triFace.length; t++) {
    const f = triFace[t];
    if (f < 0 || f >= faces.length) continue;
    const A = [pos[3 * tri[3 * t]], pos[3 * tri[3 * t] + 1], pos[3 * tri[3 * t] + 2]];
    const B = [pos[3 * tri[3 * t + 1]], pos[3 * tri[3 * t + 1] + 1], pos[3 * tri[3 * t + 1] + 2]];
    const C = [pos[3 * tri[3 * t + 2]], pos[3 * tri[3 * t + 2] + 1], pos[3 * tri[3 * t + 2] + 2]];
    const n = cross(sub(B, A), sub(C, A)), a = len(n) / 2;
    if (!(a > 0)) continue;
    const q = acc[f];
    q.a += a;
    for (let k = 0; k < 3; k++) { q.c[k] += ((A[k] + B[k] + C[k]) / 3) * a; q.n[k] += n[k] / 2; }
    const u = unit(n);
    if (!q.n0) q.n0 = u; else if (dot(q.n0, u) < 1 - 1e-9) q.flat = false;
  }
  faces.forEach((f, i) => {
    const q = acc[i];
    if (f.area == null) f.area = q.a;
    if (!f.center) f.center = q.a > 0 ? q.c.map((v) => v / q.a) : null;
    if (f.normal === undefined) f.normal = q.flat && q.n0 ? unit(q.n) : null;
    if (!f.kind) f.kind = q.flat ? 'plane' : 'mesh';
  });
}

// ---------------------------------------------------------------- OCCT kaynağı
/**
 * OCCT'den toplanan ham veriden harita kurar (saf; extractTopology bunu çağırır, sınamalar sentetik veriyle çağırabilir).
 * @param {object} d
 * @param {{positions, normals?, indices, faceGroups, faceGroupsIndexed}} d.mesh   meshShape çıktısı ([indeksBaşı, indeksSayısı, özet] üçlüleri)
 * @param {{points, edgeGroups, edgeGroupsIndexed}} d.wire  wireframe çıktısı ([kayanBaşı, kayanSayısı, özet] üçlüleri)
 * @param {number} d.nFaces @param {number} d.nEdges @param {number} d.nVerts
 * @param {{offsets, values}} d.edgeFaces  ancestorsIndexed(shape, 'edge', 'face')
 * @param {{offsets, values}} d.vertEdges  ancestorsIndexed(shape, 'vertex', 'edge')
 * @param {object[]} [d.faceInfo]  konum başına {kind, area, center}
 * @param {object[]} [d.edgeInfo]  konum başına {kind, length, tans: [t(first), t(last)] (parametre yönünde), mid: parametre ortası}
 * @param {number[][]} [d.vertPos] konum başına [x, y, z]
 * @param {number[]} [d.origin]    bütün koordinatlara eklenecek öteleme (Float64'te; büyük koordinat hassasiyeti)
 * @param {number} [d.smoothAngle] derece
 */
export function buildFromOcctData(d) {
  const o = d.origin || [0, 0, 0];
  const P = d.mesh.positions, N = d.mesh.normals || null, I = d.mesh.indices;
  const pos = new Float64Array(P.length);
  for (let i = 0; i < P.length; i += 3) { pos[i] = P[i] + o[0]; pos[i + 1] = P[i + 1] + o[1]; pos[i + 2] = P[i + 2] + o[2]; }
  const tri = I instanceof Uint32Array ? I.slice() : Uint32Array.from(I);
  const nTri = Math.floor(tri.length / 3);
  const triFace = new Int32Array(nTri).fill(-1);
  const nFaces = d.nFaces | 0, nEdges = d.nEdges | 0, nVerts = d.nVerts | 0;
  const faces = [];
  for (let i = 0; i < nFaces; i++) {
    const fi = d.faceInfo?.[i] || {};
    const c = v3(fi.center);
    faces.push({ i, hash: d.faceHashes?.[i] ?? null, kind: fi.kind || null, area: fi.area ?? null, center: c ? c.map((x, k) => x + o[k]) : null, normal: undefined });
  }
  const faceVerts = faces.map(() => []); // yüz başına (yinelenmiş) köşe no'ları: kenar boyunca normal karşılaştırması için
  const G = d.mesh.faceGroups || [], GI = d.mesh.faceGroupsIndexed || [];
  for (let g = 0; 3 * g + 2 < G.length; g++) {
    const start = G[3 * g], count = G[3 * g + 1], f = GI[g] ?? g;
    if (!(f >= 0 && f < nFaces)) continue;
    if (faces[f].hash == null && !d.faceHashes) faces[f].hash = d.groupHashes === false ? null : G[3 * g + 2];
    const seen = new Set();
    for (let k = start; k < start + count && k < tri.length; k++) {
      if (k % 3 === 0) triFace[k / 3] = f;
      const v = tri[k];
      if (!seen.has(v)) { seen.add(v); faceVerts[f].push(v); }
    }
  }
  const map = { v: TOPO_VERSION, source: 'occt', pos, tri, triFace, faces, edges: [], verts: [], bbox: null, diag: 0 };
  map.bbox = bboxOf(pos);
  map.diag = diagOf(map.bbox) || 1;
  fillFaceGeometry(map);

  // köşeler
  const verts = [];
  for (let i = 0; i < nVerts; i++) verts.push({ i, p: v3(d.vertPos?.[i]) ? v3(d.vertPos[i]).map((x, k) => x + o[k]) : null, edges: [] });
  const VE = d.vertEdges;
  const edgeVerts = Array.from({ length: nEdges }, () => []);
  if (VE?.offsets) {
    for (let v = 0; v < nVerts; v++) {
      for (let k = VE.offsets[v]; k < VE.offsets[v + 1]; k++) {
        const e = VE.values[k];
        if (e >= 0 && e < nEdges) { verts[v].edges.push(e); edgeVerts[e].push(v); }
      }
    }
  }
  // kenarlar
  const W = d.wire || { points: [], edgeGroups: [], edgeGroupsIndexed: [] };
  const edgePts = Array.from({ length: nEdges }, () => null), edgeHash = new Array(nEdges).fill(null);
  for (let g = 0; 3 * g + 2 < W.edgeGroups.length; g++) {
    const start = W.edgeGroups[3 * g], count = W.edgeGroups[3 * g + 1], e = W.edgeGroupsIndexed?.[g] ?? g;
    if (!(e >= 0 && e < nEdges) || edgePts[e]) continue;
    const a = new Float64Array(count);
    for (let k = 0; k < count; k += 3) { a[k] = W.points[start + k] + o[0]; a[k + 1] = W.points[start + k + 1] + o[1]; a[k + 2] = W.points[start + k + 2] + o[2]; }
    edgePts[e] = a; edgeHash[e] = d.edgeHashes ? d.edgeHashes[e] ?? null : d.groupHashes === false ? null : W.edgeGroups[3 * g + 2];
  }
  const EF = d.edgeFaces;
  const cosS = Math.cos(((d.smoothAngle ?? SMOOTH_ANGLE) * Math.PI) / 180);
  const tol = map.diag * 1e-7;
  // köşe konumu yoksa (kesin ölçü sınırı aşıldı): köşeye bağlı kenarların uçlarından, en çok kenarın paylaştığı uç
  for (const vt of verts) {
    if (vt.p) continue;
    const cands = [];
    for (const e of vt.edges) { const pts = edgePts[e]; if (pts && pts.length >= 3) cands.push([pts[0], pts[1], pts[2]], [pts[pts.length - 3], pts[pts.length - 2], pts[pts.length - 1]]); }
    let best = null, bc = -1;
    for (const p of cands) { const c = cands.filter((q) => len(sub(p, q)) <= map.diag * 1e-6).length; if (c > bc) { bc = c; best = p; } }
    vt.p = best;
  }
  const nearestNormal = (f, p) => {
    if (!N || !faceVerts[f]?.length) return null;
    let best = -1, bd = Infinity;
    for (const v of faceVerts[f]) { const dd = (pos[3 * v] - p[0]) ** 2 + (pos[3 * v + 1] - p[1]) ** 2 + (pos[3 * v + 2] - p[2]) ** 2; if (dd < bd) { bd = dd; best = v; } }
    return best >= 0 ? unit([N[3 * best], N[3 * best + 1], N[3 * best + 2]]) : null;
  };
  for (let e = 0; e < nEdges; e++) {
    const pts = edgePts[e] || new Float64Array(0);
    const ef = [];
    if (EF?.offsets) for (let k = EF.offsets[e]; k < EF.offsets[e + 1]; k++) ef.push(EF.values[k]);
    const info = d.edgeInfo?.[e] || {};
    const n = Math.floor(pts.length / 3);
    const s = n ? [pts[0], pts[1], pts[2]] : null, t = n ? [pts[3 * n - 3], pts[3 * n - 2], pts[3 * n - 1]] : null;
    // uç köşeleri: çoklu çizgi başına / sonuna en yakın
    let v0 = -1, v1 = -1;
    const ev = edgeVerts[e];
    if (ev.length === 1) { v0 = v1 = ev[0]; } else if (ev.length >= 2 && s) {
      const d0 = (v) => (verts[v].p ? len(sub(verts[v].p, s)) : Infinity);
      [v0, v1] = d0(ev[0]) <= d0(ev[1]) ? [ev[0], ev[1]] : [ev[1], ev[0]];
    }
    const closed = (v0 >= 0 && v0 === v1) || (!!s && n > 2 && len(sub(s, t)) <= tol);
    // teğetler: kesin (parametre yönünde) varsa çoklu çizgi yönüne hizalanır
    let { t0, t1, err } = polylineTangents(pts);
    if (Array.isArray(info.tans) && info.tans.length === 2) {
      let a = unit(v3(info.tans[0])), b = unit(v3(info.tans[1]));
      if (len(a) > 0 && len(b) > 0) {
        const chord = n > 1 ? unit(sub([pts[3], pts[4], pts[5]], s)) : t0;
        if (dot(a, chord) < 0) { const tmp = a; a = b.map((x) => -x); b = tmp.map((x) => -x); } // çoklu çizgi ters parametrede
        t0 = a; t1 = b; err = [0, 0];
      }
    }
    // orta nokta: kesin (parametre ortası; parmak izi yeniden üçgenlemeden bağımsız) yoksa çoklu çizgiden
    const xm = v3(info.mid);
    const mid = xm ? xm.map((x, k) => x + o[k]) : polylineMid(pts);
    let smooth = null;
    const seam = ef.length === 1 && nFaces > 0 && !!d.solid;
    if (ef.length === 2 && mid) {
      const na = nearestNormal(ef[0], mid), nb = nearestNormal(ef[1], mid);
      if (na && nb) smooth = dot(na, nb) >= cosS;
    } else if (seam) smooth = true;
    map.edges.push({
      i: e, hash: edgeHash[e], kind: info.kind || (isStraight(pts, tol * 10) ? 'line' : 'polyline'),
      length: info.length ?? polylineLength(pts), pts, faces: ef, v: [v0, v1], closed, seam, smooth, t0, t1, err, mid,
    });
  }
  map.verts = verts;
  return map;
}

/**
 * Kesin topoloji çıkarımı (async; s: runtime ya da withScope kapsamı, h: şekil tutamacı — dünya koordinatında).
 * Şekil sınır kutusu merkezine ötelenip üçgenlenir; merkez Float64'te geri eklenir (UTM ölçeği). Tutamaçlar kapsamdadır.
 * @param {{deflection?: {linearDeflection, angularDeflection}, detailLimit?: number, smoothAngle?: number}} [o]
 */
export async function extractTopology(s, h, { deflection = null, detailLimit = DETAIL_LIMIT, smoothAngle = SMOOTH_ANGLE } = {}) {
  const bb = await s.call('getBoundingBox', h);
  const b = [bb.xmin, bb.ymin, bb.zmin, bb.xmax, bb.ymax, bb.zmax].map(Number);
  const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
  const far = c.every(Number.isFinite) && Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[2])) > 0;
  const hh = far ? await s.call('translate', h, -c[0], -c[1], -c[2]) : h;
  const diag = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 1;
  const defl = deflection || { linearDeflection: diag * 1e-3, angularDeflection: (2 * Math.PI) / 64 };
  const mesh = await s.call('meshShape', hh, defl);
  // kenar çoklu çizgileri üçgenlemeden: noktalar komşu yüz ağının köşeleridir (vurgu yüzeyden kopmaz)
  const wire = await s.call('wireframe', hh, { source: 'triangulation', deflection: defl.linearDeflection });
  const [nFaces, nEdges, nVerts] = [await s.call('subShapeCount', hh, 'face'), await s.call('subShapeCount', hh, 'edge'), await s.call('subShapeCount', hh, 'vertex')];
  const edgeFaces = nEdges ? await s.call('ancestorsIndexed', hh, 'edge', 'face') : { offsets: [0], values: [] };
  const vertEdges = nVerts ? await s.call('ancestorsIndexed', hh, 'vertex', 'edge') : { offsets: [0], values: [] };
  const solid = (await s.call('subShapeCount', hh, 'solid')) > 0;
  let faceInfo = null, edgeInfo = null, vertPos = null, faceHashes = null, edgeHashes = null;
  if (nFaces + nEdges + nVerts <= detailLimit) {
    // özetler ÖZGÜN şekilde (ötelenmiş kopyanın özetleri her çağrıda değişir: OCCT özeti konumu da içerir)
    const BIG = 2147483647;
    faceHashes = [];
    for (const fh of await s.call('getSubShapes', h, 'face')) faceHashes.push(await s.call('hashCode', fh, BIG));
    edgeHashes = [];
    for (const eh of await s.call('getSubShapes', h, 'edge')) edgeHashes.push(await s.call('hashCode', eh, BIG));
    const F = await s.call('getSubShapes', hh, 'face');
    faceInfo = [];
    for (const f of F) {
      const kind = await s.call('surfaceType', f).catch(() => null);
      const area = await s.call('getSurfaceArea', f).catch(() => null);
      const cm = await s.call('getSurfaceCenterOfMass', f).catch(() => null);
      faceInfo.push({ kind, area, center: v3(cm) });
    }
    const E = await s.call('getSubShapes', hh, 'edge');
    edgeInfo = [];
    for (const e of E) {
      const kind = await s.call('curveType', e).catch(() => null);
      const length = await s.call('curveLength', e).catch(() => null);
      let tans = null, mid = null;
      try {
        const pr = await s.call('curveParameters', e);
        tans = [v3(await s.call('curveTangent', e, pr.first)), v3(await s.call('curveTangent', e, pr.last))];
        mid = v3(await s.call('curvePointAtParam', e, (pr.first + pr.last) / 2));
      } catch { tans = tans || null; }
      edgeInfo.push({ kind, length, tans, mid });
    }
    const V = await s.call('getSubShapes', hh, 'vertex');
    vertPos = [];
    for (const v of V) vertPos.push(v3(await s.call('vertexPosition', v)));
  }
  // ötelenmiş kopyada grup özetleri kalıcı değildir: kesin ölçü yolu dışında özet verilmez
  return buildFromOcctData({
    mesh, wire, nFaces, nEdges, nVerts, edgeFaces, vertEdges, faceInfo, edgeInfo, vertPos, faceHashes, edgeHashes,
    groupHashes: !far, origin: far ? c : null, smoothAngle, solid,
  });
}

// ---------------------------------------------------------------- ağ kaynağı (yaklaşık)
/**
 * Görüntü ağından yaklaşık topoloji (OCCT gerekmez).
 * @param {{pos: ArrayLike<number>, tri: ArrayLike<number>}} mesh  kaynaklanmış ağ (kernel3d/mesh.js)
 * @param {{featureAngle?: number}} [o] derece; komşu üçgen normalleri bundan az ayrılıyorsa aynı yüz
 */
export function topomapFromMesh(mesh, { featureAngle = MESH_FEATURE_ANGLE } = {}) {
  const pos = mesh.pos instanceof Float64Array ? mesh.pos : Float64Array.from(mesh.pos);
  const tri = mesh.tri instanceof Uint32Array ? mesh.tri : Uint32Array.from(mesh.tri);
  const nTri = Math.floor(tri.length / 3), nV = Math.floor(pos.length / 3);
  const P = (v) => [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]];
  const tn = new Float64Array(3 * nTri);
  for (let t = 0; t < nTri; t++) {
    const n = unit(cross(sub(P(tri[3 * t + 1]), P(tri[3 * t])), sub(P(tri[3 * t + 2]), P(tri[3 * t]))));
    tn[3 * t] = n[0]; tn[3 * t + 1] = n[1]; tn[3 * t + 2] = n[2];
  }
  // ağ kenarı → üçgenler
  const ekey = (a, b) => (a < b ? a * nV + b : b * nV + a);
  const em = new Map();
  for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) {
    const a = tri[3 * t + k], b = tri[3 * t + ((k + 1) % 3)];
    if (a === b) continue;
    const key = ekey(a, b);
    let l = em.get(key); if (!l) em.set(key, (l = [])); l.push(t);
  }
  // bölge büyütme (birleşim-bul)
  const par = new Int32Array(nTri); for (let i = 0; i < nTri; i++) par[i] = i;
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const cosF = Math.cos((featureAngle * Math.PI) / 180);
  for (const l of em.values()) {
    if (l.length !== 2) continue;
    const [p, q] = l;
    if (tn[3 * p] * tn[3 * q] + tn[3 * p + 1] * tn[3 * q + 1] + tn[3 * p + 2] * tn[3 * q + 2] >= cosF) { const a = find(p), b = find(q); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); }
  }
  const triFace = new Int32Array(nTri), rootFace = new Map();
  for (let t = 0; t < nTri; t++) { const r = find(t); let f = rootFace.get(r); if (f == null) rootFace.set(r, (f = rootFace.size)); triFace[t] = f; }
  const faces = [];
  for (let i = 0; i < rootFace.size; i++) faces.push({ i, hash: null, kind: null, area: null, center: null, normal: undefined });
  const map = { v: TOPO_VERSION, source: 'mesh', pos, tri, triFace, faces, edges: [], verts: [], bbox: bboxOf(pos), diag: 0 };
  map.diag = diagOf(map.bbox) || 1;
  fillFaceGeometry(map);

  // sınır ağ kenarları: farklı yüzler arası, açık (tek üçgen) ya da çok katlı
  const bnd = new Map(); // ağ köşesi → [{to, label}]
  const label = (l) => [...new Set(l.map((t) => triFace[t]))].sort((a, b) => a - b).join(',') + (l.length === 1 ? ',-1' : '');
  const segs = [];
  for (const [key, l] of em) {
    const fs = new Set(l.map((t) => triFace[t]));
    if (l.length === 2 && fs.size === 1) continue;
    const a = Math.floor(key / nV), b = key - a * nV;
    const lab = label(l);
    segs.push({ a, b, lab, used: false });
  }
  for (const sg of segs) {
    for (const [u, w] of [[sg.a, sg.b], [sg.b, sg.a]]) { let x = bnd.get(u); if (!x) bnd.set(u, (x = [])); x.push({ to: w, sg }); }
  }
  // topolojik köşeler: sınır derecesi ≠ 2 ya da iki sınır parçasının yüz çifti farklı
  const isNode = (v) => { const x = bnd.get(v) || []; return x.length !== 2 || x[0].sg.lab !== x[1].sg.lab; };
  const vIndex = new Map();
  const vOf = (v) => { let i = vIndex.get(v); if (i == null) { vIndex.set(v, (i = map.verts.length)); map.verts.push({ i, p: P(v), edges: [] }); } return i; };
  const walk = (start, first) => {
    const chain = [start];
    let cur = start, sg = first;
    while (sg && !sg.used) {
      sg.used = true;
      const nxt = sg.a === cur ? sg.b : sg.a;
      chain.push(nxt);
      cur = nxt;
      if (isNode(cur) || cur === start) break;
      sg = (bnd.get(cur) || []).map((x) => x.sg).find((s2) => !s2.used && s2.lab === first.lab) || null;
    }
    return { chain, lab: first.lab };
  };
  const chains = [];
  for (const [v, x] of bnd) if (isNode(v)) for (const { sg } of x) if (!sg.used) chains.push(walk(v, sg));
  for (const sg of segs) if (!sg.used) chains.push(walk(sg.a, sg)); // kapalı döngüler (köşesiz)
  const tol = map.diag * 1e-9;
  for (const ch of chains) {
    const pts = new Float64Array(ch.chain.length * 3);
    ch.chain.forEach((v, k) => { pts[3 * k] = pos[3 * v]; pts[3 * k + 1] = pos[3 * v + 1]; pts[3 * k + 2] = pos[3 * v + 2]; });
    const first = ch.chain[0], last = ch.chain[ch.chain.length - 1];
    const closed = first === last;
    const v0 = isNode(first) ? vOf(first) : -1, v1 = isNode(last) ? vOf(last) : -1;
    const fs = ch.lab.split(',').map(Number).filter((f) => f >= 0);
    const { t0, t1, err } = polylineTangents(pts);
    const i = map.edges.length;
    map.edges.push({ i, hash: null, kind: isStraight(pts, tol * 1e3) ? 'line' : 'polyline', length: polylineLength(pts), pts, faces: fs, v: [v0, v1], closed, seam: false, smooth: false, t0, t1, err, mid: polylineMid(pts) });
    if (v0 >= 0) map.verts[v0].edges.push(i);
    if (v1 >= 0 && v1 !== v0) map.verts[v1].edges.push(i);
  }
  return map;
}

// ---------------------------------------------------------------- sorgular
/** Yüzün üçgen no'ları */
export function faceTriangles(map, f) {
  const out = [];
  for (let t = 0; t < map.triFace.length; t++) if (map.triFace[t] === f) out.push(t);
  return out;
}
/** Yüzün üçgen çorbası (9·m, dünya koordinatı; vurgu çizimi için) */
export function faceSoup(map, f) {
  const T = faceTriangles(map, f), out = new Float64Array(T.length * 9);
  T.forEach((t, k) => { for (let j = 0; j < 3; j++) { const v = map.tri[3 * t + j]; out[9 * k + 3 * j] = map.pos[3 * v]; out[9 * k + 3 * j + 1] = map.pos[3 * v + 1]; out[9 * k + 3 * j + 2] = map.pos[3 * v + 2]; } });
  return out;
}
/** Özet sayılar */
export function topoStats(map) {
  return { source: map.source, faces: map.faces.length, edges: map.edges.filter((e) => !e.seam).length, seams: map.edges.filter((e) => e.seam).length, verts: map.verts.length, tris: map.triFace.length };
}

// ---------------------------------------------------------------- kalıcı eşleme (yeniden üçgenleme / yeniden yükleme)
/** Öğenin geometrik özellik vektörü: yüz [cx, cy, cz, √alan], kenar [mx, my, mz, uzunluk], köşe [x, y, z] */
function feature(kind, el) {
  if (kind === 'face') return el.center ? [...el.center, Math.sqrt(Math.max(0, el.area || 0))] : null;
  if (kind === 'edge') return el.mid ? [...el.mid, el.length || 0] : null;
  return el.p ? [...el.p] : null;
}
const LISTS = { face: 'faces', edge: 'edges', vertex: 'verts' };
function featDist(a, b) { let d = 0; for (let k = 0; k < a.length; k++) d = Math.max(d, Math.abs(a[k] - b[k])); return d; }
const sameKind = (kind, a, b) => kind === 'vertex' || !a.kind || !b.kind || a.kind === b.kind;

/**
 * Eski haritanın öğelerini yeni haritada bulur (konum önce denenir, geometrik parmak izi tutuyorsa kabul; tutmazsa en yakın
 * parmak izi aranır). tol: köşegene göre bağıl tolerans (varsayılan 1e-6; ağ kaynağında yeniden üçgenleme merkezleri
 * oynatabildiği için çağıran büyütebilir).
 * @returns {{faces: Int32Array, edges: Int32Array, verts: Int32Array}} eski konum → yeni konum (−1: bulunamadı / belirsiz)
 */
export function remapTopology(a, b, { tol = 1e-6 } = {}) {
  const abs = tol * Math.max(a.diag || 1, b.diag || 1);
  const out = {};
  for (const [kind, key] of Object.entries(LISTS)) {
    const A = a[key] || [], B = b[key] || [];
    const res = new Int32Array(A.length).fill(-1);
    const fb = B.map((el) => feature(kind, el));
    const taken = new Set();
    A.forEach((el, i) => {
      const fa = feature(kind, el);
      if (!fa) return;
      if (i < B.length && fb[i] && sameKind(kind, el, B[i]) && featDist(fa, fb[i]) <= abs) { res[i] = i; taken.add(i); return; }
    });
    A.forEach((el, i) => {
      if (res[i] >= 0) return;
      const fa = feature(kind, el);
      if (!fa) return;
      let best = -1, bd = Infinity, second = Infinity;
      B.forEach((bl, j) => {
        if (taken.has(j) || !fb[j] || !sameKind(kind, el, bl)) return;
        const dd = featDist(fa, fb[j]);
        if (dd < bd) { second = bd; bd = dd; best = j; } else if (dd < second) second = dd;
      });
      // belirsiz eşleşme (iki aday da tolerans içinde) "kopuk" sayılır (K-B8 ilkesi: tahmin etme)
      if (best >= 0 && bd <= abs && !(second <= abs)) { res[i] = best; taken.add(best); }
    });
    out[key] = res;
  }
  return out;
}

/** Seçim listesini ({kind, index, ...}) yeni haritaya taşır; bulunamayanlar düşer, `lost` sayısı döner */
export function remapSelection(items, a, b, o) {
  const m = remapTopology(a, b, o);
  const kept = [];
  let lost = 0;
  for (const it of items) {
    const arr = m[LISTS[it.kind]];
    const j = arr && it.index >= 0 && it.index < arr.length ? arr[it.index] : -1;
    if (j >= 0) kept.push({ ...it, index: j }); else lost++;
  }
  return { items: kept, lost };
}
