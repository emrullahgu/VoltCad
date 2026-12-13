// POLYFACE MESH (POLYLINE 70 & 64) ve M×N çokgen ağı (POLYLINE 70 & 16) — saf mantık, DOM yok.
// libredwg-web bu POLYLINE türlerini okumadığı için src/dxfpass.js onları ham grup çiftleriyle (VERTEX/SEQEND alt kayıtları
// e._pass.sub) saklar; burada üçgen + görünür kenar listesine çevrilir (3B görüntüleyici ve plan çizimi).
// DXF başvurusu (POLYLINE / VERTEX grup kodları): POLYLINE 70 bayrakları 1 (M yönünde kapalı), 4 (yüzey uydurulmuş),
// 16 (3B çokgen ağı), 32 (N yönünde kapalı), 64 (çok yüzlü ağ); 71/72 M ve N köşe sayısı (çok yüzlü ağda köşe / yüz sayısı),
// 73/74 yumuşatılmış yüzey yoğunlukları. VERTEX 70: 8 uydurma köşesi, 16 çerçeve denetim noktası, 64 ağ köşesi,
// 128 çok yüzlü yüz kaydı (64 ile birlikte köşe); 71–74 yüz köşe sırası (1 tabanlı, eksi: o köşeden başlayan kenar görünmez).

const int = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) ? x : 0; };
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** POLYLINE ham gövdesinin bayrakları ve sayıları */
export function polylineHeader(raw) {
  const h = { flags: 0, m: 0, n: 0, md: 0, nd: 0, type: 0 };
  if (!Array.isArray(raw)) return h;
  for (const t of raw) {
    if (!Array.isArray(t)) continue;
    const [c, v] = t;
    if (c === 70) h.flags = int(v); else if (c === 71) h.m = int(v); else if (c === 72) h.n = int(v);
    else if (c === 73) h.md = int(v); else if (c === 74) h.nd = int(v); else if (c === 75) h.type = int(v);
  }
  return h;
}

/** Ham POLYLINE çok yüzlü ağ ya da çokgen ağı mı */
export function isPolyMeshRaw(raw) { return (polylineHeader(raw).flags & 80) !== 0; }

function vertices(sub) {
  const out = [];
  for (const r of sub || []) {
    if (!Array.isArray(r) || String(r[0]?.[1]).trim().toUpperCase() !== 'VERTEX') continue;
    const v = { x: 0, y: 0, z: 0, flag: 0, idx: [0, 0, 0, 0] };
    for (let k = 1; k < r.length; k++) {
      const [c, val] = r[k];
      if (c === 10) v.x = num(val); else if (c === 20) v.y = num(val); else if (c === 30) v.z = num(val);
      else if (c === 70) v.flag = int(val);
      else if (c >= 71 && c <= 74) v.idx[c - 71] = int(val);
    }
    out.push(v);
  }
  return out;
}

/**
 * Ham POLYLINE (dxfpass _pass.raw + _pass.sub) → {kind: 'pface'|'mesh', pos: [x,y,z,…], tri: [i,j,k,…], edges: [i,j,…],
 * faces, invisible} | null. Dejenere (aynı köşeli) üçgenler atlanır; dörtgen yüzler köşegenle ikiye bölünür.
 */
export function polyMeshFromRaw(raw, sub) {
  const h = polylineHeader(raw);
  if (!(h.flags & 80) || !Array.isArray(sub)) return null;
  const V = vertices(sub);
  if (h.flags & 64) {
    const pos = [], tri = [], edges = [], seen = new Set();
    let faces = 0, invisible = 0;
    for (const v of V) if ((v.flag & 64) || !(v.flag & 128)) pos.push(v.x, v.y, v.z);
    const nV = pos.length / 3;
    for (const v of V) {
      if ((v.flag & 192) !== 128) continue;
      const f = v.idx.filter((i) => i !== 0);
      if (f.length < 3 || f.some((i) => Math.abs(i) > nV)) { if (f.length === 2 && f.every((i) => Math.abs(i) <= nV) && f[0] > 0) { edges.push(Math.abs(f[0]) - 1, Math.abs(f[1]) - 1); } continue; }
      faces++;
      const a = f.map((i) => Math.abs(i) - 1);
      for (let k = 1; k + 1 < a.length; k++) if (a[0] !== a[k] && a[k] !== a[k + 1] && a[0] !== a[k + 1]) tri.push(a[0], a[k], a[k + 1]);
      for (let k = 0; k < f.length; k++) {
        const i = a[k], j = a[(k + 1) % a.length];
        if (i === j) continue;
        if (f[k] < 0) { invisible++; continue; }
        const key = i < j ? `${i},${j}` : `${j},${i}`;
        if (seen.has(key)) continue;
        seen.add(key); edges.push(i, j);
      }
    }
    return pos.length ? { kind: 'pface', pos, tri, edges, faces, invisible } : null;
  }
  // M×N çokgen ağı
  let m = h.m, n = h.n, list = V.filter((v) => !(v.flag & 16));
  const fit = V.filter((v) => v.flag & 8);
  if ((h.flags & 4) && h.md > 1 && h.nd > 1 && fit.length === h.md * h.nd) { list = fit; m = h.md; n = h.nd; }
  else if (list.length !== m * n && V.length === m * n) list = V;
  if (!(m >= 1 && n >= 1) || list.length < m * n) return null;
  const closedM = (h.flags & 1) !== 0, closedN = (h.flags & 32) !== 0;
  const pos = [];
  for (let i = 0; i < m * n; i++) pos.push(list[i].x, list[i].y, list[i].z);
  const id = (i, j) => (i % m) * n + (j % n);
  const tri = [], edges = [];
  const mi = closedM ? m : m - 1, nj = closedN ? n : n - 1;
  for (let i = 0; i < mi; i++) for (let j = 0; j < nj; j++) {
    const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
    if (a !== c && c !== d && a !== d) tri.push(a, c, d);
  }
  for (let i = 0; i < m; i++) for (let j = 0; j < nj; j++) edges.push(id(i, j), id(i, j + 1));
  for (let j = 0; j < n; j++) for (let i = 0; i < mi; i++) edges.push(id(i, j), id(i + 1, j));
  return { kind: 'mesh', pos, tri, edges, faces: mi * nj, invisible: 0, m, n };
}
