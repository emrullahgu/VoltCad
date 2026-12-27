// 3B görünümde nesne seçimi (saf mantık; DOM ve three.js yok). Belge: docs/features/model3d.md · Bağlantı: src/ext/pick3d.js
// Üçgenler renge göre toplanır (view3d.collect3D); her dizi, hangi parçanın hangi üst düzey nesneden geldiğini `_s`
// listesinde taşır: [başlangıç, kimlik, başlangıç, kimlik…] (blok içi nesneler blok başvurusunun kimliğini alır).

/** Sahipli dizi (collect3D): _o o anki sahip, _s aralıklar, _b katı aralıkları [baş, son, katı no] (src/section3d.js bodiesOf) — sıralanabilir değildir, veri karşılaştırmasını bozmaz */
export function ownedArray() {
  const a = [];
  Object.defineProperty(a, '_o', { value: undefined, writable: true });
  Object.defineProperty(a, '_s', { value: [], writable: true });
  Object.defineProperty(a, '_b', { value: [], writable: true });
  return a;
}
/** Dizinin i. sayısının sahibi (nesne kimliği) ya da null */
export function ownerOf(a, i) {
  const s = a._s;
  if (!s?.length) return null;
  let lo = 0, hi = s.length / 2 - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m * 2] <= i) lo = m; else hi = m - 1; }
  return s[lo * 2] <= i ? s[lo * 2 + 1] : null;
}
/** Kimliklere ait parçalar: fn(dizi, baş, son) */
export function eachOwned(map, ids, fn) {
  for (const a of map.values()) { const s = a._s || []; for (let k = 0; k < s.length; k += 2) if (ids.has(s[k + 1])) { const e = k + 2 < s.length ? s[k + 2] : a.length; if (e > s[k]) fn(a, s[k], e); } }
}

/** Işın (o, d) ile en yakın üçgen: {t, id, p}. keep(p): kesit düzleminin gizlemediği nokta */
export function rayFaces(faces, o, d, keep = null) {
  let best = null;
  for (const a of faces.values()) for (let i = 0; i + 8 < a.length; i += 9) {
    const ax = a[i], ay = a[i + 1], az = a[i + 2], e1x = a[i + 3] - ax, e1y = a[i + 4] - ay, e1z = a[i + 5] - az, e2x = a[i + 6] - ax, e2y = a[i + 7] - ay, e2z = a[i + 8] - az;
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (det === 0) continue;
    const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az, u = (tx * px + ty * py + tz * pz) / det;
    if (!(u >= -1e-9 && u <= 1 + 1e-9)) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (!(v >= -1e-9 && u + v <= 1 + 1e-9)) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (!(t > 0) || (best && t >= best.t)) continue;
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    if (keep && !keep(p)) continue;
    best = { t, id: ownerOf(a, i), p };
  }
  return best;
}

/**
 * İmlece (mx, my; piksel) en yakın doğru parçası: {id, d, p, depth}. m: izdüşüm × görünüm (sütun öncelikli), derinlik NDC.
 * radius içinde ekranda 1 px'ten yakın adaylardan öndeki seçilir.
 */
export function pickSegment(maps, m, W, H, mx, my, radius, keep = null) {
  let best = null;
  const near = (x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  for (const map of maps) for (const a of map.values()) for (let i = 0; i + 5 < a.length; i += 6) {
    let A = near(a[i], a[i + 1], a[i + 2]), B = near(a[i + 3], a[i + 4], a[i + 5]), s0 = 0, s1 = 1;
    // yakın düzlemle kırp (z ≥ −w): kameranın arkasındaki uç ters yansır
    const fa = A[2] + A[3], fb = B[2] + B[3];
    if (fa <= 0 && fb <= 0) continue;
    if (fa < 0 || fb < 0) { const k = fa / (fa - fb), C = A.map((v, q) => v + (B[q] - v) * k); if (fa < 0) { A = C; s0 = k; } else { B = C; s1 = k; } }
    if (!(A[3] > 0 && B[3] > 0)) continue;
    const ax = ((A[0] / A[3] + 1) / 2) * W, ay = ((1 - A[1] / A[3]) / 2) * H, bx = ((B[0] / B[3] + 1) / 2) * W, by = ((1 - B[1] / B[3]) / 2) * H;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, k = L > 0 ? Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / L)) : 0;
    const dist = Math.hypot(ax + dx * k - mx, ay + dy * k - my);
    if (dist > radius) continue;
    const depth = A[2] / A[3] + (B[2] / B[3] - A[2] / A[3]) * k; // NDC derinliği ekranda doğrusaldır
    if (depth > 1 || (best && !(dist < best.d - 1 || (dist <= best.d + 1 && depth < best.depth)))) continue;
    // ekran oranından uzay oranına (perspektif düzeltmesi)
    const g = (k * A[3]) / (B[3] + k * (A[3] - B[3])), s = s0 + (s1 - s0) * g;
    const p = [0, 1, 2].map((q) => a[i + q] + (a[i + 3 + q] - a[i + q]) * s);
    if (keep && !keep(p)) continue;
    best = { id: ownerOf(a, i), d: dist, p, depth };
  }
  return best;
}

/**
 * Tıklanan nesne: önce imlece radius pikselden yakın, yüzlerin arkasında kalmayan çizgi / kenar; yoksa ışının ilk değdiği yüz.
 * @param {{faces, edges, lines}} data  collect3D çıktısı
 * @param {{m: number[], W, H, mx, my, o: number[], d: number[], radius?, wire?, keep?}} q  o, d: ışın (dünya)
 */
export function pickObject(data, { m, W, H, mx, my, o, d, radius = 5, wire = false, keep = null }) {
  const f = wire ? null : rayFaces(data.faces, o, d, keep);
  const s = pickSegment([data.edges, data.lines], m, W, H, mx, my, radius, keep);
  if (s && s.id != null) {
    if (!f) return s;
    const D = Math.hypot(...d), along = ((s.p[0] - o[0]) * d[0] + (s.p[1] - o[1]) * d[1] + (s.p[2] - o[2]) * d[2]) / (D * D);
    // çizgi, yüzün arkasında değilse (yüz üstündeki çizgi: ışın yönünde %0,5 pay)
    if (along <= f.t * 1.005) return s;
  }
  return f && f.id != null ? f : null;
}

/** Vurgu çizgileri [x,y,z…]: nesnenin kenar ve çizgileri; hiç yoksa üçgen kenarları. limit: en çok sayı */
export function highlightLines(data, ids, limit = 6e5) {
  const out = [], has = new Set();
  const push = (a, i, j) => { for (let k = i; k < j && out.length < limit; k++) out.push(a[k]); };
  for (const id of ids) {
    const one = new Set([id]), n = out.length;
    if (n >= limit) break;
    eachOwned(data.edges, one, push); eachOwned(data.lines, one, push);
    if (out.length === n) eachOwned(data.faces, one, (a, i, j) => { for (let k = i; k < j && out.length < limit; k += 9) for (const [p, q] of [[0, 3], [3, 6], [6, 0]]) { push(a, k + p, k + p + 3); push(a, k + q, k + q + 3); } });
    if (out.length > n) has.add(id);
  }
  return { pts: out, ids: has };
}
